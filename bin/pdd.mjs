#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { PUERTO, RAIZ, archivoEstado, dirCorrida, dirDatos, escribirJson, leerJson, raizProyecto } from '../lib/rutas.mjs';
import { EFFORTS, NOMBRE_CONFIG, conModeloOrquestador, fijarClaves, fijarModeloOrquestador, modeloOrquestador, resolver, seleccionarFases, serializar, detectarAgentes } from '../lib/config.mjs';
import { FASES, faseDePedido } from '../lib/fases.mjs';
import { activa, agregarFases, ajustar, aplicarModelos, aprobar, sumarSesion, TEXTO_ENTREGA, unirCorridas, cargarActual, crearCorrida, excluirDeGit, guardar, marcador, nombreTraza, registrarVerificacion, rutaTraza, siguiente } from '../lib/estado.mjs';
import { planVerificacion, verificarRepos } from '../lib/verificar.mjs';
import { consumoDe, contextoSesion, formatoTokens } from '../lib/consumo.mjs';
import { arrancarServidor, enviar, leerSesion, publicar, registrarCorrida, ultimoPrompt } from '../lib/eventos.mjs';
import { conexion, guardarPat, leerItem, markdownItem, olvidarPat, organizacionesConectadas, parsearRemoto, probar } from '../lib/azure.mjs';
import { remoto } from '../lib/git.mjs';
import { crearPrCorrida, entregarCorrida, entregarTodo, prepararPr } from '../lib/pr.mjs';
import { esMultiRepo } from '../lib/repos.mjs';
import { estadoEn, instalarAgentes, leerCatalogo } from '../lib/catalogo.mjs';
import { ARCHIVOS as ARCHIVOS_PRUEBAS, crearPlantillas, fijarDatosPrueba, fijarEnv, fijarTablas, partirLista } from '../lib/pruebas-manuales.mjs';

const EVENTOS = ['sessionStart', 'sessionEnd', 'userPromptSubmitted', 'preToolUse', 'postToolUse', 'postToolUseFailure', 'subagentStart', 'subagentStop', 'errorOccurred'];
const EVENTOS_HERRAMIENTA = new Set(['preToolUse', 'postToolUse', 'postToolUseFailure']);
const ARCHIVO_HOOK = 'pipeline-de-desarrollo.json';
const CONTEXTO_GRANDE = 80000;

function opciones(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { o._.push(a); continue; }
    const [k, v] = a.slice(2).split('=');
    if (v !== undefined) o[k] = v;
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) o[k] = argv[++i];
    else o[k] = true;
  }
  return o;
}

const copilotHome = () => process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot');
const url = (runId) => `http://127.0.0.1:${PUERTO}/${runId ? `#corrida/${runId}` : ''}`;

