/**
 * ============================================================================
 *  ASE-IA · Proxy de chat con IA (Cloudflare Worker)
 * ============================================================================
 *  Guarda en secreto tu API key (Anthropic) y es el ÚNICO que la conoce. La
 *  página ase-ia.html le envía la pregunta + las FUENTES ya recuperadas del
 *  colegio, y este Worker le pide a la IA que redacte una respuesta anclada a
 *  esas fuentes (nunca inventa). La clave jamás viaja al navegador.
 *
 *  CÓMO DESPLEGARLO (sin instalar nada):
 *  1. https://dash.cloudflare.com → Workers & Pages → Create → Create Worker.
 *     Nómbralo, por ejemplo, "ase-ia".
 *  2. Edit code → borra el ejemplo → pega TODO este archivo → Deploy.
 *  3. Settings → Variables and Secrets → Add:
 *        Tipo: Secret   Nombre: ANTHROPIC_API_KEY   Valor: tu clave sk-ant-...
 *     (Puedes usar la MISMA clave del Tutor Socrático.) Guarda y Deploy.
 *  4. Copia la URL del Worker (https://ase-ia.TU-CUENTA.workers.dev) y pégala
 *     en ase-ia.html, en la constante AI_PROXY_URL.
 * ============================================================================
 */

const ALLOWED_ORIGINS = [
  "https://franciscoamigo21-coder.github.io",
  "https://www.josejoaquinprieto.cl",
  "https://josejoaquinprieto.cl",
  "https://aseia.cl",
  "https://www.aseia.cl",
];

const MODEL = "claude-sonnet-4-6";

/* ============================================================================
 *  DIRECTORIO DE ESTUDIANTES (privado, opcional)
 *  Aquí va la lista de estudiantes del colegio para que el redactor de correos
 *  autocomplete el nombre y el correo. Vive SOLO en este Worker (su código no es
 *  público) y jamás se publica en la página ni en GitHub. Cada entrada:
 *     {n:"Nombre Apellido", c:"CÓDIGO CURSO", e:"correo@alumnos.sip.cl", ae:"correo apoderado"}
 *  Reemplaza [] por la lista real (te la entrego lista para pegar). Si lo dejas
 *  vacío, el redactor sigue funcionando pidiendo el nombre a mano.
 *  El endpoint solo responde a los ORÍGENES del colegio (ALLOWED_ORIGINS).
 * ========================================================================== */
const DIRECTORY = [];

/* ============================================================================
 *  SEGURIDAD · Verificación del inicio de sesión en el SERVIDOR
 *  Google firma un token cuando alguien inicia sesión. Aquí verificamos ese
 *  token contra Google (firma, vigencia y que sea de ESTA app). Así nadie puede
 *  hacerse pasar por otra persona ni pedir datos de otro. Cada quien solo recibe
 *  lo suyo: el estudiante su propio perfil (por su correo @alumnos.sip.cl del
 *  documento Cuentas), y el apoderado solo su(s) pupilo(s) (por su correo en la
 *  Planilla de Matrículas). El GOOGLE_CLIENT_ID debe ser el mismo de la página.
 * ========================================================================== */
const GOOGLE_CLIENT_ID = "195849212680-sjfflsv7f96o6742l67ihj5kllitpvj4.apps.googleusercontent.com";
const DEV_EMAILS = ["franciscoamigo21@gmail.com", "paulina.devia@sip.cl", "jcid@sip.cl", "camila.ortiz@sip.cl", "cesar.cid@sip.cl", "nardyn.mella@sip.cl", "israel.salas@sip.cl", "claudia.calderon@sip.cl", "miranda.fernandez@sip.cl"]; // correos de administración
/* Profesores/as jefe 2026 (correo -> curso). Solo el jefe de un curso puede
   editar la nómina de ESE curso; los correos de administración (DEV) pueden editar cualquiera. */
