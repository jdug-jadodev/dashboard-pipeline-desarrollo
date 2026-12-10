// Consumo de tokens y créditos de una corrida, leído del registro de sesión de Copilot CLI
// (~/.copilot/session-state/<sessionId>/events.jsonl): una entrada session.usage_record por llamada al modelo.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IDS_HISTORICOS as IDS } from './fases.mjs';

const HOLGURA = 5000;
const cache = new Map();

export function archivoSesionCopilot(sessionId) {
  const home = process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot');
  return path.join(home, 'session-state', String(sessionId).replace(/[^\w.-]/g, '_'), 'events.jsonl');
}

const vacio = () => ({ llamadas: 0, entrada: 0, salida: 0, cache: 0, razonamiento: 0, creditos: 0, modeloMs: 0, modelos: {} });

function sumar(a, u) {
  a.llamadas += 1;
  a.entrada += u.inputTokens || 0;
  a.salida += u.outputTokens || 0;
  a.cache += u.cacheReadTokens || 0;
  a.razonamiento += u.reasoningTokens || 0;
  a.creditos += (u.copilotUsage?.totalNanoAiu || 0) / 1e9;
  a.modeloMs += u.duration || 0;
  if (u.model) {
    const k = u.reasoningEffort ? `${u.model} · ${u.reasoningEffort}` : u.model;
    a.modelos[k] = (a.modelos[k] ?? 0) + 1;
  }
  return a;
}

function redondear(a) {
  return { ...a, creditos: Math.round(a.creditos * 100) / 100 };
}

function leerEventos(texto) {
  const usos = [];
  const subagentes = new Map();
  for (const linea of texto.split('\n')) {
    if (!linea.includes('"session.usage_record"') && !linea.includes('"subagent.started"') && !linea.includes('"subagent.completed"')) continue;
    let ev;
    try { ev = JSON.parse(linea); } catch { continue; }
    const t = Date.parse(ev.timestamp);
    if (ev.type === 'session.usage_record' && ev.data?.usage) usos.push({ t, u: ev.data.usage });
    else if (ev.type === 'subagent.started') {
      subagentes.set(ev.data?.toolCallId ?? ev.agentId, { agentId: ev.agentId, agente: ev.data?.agentName, inicio: t, fin: Infinity });
    } else if (ev.type === 'subagent.completed') {
      const s = subagentes.get(ev.data?.toolCallId ?? ev.agentId);
      if (s) Object.assign(s, { fin: t, tokensReportados: ev.data?.totalTokens ?? null, herramientas: ev.data?.totalToolCalls ?? null });
    }
  }
  return { usos, subagentes: [...subagentes.values()] };
}

// Ventanas de cada intento de fase: historial (intentos cerrados) más el intento en curso.
function ventanasDeFases(estado) {
  const v = [];
  for (const id of IDS) {
    const f = estado.fases?.[id];
    if (!f) continue;
    const agente = norm(f.agenteReal || f.agente);
    for (const h of f.historial ?? []) v.push({ fase: id, agente, intento: h.intento, inicio: Date.parse(h.inicio), fin: Date.parse(h.fin) || Infinity });
    if (f.estado === 'en_curso' && f.inicio && !(f.historial ?? []).some((h) => h.intento === f.intentos)) {
      v.push({ fase: id, agente, intento: f.intentos, inicio: Date.parse(f.inicio), fin: Infinity });
    }
  }
  return v;
}

const norm = (n) => String(n ?? '').toLowerCase().replace(/^(claude|github|usuario):/, '').trim();

function finCorrida(estado) {
  if (estado.cerrada) return Date.parse(estado.cerrada);
  if (['interrumpida', 'detenida'].includes(estado.estado)) return Date.parse(estado.actualizada);
  return Infinity;
}