function rama(proyecto) {
  try {
    const head = fs.readFileSync(path.join(proyecto, '.git', 'HEAD'), 'utf8').trim();
    return head.startsWith('ref:') ? head.replace(/^ref:\s*refs\/heads\//, '') : head.slice(0, 10);
  } catch {
    return '';
  }
}

function nuevoId() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${crypto.randomBytes(2).toString('hex')}`;
}

async function servidorArriba() {
  if ((await enviar({ evento: 'ping', t: new Date().toISOString() })) === 'caido') {
    arrancarServidor();
    await new Promise((r) => setTimeout(r, 800));
  }
}

function abrirNavegador(u) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', u]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [u]];
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch { /* sin navegador */ }
}

const textoModelo = (f) => `${f.modelo || 'modelo de la sesión'} · ${f.effort || 'esfuerzo de la sesión'}`;

function tablaFases(cfg) {
  return cfg.fases.filter((f) => !f.noPedida).map((f) => `  ${f.id} ${f.nombre.padEnd(20)} ${f.omitida ? `(omitida: ${f.motivo})` : `${f.agente}${f.origen ? ` [${f.origen}]` : ''} · ${textoModelo(f)}`}`).join('\n');
}

const FUENTES = { fase: 'fijado para la fase', general: 'modelo/effort general', 'modelo-escritura': 'modelo-escritura', recomendado: 'recomendado', sesion: 'hereda la sesión' };

// pdd modelo [<fase|todas> [<modelo|sesion|recomendado>] [--effort <nivel>]]: lo usa el orquestador cuando el usuario lo pide en el chat.
function textoOrquestador() {
  const m = modeloOrquestador(dirDatos());
  return `  Orquestador: ${textoModelo(m)} (${m.fuente === 'recomendado' ? 'recomendado' : 'fijado por ti'}; nivel usuario, aplica en todos los proyectos)`;
}

// pdd modelo orquestador <modelo|sesion|recomendado> [--effort x]: reescribe el frontmatter del agente instalado.
function modeloOrquestadorCmd(valor, effort) {
  if (!valor && !effort) { console.log(`Uso: pdd modelo orquestador <modelo|sesion|recomendado> [--effort ${EFFORTS.join('|')}|sesion|recomendado]`); process.exitCode = 1; return; }
  const v = (x) => (x == null ? undefined : /^recomendado$/i.test(x) ? null : x);
  try {
    fijarModeloOrquestador(dirDatos(), { modelo: v(valor), effort: v(effort) });
  } catch (err) { console.log(`No cambié nada: ${err.message}`); process.exitCode = 1; return; }
  const escritos = escribirAgentesPdd(path.join(copilotHome(), 'agents'), ['pipeline-de-desarrollo.agent.md']);
  console.log([
    `✓ Orquestador actualizado${escritos.length ? ` en ${escritos[0]}` : ''}.`,
    textoOrquestador(),
    '  Se aplica al volver a seleccionar el agente (/agent pipeline-de-desarrollo) o al reiniciar Copilot; la conversación actual sigue con el modelo que tenía.',
  ].join('\n'));
}

function modeloCmd(o) {
  const proyecto = raizProyecto(o.proyecto || process.cwd());
  const [, quien, valor] = o._;
  const effort = typeof o.effort === 'string' ? o.effort.toLowerCase() : null;
  if (/^(orquestador|orchestrator)$/i.test(quien ?? '')) return modeloOrquestadorCmd(valor, effort);
  if (quien) {
    const archivo = path.join(proyecto, NOMBRE_CONFIG);
    const todas = /^(todas|todo|all)$/i.test(quien);
    const f = todas ? null : faseDePedido(quien);
    const uso = `Uso: pdd modelo <fase|todas> <modelo|sesion|recomendado> [--effort ${EFFORTS.join('|')}|sesion|recomendado]\n  fases: ${FASES.map((x) => x.clave).join(', ')}`;
    if (!fs.existsSync(archivo)) { console.log(`No hay ${NOMBRE_CONFIG} en ${proyecto}: ejecuta pdd iniciar primero.`); process.exitCode = 1; return; }
    if ((!todas && !f) || (!valor && !effort)) { console.log(`${!todas && !f ? `No conozco la fase "${quien}".\n` : ''}${uso}`); process.exitCode = 1; return; }
    const v = (x) => (/^recomendado$/i.test(x) ? null : x);
    const cambios = {};
    const claves = todas ? FASES.map((x) => x.clave) : [f.clave];
    if (valor) {
      if (todas) { cambios.modelo = v(valor); cambios['modelo-escritura'] = null; }
      for (const k of claves) cambios[`modelo-${k}`] = todas ? null : v(valor);
    }
    if (effort) {
      if (todas) cambios.effort = v(effort);
      for (const k of claves) cambios[`effort-${k}`] = todas ? null : v(effort);
    }
    const previo = fs.readFileSync(archivo, 'utf8');
    fijarClaves(archivo, cambios);
    const errores = resolver(proyecto).errores.filter((x) => /modelo|effort/.test(x));
    if (errores.length) {
      fs.writeFileSync(archivo, previo);
      console.log(`No cambié nada:\n- ${errores.join('\n- ')}`);
      process.exitCode = 1;
      return;
    }
  }
  const cfg = resolver(proyecto);
  const e = cargarActual(proyecto);
  let enCorrida = [];
  if (quien && activa(e)) {
    enCorrida = aplicarModelos(e, cfg.fases);
    guardar(e);
  }
  const filas = cfg.fases.filter((f) => !f.omitida).map((f) => `  ${f.id} ${f.nombre.padEnd(20)} ${(f.agente ?? '').padEnd(16)} ${textoModelo(f).padEnd(40)} (${FUENTES[f.fuenteModelo] ?? f.fuenteModelo})`);
  console.log([
    quien ? `✓ ${NOMBRE_CONFIG} actualizado.${enCorrida.length ? ` La corrida ${e.runId} usa el cambio desde la próxima delegación (${enCorrida.join(', ')}).` : ''}` : 'Modelo y esfuerzo por fase:',
    ...filas,
    textoOrquestador(),
    quien ? '' : '  Cambiar: pdd modelo <fase|todas|orquestador> <modelo|sesion|recomendado> [--effort low|medium|high|sesion|recomendado]',
  ].filter(Boolean).join('\n'));
}

async function iniciar(o) {
  const proyecto = raizProyecto(o.proyecto || process.cwd());
  const cfg = resolver(proyecto, { preferido: o.preferir || 'claude' });
  if (!cfg.existeArchivo) {
    const texto = serializar({ ...cfg.propuesta });
    if (!o['guardar-config']) {
      console.log(`No hay ${NOMBRE_CONFIG} en ${proyecto}. Propuesta según los agentes detectados:\n\n${texto}\nMuéstrasela al usuario. Si la acepta (o la ajusta), ejecuta: pdd iniciar --guardar-config  (o escribe el archivo con sus cambios y vuelve a ejecutar pdd iniciar).`);
      process.exitCode = 2;
      return;
    }
    fs.writeFileSync(cfg.archivo, texto);
    excluirDeGit(proyecto);
    return iniciar({ ...o, 'guardar-config': false });
  }
  if (cfg.errores.length) {
    console.log(`Configuración inválida (${cfg.archivo}):\n- ${cfg.errores.join('\n- ')}\n\nAgentes disponibles: ${cfg.agentes.map((a) => `${a.origen}:${a.nombre}`).join(', ')}`);
    process.exitCode = 1;
    return;
  }
  if (typeof o.fases === 'string') {
    const sel = seleccionarFases(cfg.fases, o.fases);
    if (sel.errores.length) {
      console.log(`Fases inválidas:\n- ${sel.errores.join('\n- ')}`);
      process.exitCode = 1;
      return;
    }
    cfg.fases = sel.fases;
    cfg.pedidas = sel.pedidas;
    cfg.avisos.push(...sel.avisos);
  }
  const previa = cargarActual(proyecto);
  const otroItem = o.item !== undefined && String(o.item).replace(/\D/g, '') !== String(previa?.item?.id ?? '');
  // Una corrida sin PR sigue abierta aunque se haya escrito el resumen: los ajustes van en ella, no en otra.
  const abierta = previa && previa.estado !== 'interrumpida' && !previa.pr?.url;
  if (abierta && !o.nueva && !o.continuar && !(otroItem && previa?.item?.id)) {
    console.log([
      `Ya hay una corrida en este proyecto: ${previa.runId} · ${previa.requerimiento || '(sin título)'} · ${previa.estado}. No inicié otra.`,
      '- Si el usuario pide un cambio, corrección o ajuste sobre ese trabajo: pdd ajustar --pedido "<el ajuste en sus palabras>" (agrega --replanear si cambia el diseño). Sigue en la misma corrida y el dashboard conserva todo.',
      '- Si pide sumar fases (p. ej. pruebas manuales): pdd agregar --fases <claves>.',
      '- Solo si el usuario pidió explícitamente otro requerimiento o una corrida nueva: repite pdd iniciar con --nueva (la actual queda interrumpida).',
    ].join('\n'));
    process.exitCode = 2;
    return;
  }
  if (activa(previa) && !o.continuar) {
    previa.estado = 'interrumpida';
    previa.motivo = 'se inició una corrida nueva';
    guardar(previa);
    registrarCorrida({ runId: previa.runId, proyecto, estado: previa.estado, actualizada: previa.actualizada });
  }
  const sessionId = process.env.COPILOT_AGENT_SESSION_ID || o.sesion || null;
  let item = null;
  if (o.item !== undefined) {
    try {
      const org = orgDe(o, proyecto);
      const w = await leerItem(org, o.item);
      item = { id: w.id, tipo: w.tipo, titulo: w.titulo, estado: w.estado, url: w.url, org, criterios: w.criterios, markdown: markdownItem(w).slice(0, 12000) };
    } catch (err) {
      console.log(`No pude leer el work item ${o.item} de Azure DevOps: ${err.message}`);
      process.exitCode = 1;
      return;
    }
  }
  const titulo = typeof o.titulo === 'string' ? o.titulo : '';
  const requerimiento = item
    ? `${item.tipo} ${item.id} · ${item.titulo}${titulo && !titulo.includes(String(item.id)) ? ` — ${titulo}` : ''}`
    : titulo || (sessionId ? ultimoPrompt(sessionId) : '') || '';
  const runId = nuevoId();
  const estado = crearCorrida({ proyecto, runId, sessionId, requerimiento, rama: rama(proyecto), config: cfg });
  if (item) {
    estado.item = item;
    escribirJson(path.join(dirCorrida(proyecto, runId), 'item.json'), item);
  }
  guardar(estado);
  excluirDeGit(proyecto);
  registrarCorrida({ runId, proyecto, sessionId, requerimiento: requerimiento.slice(0, 200), estado: estado.estado, creada: estado.creada, actualizada: estado.actualizada });
  await servidorArriba();
  await enviar({ evento: 'corridaIniciada', t: estado.creada, sesion: sessionId, corrida: runId, proyecto });
  if (cfg.general.abrirDashboard && !o['sin-navegador']) abrirNavegador(url(runId));
  const ctx = contextoSesion(sessionId);
  if (ctx?.tokens > CONTEXTO_GRANDE) cfg.avisos.push(`Este chat ya carga unos ${formatoTokens(ctx.tokens)} tokens de contexto. El orquestador los relee en cada paso y, tras cada espera de más de 5 minutos (pruebas, aprobaciones), los vuelve a escribir en caché: es lo que más créditos gasta. Díselo al usuario: para la próxima corrida conviene un chat nuevo (/clear o /new) con solo el requerimiento.`);
  console.log([
    `Corrida ${runId} iniciada (${cfg.general.autonomia}, cobertura mínima ${cfg.general.coberturaMinima}%).`,
    `Dashboard: ${url(runId)}`,
    '',
    'Fases de esta corrida:',
    tablaFases(cfg),
    ...(cfg.avisos.length ? ['', 'Avisos:', ...cfg.avisos.map((a) => `- ${a}`)] : []),
    ...(item ? ['', `Work item leído de Azure DevOps (el pipeline se lo pasa a cada fase; no hace falta que lo copies):`, '', item.markdown] : []),
    '',
    `Marcador: cada delegación debe empezar con ${marcador(runId, 'FX')} (FX = fase) y usar mode "sync".`,
    siguiente(estado),
  ].join('\n'));
}

async function agregarCmd(o) {
  if (typeof o.fases !== 'string') {
    console.log('Uso: pdd agregar --fases <claves separadas por coma> [--corrida <id>]\n  Suma fases a la corrida actual sin perder lo hecho, p. ej.: pdd agregar --fases pruebas-manuales');
    process.exitCode = 1;
    return;
  }
  const e = cargar(o);
  if (!e) return;
  const proyecto = e.proyecto;
  const cfg = resolver(proyecto, { preferido: o.preferir || 'claude' });
  const pedidas = seleccionarFases(cfg.fases, o.fases);
  const existentes = FASES.filter((d) => e.fases[d.id] && !e.fases[d.id].omitida && e.fases[d.id].estado !== 'omitida').map((d) => d.clave);
  const sel = seleccionarFases(cfg.fases, [o.fases, ...existentes].join(','));
  const errores = [
    ...pedidas.errores.filter((x) => x.startsWith('no conozco')),
    ...sel.errores.filter((x) => !x.startsWith('no conozco')),
    ...cfg.errores.filter((x) => (pedidas.pedidas ?? []).some((id) => x.startsWith(`${id} `))),
  ];
  const r = errores.length ? { errores } : agregarFases(e, cfg.fases.filter((f) => (pedidas.pedidas ?? []).includes(f.id)));
  if (r.errores.length) {
    console.log(`No pude agregar las fases a la corrida ${e.runId}:\n- ${r.errores.join('\n- ')}`);
    process.exitCode = 1;
    return;
  }
  const actual = cargarActual(proyecto);
  if (actual && actual.runId !== e.runId && activa(actual)) {
    actual.estado = 'interrumpida';
    actual.motivo = `se retomó la corrida ${e.runId}`;
    guardar(actual);
    registrarCorrida({ runId: actual.runId, proyecto, estado: actual.estado, actualizada: actual.actualizada });
  }
  sumarSesion(e, process.env.COPILOT_AGENT_SESSION_ID || o.sesion || null);
  guardar(e);
  registrarCorrida({ runId: e.runId, proyecto, estado: e.estado, actualizada: e.actualizada });
  await servidorArriba();
  await enviar({ evento: 'fasesAgregadas', t: e.actualizada, sesion: e.sessionId, corrida: e.runId, proyecto, fases: r.agregadas });
  console.log([
    `Corrida ${e.runId} (${e.requerimiento || 'sin título'}): agregué ${r.agregadas.map((id) => `${id} · ${FASES.find((d) => d.id === id).nombre} (${e.fases[id].agente})`).join(', ')}.`,
    'Lo que ya pasó se conserva. El PR queda bloqueado hasta que pasen las fases agregadas.',
    ...(e.aceptacion ? ['La aceptación que ya registró el usuario se conserva; puede registrarla de nuevo en el dashboard con la evidencia nueva.'] : []),
    `Dashboard: ${url(e.runId)}`,
    '',
    `Marcador: cada delegación debe empezar con ${marcador(e.runId, 'FX')} (FX = fase) y usar mode "sync".`,
    siguiente(e),
  ].join('\n'));
}

async function ajustarCmd(o) {
  const pedido = typeof o.pedido === 'string' ? o.pedido : o._.slice(1).join(' ');
  const e = cargar(o);
  if (!e) return;
  const r = ajustar(e, pedido, { replanear: Boolean(o.replanear) });
  if (r.errores.length) {
    console.log(`No pude registrar el ajuste en la corrida ${e.runId}:\n- ${r.errores.join('\n- ')}`);
    process.exitCode = 1;
    return;
  }
  sumarSesion(e, process.env.COPILOT_AGENT_SESSION_ID || o.sesion || null);
  const actual = cargarActual(e.proyecto);
  if (actual && actual.runId !== e.runId && activa(actual)) {
    actual.estado = 'interrumpida';
    actual.motivo = `se retomó la corrida ${e.runId}`;
    guardar(actual);
    registrarCorrida({ runId: actual.runId, proyecto: e.proyecto, estado: actual.estado, actualizada: actual.actualizada });
  }
  guardar(e);
  registrarCorrida({ runId: e.runId, proyecto: e.proyecto, estado: e.estado, sessionId: e.sessionId, actualizada: e.actualizada });
  await servidorArriba();
  await enviar({ evento: 'ajusteSolicitado', t: r.ajuste.fecha, sesion: e.sessionId, corrida: e.runId, proyecto: e.proyecto, n: r.ajuste.n, texto: r.ajuste.texto, fases: r.ajuste.fases });
  const nombres = r.ajuste.fases.map((id) => FASES.find((d) => d.id === id).nombre).join(' → ');
  console.log([
    `Ajuste ${r.ajuste.n} registrado en la corrida ${e.runId} (${e.requerimiento || 'sin título'}). Se repiten: ${nombres}.`,
    'Lo anterior queda en el historial del dashboard; el pipeline le pasa el ajuste a cada fase.',
    ...(r.ajuste.aceptacionAnterior ? ['La aceptación funcional anterior ya no vale: el usuario la registra de nuevo al final.'] : []),
    `Dashboard: ${url(e.runId)}`,
    '',
    `Marcador: cada delegación debe empezar con ${marcador(e.runId, 'FX')} (FX = fase) y usar mode "sync".`,
    siguiente(e),
  ].join('\n'));
}

// Une las corridas de un mismo requerimiento en una sola (la actual, o --en <id>), para verlo todo en un dashboard.
async function unirCmd(o) {
  const proyecto = raizProyecto(o.proyecto || process.cwd());
  const dir = path.dirname(dirCorrida(proyecto, 'x'));
  let ids = [];
  try { ids = fs.readdirSync(dir).filter((n) => fs.existsSync(archivoEstado(proyecto, n))); } catch { /* sin corridas */ }
  const todas = ids.map((id) => leerJson(archivoEstado(proyecto, id))).filter(Boolean);
  const destino = o.en ? todas.find((c) => c.runId === o.en) : cargarActual(proyecto);
  if (!destino) {
    console.log(o.en ? `No encontré la corrida ${o.en} en ${proyecto}.` : `No hay corrida actual en ${proyecto}; indica el destino con --en <id>.`);
    process.exitCode = 1;
    return;
  }
  const item = o.item !== undefined ? String(o.item).replace(/\D/g, '') : String(destino.item?.id ?? '');
  const lista = typeof o.corridas === 'string' ? o.corridas.split(',').map((s) => s.trim()).filter(Boolean) : null;
  if (!lista && !item) {
    console.log('Uso: pdd unir --item <n> | --corridas <id1,id2> [--en <id destino>]\n  Une en una sola corrida (la actual por defecto) las corridas del mismo requerimiento.');
    process.exitCode = 1;
    return;
  }
  const delItem = (c) => String(c.item?.id ?? '') === item || new RegExp(`(^|\\D)${item}(\\D|$)`).test(c.requerimiento ?? '');
  const fuentes = todas.filter((c) => c.runId !== destino.runId && !c.unidaEn && (lista ? lista.includes(c.runId) : delItem(c)));
  const r = unirCorridas(destino, fuentes);
  if (r.errores.length) {
    console.log(`No pude unir las corridas en ${destino.runId}:\n- ${r.errores.join('\n- ')}`);
    process.exitCode = 1;
    return;
  }
  for (const c of fuentes) {
    escribirJson(archivoEstado(proyecto, c.runId), { ...c, actualizada: new Date().toISOString() });
    registrarCorrida({ runId: c.runId, proyecto, estado: c.estado, unidaEn: destino.runId, actualizada: new Date().toISOString() });
  }
  guardar(destino);
  registrarCorrida({ runId: destino.runId, proyecto, estado: destino.estado, sessionId: destino.sessionId, requerimiento: destino.requerimiento.slice(0, 200), creada: destino.creada, actualizada: destino.actualizada });
  await servidorArriba();
  await enviar({ evento: 'corridasUnidas', t: new Date().toISOString(), sesion: destino.sessionId, corrida: destino.runId, proyecto, unidas: r.unidas });
  console.log([
    `Uní ${r.unidas.length} corrida(s) en ${destino.runId} (${destino.requerimiento}): ${r.unidas.join(', ')}.`,
    `Quedan ${r.ajustes} ajuste(s) registrados; el historial, la conversación y los resultados anteriores se ven en el mismo dashboard.`,
    `Dashboard: ${url(destino.runId)}`,
    siguiente(destino),
  ].join('\n'));
}

function cargar(o) {
  const proyecto = raizProyecto(o.proyecto || process.cwd());
  const estado = o.corrida ? leerJson(archivoEstado(proyecto, o.corrida)) : cargarActual(proyecto);
  if (!estado) {
    console.log(`No hay corrida en ${proyecto}. Usa: pdd iniciar`);
    process.exitCode = 1;
  }
  return estado;
}

function estadoCmd(o) {
  const e = cargar(o);
  if (!e) return;
  if (o.json) return console.log(JSON.stringify(e, null, 2));
  console.log([
    `Corrida ${e.runId} · ${e.estado}${e.motivo ? ` (${e.motivo})` : ''}`,
    `Requerimiento: ${e.requerimiento || '(sin título)'}`,
    ...FASES.map((d) => {
      const f = e.fases[d.id];
      return `  ${d.id} ${d.nombre.padEnd(20)} ${f.estado.padEnd(15)} ${f.agente ?? ''}${f.intentos ? ` · intentos ${f.intentos}` : ''}${f.motivo && f.estado !== 'pendiente' ? ` · ${f.motivo}` : ''}`;
    }),
    `Dashboard: ${url(e.runId)}`,
  ].join('\n'));
}

function aprobarCmd(o) {
  const e = cargar(o);
  if (!e) return;
  aprobar(e, 'pdd', o.nota || 'aprobado desde la terminal');
  guardar(e);
  console.log(`Plan aprobado para ${e.runId}. ${siguiente(e)}`);
}

function guardarConsumo(e) {
  try {
    const c = consumoDe(e);
    if (c) escribirJson(path.join(dirCorrida(e.proyecto, e.runId), 'consumo.json'), c);
    return c;
  } catch {
    return null;
  }
}

function consumoCmd(o) {
  const e = cargar(o);
  if (!e) return;
  const c = guardarConsumo(e);
  if (!c) {
    console.log('No encontré el registro de Copilot CLI de esta corrida (~/.copilot/session-state/<sesión>/events.jsonl). El consumo solo se mide en sesiones de Copilot CLI.');
    process.exitCode = 1;
    return;
  }
  if (o.json) return console.log(JSON.stringify(c, null, 2));
  const fila = (fase, agente, intento, x) => `  ${fase.padEnd(4)} ${agente.padEnd(24)} ${String(intento).padEnd(3)} ${String(x.llamadas).padStart(4)} ${formatoTokens(x.entrada).padStart(9)} ${formatoTokens(x.salida).padStart(8)} ${x.creditos.toFixed(2).padStart(8)} ${(c.total.creditos ? Math.round((x.creditos / c.total.creditos) * 100) : 0).toString().padStart(4)}%`;
  console.log([
    `Consumo de la corrida ${e.runId} (${c.modelos.join(', ')})`,
    `  ${'Fase'.padEnd(4)} ${'Agente'.padEnd(24)} ${'#'.padEnd(3)} ${'Llam'.padStart(4)} ${'Entrada'.padStart(9)} ${'Salida'.padStart(8)} ${'Créditos'.padStart(8)} ${'%'.padStart(5)}`,
    fila('—', 'orquestador', '', c.orquestador),
    ...FASES.flatMap((d) => (c.fases[d.id]?.intentos ?? []).map((i) => fila(d.id, i.agente ?? '', i.intento, i))),
    ...(c.otros.llamadas ? [fila('—', 'otros subagentes', '', c.otros)] : []),
    fila('', 'TOTAL', '', c.total),
    `  ${Math.round((c.total.cache / (c.total.entrada || 1)) * 100)}% de la entrada vino de caché.`,
  ].join('\n'));
}

function cerrarCmd(o) {
  const e = cargar(o);
  if (!e) return;
  e.estado = 'cerrada';
  e.motivo = typeof o.motivo === 'string' ? o.motivo : e.motivo;
  e.cerrada = new Date().toISOString();
  guardar(e);
  guardarConsumo(e);
  registrarCorrida({ runId: e.runId, proyecto: e.proyecto, estado: e.estado, actualizada: e.actualizada });
  console.log(`Corrida ${e.runId} cerrada.`);
}

async function abrirCmd(o) {
  await servidorArriba();
  const e = cargarActual(raizProyecto(o.proyecto || process.cwd()));
  abrirNavegador(url(e?.runId));
  console.log(url(e?.runId));
}

function detectarCmd(o) {
  const proyecto = raizProyecto(o.proyecto || process.cwd());
  const agentes = detectarAgentes(proyecto);
  console.log(agentes.map((a) => `${a.origen.padEnd(8)} ${a.nombre.padEnd(28)} ${a.descripcion}`).join('\n') || 'No encontré agentes.');
  const cfg = resolver(proyecto, { preferido: o.preferir || 'claude' });
  console.log(`\n${cfg.existeArchivo ? `Configuración (${cfg.archivo}):` : 'Propuesta (sin archivo de configuración):'}\n${tablaFases(cfg)}`);
  [...cfg.errores, ...cfg.avisos].forEach((m) => console.log(`- ${m}`));
}

// La traza .md de la fase debe decir lo que verificó el pipeline (si no, el siguiente agente lee "sin ejecutar").
async function reescribirTraza(e, faseId) {
  try {
    const dir = dirCorrida(e.proyecto, e.runId);
    const archivoResp = path.join(dir, `${faseId}.respuesta.md`);
    const respuesta = fs.existsSync(archivoResp) ? fs.readFileSync(archivoResp, 'utf8') : '';
    const { textoTraza } = await import(pathToFileURL(path.join(RAIZ, 'hooks', 'observer-hook.mjs')).href);
    fs.writeFileSync(path.join(dir, nombreTraza(faseId)), textoTraza(e, faseId, e.contratos[faseId], respuesta));
    e.fases[faseId].traza = rutaTraza(e, faseId);
  } catch { /* la traza es informativa: si falla, la verificación ya quedó en el estado */ }
}

async function verificarCmd(o) {
  const e = cargar(o);
  if (!e) return;
  const faseId = typeof o.fase === 'string' ? o.fase.toUpperCase() : FASES.map((d) => d.id).find((id) => e.fases[id]?.estado === 'por_verificar');
  if (!['F5', 'F6'].includes(faseId)) {
    console.log(`No hay ninguna fase esperando verificación (solo F5 y F6 se verifican). ${siguiente(e)}`);
    return;
  }
  if (e.fases[faseId].estado !== 'por_verificar' && !o.fase) {
    console.log(`${faseId} está ${e.fases[faseId].estado}. ${siguiente(e)}`);
    return;
  }
  const plan = planVerificacion(e, faseId, { completo: Boolean(o.completo) });
  if (!plan.length) {
    console.log(`No sé cómo ${faseId === 'F5' ? 'compilar' : 'ejecutar las pruebas de'} este proyecto. Agrega "${faseId === 'F5' ? 'compilar' : 'probar'}: <comando>" en ${NOMBRE_CONFIG} y vuelve a ejecutar pdd verificar.`);
    process.exitCode = 1;
    return;
  }
  const comando = { cmd: plan.map((p) => (p.nombre ? `[${p.nombre}] ${p.comando.cmd}` : p.comando.cmd)).join(' ; ') };
  const log = path.join(dirCorrida(e.proyecto, e.runId), `${faseId}.verificacion.log`);
  await servidorArriba();
  const persistir = (ev) => (e.sessionId ? publicar(ev) : enviar(ev));
  await persistir({ evento: 'verificacionIniciada', t: new Date().toISOString(), sesion: e.sessionId, corrida: e.runId, fase: faseId, proyecto: e.proyecto, comando: comando.cmd });
  console.log(`Verificando ${faseId}: ${comando.cmd}\n(log: ${log})`);
  const r = await verificarRepos(e, faseId, plan, log);
  if (r.entorno) {
    e.fases[faseId].verificacion = r.verificacion;
    guardar(e);
    await persistir({ evento: 'verificacion', t: new Date().toISOString(), sesion: e.sessionId, corrida: e.runId, fase: faseId, proyecto: e.proyecto, comando: comando.cmd, decision: 'entorno', motivo: r.motivo, resultado: r.detalle, duracionMs: r.verificacion.duracionMs });
    console.log([
      `${faseId} · ⚠ ${r.motivo} (no cuenta como intento del agente; ${faseId} sigue esperando verificación)`,
      `\n${r.detalle}\n`,
      `[pipeline-de-desarrollo] Siguiente: no delegues ${faseId} otra vez. Muestra este error al usuario y pídele que corrija el entorno`,
      `(o que defina en ${NOMBRE_CONFIG} "java-home: <ruta del JDK>", o "${faseId === 'F5' ? 'compilar' : 'probar'}: <comando>"); después ejecuta de nuevo \`node "${path.join(RAIZ, 'bin', 'pdd.mjs')}" verificar\`.`,
    ].join('\n'));
    process.exitCode = 3;
    return;
  }
  const { ev, verificacion } = r;
  const texto = registrarVerificacion(e, faseId, ev, verificacion);
  await reescribirTraza(e, faseId);
  guardar(e);
  escribirJson(path.join(dirCorrida(e.proyecto, e.runId), `${faseId}.json`), e.contratos[faseId]);
  registrarCorrida({ runId: e.runId, proyecto: e.proyecto, estado: e.estado, actualizada: e.actualizada });
  await persistir({ evento: 'verificacion', t: new Date().toISOString(), sesion: e.sessionId, corrida: e.runId, fase: faseId, proyecto: e.proyecto, comando: comando.cmd, decision: ev.resultado, motivo: ev.motivo, resultado: ev.detalle ?? '', duracionMs: verificacion.duracionMs });
  console.log([
    `${faseId} · ${ev.resultado === 'ok' ? '✓' : '✗'} ${ev.motivo} (${Math.round(verificacion.duracionMs / 1000)} s)`,
    ev.detalle ? `\n${ev.detalle}\n` : '',
    `[pipeline-de-desarrollo] ${texto}`,
  ].filter(Boolean).join('\n'));
}