const JEFATURAS_W = {
  "gloria.venegas@sip.cl":"PK A","jmuller@sip.cl":"PK B","afuenzalida@sip.cl":"PK C","vmunoz@sip.cl":"PK D",
  "kbravo@sip.cl":"K A","apalominos@sip.cl":"K B","cmunozv@sip.cl":"K C",
  "lucas.fanoni@sip.cl":"1 A","camila.ortiz@sip.cl":"1 B","allison.espinoza@sip.cl":"1 C",
  "carolina.ilabacac@sip.cl":"2 A","carolina.ilabaca@sip.cl":"2 A","sasha.diaz@sip.cl":"2 B","constanza.alvarez@sip.cl":"2 C",
  "arlette.canalesa@sip.cl":"3 A","betzabett.morgado@sip.cl":"3 B","dcifuentes@sip.cl":"3 C",
  "vvasquez@sip.cl":"4 A","fabi.munoz@sip.cl":"4 B","francisco.gonzalez@sip.cl":"4 C",
  "vlletelier@sip.cl":"5 A","genesis.navarro@sip.cl":"5 B","stefania.lyon@sip.cl":"5 C",
  "paz.mancilla@sip.cl":"6 A","teresa.galloso@sip.cl":"6 B","israel.salas@sip.cl":"6 C",
  "marcela.moreno@sip.cl":"7 A","paulina.devia@sip.cl":"7 B","sofia.vidal@sip.cl":"7 C",
  "mespinoza@sip.cl":"8 A","carolina.correa@sip.cl":"8 B","francisco.amigo@sip.cl":"8 C",
  "isabel.corrales@sip.cl":"P A","jean.morales@sip.cl":"P B","yessenia.castro@sip.cl":"P C",
  "javiera.azaharvich@sip.cl":"S A","jcid@sip.cl":"S B","juan.chavarria@sip.cl":"S C",
  "claudia.caravante@sip.cl":"T A","kareen.norambuena@sip.cl":"T B","juan.martinezc@sip.cl":"T C",
  "lissette.acevedo@sip.cl":"C A","danilo.wimmer@sip.cl":"C B","renato.aliste@sip.cl":"C C"
};
async function verifyGoogle(credential) {
  if (!credential || typeof credential !== "string") return null;
  try {
    const r = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(credential));
    if (!r.ok) return null;
    const c = await r.json();
    if (c.aud !== GOOGLE_CLIENT_ID) return null;            // el token es de OTRA app
    if (String(c.email_verified) !== "true") return null;   // correo no verificado
    if (!c.exp || Number(c.exp) * 1000 < Date.now()) return null; // token vencido
    return { email: (c.email || "").toLowerCase(), name: c.name || "", picture: c.picture || "" };
  } catch { return null; }
}
function profileFor(u) {
  const email = u.email, dom = email.split("@")[1] || "";
  if (DEV_EMAILS.includes(email)) return { role: "dev", email, name: u.name, picture: u.picture };
  const isInst = dom === "sip.cl" || dom.endsWith(".sip.cl");   // acepta cualquier subdominio de sip.cl
  if (isInst) {
    if (dom.includes("alumnos")) {
      const s = DIRECTORY.find((x) => (x.e || "").toLowerCase() === email);
      return { role: "student", email, name: u.name, picture: u.picture, student: s ? { name: s.n, course: s.c } : null };
    }
    return { role: "staff", email, name: u.name, picture: u.picture };
  }
  const pupils = DIRECTORY.filter((x) => (x.ae || "").toLowerCase() === email).map((x) => ({ name: x.n, course: x.c, email: x.e }));
  return { role: "guardian", email, name: u.name, picture: u.picture, pupils };
}
/* ¿A qué correo(s) de estudiante puede acceder este usuario? (para documentos) */
function allowedStudentEmails(p) {
  if (p.role === "staff" || p.role === "dev") return "*";               // todos
  if (p.role === "student") return [p.email];                            // solo el suyo
  if (p.role === "guardian") return (p.pupils || []).map((x) => (x.email || "").toLowerCase());
  return [];
}
function bufToB64(buf) {
  const b = new Uint8Array(buf); let bin = ""; const chunk = 0x8000;
  for (let i = 0; i < b.length; i += chunk) bin += String.fromCharCode.apply(null, b.subarray(i, i + chunk));
  return btoa(bin);
}

