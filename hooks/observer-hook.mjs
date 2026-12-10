import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { archivoEstado, dirCorrida, dirDatos, escribirJson, leerJson, raizProyecto } from '../lib/rutas.mjs';
import { fase as defFase } from '../lib/fases.mjs';
import { extraer, validar, evaluar, minimo } from '../lib/contrato.mjs';
import { autoAprobable } from '../lib/permisos.mjs';
import { bloqueContrato, instrucciones, recordatorioRonda } from '../lib/instrucciones.mjs';
import { evidenciaCriterios, prepararCarpetas } from '../lib/verificar.mjs';
import { diffRepos, nombreRepo, sumarRepos } from '../lib/repos.mjs';
import { consolidar, leerRegistro } from '../lib/pruebas-manuales.mjs';
import { consumoDe } from '../lib/consumo.mjs';
import { leerControl, marcarEntregadas, pendientes, instruccionesConEstado } from '../lib/control.mjs';
import {
  RE_MARCADOR, activa, aprobar, faltaModelo, cargarActual, cerrarFase, cerrarSinEscritura, comentarioDe, esAfirmativo, esNegativo, faseRetomable, generalDe, guardar,
  iniciarFase, marcador, nombreTraza, permisoComando, permisoEdicion, puedeIniciar, rechazarPlan, retomarFase, rutaTraza, sesionesDe, siguiente, sumarSesion,
} from '../lib/estado.mjs';
import { leerSesion, normalizar, publicar, registrarCorrida } from '../lib/eventos.mjs';
import { conversacion, conversacionMarkdown, desdeConversacion } from '../lib/conversacion.mjs';

const EVENTO_VSCODE = {
  preToolUse: 'PreToolUse', postToolUse: 'PostToolUse', subagentStart: 'SubagentStart', subagentStop: 'SubagentStop',
};
const RE_EDICION = /^(copilot_|vscode_)?(edit|create|write|str_replace_editor|str_replace_based_edit_tool|str_replace|apply_patch|editfiles|createfile|create_file|write_file|replace_string_in_file|multi_replace_string_in_file|insert_edit_into_file|edit_notebook_file|multiedit|notebookedit|createdirectory|create_directory|delete_file)$/i;
const PDD_BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'pdd.mjs');
const RE_SHELL = /^(bash|powershell|pwsh|shell|sh|cmd|terminal|execute|run_command|run_in_terminal|runinterminal|write_bash|write_powershell|copilot_runinterminal)$/i;
const RE_PREGUNTA = /^(ask_user|askuser|ask_questions|askquestions|vscode_askquestions|askuserquestion)$/i;
const RE_DELEGAR = /^(task|runsubagent|run_subagent|runSubagent|agent)$/i;
// Matcher de Copilot: solo las herramientas que el pipeline gobierna (cada hook cuesta arrancar PowerShell).
const fuente = (r) => r.source.replace(/^\^/, '').replace(/\$/, '');
export const MATCHER_GOBERNADAS = `(?:${[RE_EDICION, RE_SHELL, RE_PREGUNTA, RE_DELEGAR].map(fuente).join('|')})`;
// postToolUse sin shell: cada hook cuesta ~2 s en Windows (arranque de PowerShell) y el éxito de un comando solo alimenta
// la línea de tiempo; los fallos llegan por postToolUseFailure y los avisos en la siguiente delegación, edición o pregunta.
export const MATCHER_POST = `(?:${[RE_EDICION, RE_PREGUNTA, RE_DELEGAR].map(fuente).join('|')})`;
const VENTANA_SIN_SESION = 2 * 60 * 60 * 1000;

