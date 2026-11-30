import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { archivoEstado, dirCorrida, dirDatos, escribirJson, leerJson, raizProyecto } from '../lib/rutas.mjs';
import { fase as defFase } from '../lib/fases.mjs';
import { extraer, validar, evaluar, minimo } from '../lib/contrato.mjs';
import { instrucciones } from '../lib/instrucciones.mjs';
import { prepararCarpetas } from '../lib/verificar.mjs';
import { diff } from '../lib/git.mjs';
import { consumoDe } from '../lib/consumo.mjs';
import { leerControl, marcarEntregadas, pendientes, instruccionesConEstado } from '../lib/control.mjs';
import {
  RE_MARCADOR, activa, aprobar, cargarActual, cerrarFase, esAfirmativo, generalDe, guardar,
  iniciarFase, permisoComando, permisoEdicion, puedeIniciar, siguiente,
} from '../lib/estado.mjs';
import { normalizar, publicar, registrarCorrida } from '../lib/eventos.mjs';

const EVENTO_VSCODE = {
  preToolUse: 'PreToolUse', postToolUse: 'PostToolUse', subagentStart: 'SubagentStart', subagentStop: 'SubagentStop',
};
const RE_EDICION = /^(copilot_|vscode_)?(edit|create|write|str_replace_editor|str_replace_based_edit_tool|str_replace|apply_patch|editfiles|createfile|create_file|write_file|replace_string_in_file|multi_replace_string_in_file|insert_edit_into_file|edit_notebook_file|multiedit|notebookedit|createdirectory|create_directory|delete_file)$/i;
const RE_SHELL = /^(bash|powershell|pwsh|shell|sh|cmd|terminal|execute|run_command|run_in_terminal|runinterminal|write_bash|write_powershell|copilot_runinterminal)$/i;
const RE_PREGUNTA = /^(ask_user|askuser|ask_questions|askquestions|vscode_askquestions|askuserquestion)$/i;
const RE_DELEGAR = /^(task|runsubagent|run_subagent|runSubagent|agent)$/i;
// Matcher de Copilot: solo las herramientas que el pipeline gobierna (cada hook cuesta arrancar PowerShell).
export const MATCHER_GOBERNADAS = `(?:${[RE_EDICION, RE_SHELL, RE_PREGUNTA, RE_DELEGAR].map((r) => r.source.replace(/^\^/, '').replace(/\$$/, '')).join('|')})`;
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
    const conocidas = new Set([estado.sessionId, ...(estado.subagentes ?? [])]);
    return [ctx.sesion, ctx.padre].some((id) => id && conocidas.has(id));
  }
  return Date.now() - Date.parse(estado.creada) < VENTANA_SIN_SESION;
}

function ajena(estado, ctx) {
  return Boolean(estado.sessionId && ctx.sesion && !gobierna(estado, ctx));
}

function guardarContrato(estado, faseId, contrato, respuesta) {
  const dir = dirCorrida(estado.proyecto, estado.runId);
  const intento = estado.fases[faseId].intentos;
  escribirJson(path.join(dir, `${faseId}.json`), contrato);
  fs.writeFileSync(path.join(dir, `${faseId}.respuesta.md`), String(respuesta ?? ''));
  fs.writeFileSync(path.join(dir, `${faseId}.intento${intento}.respuesta.md`), String(respuesta ?? ''));
}

function cerrar(estado, faseId, respuesta, contrato) {
  const ev = evaluar(faseId, contrato, generalDe(estado), { verificaPipeline: Boolean(estado.fases[faseId]?.sinShell) });
  guardarContrato(estado, faseId, contrato, respuesta);
  const texto = cerrarFase(estado, faseId, contrato, ev);
  guardar(estado);
  registrarCorrida({ runId: estado.runId, proyecto: estado.proyecto, estado: estado.estado, actualizada: estado.actualizada });
  return { ev, texto };
}