export function calcularConsumo(estado, texto) {
  const { usos, subagentes } = leerEventos(texto);
  const desde = Date.parse(estado.creada) - HOLGURA;
  const hasta = finCorrida(estado) + HOLGURA;
  const ventanas = ventanasDeFases(estado);
  for (const s of subagentes) {
    const w = ventanas.find((x) => (!x.agente || !s.agente || x.agente === norm(s.agente)) && s.inicio >= x.inicio - HOLGURA && s.inicio <= x.fin + HOLGURA);
    if (w) Object.assign(s, { fase: w.fase, intento: w.intento });
  }
  const total = vacio();
  const orquestador = vacio();
  const otros = vacio();
  const fases = {};
  const porOrigen = new Map();
  for (const { t, u } of usos) {
    const origen = u.accounting?.sourceSessionId;
    const principal = !origen || origen === estado.sessionId;
    let s = principal ? null : porOrigen.get(origen);
    if (!principal && !s) {
      s = subagentes.filter((x) => t >= x.inicio && t <= x.fin + HOLGURA).sort((a, b) => b.inicio - a.inicio)[0] ?? null;
      if (s) porOrigen.set(origen, s);
    }
    const ref = s ? s.inicio : t;
    if (ref < desde || ref > hasta) continue;
    sumar(total, u);
    if (principal) { sumar(orquestador, u); continue; }
    if (!s?.fase) { sumar(otros, u); continue; }
    const f = (fases[s.fase] ??= { agente: s.agente, ...vacio(), intentos: {} });
    sumar(f, u);
    const i = (f.intentos[s.intento] ??= { intento: s.intento, agente: s.agente, ...vacio(), duracionMs: 0 });
    sumar(i, u);
    i.duracionMs = Number.isFinite(s.fin) ? s.fin - s.inicio : null;
  }
  const modelos = [...new Set(usos.map((x) => x.u.model).filter(Boolean))];
  return {
    fuente: 'copilot-cli',
    calculado: new Date().toISOString(),
    modelos,
    total: redondear(total),
    orquestador: redondear(orquestador),
    otros: redondear(otros),
    fases: Object.fromEntries(Object.entries(fases).map(([id, f]) => [id, { ...redondear(f), intentos: Object.values(f.intentos).map(redondear) }])),
  };
}

// Devuelve null si no hay registro de Copilot CLI para la sesión (VS Code / IntelliJ sin CLI).
export function consumoDe(estado) {
  if (!estado?.sessionId) return null;
  const archivo = archivoSesionCopilot(estado.sessionId);
  let st;
  try { st = fs.statSync(archivo); } catch { return null; }
  const clave = `${archivo}|${estado.runId}`;
  const firma = `${st.size}|${st.mtimeMs}|${estado.actualizada}`;
  const previo = cache.get(clave);
  if (previo?.firma === firma) return previo.consumo;
  const consumo = calcularConsumo(estado, fs.readFileSync(archivo, 'utf8'));
  cache.set(clave, { firma, consumo });
  return consumo;
}

// Tamaño del contexto del chat en su última llamada al modelo (entrada + caché leída + caché escrita).
// Solo se lee la cola del registro: basta con el último usage_record de la sesión principal.
export function contextoSesion(sessionId, bytes = 2 * 1024 * 1024) {
  if (!sessionId) return null;
  let texto;
  try {
    const fd = fs.openSync(archivoSesionCopilot(sessionId), 'r');
    try {
      const { size } = fs.fstatSync(fd);
      const n = Math.min(size, bytes);
      const buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, size - n);
      texto = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch { return null; }
  const lineas = texto.split('\n');
  for (let i = lineas.length - 1; i >= 0; i--) {
    if (!lineas[i].includes('"session.usage_record"')) continue;
    let u;
    try { u = JSON.parse(lineas[i]).data?.usage; } catch { continue; }
    const origen = u?.accounting?.sourceSessionId;
    if (!u || (origen && origen !== sessionId)) continue;
    return { tokens: (u.inputTokens || 0) + (u.cacheReadTokens || 0) + (u.cacheWriteTokens || 0), modelo: u.model ?? null };
  }
  return null;
}

export function formatoTokens(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)} M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} mil`;
  return String(n);
}