function leerStdin() {
  try {
    if (process.stdin.isTTY) return '';
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function json(texto) {
  if (typeof texto !== 'string') return texto ?? {};
  try {
    return JSON.parse(texto);
  } catch {
    return texto;
  }
}

function rutasDe(args) {
  const rutas = new Set();
  const visitar = (v, k) => {
    if (typeof v === 'string') {
      if (/^(path|filepath|file_path|target_file|uri|dirpath)$/i.test(k ?? '')) rutas.add(v.replace(/^file:\/\/\/?/, ''));
      for (const m of v.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)) rutas.add(m[1].trim());
      for (const m of v.matchAll(/^\*\*\* Move to: (.+)$/gm)) rutas.add(m[1].trim());
    } else if (Array.isArray(v)) v.forEach((x) => visitar(x, k));
    else if (v && typeof v === 'object') Object.entries(v).forEach(([kk, vv]) => visitar(vv, kk));
  };
  visitar(args);
  return [...rutas];
}

const textoPrompt = (args) => (args && typeof args === 'object' ? [args.prompt, args.query, args.task, args.description].find((x) => typeof x === 'string' && RE_MARCADOR.test(x)) : null);
const agenteDe = (args) => args?.agent_type ?? args?.agentName ?? args?.agent ?? args?.subagent_type ?? args?.subagentType ?? null;
const normAg = (n) => String(n ?? '').toLowerCase().replace(/^(claude|github|usuario):/, '');

function salidaVsCode(evento, campos) {
  const nombre = EVENTO_VSCODE[evento];
  return nombre ? { ...campos, hookSpecificOutput: { hookEventName: nombre, ...campos } } : campos;
}

function negar(evento, motivo) {
  const razon = `[pipeline-de-desarrollo] ${motivo}`;
  return salidaVsCode(evento, { permissionDecision: 'deny', permissionDecisionReason: razon });
}

// En Copilot CLI los eventos dentro de un subagente traen sessionId = id del subagente y parentAgentId = quien lo lanzó.
function gobierna(estado, ctx) {
  if (!activa(estado)) return false;
  if (estado.sessionId) {
    const conocidas = new Set([...sesionesDe(estado), ...(estado.subagentes ?? [])]);
    return [ctx.sesion, ctx.padre].some((id) => id && conocidas.has(id));
  }
  return Date.now() - Date.parse(estado.creada) < VENTANA_SIN_SESION;
}

function ajena(estado, ctx) {
  return Boolean(estado.sessionId && ctx.sesion && !gobierna(estado, ctx));
}

// Traza legible de la fase: el siguiente agente (y el usuario) la leen en vez de depender de lo que resuma el orquestador.
export function textoTraza(estado, faseId, contrato, respuesta) {
  const f = estado.fases[faseId];
  const d = defFase(faseId);
  const ultimo = f.historial.at(-1) ?? {};
  const lista = (titulo, xs) => (Array.isArray(xs) && xs.length ? `\n## ${titulo}\n${xs.map((x) => `- ${typeof x === 'string' ? x : JSON.stringify(x)}`).join('\n')}\n` : '');
  return [
    `# ${faseId} · ${d.nombre}`,
    '',
    `| | |`,
    `|---|---|`,
    `| Corrida | ${estado.runId} |`,
    `| Requerimiento | ${String(estado.requerimiento ?? '').replace(/\|/g, '/')} |`,
    estado.item?.id ? `| Work item | ${estado.item.tipo ?? ''} ${estado.item.id} |` : null,
    `| Agente | ${f.agenteReal ?? f.agente} |`,
    `| Intento · ronda | ${f.intentos} · ${f.rondas ?? 1} |`,
    `| Inicio – fin | ${ultimo.inicio ?? f.inicio ?? ''} – ${ultimo.fin ?? f.fin ?? ''} |`,
    `| Resultado | ${ultimo.resultado ?? f.estado}${ultimo.motivo ? ` · ${String(ultimo.motivo).replace(/\|/g, '/')}` : ''} |`,
    '',
    contrato?.summary ? `## Resumen\n${contrato.summary}\n` : null,
    seccionVerificacion(f, contrato) || null,
    lista('Pendientes', contrato?.pending),
    `## Respuesta completa del agente\n\n${String(respuesta ?? '').trim() || '(sin respuesta)'}\n`,
    f.historial.length > 1 ? `## Historial\n${f.historial.map((h) => `- intento ${h.intento} · ronda ${h.ronda ?? 1}: ${h.resultado}${h.motivo ? ` (${h.motivo})` : ''} · ${h.fin ?? ''}`).join('\n')}\n` : null,
    conversacionDeFase(estado, faseId) || null,
  ].filter((x) => x !== null).join('\n');
}

const celda = (x) => String(x ?? '').replace(/\|/g, '/').replace(/\r?\n/g, ' ');

// Lo que ejecutó el pipeline (no el agente) y la matriz criterio → prueba → resultado.
function seccionVerificacion(f, contrato) {
  const v = f.verificacion;
  const d = contrato?.data ?? {};
  const partes = [];
  if (v) {
    partes.push('## Verificación del pipeline (manda sobre lo que diga el agente)', '');
    partes.push(`- Comando: \`${v.comando}\` → código ${v.codigo}${v.fecha ? ` · ${v.fecha}` : ''}`);
    if (d.pruebas) partes.push(`- Pruebas: ${d.pruebas.total} ejecutadas, ${d.pruebas.fallidas} fallidas${d.pruebas.omitidas ? `, ${d.pruebas.omitidas} omitidas` : ''}`);
    if (d.cobertura != null) partes.push(`- Cobertura: ${d.cobertura}%${d.alcanceCobertura ? ` (${d.alcanceCobertura})` : ''}`);
    if (d.compila !== undefined) partes.push(`- Compila: ${d.compila ? 'sí' : 'no'}`);
    partes.push('');
  }
  const ca = Array.isArray(d.criteriosAceptacion) && d.criteriosAceptacion.some((c) => c?.estado) ? d.criteriosAceptacion : [];
  if (ca.length) {
    partes.push('## Criterios de aceptación con evidencia', '', '| Criterio | Estado | Pruebas | Cómo |', '|---|---|---|---|');
    for (const c of ca) partes.push(`| ${celda(`${c.id} ${c.titulo ?? ''}`)} | ${celda(c.estado)} | ${celda((c.pruebas ?? []).map((p) => `${p.ref} (${p.estado})`).join(', ') || '—')} | ${celda(c.como)} |`);
    partes.push('');
  }
  return partes.join('\n');
}

// Preguntas al usuario y sus respuestas durante la fase; si el registro no se puede leer, la traza sale sin esta sección.
function conversacionDeFase(estado, faseId) {
  try {
    if (!estado.sessionId) return '';
    const desde = desdeConversacion(estado);
    const { items } = conversacion(estado, sesionesDe(estado).flatMap((s) => leerSesion(s, desde)).sort((a, b) => String(a.t).localeCompare(String(b.t))));
    return conversacionMarkdown(items.filter((x) => x.fase === faseId && !x.entreFases));
  } catch {
    return '';
  }
}

function guardarContrato(estado, faseId, contrato, respuesta) {
  const dir = dirCorrida(estado.proyecto, estado.runId);
  const f = estado.fases[faseId];
  const sufijo = (f.rondas ?? 1) > 1 ? `.ronda${f.rondas}` : '';
  escribirJson(path.join(dir, `${faseId}.json`), contrato);
  fs.writeFileSync(path.join(dir, `${faseId}.respuesta.md`), String(respuesta ?? ''));
  fs.writeFileSync(path.join(dir, `${faseId}.intento${f.intentos}${sufijo}.respuesta.md`), String(respuesta ?? ''));
  fs.writeFileSync(path.join(dir, nombreTraza(faseId)), textoTraza(estado, faseId, contrato, respuesta));
  f.traza = rutaTraza(estado, faseId);
}

function cerrar(estado, faseId, respuesta, contrato) {
  const f = estado.fases[faseId];
  // El agente ejecutó las pruebas él mismo: se cruza su mapeo de criterios con los reportes JUnit que dejó.
  if (faseId === 'F6' && !f?.sinShell && contrato?.data && typeof contrato.data === 'object') {
    try {
      Object.assign(contrato.data, evidenciaCriterios({ ...estado, contratos: { ...estado.contratos, F6: contrato } }, (Date.parse(f.inicio) || Date.now()) - 2000));
    } catch { /* sin reportes legibles: queda el mapeo del agente */ }
  }
  if (faseId === 'F9' && contrato?.data && typeof contrato.data === 'object') {
    try { consolidar(estado.proyecto, estado.runId, contrato); } catch { /* sin registro: quedan los casos del agente */ }
  }
  const ev = evaluar(faseId, contrato, generalDe(estado), { verificaPipeline: verificaPipeline(estado, faseId) });
  const sig = cerrarFase(estado, faseId, contrato, ev);
  guardarContrato(estado, faseId, contrato, respuesta);
  const texto = `${sig}\nTraza completa de ${faseId}: ${estado.fases[faseId].traza}`;
  guardar(estado);
  registrarCorrida({ runId: estado.runId, proyecto: estado.proyecto, estado: estado.estado, actualizada: estado.actualizada });
  return { ev, texto };
}

// El agente dice que no pudo escribir porque no recibió herramientas de edición (p. ej. tools Write/Edit con un modelo GPT).
const RE_SIN_ESCRITURA = new RegExp([
  String.raw`(no\s+(dispon|teng|tien|cuent|recib)\w*|sin|carezco|faltan?)\s+(de\s+|con\s+)?(las\s+)?(herramientas?|tools?|permisos?)\s+(de\s+|para\s+)?(escritura|edici[oó]n|editar|escribir|write|edit|` + '`?create)',
  String.raw`(herramientas?|tools?)[^.\n]{0,60}(solo lectura|read[- ]only)`,
  String.raw`(don'?t|do not|cannot|can'?t)\s+have\s+(any\s+)?(write|edit|file[- ]editing)\s+(tools|access)`,
].join('|'), 'i');

function cerrarPorEntorno(estado, faseId, respuesta) {
  const f = estado.fases[faseId];
  if (!['F5', 'F6'].includes(faseId) || (f?.ediciones ?? 0) > 0 || !RE_SIN_ESCRITURA.test(String(respuesta ?? ''))) return null;
  const motivo = `${f.agenteReal || f.agente} no recibió herramientas para editar archivos en esta sesión`;
  const sig = cerrarSinEscritura(estado, faseId, motivo);
  guardarContrato(estado, faseId, minimo(faseId, respuesta), respuesta);
  guardar(estado);
  registrarCorrida({ runId: estado.runId, proyecto: estado.proyecto, estado: estado.estado, actualizada: estado.actualizada });
  return { motivo, texto: `${sig}\nTraza completa de ${faseId}: ${f.traza}` };
}

// Copilot CLI pasa a segundo plano un subagente "sync" que tarda; la herramienta devuelve un aviso, no el resultado.
const RE_SEGUNDO_PLANO = /moved to background|running in the background|agent is (still )?(actively )?working/i;
const esSegundoPlano = (texto) => RE_SEGUNDO_PLANO.test(texto) && !/```pipeline-de-desarrollo/.test(texto);

// Las pruebas manuales se validan contra lo que de verdad registraron las herramientas del MCP pdd-pruebas.
const verificaPipeline = (estado, faseId) => Boolean(estado.fases[faseId]?.sinShell || estado.fases[faseId]?.verificaPipeline);

function opcionesValidar(estado, faseId) {
  const o = { verificaPipeline: verificaPipeline(estado, faseId) };
  if (faseId === 'F9') o.registro = leerRegistro(estado.proyecto, estado.runId);
  return o;
}

function contratoFinal(faseId, respuesta, opciones) {
  const { contrato, error } = extraer(respuesta);
  const faltan = error ? [error] : validar(faseId, contrato, opciones);
  return { contrato: faltan.length ? minimo(faseId, respuesta) : contrato, faltan, status: contrato?.status };
}

function topeCreditos(estado) {
  if (!(estado.creditosMaximos > 0)) return null;
  try {
    const c = consumoDe(estado);
    if (c && c.total.creditos >= estado.creditosMaximos) return `la corrida ya consumió ${c.total.creditos} créditos IA (tope configurado: creditos-maximos ${estado.creditosMaximos})`;
  } catch { /* sin registro de consumo: no se aplica el tope */ }
  return null;
}

function guardarConsumo(estado) {
  try {
    const c = consumoDe(estado);
    if (c) escribirJson(path.join(dirCorrida(estado.proyecto, estado.runId), 'consumo.json'), c);
  } catch { /* opcional */ }
}

// ---- Pausa heredada (corridas pausadas antes del reajuste): retener al agente hasta que se reanude ----

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
// Copilot CLI (eventos camelCase) espera el hook hasta su timeoutSec; en otros clientes no se sabe, así que se espera poco.
const limiteEspera = (p) => Number(process.env.PDD_ESPERA_MS) || (p.toolName !== undefined ? 25 * 60000 : 20000);
const SONDEO = () => Number(process.env.PDD_SONDEO_MS) || 1000;

function corridaDe(p, ctx) {
  const prompt = textoPrompt(json(p.toolArgs ?? p.tool_input));
  if (prompt) {
    const [, runId, faseId] = prompt.match(RE_MARCADOR);
    return { estado: leerJson(archivoEstado(ctx.proyecto, runId)), faseId };
  }
  return gobierna(ctx.estado, ctx) ? { estado: ctx.estado, faseId: null } : { estado: null };
}

async function retener(p, ctx) {
  let { estado, faseId } = corridaDe(p, ctx);
  if (!estado || !activa(estado)) return null;
  const pausa = () => leerControl(estado).pausa;
  if (!pausa()) return null;
  const motivoEspera = 'pausa';
  const t0 = Date.now();
  const limite = limiteEspera(p);
  try {
    await publicar(normalizar('retenido', p, { ...ctx.extra, corrida: estado.runId, fase: faseId ?? estado.faseActiva, motivo: motivoEspera, ...(estado.sessionId ? { raiz: estado.sessionId } : {}) }));
  } catch { /* opcional */ }
  while (Date.now() - t0 < limite) {
    await dormir(SONDEO());
    estado = leerJson(archivoEstado(estado.proyecto, estado.runId)) ?? estado;
    if (!activa(estado) || !pausa()) break;
  }
  ctx.estado = cargarActual(ctx.proyecto);
  Object.assign(ctx.extra, { corrida: estado.runId, fase: faseId ?? estado.faseActiva, esperaMs: Date.now() - t0 });
  if (!pausa()) return null;
  const motivo = `la corrida está en pausa${pausa().nota ? ` (${pausa().nota})` : ''}. Termina tu turno ahora sin hacer nada más y dile al usuario que te escriba "continúa" cuando quiera seguir`;
  ctx.extra.decision = 'deny';
  ctx.extra.motivo = motivo;
  return negar('preToolUse', motivo);
}

// ---- Instrucciones del usuario: llegan al agente que esté trabajando en su siguiente paso ----

function destinatario(p, ctx, estado) {
  return p.agentType ?? p.agentName ?? p.agent_type ?? (ctx.padre ? estado.agenteActivo : 'orquestador') ?? 'orquestador';
}

function agregarContexto(evento, salida, texto) {
  if (!texto) return salida;
  const previo = salida?.additionalContext;
  return salidaVsCode(evento, { ...(salida ?? {}), additionalContext: previo ? `${previo}\n\n${texto}` : texto });
}

function entregarInstrucciones(evento, p, ctx, salida) {
  const estado = ctx.estado;
  if (!gobierna(estado, ctx)) return salida;
  const lista = pendientes(estado);
  if (!lista.length) return salida;
  const agente = destinatario(p, ctx, estado);
  marcarEntregadas(estado, lista, { fase: estado.faseActiva, agente, evento });
  ctx.extra.instrucciones = lista.map((i) => i.id);
  ctx.extra.corrida = estado.runId;
  const paraOrquestador = agente === 'orquestador'
    ? ' Si hay una fase en curso o pendiente, el pipeline se la pasa al agente de esa fase; si cambia lo que ya se hizo, vuelve a delegar la fase que corresponda con esta indicación.'
    : ' Aplícala desde ya en lo que estás haciendo.';
  return agregarContexto(evento, salida, `[pipeline-de-desarrollo] Instrucción del usuario (manda sobre el plan si choca):${paraOrquestador}\n${lista.map((i) => `- ${i.texto}`).join('\n')}`);
}

function preToolUse(p, ctx) {
  const herramienta = p.toolName ?? p.tool_name ?? '';
  const args = json(p.toolArgs ?? p.tool_input);
  const prompt = textoPrompt(args);
  if (prompt) {
    const [, runId, faseId] = prompt.match(RE_MARCADOR);
    const estado = leerJson(archivoEstado(ctx.proyecto, runId));
    Object.assign(ctx.extra, { corrida: runId, fase: faseId });
    if (!estado) return negar('preToolUse', `no existe la corrida ${runId} en este proyecto; ejecuta "pdd iniciar" primero`);
    if (/background/i.test(String(args.mode ?? ''))) return negar('preToolUse', 'delega las fases en modo sync (mode: "sync") para que el pipeline vea el resultado');
    const agente = agenteDe(args);
    const r = puedeIniciar(estado, faseId, agente);
    const tope = r.ok ? topeCreditos(estado) : null;
    if (tope) Object.assign(r, { ok: false, detener: true, motivo: tope });
    if (!r.ok) {
      if (r.detener) {
        estado.estado = 'detenida';
        estado.motivo = r.motivo;
        guardar(estado);
      }
      ctx.extra.decision = 'deny';
      ctx.extra.motivo = r.motivo;
      return negar('preToolUse', `${r.motivo}. ${siguiente(estado)}`);
    }
    const sinModelo = faltaModelo(estado, faseId, herramienta, args);
    if (sinModelo) {
      guardar(estado);
      ctx.extra.decision = 'deny';
      ctx.extra.motivo = 'faltan model/reasoning_effort';
      return negar('preToolUse', sinModelo);
    }
    iniciarFase(estado, faseId, agente);
    Object.assign(estado.fases[faseId], { modeloPedido: args.model ?? null, effortPedido: args.reasoning_effort ?? null });
    if (ctx.sesion && !ctx.padre) sumarSesion(estado, ctx.sesion);
    if (estado.fases[faseId].sinShell && ['F5', 'F6'].includes(faseId)) {
      try {
        const creadas = prepararCarpetas(estado);
        if (creadas.length) ctx.extra.carpetas = creadas;
      } catch { /* el agente reportará la carpeta faltante */ }
    }
    if (faseId === 'F8') {
      try {
        const d = diffRepos(estado);
        fs.writeFileSync(path.join(dirCorrida(ctx.proyecto, runId), 'F8.diff'), d.texto || '(sin cambios respecto a HEAD)\n');
        estado.fases.F8.diff = { archivos: d.archivos.length, bytes: d.texto.length };
        if (d.archivos.some((a) => a.repo)) estado.fases.F8.diff.repos = [...new Set(d.archivos.map((a) => a.repo))];
      } catch { /* sin git: el revisor lee los archivos del plan */ }
    }
    guardar(estado);
    registrarCorrida({ runId, proyecto: ctx.proyecto, estado: estado.estado, sessionId: estado.sessionId, actualizada: estado.actualizada });
    ctx.extra.decision = 'fase-iniciada';
    return {};
  }

  const estado = ctx.estado;
  if (!gobierna(estado, ctx)) return {};
  ctx.extra.corrida = estado.runId;
  ctx.extra.fase = estado.faseActiva;
  if (estado.estado === 'detenida' && estado.detenidaPor === 'usuario') {
    ctx.extra.decision = 'deny';
    ctx.extra.motivo = estado.motivo;
    return negar('preToolUse', `${estado.motivo}. No sigas: termina tu turno y explícale al usuario en qué fase quedó la corrida.`);
  }
  let r = { ok: true };
  if (RE_EDICION.test(herramienta)) {
    const rutas = rutasDe(args);
    ctx.extra.archivos = rutas;
    r = permisoEdicion(estado, rutas.length ? rutas : [''], leerControl(estado).escritura);
  } else if (RE_SHELL.test(herramienta)) {
    r = permisoComando(estado, args?.command ?? args?.cmd ?? args?.input ?? (typeof args === 'string' ? args : ''));
  }
  if (r.ok) {
    const fa = estado.faseActiva;
    if (RE_EDICION.test(herramienta)) {
      const nuevos = sumarRepos(estado, (ctx.extra.archivos ?? []).map((a) => path.resolve(ctx.cwd ?? ctx.proyecto, a)));
      if (nuevos.length) ctx.extra.reposNuevos = nuevos.map(nombreRepo);
      if (['F5', 'F6'].includes(fa) && estado.fases[fa]) {
        const f = estado.fases[fa];
        f.ediciones = (f.ediciones ?? 0) + 1;
        const rel = (ctx.extra.archivos ?? []).map((a) => path.relative(estado.proyecto, path.resolve(ctx.cwd ?? ctx.proyecto, a)).replace(/\\/g, '/'));
        f.archivosEditados = [...new Set([...(f.archivosEditados ?? []), ...rel])].slice(0, 40);
      }
      if (nuevos.length || ['F5', 'F6'].includes(fa)) guardar(estado);
    }
    if (RE_SHELL.test(herramienta) && estado.comandos?.permisosAuto !== false && autoAprobable(args?.command ?? args?.cmd ?? args?.input ?? (typeof args === 'string' ? args : ''), { pdd: PDD_BIN })) {
      ctx.extra.decision = 'allow';
      return salidaVsCode('preToolUse', { permissionDecision: 'allow', permissionDecisionReason: '[pipeline-de-desarrollo] comando de lectura, pdd o Gradle aprobado por el pipeline durante la corrida' });
    }
    return {};
  }
  ctx.extra.decision = 'deny';
  ctx.extra.motivo = r.motivo;
  return negar('preToolUse', r.motivo);
}

function subagentStart(p, ctx) {
  const estado = ctx.estado;
  if (!activa(estado) || !estado.faseActiva) return {};
  if (ajena(estado, ctx)) return {};
  if (normAg(p.agentName ?? p.agentType ?? p.agent_type) !== normAg(estado.agenteActivo)) return {};
  Object.assign(ctx.extra, { corrida: estado.runId, fase: estado.faseActiva });
  if (p.agentId && !(estado.subagentes ?? []).includes(p.agentId)) {
    estado.subagentes = [...(estado.subagentes ?? []), p.agentId];
    estado.fases[estado.faseActiva].agentId = p.agentId;
    guardar(estado);
  }
  const indicaciones = instruccionesConEstado(estado);
  const nuevas = indicaciones.filter((i) => !i.entregada);
  if (nuevas.length) {
    marcarEntregadas(estado, nuevas, { fase: estado.faseActiva, agente: estado.agenteActivo, evento: 'subagentStart' });
    ctx.extra.instrucciones = nuevas.map((i) => i.id);
  }
  return salidaVsCode('subagentStart', { additionalContext: instrucciones(estado.faseActiva, estado, indicaciones) });
}

// Se repite el contexto: al responder al bloqueo el agente puede no ver su encargo original y contestar "no recibí encargo".
function textoBloqueo(estado, faseId, faltan) {
  const f = estado.fases[faseId];
  const editados = f.archivosEditados?.length ? ` (editaste: ${f.archivosEditados.slice(0, 15).join(', ')})` : '';
  return [
    `[pipeline-de-desarrollo] Solo falta cerrar ${faseId} · ${defFase(faseId).nombre}: ${faltan.join('; ')}.`,
    `Esto no es un encargo nuevo ni una pregunta: es el cierre del trabajo que acabas de hacer en esta conversación${editados}. No rehagas nada ni respondas que no recibiste encargo.`,
    'Responde solo con este bloque (JSON válido), resumiendo lo que hiciste:',
    bloqueContrato(faseId, estado),
  ].join('\n');
}

function subagentStop(p, ctx) {
  const estado = ctx.estado;
  if (!activa(estado) || !estado.faseActiva) return {};
  if (ajena(estado, ctx)) return {};
  if (normAg(p.agentName ?? p.agentType ?? p.agent_type) !== normAg(estado.agenteActivo)) return {};
  const faseId = estado.faseActiva;
  Object.assign(ctx.extra, { corrida: estado.runId, fase: faseId });
  const respuesta = p.response ?? p.last_assistant_message ?? '';
  const entorno = cerrarPorEntorno(estado, faseId, respuesta);
  if (entorno) {
    const fe = estado.fases[faseId];
    if (fe.segundoPlano || fe.retomada) {
      Object.assign(fe, { segundoPlano: false, retomada: false });
      estado.avisoOrquestador = { fase: faseId, texto: entorno.texto };
      guardar(estado);
    }
    ctx.extra.decision = 'sin-escritura';
    ctx.extra.motivo = entorno.motivo;
    return { modifiedResponse: `${respuesta}\n\n---\n[pipeline-de-desarrollo] ${entorno.texto}` };
  }
  const { contrato, faltan, status } = contratoFinal(faseId, respuesta, opcionesValidar(estado, faseId));
  if (Array.isArray(contrato?.data?.preguntas) && contrato.data.preguntas.length) ctx.extra.preguntas = contrato.data.preguntas.slice(0, 30);
  const f = estado.fases[faseId];
  let final = contrato;
  // Tras un bloqueo, el agente que ya editó archivos a veces pierde el hilo y responde "no recibí encargo":
  // no se reabre la fase; se cierra con lo editado y el pipeline compila o prueba.
  const perdido = f.bloqueos > 0 && ['F5', 'F6'].includes(faseId) && (f.ediciones ?? 0) > 0 && (status === 'input_required' || (faltan.length && f.bloqueos >= 2));
  if (faltan.length && f.bloqueos < 2 && !perdido) {
    f.bloqueos += 1;
    guardar(estado);
    ctx.extra.decision = 'block';
    ctx.extra.motivo = faltan.join('; ');
    return { decision: 'block', reason: textoBloqueo(estado, faseId, faltan) };
  }
  if (perdido) {
    f.verificaPipeline = true;
    final = { ...minimo(faseId, respuesta), status: 'completed', summary: `cierre armado por el pipeline: el agente editó ${f.ediciones} vez(ces) (${(f.archivosEditados ?? []).join(', ') || 'archivos sin ruta'}) y no entregó un contrato válido tras el bloqueo`, data: { archivos: (f.archivosEditados ?? []).map((archivo) => ({ archivo, accion: 'modificar' })) } };
    ctx.extra.motivo = 'cierre sin contrato tras editar: lo verifica el pipeline';
  }
  // Si la fase siguió en segundo plano o es una ronda retomada, el orquestador no recibe este cierre por la herramienta task.
  const avisar = Boolean(f.segundoPlano || f.retomada);
  f.segundoPlano = false;
  f.retomada = false;
  const { ev, texto } = cerrar(estado, faseId, respuesta, final);
  if (avisar) {
    estado.avisoOrquestador = { fase: faseId, texto: `${faseId} · ${defFase(faseId).nombre} terminó (ronda ${f.rondas ?? 1}). ${texto}` };
    guardar(estado);
  }
  ctx.extra.decision = ev.resultado;
  ctx.extra.motivo = ev.motivo;
  return { modifiedResponse: `${respuesta}\n\n---\n[pipeline-de-desarrollo] ${texto}` };
}

// El aviso de cierre llega al orquestador (no a un subagente) en su siguiente turno o herramienta.
function entregarAviso(evento, p, ctx, salida) {
  const estado = ctx.estado;
  if (!estado?.avisoOrquestador || ctx.padre) return salida;
  if (estado.sessionId && !sesionesDe(estado).includes(ctx.sesion)) return salida;
  const { texto } = estado.avisoOrquestador;
  estado.avisoOrquestador = null;
  guardar(estado);
  ctx.extra.aviso = true;
  return agregarContexto(evento, salida, `[pipeline-de-desarrollo] ${texto}`);
}

function postToolUse(p, ctx) {
  const herramienta = p.toolName ?? p.tool_name ?? '';
  const args = json(p.toolArgs ?? p.tool_input);
  const res = p.toolResult ?? p.tool_response;
  const texto = typeof res === 'string' ? res : res?.textResultForLlm ?? (res ? JSON.stringify(res) : '');
  const prompt = textoPrompt(args);
  if (prompt) {
    const [, runId, faseId] = prompt.match(RE_MARCADOR);
    Object.assign(ctx.extra, { corrida: runId, fase: faseId });
    const estado = leerJson(archivoEstado(ctx.proyecto, runId));
    if (!estado || estado.faseActiva !== faseId) return {};
    if (esSegundoPlano(texto)) {
      const f = estado.fases[faseId];
      f.segundoPlano = true;
      const id = texto.match(/agent_id:\s*([\w-]+)/i)?.[1];
      if (id && !f.agentId) f.agentId = id;
      if (id && !(estado.subagentes ?? []).includes(id)) estado.subagentes = [...(estado.subagentes ?? []), id];
      guardar(estado);
      ctx.extra.decision = 'segundo-plano';
      return salidaVsCode('postToolUse', {
        additionalContext: `[pipeline-de-desarrollo] ${faseId} sigue en curso en segundo plano: el agente aún no terminó. Espera su notificación o usa read_agent; el pipeline cierra ${faseId} cuando el agente termine y te avisa. No delegues otra fase ni escribas sus resultados tú mismo mientras tanto.`,
      });
    }
    const entorno = cerrarPorEntorno(estado, faseId, texto);
    if (entorno) {
      Object.assign(ctx.extra, { decision: 'sin-escritura', motivo: entorno.motivo });
      return salidaVsCode('postToolUse', { additionalContext: `[pipeline-de-desarrollo] ${entorno.texto}` });
    }
    const { contrato } = contratoFinal(faseId, texto, opcionesValidar(estado, faseId));
    const { ev, texto: sig } = cerrar(estado, faseId, texto, contrato);
    ctx.extra.decision = ev.resultado;
    return salidaVsCode('postToolUse', { additionalContext: `[pipeline-de-desarrollo] ${sig}` });
  }
  const estado = ctx.estado;
  if (!gobierna(estado, ctx)) return {};
  ctx.extra.corrida = estado.runId;
  if (RE_PREGUNTA.test(herramienta) && estado.estado === 'esperando_aprobacion' && /aprob|plan/i.test(`${JSON.stringify(args ?? '')} ${texto}`) && (esAfirmativo(texto) || esNegativo(texto))) {
    if (esAfirmativo(texto)) {
      aprobar(estado, 'ask_user', texto);
      guardar(estado);
      ctx.extra.decision = 'plan-aprobado';
      return salidaVsCode('postToolUse', { additionalContext: `[pipeline-de-desarrollo] Plan aprobado. ${siguiente(estado)}` });
    }
    const destino = rechazarPlan(estado, 'ask_user', comentarioDe(texto));
    guardar(estado);
    ctx.extra.decision = 'plan-rechazado';
    return salidaVsCode('postToolUse', { additionalContext: `[pipeline-de-desarrollo] El usuario no aprobó el plan. Vuelve a delegar ${destino} · Plan con ${marcador(estado.runId, destino)}; el pipeline le pasa su comentario.` });
  }
  if (RE_EDICION.test(herramienta)) {
    const rutas = rutasDe(args);
    ctx.extra.archivos = rutas;
    const resumen = path.join(dirCorrida(estado.proyecto, estado.runId), 'resumen.md').toLowerCase();
    if (rutas.some((r) => path.resolve(estado.proyecto, r).toLowerCase() === resumen)) {
      estado.estado = 'cerrada';
      estado.cerrada = new Date().toISOString();
      guardar(estado);
      registrarCorrida({ runId: estado.runId, proyecto: estado.proyecto, estado: 'cerrada', actualizada: estado.actualizada });
      guardarConsumo(estado);
      ctx.extra.decision = 'corrida-cerrada';
    }
  }
  return {};
}

function userPromptSubmitted(p, ctx) {
  const estado = ctx.estado;
  if (!gobierna(estado, ctx)) return {};
  ctx.extra.corrida = estado.runId;
  // El orquestador retomó al mismo subagente (write_agent): es otra ronda de la misma fase, no algo "entre fases".
  const retomable = ctx.padre ? faseRetomable(estado, p.agentId ?? ctx.sesion) : null;
  if (retomable) {
    retomarFase(estado, retomable);
    guardar(estado);
    registrarCorrida({ runId: estado.runId, proyecto: estado.proyecto, estado: estado.estado, actualizada: estado.actualizada });
    Object.assign(ctx.extra, { fase: retomable, decision: 'fase-retomada' });
    return salidaVsCode('userPromptSubmitted', { additionalContext: recordatorioRonda(retomable, estado) });
  }
  // El prompt de un subagente lo escribe el orquestador, no la persona.
  if (!ctx.padre && estado.estado === 'esperando_aprobacion' && esAfirmativo(p.prompt)) {
    aprobar(estado, 'chat', p.prompt);
    guardar(estado);
    ctx.extra.decision = 'plan-aprobado';
  }
  return {};
}

function sessionEnd(p, ctx) {
  const estado = ctx.estado;
  if (activa(estado) && sesionesDe(estado).includes(ctx.sesion)) {
    estado.sesionFin = new Date().toISOString();
    guardar(estado);
    ctx.extra.corrida = estado.runId;
  }
  return {};
}

const MANEJADORES = { preToolUse, postToolUse, subagentStart, subagentStop, userPromptSubmitted, sessionEnd };

export async function procesar(evento, p) {
  const cwd = p.cwd || process.env.COPILOT_PROJECT_DIR || process.cwd();
  const proyecto = raizProyecto(cwd);
  const sesion = p.sessionId ?? p.session_id ?? null;
  const padre = p.parentAgentId ?? p.parent_agent_id ?? null;
  const ctx = { proyecto, cwd, sesion, padre, estado: cargarActual(proyecto), extra: { proyecto } };
  let salida = null;
  try {
    if (evento === 'preToolUse') salida = await retener(p, ctx);
    if (!salida) salida = MANEJADORES[evento]?.(p, ctx) ?? {};
    if (['postToolUse', 'userPromptSubmitted'].includes(evento)) {
      ctx.estado = cargarActual(proyecto);
      salida = entregarInstrucciones(evento, p, ctx, salida);
      salida = entregarAviso(evento, p, ctx, salida);
    }
  } catch (e) {
    ctx.extra.errorHook = String(e?.stack ?? e).slice(0, 1000);
  }
  try {
    const herramienta = p.toolName ?? p.tool_name ?? '';
    if (!ctx.extra.archivos && RE_EDICION.test(herramienta)) ctx.extra.archivos = rutasDe(json(p.toolArgs ?? p.tool_input));
    const e = ctx.estado;
    if (!ctx.extra.corrida && gobierna(e, ctx)) ctx.extra.corrida = e.runId;
    if (ctx.extra.corrida === e?.runId && ctx.extra.fase === undefined) ctx.extra.fase = e.faseActiva;
    if (ctx.extra.corrida === e?.runId && e.sessionId) ctx.extra.raiz = e.sessionId;
  } catch { /* opcional */ }
  try {
    await publicar(normalizar(evento, p, ctx.extra));
  } catch { /* el monitoreo nunca bloquea */ }
  return salida ?? {};
}

async function main() {
  const evento = process.argv[2] || 'desconocido';
  let salida = {};
  try {
    const crudo = leerStdin().replace(/^\uFEFF/, '');
    const p = json(crudo);
    salida = await procesar(evento, p && typeof p === 'object' ? p : {});
    if (process.env.PDD_DEPURAR === '1') {
      fs.mkdirSync(dirDatos(), { recursive: true });
      fs.appendFileSync(path.join(dirDatos(), 'depuracion.jsonl'), JSON.stringify({ evento, crudo, salida }) + '\n');
    }
  } catch { /* nunca falla */ }
  process.stdout.write(JSON.stringify(salida ?? {}));
  process.exitCode = 0;
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  main();
}