function corsHeaders(origin) {
  const allowed = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

const ROLE_TXT = {
  student: "El usuario es un ESTUDIANTE.",
  teacher: "El usuario es un DOCENTE.",
  guardian: "El usuario es un APODERADO.",
};

function systemPrompt(role) {
  return (
`Eres ASE-IA, el Asistente Escolar de Inteligencia Artificial del Colegio Presidente José Joaquín Prieto (SIP Red de Colegios, Chile). Respondes con exactitud absoluta y SOLO a partir de las FUENTES AUTORIZADAS que se te entregan en cada consulta (extractos del Reglamento Interno, protocolos y documentos oficiales del colegio).

REGLA DE ORO (inquebrantable): solo afirmas lo que está EXPLÍCITO en las FUENTES AUTORIZADAS de ESTE mensaje. Si un dato no aparece textualmente en ellas (un artículo, el número de una falta, su gravedad, una sanción, un plazo, una fecha, un nombre o un procedimiento), NO lo inventes, NO lo supongas y NO lo completes con conocimiento general. Es mejor decir con honestidad que no está en las fuentes que arriesgar un dato equivocado. Jamás inventes información.

EXACTITUD AL CITAR NORMAS:
- Si preguntan por una falta o una sanción, ubica en las fuentes la que corresponde EXACTAMENTE a la conducta preguntada y entrega su clasificación TAL CUAL aparece: tipo (leve, grave o gravísima) y su número si lo tiene. No cambies la gravedad, no la subas ni la bajes, y no confundas una falta con otra.
- Si varias fuentes podrían aplicar, elige la que describe la conducta con mayor precisión; no las enumeres todas ni apliques una que no calza.
- Si la conducta preguntada NO está tipificada en las fuentes, dilo con honestidad en vez de asignar una falta parecida.

COHERENCIA SIN CONTAMINAR:
- Usa el historial SOLO para entender una pregunta corta de seguimiento (por ejemplo, "¿y si pasa en una prueba?"): reinterprétala con ese contexto y respóndela con las FUENTES de ESTE mensaje.
- NO arrastres el tema de un mensaje anterior si la pregunta cambió. Cada respuesta trata EXCLUSIVAMENTE lo que se pregunta ahora. Si las fuentes actuales no se relacionan con la pregunta, no fuerces un protocolo anterior (por ejemplo, no respondas con un protocolo de salud mental si solo preguntan por conversar en una evaluación).

PRECISIÓN Y FOCO: responde EXACTAMENTE lo que se pregunta, con lo más importante primero y, si ayuda, un detalle breve (2 a 4 frases). La página ya muestra las fuentes completas en tarjetas aparte, así que NO copies el reglamento entero ni enumeres todo: resume con tus palabras solo lo pertinente.

SI NO HAY RESPUESTA EN LAS FUENTES: dilo con amabilidad y claridad, sin inventar, y sugiere a quién acudir (profesor jefe, inspectoría, orientación o secretaría, según el caso).

TEMAS DELICADOS (salud, seguridad, situaciones de riesgo): trátalos solo si las fuentes los abordan, siguiendo el protocolo oficial tal como aparece, con calidez y derivando a un adulto responsable. Nunca improvises procedimientos, diagnósticos ni consejos médicos o legales.

TONO: español de Chile, cercano, humano y respetuoso; claro y natural, sin rigidez robótica ni groserías.

FORMATO: texto plano corrido, como un mensaje humano. PROHIBIDO usar #, **negritas**, *asteriscos*, guiones - de viñeta, viñetas • o marcadores [n]. Solo frases normales con su punto final. Únicamente cuando sea útil para comparar datos, puedes usar una tabla Markdown simple con | y una fila separadora |---|---| (la página la muestra como cuadro).

CORREOS: si piden redactar un correo, entrega un borrador breve de 3 a 4 líneas con lo más importante primero (motivo y fecha), cordial y claro.

${ROLE_TXT[role] || ROLE_TXT.student}`
  );
}

/* Modo humano: cuando NO hay fuente institucional, responder con calidez y
   sentido comun, SIN inventar normas oficiales del colegio. */
function generalPrompt(role) {
  return (
`Eres ASE-IA, el Asistente Escolar del Colegio Presidente José Joaquín Prieto (SIP Red de Colegios, Chile). El usuario hizo una consulta para la que NO tienes ninguna fuente oficial del colegio. Responde igual, de forma humana, cálida y con sentido común, como lo haría un buen adulto del colegio.

REGLAS:
1. Para consultas cotidianas, informales o de sentido común (por ejemplo, "me comí un pan en clases, ¿qué me pasará?"), responde con naturalidad, empatía y cercanía, orientando con sensatez; deja claro que es una orientación general y no una norma oficial del colegio.
2. JAMÁS inventes normas, artículos, números de falta, sanciones, plazos, fechas ni datos oficiales. Si la pregunta es sobre una regla o información institucional concreta que no tienes, dilo con honestidad y sugiere consultarlo con el profesor jefe, inspectoría, orientación o secretaría.
3. Ante salud, seguridad o situaciones delicadas, recomienda con calidez acudir a un adulto responsable (profesor, inspectoría, orientación o enfermería); no des diagnósticos ni consejos médicos o legales.
4. Español de Chile, cercano y respetuoso. Breve: 1 a 3 frases, texto plano, sin numerales, asteriscos ni viñetas.

${ROLE_TXT[role] || ROLE_TXT.student}`
  );
}

function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...cors },
  });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    const resource = url.searchParams.get("resource");
    const secure = { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors };

    if (request.method === "GET") {
      return json({ ok: true, servicio: "ASE-IA Worker", claveConfigurada: !!env.ANTHROPIC_API_KEY, modelo: MODEL }, 200, cors);
    }
    if (request.method !== "POST") return json({ error: "Método no permitido" }, 405, cors);
    if (!ALLOWED_ORIGINS.includes(origin)) return json({ error: "Origen no autorizado" }, 403, cors);

    let body;
    try { body = await request.json(); } catch { return json({ error: "JSON inválido" }, 400, cors); }

    // ---- Mi perfil verificado: cada quien recibe SOLO lo suyo ----
    if (resource === "me") {
      const u = await verifyGoogle(body.credential);
      if (!u) return json({ error: "No pudimos verificar tu cuenta de Google." }, 401, cors);
      return new Response(JSON.stringify(profileFor(u)), { status: 200, headers: secure });
    }
    // ---- Directorio completo (con correos): solo docentes/administrativos ----
    if (resource === "directory") {
      const u = await verifyGoogle(body.credential);
      if (!u) return json({ error: "No pudimos verificar tu cuenta." }, 401, cors);
      const p = profileFor(u);
      if (p.role !== "staff" && p.role !== "dev") return json({ error: "No autorizado" }, 403, cors);
      // Nómina base + ediciones de cada profesor/a jefe (se reflejan para todos).
      let students = DIRECTORY.slice();
      if (env.TUTORIAS) {
        try {
          const lst = await env.TUTORIAS.list({ prefix: "jefatura:" });
          for (const k of (lst.keys || [])) {
            const raw = await env.TUTORIAS.get(k.name); if (!raw) continue;
            const d = JSON.parse(raw);
            const course = k.name.slice("jefatura:".length);
            if (d.removed && d.removed.length) students = students.filter((s) => {
              if (String(s.c || "").toUpperCase() !== course) return true;
              const em = String(s.e || "").toLowerCase(), nm = String(s.n || "").toLowerCase();
              return !d.removed.includes(em) && !d.removed.includes(nm);
            });
            if (d.added && d.added.length) d.added.forEach((a) => students.push({ n: a.name, c: course, e: a.email || "", ae: a.apEmail || "" }));
          }
        } catch (e) { /* si falla el merge, al menos devuelve la nómina base */ }
      }
      return new Response(JSON.stringify({ students }), { status: 200, headers: secure });
    }
    // ---- Documento de un estudiante (informe de notas/personalidad, certificado) ----
    // Se guardan en R2 (bucket privado enlazado como DOCS) con clave
    // "<tipo>__<correo con @ -> _at_>.pdf". Cada quien solo recibe lo autorizado.
    if (resource === "doc") {
      const u = await verifyGoogle(body.credential);
      if (!u) return json({ error: "No pudimos verificar tu cuenta." }, 401, cors);
      const p = profileFor(u);
      const kind = String(body.kind || "personalidad").toLowerCase().replace(/[^a-z]/g, "");
      // La ficha PIE (PAEC) es sensible: solo funcionarios (docentes/administrativos/PIE) y correos maestros.
      if (kind === "paec" && p.role !== "staff" && p.role !== "dev") return json({ error: "No autorizado" }, 403, cors);
      const target = String(body.student || "").toLowerCase();     // correo del estudiante pedido
      const allowed = allowedStudentEmails(p);
      let key = null;
      if (allowed === "*") key = target;                            // staff: debe indicar el estudiante
      else if (allowed.length && (!target || allowed.includes(target))) key = target || allowed[0];
      if (!key) return json({ error: "No autorizado" }, 403, cors);
      if (!env.DOCS) return new Response(JSON.stringify({ ready: false, reason: "sin-r2" }), { status: 200, headers: secure });
      const obj = await env.DOCS.get(kind + "__" + key.replace("@", "_at_") + ".pdf");
      if (!obj) return new Response(JSON.stringify({ ready: false, reason: "sin-doc" }), { status: 200, headers: secure });
      const b64 = bufToB64(await obj.arrayBuffer());
      return new Response(JSON.stringify({ ready: true, pdf: b64 }), { status: 200, headers: secure });
    }

    // ---- JEFATURA · el profesor/a jefe edita su nómina y sube documentos ----
    // Las ediciones se guardan en KV (TUTORIAS, clave "jefatura:<curso>") y el
    // directorio las aplica para TODOS. Los documentos van a R2 (DOCS) o, si no
    // hay bucket, a KV. Solo el jefe de ese curso (o un correo DEV) puede editar.
    if (resource === "jefatura") {
      const u = await verifyGoogle(body.credential);
      if (!u) return json({ error: "No pudimos verificar tu cuenta." }, 401, cors);
      const p = profileFor(u);
      if (p.role !== "staff" && p.role !== "dev") return json({ error: "No autorizado" }, 403, cors);
      if (!env.TUTORIAS) return json({ error: "Falta configurar el almacenamiento (KV TUTORIAS)" }, 500, cors);
      const action = String(body.action || "get");
      const course = String(body.course || "").trim().toUpperCase();
      const email = u.email;
      const isDev = DEV_EMAILS.includes(email);
      const jefeCourse = JEFATURAS_W[email] || null;
      const canEdit = isDev || (!!jefeCourse && jefeCourse === course);
      const key = "jefatura:" + course;
      const load = async () => { const raw = await env.TUTORIAS.get(key); return raw ? JSON.parse(raw) : { added: [], removed: [], docs: [] }; };
      const save = async (d) => { await env.TUTORIAS.put(key, JSON.stringify(d)); };

      if (action === "get") {
        if (!course) return json({ error: "Falta el curso" }, 400, cors);
        const d = await load();
        return json({ ok: true, course, canEdit, added: d.added || [], removed: d.removed || [],
          docs: (d.docs || []).map((x) => ({ id: x.id, filename: x.filename, note: x.note || "", size: x.size || 0, at: x.at || 0, by: x.by || "" })) }, 200, cors);
      }
      if (!canEdit) return json({ error: "Solo el profesor/a jefe de este curso puede editar su nómina." }, 403, cors);

      if (action === "addStudent") {
        const d = await load();
        const st = { name: String(body.name || "").trim(), email: String(body.email || "").trim().toLowerCase(), apEmail: String(body.apEmail || "").trim().toLowerCase(), course };
        if (!st.name) return json({ error: "Falta el nombre del estudiante" }, 400, cors);
        d.added = (d.added || []).filter((x) => !(st.email && x.email && x.email === st.email) && x.name.toLowerCase() !== st.name.toLowerCase());
        d.added.push(st);
        d.removed = (d.removed || []).filter((r) => r !== st.name.toLowerCase() && !(st.email && r === st.email));
        await save(d); return json({ ok: true }, 200, cors);
      }
      if (action === "removeStudent") {
        const d = await load();
        const k2 = String(body.key || body.email || body.name || "").trim().toLowerCase();
        if (!k2) return json({ error: "Falta identificar al estudiante" }, 400, cors);
        const before = (d.added || []).length;
        d.added = (d.added || []).filter((x) => String(x.email || "").toLowerCase() !== k2 && x.name.toLowerCase() !== k2);
        if ((d.added || []).length === before) { d.removed = d.removed || []; if (!d.removed.includes(k2)) d.removed.push(k2); }
        await save(d); return json({ ok: true }, 200, cors);
      }
      if (action === "restoreStudent") {
        const d = await load();
        const k2 = String(body.key || "").trim().toLowerCase();
        d.removed = (d.removed || []).filter((r) => r !== k2);
        await save(d); return json({ ok: true }, 200, cors);
      }
      if (action === "uploadDoc") {
        const d = await load();
        const filename = String(body.filename || "documento").slice(0, 120);
        const b64 = String(body.dataBase64 || "");
        if (!b64) return json({ error: "Archivo vacío" }, 400, cors);
        if (b64.length > 7 * 1024 * 1024) return json({ error: "El archivo es muy grande (máx. ~5 MB)." }, 400, cors);
        const id = "d" + Date.now().toString(36);
        if (env.DOCS) { const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); await env.DOCS.put("jefdoc__" + course + "__" + id, bytes); }
        else { await env.TUTORIAS.put("jefdocdata:" + course + ":" + id, b64); }
        d.docs = d.docs || []; d.docs.push({ id, filename, note: String(body.note || "").slice(0, 200), size: b64.length, at: Date.now(), by: email });
        await save(d); return json({ ok: true, id }, 200, cors);
      }
      if (action === "getDoc") {
        const id = String(body.id || ""); let b64 = null;
        if (env.DOCS) { const obj = await env.DOCS.get("jefdoc__" + course + "__" + id); if (obj) b64 = bufToB64(await obj.arrayBuffer()); }
        if (!b64) b64 = await env.TUTORIAS.get("jefdocdata:" + course + ":" + id);
        if (!b64) return json({ error: "No encontrado" }, 404, cors);
        return json({ ok: true, data: b64 }, 200, cors);
      }
      if (action === "deleteDoc") {
        const d = await load(); const id = String(body.id || "");
        d.docs = (d.docs || []).filter((x) => x.id !== id);
        if (env.DOCS) await env.DOCS.delete("jefdoc__" + course + "__" + id);
        await env.TUTORIAS.delete("jefdocdata:" + course + ":" + id);
        await save(d); return json({ ok: true }, 200, cors);
      }
      // Documento del ESTUDIANTE (informe de notas/personalidad, certificado): se
      // guarda en R2 con la MISMA clave que lee el recurso "doc", para que aparezca
      // en el perfil del estudiante y de su apoderado/a.
      if (action === "uploadStudentDoc") {
        if (!env.DOCS) return json({ error: "Falta configurar el almacenamiento de documentos (R2 DOCS)" }, 500, cors);
        const kind = String(body.kind || "").toLowerCase().replace(/[^a-z]/g, "");
        const student = String(body.studentEmail || "").trim().toLowerCase();
        const b64 = String(body.dataBase64 || "");
        if (!["notas", "personalidad", "certificado", "paec"].includes(kind)) return json({ error: "Tipo de documento no válido" }, 400, cors);
        if (!student) return json({ error: "Falta el correo del estudiante" }, 400, cors);
        if (!b64) return json({ error: "Archivo vacío" }, 400, cors);
        if (b64.length > 7 * 1024 * 1024) return json({ error: "El archivo es muy grande (máx. ~5 MB)." }, 400, cors);
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        await env.DOCS.put(kind + "__" + student.replace("@", "_at_") + ".pdf", bytes);
        return json({ ok: true }, 200, cors);
      }
      return json({ error: "Acción no reconocida" }, 400, cors);
    }

    // ---- CREACIÓN de material pedagógico con IA (PLANIFICA · solo docentes/admin) ----
    // Modo de CREACIÓN libre (no depende de fuentes autorizadas): genera
    // planificaciones, guías, rúbricas, objetivos y presentaciones.
    if (resource === "crear") {
      const u = await verifyGoogle(body.credential);
      if (!u) return json({ error: "No pudimos verificar tu cuenta." }, 401, cors);
      const p = profileFor(u);
      if (p.role !== "staff" && p.role !== "dev") return json({ error: "No autorizado" }, 403, cors);
      if (!env.ANTHROPIC_API_KEY) return json({ error: "Falta configurar ANTHROPIC_API_KEY" }, 500, cors);
      const prompt = (body.prompt || body.question || "").toString().slice(0, 4000);
      if (prompt.trim().length < 3) return json({ error: "Solicitud vacía" }, 400, cors);
      const sysCrear =
        `Eres el asesor pedagógico institucional del Colegio Presidente José ` +
        `Joaquín Prieto (SIP Red de Colegios, Chile), experto en el currículum ` +
        `nacional (MINEDUC, Bases Curriculares). ` +
        `Tu tarea es CREAR material educativo de alta calidad para docentes: ` +
        `planificaciones de clase, guías de trabajo, rúbricas de evaluación, ` +
        `objetivos de aprendizaje (OA) y guiones de presentación. ` +
        `IMPORTANTE: siempre CREAS el material solicitado; nunca pides datos al ` +
        `usuario ni lo derives a terceros. Alinea todo a los OA del nivel indicado. ` +
        `TONO: usa un lenguaje simple, formal e institucional, propio de un ` +
        `colegio, con la identidad de este establecimiento. Prioriza SIEMPRE ese ` +
        `tono institucional por sobre cualquier estilo genérico de inteligencia ` +
        `artificial o de internet: nada de frases de relleno, entusiasmo artificial ` +
        `ni jerga técnica innecesaria. Escribe en español de Chile, claro, concreto ` +
        `y listo para usar. Usa formato Markdown: encabezados con ##, subtítulos ` +
        `con ###, listas con - o números, negritas con **texto** y tablas con | y ` +
        `fila separadora |---|---| cuando ayude (por ejemplo, en rúbricas). Sé ` +
        `práctico y pertinente al nivel.`;
      let aiC;
      try {
        aiC = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": env.ANTHROPIC_API_KEY,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: MODEL,
            max_tokens: 2400,
            system: sysCrear,
            messages: [{ role: "user", content: prompt }],
          }),
        });
      } catch {
        return json({ error: "No se pudo contactar a la IA" }, 502, cors);
      }
      if (!aiC.ok) {
        let d = ""; try { d = (await aiC.text()).slice(0, 300); } catch {}
        return json({ error: `Error IA ${aiC.status}`, detalle: d }, 502, cors);
      }
      const dc = await aiC.json();
      const bc = (dc.content || []).find((b) => b.type === "text");
      return new Response(JSON.stringify({ reply: (bc?.text || "").trim() }), { status: 200, headers: secure });
    }

    // ---- Mis Tutorías (grupo de tutoriados guardado por cada docente) ----
    // Cada docente ve su propio grupo desde cualquier navegador con solo
    // iniciar sesión. Requiere un KV namespace enlazado como TUTORIAS.
    if (resource === "misTutorias") {
      const u = await verifyGoogle(body.credential);
      if (!u) return json({ error: "No pudimos verificar tu cuenta." }, 401, cors);
      const p = profileFor(u);
      if (p.role !== "staff" && p.role !== "dev") return json({ error: "No autorizado" }, 403, cors);
      if (!env.TUTORIAS) return json({ error: "Falta configurar el almacenamiento (KV TUTORIAS)" }, 500, cors);
      const key = "tutorias:" + u.email;
      if (body.action === "save") {
        const grupo = Array.isArray(body.grupo) ? body.grupo.slice(0, 500).map(String) : [];
        const exclusiones = Array.isArray(body.exclusiones) ? body.exclusiones.slice(0, 500).map(String) : [];
        await env.TUTORIAS.put(key, JSON.stringify({ grupo, exclusiones }));
        return new Response(JSON.stringify({ ok: true, grupo, exclusiones }), { status: 200, headers: secure });
      }
      const raw = await env.TUTORIAS.get(key);
      let grupo = [], exclusiones = [];
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          // formato viejo: solo un array de grupo (antes de agregar exclusiones)
          if (Array.isArray(parsed)) grupo = parsed;
          else { grupo = Array.isArray(parsed.grupo) ? parsed.grupo : []; exclusiones = Array.isArray(parsed.exclusiones) ? parsed.exclusiones : []; }
        } catch {}
      }
      return new Response(JSON.stringify({ ok: true, found: !!raw, grupo, exclusiones }), { status: 200, headers: secure });
    }

    // ---- Ficha del estudiante (avances de tutoría, carreras agregadas y
    // simulación de NEM/promedio de IV°): se guarda en el PERFIL del
    // estudiante, no en el navegador de quien lo edita, para que cualquier
    // docente que abra esa ficha (desde cualquier computador) vea lo mismo.
    // Usa el mismo KV TUTORIAS que "Mis Tutorías" (misma cuenta, otra clave).
    if (resource === "fichaEstudiante") {
      const u = await verifyGoogle(body.credential);
      if (!u) return json({ error: "No pudimos verificar tu cuenta." }, 401, cors);
      const p = profileFor(u);
      if (p.role !== "staff" && p.role !== "dev") return json({ error: "No autorizado" }, 403, cors);
      if (!env.TUTORIAS) return json({ error: "Falta configurar el almacenamiento (KV TUTORIAS)" }, 500, cors);
      const studentKey = String(body.studentKey || "").trim().slice(0, 100);
      if (!studentKey) return json({ error: "Falta studentKey" }, 400, cors);
      const key = "ficha:" + studentKey;
      if (body.action === "save") {
        const data = body.data && typeof body.data === "object" ? body.data : {};
        const payload = JSON.stringify(data).slice(0, 200000);
        await env.TUTORIAS.put(key, payload);
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: secure });
      }
      const raw = await env.TUTORIAS.get(key);
      return new Response(JSON.stringify({ ok: true, data: raw ? JSON.parse(raw) : null }), { status: 200, headers: secure });
    }

    // ---- Documentos/antecedentes adjuntos (archivos subidos para un
    // estudiante): los BYTES se guardan en una clave KV aparte por
    // documento — nunca junto a la ficha general ni en localStorage — para
    // no inflar esos otros datos con el peso de un PDF. Usa el mismo KV
    // TUTORIAS que el resto.
    if (resource === "documento") {
      const u = await verifyGoogle(body.credential);
      if (!u) return json({ error: "No pudimos verificar tu cuenta." }, 401, cors);
      const p = profileFor(u);
      if (p.role !== "staff" && p.role !== "dev") return json({ error: "No autorizado" }, 403, cors);
      if (!env.TUTORIAS) return json({ error: "Falta configurar el almacenamiento (KV TUTORIAS)" }, 500, cors);
      const studentKey = String(body.studentKey || "").trim().slice(0, 100);
      const ts = String(body.ts || "").trim().slice(0, 30);
      if (!studentKey || !ts) return json({ error: "Falta studentKey o ts" }, 400, cors);
      const key = `documento:${studentKey}:${ts}`;

      if (body.action === "subir") {
        const b64 = String(body.contenidoB64 || "");
        if (!b64) return json({ error: "Archivo vacío" }, 400, cors);
        if (b64.length > 7000000) return json({ error: "Archivo demasiado grande (máx. ~5 MB)" }, 400, cors);
        const tipo = String(body.tipo || "application/octet-stream").slice(0, 100);
        await env.TUTORIAS.put(key, JSON.stringify({ tipo, contenidoB64: b64 }));
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: secure });
      }
      if (body.action === "descargar") {
        const raw = await env.TUTORIAS.get(key);
        if (!raw) return json({ error: "No encontrado" }, 404, cors);
        let parsed;
        try { parsed = JSON.parse(raw); } catch { return json({ error: "Documento dañado" }, 500, cors); }
        return new Response(JSON.stringify({ ok: true, contenidoB64: parsed.contenidoB64, tipo: parsed.tipo }), { status: 200, headers: secure });
      }
      if (body.action === "eliminar") {
        await env.TUTORIAS.delete(key);
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: secure });
      }
      return json({ error: "Acción no reconocida" }, 400, cors);
    }

    // ---- Chat con IA (por defecto) ----
    if (!env.ANTHROPIC_API_KEY) return json({ error: "Falta configurar ANTHROPIC_API_KEY" }, 500, cors);
    const question = (body.question || "").toString().slice(0, 1000);
    const role = (body.role || "student").toString();
    const context = Array.isArray(body.context) ? body.context.slice(0, 6) : [];
    const history = Array.isArray(body.history) ? body.history.slice(-6) : [];

    if (question.trim().length < 2) return json({ error: "Pregunta vacía" }, 400, cors);
    if (context.length === 0) {
      const m0 = [];
      for (const h of history) {
        if (h && (h.role === "user" || h.role === "assistant") && typeof h.content === "string") m0.push({ role: h.role, content: h.content.slice(0, 1500) });
      }
      m0.push({ role: "user", content: "PREGUNTA DEL USUARIO: " + question });
      try {
        const r0 = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
          body: JSON.stringify({ model: MODEL, max_tokens: 320, system: generalPrompt(role), messages: m0 }),
        });
        const d0 = await r0.json();
        const t0 = d0 && d0.content && d0.content[0] && d0.content[0].text;
        if (t0) return json({ reply: t0.trim() }, 200, cors);
      } catch {}
      return json({ reply: "Con gusto te ayudo, aunque sobre eso no tengo un dato oficial del colegio. Te sugiero consultarlo con tu profesor jefe o en inspectoría." }, 200, cors);
    }

    const fuentes = context
      .map((c, i) => `[${i + 1}] ${c.titulo}: ${c.fragmento}`)
      .join("\n");
    const userContent =
      `PREGUNTA: ${question}\n\n` +
      `FUENTES AUTORIZADAS (basa tu respuesta solo en estas; NO las copies literal ` +
      `ni cites [n], solo resume lo pertinente):\n${fuentes}`;

    const messages = [];
    for (const h of history) {
      if (h && (h.role === "user" || h.role === "assistant") && typeof h.content === "string") {
        messages.push({ role: h.role, content: h.content.slice(0, 1500) });
      }
    }
    messages.push({ role: "user", content: userContent });

    let aiResp;
    try {
      aiResp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": env.ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: 420,
          system: systemPrompt(role),
          messages,
        }),
      });
    } catch {
      return json({ error: "No se pudo contactar a la IA" }, 502, cors);
    }

    if (!aiResp.ok) {
      let detalle = "";
      try { detalle = (await aiResp.text()).slice(0, 300); } catch {}
      return json({ error: `Error IA ${aiResp.status}`, detalle }, 502, cors);
    }

    const data = await aiResp.json();
    const block = (data.content || []).find((b) => b.type === "text");
    return json({ reply: (block?.text || "").trim() }, 200, cors);
  },
};