function contratoFinal(faseId, respuesta, opciones) {
  const { contrato, error } = extraer(respuesta);
  const faltan = error ? [error] : validar(faseId, contrato, opciones);
  return { contrato: faltan.length ? minimo(faseId, respuesta) : contrato, faltan };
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

// ---- Control desde el dashboard: retener al agente (pausa o aprobación del plan) ----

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

const esperaPlan = (e, faseId) => Boolean(faseId && defFase(faseId)?.requiereAprobacion && e.estado === 'esperando_aprobacion' && e.autonomia === 'supervisado' && e.aprobarEn !== 'chat');

async function retener(p, ctx) {
  let { estado, faseId } = corridaDe(p, ctx);
  if (!estado || !activa(estado)) return null;
  const pausa = () => leerControl(estado).pausa;
  if (!pausa() && !esperaPlan(estado, faseId)) return null;
  const motivoEspera = pausa() ? 'pausa' : 'aprobacion';
  const rechazosAntes = estado.aprobaciones?.rechazos?.length ?? 0;
  const t0 = Date.now();
  const limite = limiteEspera(p);
  try {
    await publicar(normalizar('retenido', p, { ...ctx.extra, corrida: estado.runId, fase: faseId ?? estado.faseActiva, motivo: motivoEspera, ...(estado.sessionId ? { raiz: estado.sessionId } : {}) }));
  } catch { /* opcional */ }
  while (Date.now() - t0 < limite) {
    await dormir(SONDEO());
    estado = leerJson(archivoEstado(estado.proyecto, estado.runId)) ?? estado;
    if (!activa(estado) || (!pausa() && !esperaPlan(estado, faseId))) break;
  }
  ctx.estado = cargarActual(ctx.proyecto);
  Object.assign(ctx.extra, { corrida: estado.runId, fase: faseId ?? estado.faseActiva, esperaMs: Date.now() - t0 });
  const minutos = Math.max(1, Math.round(limite / 60000));
  let motivo = null;
  if (pausa()) motivo = `la corrida está en pausa desde el dashboard${pausa().nota ? ` (${pausa().nota})` : ''}. Termina tu turno ahora sin hacer nada más y dile al usuario que la reanude en el dashboard y te escriba "continúa"`;
  else if (esperaPlan(estado, faseId)) {
    estado.aprobarEn = 'chat';
    guardar(estado);
    motivo = `el usuario no decidió el plan en el dashboard${limite >= 60000 ? ` en ${minutos} min` : ''}. ${siguiente(estado)}`;
  } else if ((estado.aprobaciones?.rechazos?.length ?? 0) > rechazosAntes) {
    const rechazo = estado.aprobaciones.rechazos.at(-1);
    motivo = `el usuario rechazó el plan desde el dashboard: «${rechazo.texto}». ${siguiente(estado)}`;
  }
  if (!motivo) return null;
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
  return agregarContexto(evento, salida, `[pipeline-de-desarrollo] Instrucción del usuario desde el dashboard (manda sobre el plan si choca):${paraOrquestador}\n${lista.map((i) => `- ${i.texto}`).join('\n')}`);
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
    iniciarFase(estado, faseId, agente);
    if (!estado.sessionId && ctx.sesion) estado.sessionId = ctx.sesion;
    if (estado.fases[faseId].sinShell && ['F5', 'F6'].includes(faseId)) {
      try {
        const creadas = prepararCarpetas(estado);
        if (creadas.length) ctx.extra.carpetas = creadas;
      } catch { /* el agente reportará la carpeta faltante */ }
    }
    if (faseId === 'F8') {
      try {
        const d = diff(ctx.proyecto);
        fs.writeFileSync(path.join(dirCorrida(ctx.proyecto, runId), 'F8.diff'), d.texto || '(sin cambios respecto a HEAD)\n');
        estado.fases.F8.diff = { archivos: d.archivos.length, bytes: d.texto.length };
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
    r = permisoEdicion(estado, rutas.length ? rutas : ['']);
  } else if (RE_SHELL.test(herramienta)) {
    r = permisoComando(estado, args?.command ?? args?.cmd ?? args?.input ?? (typeof args === 'string' ? args : ''));
  }
  if (r.ok) return {};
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

function subagentStop(p, ctx) {
  const estado = ctx.estado;
  if (!activa(estado) || !estado.faseActiva) return {};
  if (ajena(estado, ctx)) return {};
  if (normAg(p.agentName ?? p.agentType ?? p.agent_type) !== normAg(estado.agenteActivo)) return {};
  const faseId = estado.faseActiva;
  Object.assign(ctx.extra, { corrida: estado.runId, fase: faseId });
  const respuesta = p.response ?? p.last_assistant_message ?? '';
  const { contrato, faltan } = contratoFinal(faseId, respuesta, { verificaPipeline: Boolean(estado.fases[faseId]?.sinShell) });
  const f = estado.fases[faseId];
  if (faltan.length && f.bloqueos < 2) {
    f.bloqueos += 1;
    guardar(estado);
    ctx.extra.decision = 'block';
    ctx.extra.motivo = faltan.join('; ');
    return {
      decision: 'block',
      reason: `[pipeline-de-desarrollo] Para cerrar ${faseId} · ${defFase(faseId).nombre} falta el contrato de la fase: ${faltan.join('; ')}. Termina tu respuesta con el bloque \`\`\`pipeline-de-desarrollo {JSON}\`\`\` tal como se indicó al inicio.`,
    };
  }
  const { ev, texto } = cerrar(estado, faseId, respuesta, contrato);
  ctx.extra.decision = ev.resultado;
  ctx.extra.motivo = ev.motivo;
  return { modifiedResponse: `${respuesta}\n\n---\n[pipeline-de-desarrollo] ${texto}` };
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
    const { contrato } = contratoFinal(faseId, texto);
    const { ev, texto: sig } = cerrar(estado, faseId, texto, contrato);
    ctx.extra.decision = ev.resultado;
    return salidaVsCode('postToolUse', { additionalContext: `[pipeline-de-desarrollo] ${sig}` });
  }
  const estado = ctx.estado;
  if (!gobierna(estado, ctx)) return {};
  ctx.extra.corrida = estado.runId;
  if (RE_PREGUNTA.test(herramienta) && estado.estado === 'esperando_aprobacion' && esAfirmativo(texto)) {
    aprobar(estado, 'ask_user', texto);
    guardar(estado);
    ctx.extra.decision = 'plan-aprobado';
    return salidaVsCode('postToolUse', { additionalContext: `[pipeline-de-desarrollo] Plan aprobado. ${siguiente(estado)}` });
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
  // El prompt de un subagente lo escribe el orquestador, no la persona.
  const explicito = estado?.aprobarEn === 'chat' || /aprob/i.test(String(p.prompt ?? ''));
  if (!ctx.padre && estado.estado === 'esperando_aprobacion' && explicito && esAfirmativo(p.prompt)) {
    aprobar(estado, 'chat', p.prompt);
    guardar(estado);
    ctx.extra.decision = 'plan-aprobado';
  }
  return {};
}

function sessionEnd(p, ctx) {
  const estado = ctx.estado;
  if (activa(estado) && estado.sessionId === ctx.sesion) {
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
  const ctx = { proyecto, sesion, padre, estado: cargarActual(proyecto), extra: { proyecto } };
  let salida = null;
  try {
    if (evento === 'preToolUse') salida = await retener(p, ctx);
    if (!salida) salida = MANEJADORES[evento]?.(p, ctx) ?? {};
    if (['postToolUse', 'userPromptSubmitted'].includes(evento)) {
      ctx.estado = cargarActual(proyecto);
      salida = entregarInstrucciones(evento, p, ctx, salida);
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