function nodoEnPath() {
  const nombre = process.platform === 'win32' ? 'node.exe' : 'node';
  for (const dir of String(process.env.PATH ?? '').split(path.delimiter)) {
    const candidato = path.join(dir.replace(/^"|"$/g, ''), nombre);
    if (dir && fs.existsSync(candidato)) return candidato;
  }
  return process.execPath;
}

function comandoHook(evento, matcher) {
  const nodo = nodoEnPath().replace(/'/g, "''");
  const hook = path.join(RAIZ, 'hooks', 'observer-hook.mjs').replace(/'/g, "''");
  return {
    type: 'command',
    powershell: `$n='${nodo}'; $h='${hook}'; if ((Test-Path $n) -and (Test-Path $h)) { & $n $h ${evento} }; exit 0`,
    bash: `n='${nodo.replace(/\\/g, '/')}'; h='${hook.replace(/\\/g, '/')}'; if [ -f "$n" ] && [ -f "$h" ]; then "$n" "$h" ${evento}; fi; exit 0`,
    timeoutSec: evento === 'preToolUse' ? 1800 : 30,
    ...(matcher ? { matcher } : {}),
  };
}

function escribirAgentesPdd(dirAgentes, solo = null) {
  const pdd = path.join(RAIZ, 'bin', 'pdd.mjs');
  fs.mkdirSync(dirAgentes, { recursive: true });
  const escritos = [];
  for (const a of fs.readdirSync(path.join(RAIZ, 'agents')).filter((x) => x.endsWith('.agent.md') && (!solo || solo.includes(x)))) {
    let texto = fs.readFileSync(path.join(RAIZ, 'agents', a), 'utf8')
      .replaceAll('{{PDD}}', `node "${pdd}"`)
      .replaceAll('{{PUERTO}}', String(PUERTO));
    if (a === 'pipeline-de-desarrollo.agent.md') texto = conModeloOrquestador(texto, modeloOrquestador(dirDatos()));
    fs.writeFileSync(path.join(dirAgentes, a), texto);
    escritos.push(path.join(dirAgentes, a));
  }
  return escritos;
}

async function instalar(o) {
  const { MATCHER_GOBERNADAS, MATCHER_POST } = await import(pathToFileURL(path.join(RAIZ, 'hooks', 'observer-hook.mjs')).href);
  const home = copilotHome();
  const dirHooks = path.join(home, 'hooks');
  const dirAgentes = path.join(home, 'agents');
  fs.mkdirSync(dirHooks, { recursive: true });
  fs.mkdirSync(dirAgentes, { recursive: true });
  const matcher = (e) => (o.completo || !EVENTOS_HERRAMIENTA.has(e) ? null : e === 'postToolUse' ? MATCHER_POST : MATCHER_GOBERNADAS);
  const hooks = Object.fromEntries(EVENTOS.map((e) => [e, [comandoHook(e, matcher(e))]]));
  fs.writeFileSync(path.join(dirHooks, ARCHIVO_HOOK), `${JSON.stringify({ version: 1, hooks }, null, 2)}\n`);
  const instalados = escribirAgentesPdd(dirAgentes);
  const mcps = registrarMcp();
  console.log(`Hooks: ${path.join(dirHooks, ARCHIVO_HOOK)}\nAgentes: ${instalados.join(', ')}\n${textoOrquestador().trim()}\nMCP ${MCP}: ${mcps.join(', ') || '(no registrado)'}\nReinicia Copilot CLI / recarga VS Code para que tome los cambios.`);
}

function desinstalar() {
  const home = copilotHome();
  fs.rmSync(path.join(home, 'hooks', ARCHIVO_HOOK), { force: true });
  for (const a of fs.readdirSync(path.join(RAIZ, 'agents')).filter((x) => x.endsWith('.agent.md'))) fs.rmSync(path.join(home, 'agents', a), { force: true });
  for (const r of registrosMcp()) {
    const j = leerJson(r.archivo);
    if (j?.[r.clave]?.[MCP]) { delete j[r.clave][MCP]; fs.writeFileSync(r.archivo, `${JSON.stringify(j, null, 2)}\n`); }
  }
  console.log('Hooks, agentes y MCP de pipeline-de-desarrollo eliminados (los datos en ~/.pipeline-de-desarrollo se conservan).');
}

// ---- Pruebas manuales (MCP pdd-pruebas) ----

const MCP = 'pdd-pruebas';
const servidorMcp = () => path.join(RAIZ, 'mcp', MCP, 'server.mjs');

// Copilot CLI (~/.copilot/mcp-config.json) y VS Code (mcp.json del usuario, si VS Code está instalado).
function registrosMcp() {
  const r = [{ archivo: path.join(copilotHome(), 'mcp-config.json'), clave: 'mcpServers', entrada: { type: 'local', command: process.execPath, args: [servidorMcp()], tools: ['*'] } }];
  const code = process.env.APPDATA ? path.join(process.env.APPDATA, 'Code', 'User') : path.join(os.homedir(), '.config', 'Code', 'User');
  if (fs.existsSync(code)) r.push({ archivo: path.join(code, 'mcp.json'), clave: 'servers', entrada: { type: 'stdio', command: process.execPath, args: [servidorMcp()] } });
  return r;
}

function registrarMcp() {
  const hechos = [];
  for (const r of registrosMcp()) {
    let j = {};
    if (fs.existsSync(r.archivo)) {
      j = leerJson(r.archivo);
      if (!j) { console.log(`⚠ ${r.archivo} no es JSON válido (¿tiene comentarios?): agrega a mano "${MCP}" en "${r.clave}".`); continue; }
    }
    j[r.clave] = { ...(j[r.clave] ?? {}), [MCP]: r.entrada };
    fs.mkdirSync(path.dirname(r.archivo), { recursive: true });
    fs.writeFileSync(r.archivo, `${JSON.stringify(j, null, 2)}\n`);
    hechos.push(r.archivo);
  }
  if (!fs.existsSync(path.join(RAIZ, 'mcp', MCP, 'node_modules'))) console.log(`⚠ Faltan dependencias del MCP: cd "${path.join(RAIZ, 'mcp', MCP)}"; pnpm install`);
  return hechos;
}

function envPruebas(proyecto) {
  const archivo = path.join(proyecto, '.pipeline-de-desarrollo', '.env');
  if (!fs.existsSync(archivo)) return null;
  const env = {};
  for (const l of fs.readFileSync(archivo, 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return env;
}

function rutaNavegador(env) {
  if (env.NAVEGADOR_RUTA) return fs.existsSync(env.NAVEGADOR_RUTA) ? env.NAVEGADOR_RUTA : null;
  const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const rel = {
    edge: ['Microsoft\\Edge\\Application\\msedge.exe'],
    chrome: ['Google\\Chrome\\Application\\chrome.exe'],
    brave: ['BraveSoftware\\Brave-Browser\\Application\\brave.exe'],
  };
  const orden = [String(env.NAVEGADOR || 'edge').toLowerCase(), 'edge', 'chrome', 'brave'];
  for (const n of orden) for (const r of rel[n] ?? []) for (const base of pf) {
    const c = path.join(base, r);
    if (fs.existsSync(c)) return c;
  }
  return null;
}

const OPCIONES_ENV = {
  'api-url': 'API_URL', 'auth-header': 'API_AUTH_HEADER', 'auth-desde-navegador': 'API_AUTH_DESDE_NAVEGADOR', 'auth-prefijo': 'API_AUTH_PREFIJO',
  headers: 'API_HEADERS', 'front-url': 'FRONT_URL', 'login-patron': 'LOGIN_PATRON', navegador: 'NAVEGADOR', 'navegador-ruta': 'NAVEGADOR_RUTA',
  hosts: 'HOSTS_PERMITIDOS', 'bd-host': 'BD_HOST', 'bd-puerto': 'BD_PUERTO', 'bd-nombre': 'BD_NOMBRE', 'bd-usuario': 'BD_USUARIO', 'bd-ssl': 'BD_SSL',
};

const USO_PRUEBAS = `Uso:
  pdd pruebas init        crea .env, datos.yml y datos-prueba.yml en .pipeline-de-desarrollo/ (excluido de git)
  pdd pruebas configurar  [--api-url <url>] [--auth-header <nombre>] [--auth-desde-navegador localStorage:clave] [--front-url <url>]
                          [--bd-host h --bd-puerto p --bd-nombre n --bd-usuario u] [--navegador edge|chrome|brave] [--hosts h1,h2]
                          [--placas "LRV469 (vigente), ANA101"] [--datos "documentos=1,2; polizas=P1"]
                          [--tablas "public.vehiculos: placa, estado; propietarios: *"] [--enmascarar "documento, correo"]
  pdd pruebas clave [--bd]  pide el valor del header de autenticación (o la clave de la BD) en una ventana, oculto; nunca por el chat
  pdd pruebas             muestra la configuración (sin secretos)`;

function archivoPruebas(proyecto, nombre) {
  return path.join(proyecto, '.pipeline-de-desarrollo', nombre);
}

function mostrarPruebas(proyecto) {
  const env = envPruebas(proyecto);
  if (!env) return console.log(`Pruebas manuales sin configurar en ${proyecto}.\n\n${USO_PRUEBAS}`);
  const v = (k) => env[k] || '(vacío)';
  const secreto = (k) => (env[k] ? `✓ guardado (${env[k].length} caracteres)` : '✗ falta');
  const leer = (n) => { try { return fs.readFileSync(archivoPruebas(proyecto, n), 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).join('\n'); } catch { return ''; } };
  console.log([
    `Pruebas manuales · ${path.join(proyecto, '.pipeline-de-desarrollo')}`,
    `  API_URL=${v('API_URL')}  autenticación: ${env.API_AUTH_VALOR ? `${env.API_AUTH_HEADER || 'Authorization'} ${secreto('API_AUTH_VALOR')}` : env.API_AUTH_DESDE_NAVEGADOR ? `desde el navegador (${env.API_AUTH_DESDE_NAVEGADOR})` : 'ninguna'}`,
    `  FRONT_URL=${v('FRONT_URL')}  navegador: ${env.NAVEGADOR || 'edge'}`,
    `  BD: ${env.BD_HOST ? `${env.BD_USUARIO || '?'}@${env.BD_HOST}:${env.BD_PUERTO || 5432}/${env.BD_NOMBRE || '?'} · clave ${secreto('BD_CLAVE')}` : '(sin base de datos)'}`,
    '', 'datos-prueba.yml:', leer(ARCHIVOS_PRUEBAS.datosPrueba).replace(/^/gm, '  ') || '  (vacío)',
    '', 'datos.yml:', leer(ARCHIVOS_PRUEBAS.datos).replace(/^/gm, '  ') || '  (vacío)',
  ].join('\n'));
}

function configurarPruebas(o, proyecto) {
  if (o.help) return console.log(USO_PRUEBAS);
  const secretos = ['auth-valor', 'bd-clave', 'clave', 'token'].filter((k) => o[k] !== undefined);
  if (secretos.length) {
    console.log(`✗ No pases secretos por la línea de comandos (--${secretos.join(', --')}): quedan en el historial y en el chat. Usa: pdd pruebas clave${secretos.includes('bd-clave') ? ' --bd' : ''}`);
    process.exitCode = 1;
    return;
  }
  crearPlantillas(proyecto);
  excluirDeGit(proyecto);
  const cambios = [];
  try {
    const valores = Object.fromEntries(Object.entries(OPCIONES_ENV).filter(([op]) => typeof o[op] === 'string').map(([op, k]) => [k, o[op].trim()]));
    const envArchivo = archivoPruebas(proyecto, ARCHIVOS_PRUEBAS.env);
    fs.writeFileSync(envArchivo, fijarEnv(fs.readFileSync(envArchivo, 'utf8'), valores));
    cambios.push(...Object.entries(valores).map(([k, v]) => `${k}=${v || '(vacío)'}`));

    const listas = {};
    if (typeof o.placas === 'string') listas.placas = partirLista(o.placas);
    if (typeof o.datos === 'string') {
      for (const parte of o.datos.split(';').map((x) => x.trim()).filter(Boolean)) {
        const i = parte.indexOf('=');
        if (i < 1) throw new Error(`--datos espera "nombre=valor1, valor2; otro=valor" y recibió "${parte}"`);
        listas[parte.slice(0, i).trim()] = partirLista(parte.slice(i + 1));
      }
    }
    if (Object.keys(listas).length) {
      const a = archivoPruebas(proyecto, ARCHIVOS_PRUEBAS.datosPrueba);
      fs.writeFileSync(a, fijarDatosPrueba(fs.readFileSync(a, 'utf8'), listas));
      cambios.push(...Object.entries(listas).map(([k, it]) => `${k}: ${it.map((x) => x.valor).join(', ')}`));
    }
    if (typeof o.tablas === 'string' || typeof o.enmascarar === 'string') {
      const a = archivoPruebas(proyecto, ARCHIVOS_PRUEBAS.datos);
      fs.writeFileSync(a, fijarTablas(fs.readFileSync(a, 'utf8'), typeof o.tablas === 'string' ? o.tablas : undefined, typeof o.enmascarar === 'string' ? o.enmascarar : undefined));
      if (typeof o.tablas === 'string') cambios.push(`tablas permitidas: ${o.tablas}`);
      if (typeof o.enmascarar === 'string') cambios.push(`enmascarar: ${o.enmascarar}`);
    }
  } catch (err) {
    console.log(`✗ ${err.message}`);
    process.exitCode = 1;
    return;
  }
  const env = envPruebas(proyecto);
  const falta = [];
  if (!env.API_URL && !env.FRONT_URL) falta.push('la URL del backend (API_URL) o del frontend (FRONT_URL)');
  if (env.API_URL && !env.API_AUTH_VALOR && !env.API_AUTH_DESDE_NAVEGADOR) falta.push('la autenticación del backend si la necesita: ejecuta "pdd pruebas clave" (abre una ventana para pegar el valor) o usa --auth-desde-navegador');
  if (env.BD_HOST && !env.BD_CLAVE) falta.push('la clave de la BD: ejecuta "pdd pruebas clave --bd"');
  if (env.FRONT_URL) falta.push('iniciar sesión en el navegador de pruebas: "pdd navegador"');
  console.log([
    cambios.length ? `✓ Guardado:\n${cambios.map((c) => `  ${c}`).join('\n')}` : 'Sin cambios.',
    ...(falta.length ? ['', 'Falta:', ...falta.map((f) => `  - ${f}`)] : ['', 'Listo para pruebas manuales.']),
  ].join('\n'));
}

// El valor secreto se escribe en una ventana propia (oculto) y va directo al .env: no pasa por el chat ni por el agente.
async function clavePruebas(o, proyecto) {
  const k = o.bd ? 'BD_CLAVE' : 'API_AUTH_VALOR';
  crearPlantillas(proyecto);
  excluirDeGit(proyecto);
  const envArchivo = archivoPruebas(proyecto, ARCHIVOS_PRUEBAS.env);
  const antes = envPruebas(proyecto)?.[k] ?? '';
  if (!process.stdin.isTTY && !o.ventana) {
    if (process.platform !== 'win32') { console.log(`Ejecuta "pdd pruebas clave${o.bd ? ' --bd' : ''}" en una terminal.`); process.exitCode = 1; return; }
    console.log(`Abrí una ventana para que el usuario escriba ${o.bd ? 'la clave de la BD' : 'el valor del header de autenticación'}. Esperando…`);
    await new Promise((ok) => {
      const linea = `start "pdd - clave de pruebas" /wait "${process.execPath}" "${path.join(RAIZ, 'bin', 'pdd.mjs')}" pruebas clave --ventana${o.bd ? ' --bd' : ''} --proyecto "${proyecto}"`;
      const p = spawn('cmd', ['/d', '/s', '/c', `"${linea}"`], { stdio: 'ignore', windowsVerbatimArguments: true });
      p.on('exit', ok);
      p.on('error', ok);
    });
    const despues = envPruebas(proyecto)?.[k] ?? '';
    if (despues && despues !== antes) console.log(`✓ ${k} guardado en .pipeline-de-desarrollo/.env (${despues.length} caracteres). Nadie más lo ve: solo el MCP pdd-pruebas.`);
    else { console.log(`✗ No se guardó ${k} (se cerró la ventana sin escribirlo). Pídele al usuario que lo intente de nuevo.`); process.exitCode = 1; }
    return;
  }
  const env = envPruebas(proyecto) ?? {};
  const header = env.API_AUTH_HEADER || 'Authorization';
  console.log(o.bd
    ? `Clave del usuario ${env.BD_USUARIO || '(BD_USUARIO)'} de la base de datos (solo lectura).`
    : `Valor completo del header "${header}" para ${env.API_URL || 'el backend'} (incluye "Bearer " si lo lleva).`);
  console.log('Se guarda en .pipeline-de-desarrollo/.env (excluido de git). El agente no lo ve; en la evidencia se enmascara.\n');
  let valor = '';
  try {
    valor = await leerOculto(o.bd ? 'Clave: ' : `${header}: `);
  } catch { /* cancelado */ }
  if (!o.bd) valor = valor.replace(new RegExp(`^${header.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*`, 'i'), '');
  if (!valor) console.log('No escribiste nada; no cambié el .env.');
  else {
    fs.writeFileSync(envArchivo, fijarEnv(fs.readFileSync(envArchivo, 'utf8'), { [k]: valor }));
    console.log(`✓ Guardado (${valor.length} caracteres).`);
  }
  if (o.ventana) await new Promise((r) => setTimeout(r, 1500));
}

async function pruebasCmd(o) {
  const proyecto = raizProyecto(o.proyecto || process.cwd());
  const sub = o._[1];
  if (sub === 'configurar') return configurarPruebas(o, proyecto);
  if (sub === 'clave') return clavePruebas(o, proyecto);
  if (sub !== 'init') return mostrarPruebas(proyecto);
  const creadas = crearPlantillas(proyecto);
  excluirDeGit(proyecto);
  console.log([
    creadas.length ? `Creados:\n${creadas.map((c) => `  ${c}`).join('\n')}` : 'Las plantillas ya existían (no se sobrescribieron).',
    '',
    '1. Llena .env (URLs, auth y un usuario de BD de SOLO lectura). El agente no lo lee: solo el MCP.',
    '2. En datos.yml define qué tablas/columnas puede consultar.',
    '3. En datos-prueba.yml deja las placas/datos que puede usar.',
    '4. pdd navegador  → abre el navegador de pruebas; inicia sesión tú y déjalo abierto.',
    '',
    'O díselo al orquestador en el chat y él usa "pdd pruebas configurar" y "pdd pruebas clave".',
  ].join('\n'));
}

function navegadorCmd(o) {
  const proyecto = raizProyecto(o.proyecto || process.cwd());
  const env = envPruebas(proyecto);
  if (!env) { console.log('Primero: pdd pruebas init (y llena .pipeline-de-desarrollo/.env)'); process.exitCode = 1; return; }
  const exe = rutaNavegador(env);
  if (!exe) { console.log('No encontré Edge, Chrome ni Brave. Pon la ruta en NAVEGADOR_RUTA del .env.'); process.exitCode = 1; return; }
  const puerto = Number(env.NAVEGADOR_PUERTO) || 9333;
  const perfil = path.join(os.homedir(), '.pipeline-de-desarrollo', 'navegador', crypto.createHash('sha1').update(proyecto.toLowerCase()).digest('hex').slice(0, 10));
  fs.mkdirSync(perfil, { recursive: true });
  const args = [`--remote-debugging-port=${puerto}`, '--remote-debugging-address=127.0.0.1', `--user-data-dir=${perfil}`, '--no-first-run', '--no-default-browser-check', env.FRONT_URL || 'about:blank'];
  spawn(exe, args, { detached: true, stdio: 'ignore' }).unref();
  console.log(`🌐 ${path.basename(exe)} abierto para pruebas (puerto ${puerto}, perfil propio).\nInicia sesión en ${env.FRONT_URL || 'la aplicación'} y déjalo abierto: el agente probador lo usa como tú.`);
}

async function servidorCmd() {
  await import(pathToFileURL(path.join(RAIZ, 'server', 'server.mjs')).href);
}

// ---- Azure DevOps ----

function orgDe(o, proyecto) {
  if (typeof o.org === 'string' && o.org) return o.org;
  const r = parsearRemoto(remoto(proyecto));
  if (r) return r.org;
  const conectadas = organizacionesConectadas();
  if (conectadas.length === 1) return conectadas[0];
  if (!conectadas.length) throw new Error('no hay ninguna organización de Azure DevOps conectada. Ejecuta: pdd azure conectar --org <organización>');
  throw new Error(`el remoto origin de este repositorio no es de Azure DevOps y tienes varias organizaciones conectadas (${conectadas.join(', ')}). Agrega --org <organización>.`);
}

// Lee el PAT sin mostrarlo en pantalla. También acepta el PAT por stdin (pdd azure conectar < archivo).
function leerOculto(pregunta) {
  return new Promise((ok, mal) => {
    const entrada = process.stdin;
    if (!entrada.isTTY) {
      let t = '';
      entrada.setEncoding('utf8');
      entrada.on('data', (c) => { t += c; });
      entrada.on('end', () => ok(t.trim()));
      entrada.on('error', mal);
      return;
    }
    process.stdout.write(pregunta);
    let t = '';
    entrada.setRawMode(true);
    entrada.resume();
    entrada.setEncoding('utf8');
    const fin = (valor, error) => {
      entrada.setRawMode(false);
      entrada.pause();
      entrada.removeListener('data', alTeclear);
      process.stdout.write('\n');
      if (error) mal(error); else ok(valor.trim());
    };
    function alTeclear(c) {
      for (const ch of c.replace(/\u001b\[20[01]~/g, '')) {
        if (ch === '\r' || ch === '\n') return fin(t);
        if (ch === '\u0003') return fin('', new Error('cancelado'));
        if (ch === '\u0008' || ch === '\u007f') { if (t) { t = t.slice(0, -1); process.stdout.write('\b \b'); } continue; }
        if (ch < ' ') continue;
        t += ch;
        process.stdout.write('*');
      }
      return undefined;
    }
    entrada.on('data', alTeclear);
  });
}

async function azureCmd(o) {
  const sub = o._[1] ?? 'estado';
  const proyecto = raizProyecto(o.proyecto || process.cwd());
  let org;
  try {
    org = orgDe(o, proyecto);
  } catch (err) {
    console.log(err.message);
    process.exitCode = 1;
    return;
  }
  if (sub === 'conectar') {
    console.log(`Organización: ${org}\nCrea un PAT en https://dev.azure.com/${org}/_usersSettings/tokens con los permisos:\n  · Work Items: Read\n  · Code: Read & Write\nSe guarda cifrado con DPAPI (solo tu usuario de Windows en este equipo puede leerlo) en ~/.pipeline-de-desarrollo/azure.json.`);
    const pat = await leerOculto('PAT: ');
    if (!pat) { console.log('No escribiste ningún PAT.'); process.exitCode = 1; return; }
    if (!/^[A-Za-z0-9]{40,100}$/.test(pat)) {
      console.log(`✗ Eso no parece un PAT (${pat.length} caracteres${/\s/.test(pat) ? ', con espacios' : ''}). Un PAT de Azure DevOps tiene entre 52 y 84 letras y números, sin espacios. Copia solo el token.`);
      process.exitCode = 1;
      return;
    }
    try {
      const { usuario } = await probar(org, pat);
      guardarPat(org, pat, usuario);
      console.log(`✓ Conectado a ${org}${usuario ? ` como ${usuario}` : ''}.`);
    } catch (err) {
      console.log(`✗ ${err.message}`);
      process.exitCode = 1;
    }
    return;
  }
  if (sub === 'olvidar') {
    olvidarPat(org);
    console.log(`PAT de ${org} eliminado.`);
    return;
  }
  const c = conexion(org);
  if (!c && !process.env.PDD_AZURE_PAT) {
    console.log(`Sin conexión a ${org}. Ejecuta: pdd azure conectar`);
    process.exitCode = 1;
    return;
  }
  try {
    const { usuario } = await probar(org);
    console.log(`✓ ${org}: conectado${usuario ? ` como ${usuario}` : ''}${c?.fecha ? ` (PAT guardado el ${c.fecha.slice(0, 10)})` : ''}.`);
  } catch (err) {
    console.log(`✗ ${org}: ${err.message}`);
    process.exitCode = 1;
  }
}

async function itemCmd(o) {
  const proyecto = raizProyecto(o.proyecto || process.cwd());
  const id = o._[1];
  if (!id) { console.log('Uso: pdd item <número> [--json] [--org <organización>]'); process.exitCode = 1; return; }
  try {
    const w = await leerItem(orgDe(o, proyecto), id);
    console.log(o.json ? JSON.stringify(w, null, 2) : markdownItem(w));
  } catch (err) {
    console.log(`No pude leer el work item ${id}: ${err.message}`);
    process.exitCode = 1;
  }
}

// Corrida de varios repos: --repo <nombre> entrega uno; sin --repo (o --repo todos) entrega todos con la misma rama.
function repoPedido(o, e) {
  const nombre = typeof o.repo === 'string' ? o.repo : undefined;
  if (nombre && nombre.toLowerCase() !== 'todos') return { nombre };
  return { todos: esMultiRepo(e) };
}

async function entregarTodosCmd(o, e, eventos, modo) {
  const p = await prepararPr(e, eventos);
  if (p.bloqueo) { console.log(`No se puede entregar: ${p.bloqueo}`); process.exitCode = 1; return; }
  if (modo === 'pr' && typeof o.destino !== 'string') {
    console.log([
      `Falta --destino (se usa la misma en todos los repos)${p.porDefecto ? `; por defecto en ${p.repo}: ${p.porDefecto}` : ''}.`,
      `Rama origen común propuesta: ${p.ramaComun}`,
      'Repos de la corrida:',
      ...p.repos.map((r) => `  ${r.nombre.padEnd(30)} rama ${r.ramaActual} · ${r.cambios} cambio(s), ${r.delRun} de la corrida${r.pr ? ` · PR ${r.pr.url}` : r.entrega ? ` · entregado (${r.entrega.modo} ${r.entrega.commit})` : ''}`),
      '',
      'Uso: pdd entregar --modo pr --destino <rama> [--origen <rama>] [--titulo "..."]  (o --repo <nombre> para uno solo)',
    ].join('\n'));
    process.exitCode = 2;
    return;
  }
  await servidorArriba();
  const publicarRes = async (x, m) => {
    const ev = m === 'pr'
      ? { evento: 'prCreado', t: new Date().toISOString(), sesion: e.sessionId, corrida: e.runId, proyecto: e.proyecto, fase: 'cierre', repo: x.repo, pr: x.id, url: x.url, origen: x.origen, destino: x.destino, existente: Boolean(x.existente), archivos: x.archivos }
      : { evento: 'entregaHecha', t: new Date().toISOString(), sesion: e.sessionId, corrida: e.runId, proyecto: e.proyecto, fase: 'cierre', repo: x.repo, modo: m, rama: x.rama, commit: x.commit, archivos: x.archivos };
    await (e.sessionId ? publicar(ev) : enviar(ev));
  };
  const linea = (x) => (x.url ? `  ✓ ${x.repo}: PR #${x.id} ${x.origen} → ${x.destino} ${x.url}` : `  ✓ ${x.repo}: commit ${x.commit} en ${x.rama}${modo === 'push' ? ' y push' : ' (local)'} · ${x.archivos.length} archivo(s)`);
  try {
    const r = await entregarTodo(e, { modo, origen: typeof o.origen === 'string' ? o.origen : p.ramaComun, titulo: typeof o.titulo === 'string' ? o.titulo : p.titulo, destino: o.destino }, eventos);
    for (const x of r.resultados) await publicarRes(x, modo);
    console.log([`✓ Entregados ${r.resultados.length} repo(s) en la rama ${r.rama}:`, ...r.resultados.map(linea)].join('\n'));
  } catch (err) {
    for (const x of (err.resultados ?? []).filter((y) => y.ok)) await publicarRes(x, modo);
    console.log(`✗ No se pudo entregar todo: ${err.message}`);
    process.exitCode = 1;
  }
}

async function prCmd(o) {
  const e = cargar(o);
  if (!e) return;
  const eventos = e.sessionId ? leerSesion(e.sessionId, e.creada) : [];
  const pedido = repoPedido(o, e);
  if (pedido.todos) return entregarTodosCmd(o, e, eventos, 'pr');
  let p;
  try { p = await prepararPr(e, eventos, { repo: pedido.nombre }); } catch (err) { console.log(err.message); process.exitCode = 1; return; }
  if (p.pr?.url) { console.log(`La corrida ya tiene PR #${p.pr.id}: ${p.pr.url}`); return; }
  if (p.bloqueo || p.error) { console.log(`No se puede crear el PR: ${p.bloqueo ?? p.error}`); process.exitCode = 1; return; }
  if (typeof o.destino !== 'string') {
    console.log([
      `Falta --destino. Ramas de ${p.azure.repo}${p.porDefecto ? ` (por defecto: ${p.porDefecto})` : ''}: ${p.ramas.slice(0, 40).join(', ')}${p.ramas.length > 40 ? ', …' : ''}`,
      `Rama origen propuesta: ${p.origen} (actual: ${p.ramaActual})`,
      'Archivos con cambios:',
      ...p.archivos.map((a) => `  ${a.delRun ? '[x]' : '[ ]'} ${a.estado.padEnd(10)} ${a.ruta}`),
      '',
      'Uso: pdd pr --destino <rama> [--origen <rama>] [--titulo "..."] [--todos]  ([x] = los que tocó la corrida; --todos incluye también los [ ])',
    ].join('\n'));
    process.exitCode = 2;
    return;
  }
  const archivos = p.archivos.filter((a) => o.todos || a.delRun).map((a) => a.ruta);
  try {
    await servidorArriba();
    const pr = await crearPrCorrida(e, { destino: o.destino, origen: typeof o.origen === 'string' ? o.origen : p.origen, titulo: typeof o.titulo === 'string' ? o.titulo : p.titulo, archivos, repo: pedido.nombre });
    const ev = { evento: 'prCreado', t: new Date().toISOString(), sesion: e.sessionId, corrida: e.runId, proyecto: e.proyecto, fase: 'cierre', ...(pr.repo ? { repo: pr.repo } : {}), pr: pr.id, url: pr.url, origen: pr.origen, destino: pr.destino, existente: Boolean(pr.existente), archivos: pr.archivos };
    await (e.sessionId ? publicar(ev) : enviar(ev));
    console.log(`✓ PR #${pr.id} ${pr.existente ? 'ya existía' : 'creado'}: ${pr.origen} → ${pr.destino}\n${pr.url}`);
  } catch (err) {
    console.log(`✗ No se pudo crear el PR: ${err.message}`);
    process.exitCode = 1;
  }
}

// Cómo se entrega esta corrida al final: pr (por defecto), push (commit y push sin PR) o commit (solo commit local).
function entregaCmd(o) {
  const e = cargar(o);
  if (!e) return;
  const modo = String(o._[1] ?? '').toLowerCase();
  if (!TEXTO_ENTREGA[modo]) {
    console.log(`Entrega de ${e.runId}: ${e.modoEntrega ?? 'pr'} (${TEXTO_ENTREGA[e.modoEntrega ?? 'pr']})\nUso: pdd entrega pr|push|commit [--corrida <id>]`);
    if (o._[1]) process.exitCode = 1;
    return;
  }
  if (e.pr?.url) { console.log(`La corrida ya tiene PR: ${e.pr.url}`); process.exitCode = 1; return; }
  e.modoEntrega = modo;
  guardar(e);
  console.log(`✓ Entrega de ${e.runId}: ${TEXTO_ENTREGA[modo]}. El usuario la confirma en el dashboard (Aceptación y entrega) después de aceptar la funcionalidad.`);
}

// Solo el usuario: el hook niega este comando a los agentes.
async function entregarCmd(o) {
  const e = cargar(o);
  if (!e) return;
  const modo = String(typeof o.modo === 'string' ? o.modo : e.modoEntrega ?? 'pr').toLowerCase();
  if (modo === 'pr') return prCmd(o);
  if (!['push', 'commit'].includes(modo)) { console.log('Uso: pdd entregar [--modo pr|push|commit] [--origen <rama>] [--titulo "..."] [--todos] [--repo <nombre>|todos]'); process.exitCode = 1; return; }
  const eventos = e.sessionId ? leerSesion(e.sessionId, e.creada) : [];
  const pedido = repoPedido(o, e);
  if (pedido.todos) return entregarTodosCmd(o, e, eventos, modo);
  let p;
  try { p = await prepararPr(e, eventos, { repo: pedido.nombre }); } catch (err) { console.log(err.message); process.exitCode = 1; return; }
  if (p.bloqueo) { console.log(`No se puede entregar: ${p.bloqueo}`); process.exitCode = 1; return; }
  const archivos = p.archivos.filter((a) => o.todos || a.delRun).map((a) => a.ruta);
  try {
    await servidorArriba();
    const r = await entregarCorrida(e, { modo, origen: typeof o.origen === 'string' ? o.origen : p.origen, titulo: typeof o.titulo === 'string' ? o.titulo : p.titulo, archivos, repo: pedido.nombre });
    const ev = { evento: 'entregaHecha', t: new Date().toISOString(), sesion: e.sessionId, corrida: e.runId, proyecto: e.proyecto, fase: 'cierre', ...(r.repo ? { repo: r.repo } : {}), modo, rama: r.rama, commit: r.commit, archivos: r.archivos };
    await (e.sessionId ? publicar(ev) : enviar(ev));
    console.log(`✓ Commit ${r.commit} en ${r.rama}${modo === 'push' ? ' y push a origin' : ' (local, sin push)'} · ${r.archivos.length} archivo(s)`);
  } catch (err) {
    console.log(`✗ No se pudo entregar: ${err.message}`);
    process.exitCode = 1;
  }
}

// Solo el usuario: el hook niega este comando a los agentes.
async function escrituraCmd(o) {
  const e = cargar(o);
  if (!e) return;
  const modo = o._[1];
  if (!['docs', 'no'].includes(modo)) {
    console.log('Uso: pdd escritura docs|no [--corrida <id>]\n  docs  los agentes pueden escribir documentos (.md, diagramas) aunque no haya fase en curso\n  no    vuelve a solo lectura');
    process.exitCode = 1;
    return;
  }
  const accion = modo === 'docs' ? 'escritura' : 'solo-lectura';
  await servidorArriba();
  try {
    const r = await fetch(`http://127.0.0.1:${PUERTO}/api/corridas/${encodeURIComponent(e.runId)}/${accion}`, {
      method: 'POST', headers: { 'x-pdd': '1', 'content-type': 'application/json' }, body: JSON.stringify({ texto: typeof o.nota === 'string' ? o.nota : '' }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  } catch (err) {
    console.log(`✗ No se pudo cambiar el permiso: ${err.message}`);
    process.exitCode = 1;
    return;
  }
  console.log(modo === 'docs'
    ? `✍ ${e.runId}: los agentes ya pueden escribir documentos (.md, diagramas). El código sigue gobernado por las fases. Vuelve con: pdd escritura no`
    : `🔒 ${e.runId}: solo lectura fuera de las fases que permiten escribir.`);
}

// pdd agentes [instalar <nombres|todos> [--proyecto <ruta>] [--forzar]]
function agentesCmd(o) {
  const proyecto = raizProyecto(o.proyecto || process.cwd());
  const cat = leerCatalogo();
  if (o._[1] === 'instalar') {
    const pedidos = o._.slice(2).flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean);
    const nombres = pedidos.some((x) => /^(todos|todo|all)$/i.test(x)) ? Object.keys(cat.agentes) : pedidos;
    if (!nombres.length) { console.log(`Uso: pdd agentes instalar <nombres|todos> [--proyecto <ruta>] [--forzar]\n  hay: ${Object.keys(cat.agentes).join(', ')}`); process.exitCode = 1; return; }
    let r;
    try {
      r = instalarAgentes(cat, proyecto, nombres, { forzar: Boolean(o.forzar) });
    } catch (err) {
      console.log(`✗ ${err.message}`);
      process.exitCode = 1;
      return;
    }
    console.log([
      `✓ ${nombres.join(', ')} en ${proyecto}`,
      r.copiados.length ? `  copiado (${r.copiados.length}):\n${r.copiados.map((x) => `    ${x}`).join('\n')}` : '  no faltaba nada',
      r.omitidos.length ? `  ya existían, no los toqué (${r.omitidos.length}; --forzar los reemplaza):\n${r.omitidos.map((x) => `    ${x}`).join('\n')}` : '',
      '  Recarga Copilot (reinicia la CLI o recarga VS Code) para que los vea; pdd detectar muestra la configuración del pipeline.',
    ].filter(Boolean).join('\n'));
    return;
  }
  const filas = estadoEn(cat, proyecto).map((a) => `  ${a.instalado ? '✓' : '·'} ${a.nombre.padEnd(16)} [${a.origen}] ${a.descripcion}${!a.instalado && a.faltan.length < 30 ? ` (faltan ${a.faltan.length})` : ''}`);
  console.log([`Catálogo de agentes (✓ = ya está en ${proyecto}):`, ...filas, '  Instalar: pdd agentes instalar <nombres|todos> [--forzar]'].join('\n'));
}

const AYUDA = `pdd <comando>
  iniciar [--fases plan,implementar,...] [--titulo "..."] [--item <n>] [--guardar-config] [--preferir claude|github] [--nueva]   crea una corrida solo con las fases pedidas (plan, seguridad-plan, implementar, pruebas, sast, revision, pruebas-manuales; sin --fases van todas) (--item lee el work item de Azure DevOps; si hay una corrida abierta sin PR no inicia otra salvo con --nueva)
  estado [--json]          fases y resultado de la corrida actual
  agregar --fases <claves> [--corrida <id>]   suma fases a la corrida (p. ej. pruebas-manuales) sin perder lo hecho
  ajustar --pedido "..." [--replanear]        cambio pedido sobre lo ya hecho: repite implementación (o plan) y lo que sigue, en la misma corrida
  unir --item <n> | --corridas <ids> [--en <id>]   une en una sola corrida (la actual por defecto) las corridas del mismo requerimiento
  modelo [<fase|todas|orquestador> <modelo|sesion|recomendado>] [--effort <nivel>]   ve o cambia el modelo y el esfuerzo de cada fase o del orquestador (ahorro de créditos)
  aprobar                  aprueba el plan manualmente (solo humano)
  escritura docs|no        permite (o quita) que los agentes escriban documentos entre fases (solo humano)
  verificar [--fase F5|F6] compila (F5) o ejecuta pruebas y cobertura (F6) y decide el gate
  consumo [--json]         tokens y créditos por fase, agente e intento (sesiones de Copilot CLI)
  pr [--destino <rama>] [--origen <rama>] [--titulo "..."] [--todos] [--repo <nombre>|todos]   commit, push y pull request en Azure DevOps (varios repos: uno o todos con la misma rama)
  entrega pr|push|commit           cómo se entrega esta corrida (por defecto: "entrega" del .yml, o pr)
  entregar [--modo push|commit] [--origen <rama>] [--titulo "..."] [--todos] [--repo <nombre>|todos]   entrega sin PR: commit y push, o solo commit (solo el usuario)
  cerrar [--motivo "..."]  cierra la corrida actual
  abrir                    abre el dashboard
  detectar                 lista agentes y la configuración resuelta
  agentes [instalar <nombres|todos>] [--forzar]   catálogo del equipo (archi, builder, ranger, epicureo, agent-security): los copia con sus skills al proyecto
  azure conectar|estado|olvidar [--org <org>]   PAT de Azure DevOps (se guarda cifrado con DPAPI)
  item <n> [--json]        muestra un work item (HU, HT, bug, tarea…) de Azure DevOps
  pruebas init             plantillas de pruebas manuales (.env, datos.yml, datos-prueba.yml) en .pipeline-de-desarrollo/
  pruebas configurar ...   guarda URLs, BD, placas/datos y tablas permitidas sin editar archivos (pdd pruebas configurar --help)
  pruebas clave [--bd]     abre una ventana para escribir, oculto, el valor del header de auth (o la clave de la BD)
  navegador                abre Edge/Chrome/Brave de pruebas (perfil propio) para que inicies sesión y el agente lo use
  servidor                 levanta el servidor en primer plano
  instalar [--completo]    hooks, agentes y MCP pdd-pruebas en ~/.copilot y VS Code (--completo registra también lecturas; más lento)
  desinstalar              quita hooks, agentes y MCP`;

const COMANDOS = { iniciar, agregar: agregarCmd, ajustar: ajustarCmd, unir: unirCmd, estado: estadoCmd, modelo: modeloCmd, aprobar: aprobarCmd, escritura: escrituraCmd, verificar: verificarCmd, consumo: consumoCmd, pr: prCmd, entrega: entregaCmd, entregar: entregarCmd, cerrar: cerrarCmd, abrir: abrirCmd, detectar: detectarCmd, agentes: agentesCmd, azure: azureCmd, item: itemCmd, pruebas: pruebasCmd, navegador: navegadorCmd, instalar, desinstalar, servidor: servidorCmd };

const o = opciones(process.argv.slice(2));
const cmd = COMANDOS[o._[0]];
if (!cmd) console.log(AYUDA);
else await cmd(o);
