// Conversación de una corrida: lo que preguntan los agentes y lo que contesta el usuario, cada intercambio en su fase.
// Fuentes: eventos del hook (ask_user, mensajes del usuario, contratos) y, si existe, el registro de Copilot CLI
// (texto del orquestador al que el usuario respondió en el chat). Los prompts internos entre agentes no se muestran.

import fs from 'node:fs';
import { IDS_HISTORICOS as IDS } from './fases.mjs';
import { archivoSesionCopilot } from './consumo.mjs';
import { extraer } from './contrato.mjs';

export const RE_PREGUNTA = /^(ask_user|askuser|ask_questions|askquestions|vscode_askquestions|askuserquestion)$/i;
export const ANTES_DE_INICIAR_MS = 30 * 60000;
// Desde cuándo leer eventos: lo que se habló justo antes de `pdd iniciar` también es parte de la corrida.
export const desdeConversacion = (estado) => (estado.creada ? new Date(Date.parse(estado.creada) - ANTES_DE_INICIAR_MS).toISOString() : undefined);
const RE_SISTEMA = /^\s*<system_notification>/i;
const cache = new Map();

function json(s) {
  if (s && typeof s === 'object') return s;
  try { return JSON.parse(s); } catch { return null; }
}

function cadenaJson(crudo) {
  try { return JSON.parse(`"${crudo}"`); } catch { return crudo.replace(/\\n/g, '\n').replace(/\\"/g, '"'); }
}

// Los args pueden venir recortados (JSON inválido): se rescatan el mensaje y los campos con expresiones regulares.
function camposDe(schema) {
  return Object.entries(schema?.properties ?? {}).map(([id, c]) => ({
    id,
    titulo: c.title ?? id,
    descripcion: c.description ?? '',
    tipo: c.type ?? 'string',
    opciones: [
      ...(c.oneOf ?? []).map((o) => ({ valor: String(o.const), titulo: o.title ?? String(o.const) })),
      ...(c.enum ?? []).map((v, i) => ({ valor: String(v), titulo: c.enumNames?.[i] ?? String(v) })),
      ...(c.items?.anyOf ?? []).map((o) => ({ valor: String(o.const), titulo: o.title ?? String(o.const) })),
      ...(c.items?.enum ?? []).map((v) => ({ valor: String(v), titulo: String(v) })),
    ],
  }));
}

export function preguntaDe(args) {
  const a = json(args);
  if (a) {
    const preguntas = Array.isArray(a.questions) ? a.questions : null;
    const texto = a.message ?? a.question ?? (preguntas ? preguntas.map((q) => q.question ?? q.header).filter(Boolean).join('\n\n') : '');
    const campos = a.requestedSchema ? camposDe(a.requestedSchema)
      : preguntas ? preguntas.map((q, i) => ({ id: q.header ?? `p${i + 1}`, titulo: q.question ?? q.header ?? `Pregunta ${i + 1}`, descripcion: '', tipo: 'string', opciones: (q.options ?? []).map((o) => ({ valor: String(o.label ?? o), titulo: String(o.label ?? o) })) }))
        : [];
    return { texto: String(texto ?? ''), campos, recortada: false };
  }
  const s = String(args ?? '');
  const m = s.match(/"(?:message|question)"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  const campos = [];
  const props = s.indexOf('"properties"');
  if (props >= 0) {
    for (const c of s.slice(props).matchAll(/"([\w-]+)"\s*:\s*\{\s*"type"\s*:\s*"(\w+)"(?:\s*,\s*"title"\s*:\s*"((?:[^"\\]|\\.)*)")?/g)) {
      campos.push({ id: c[1], titulo: c[3] ? cadenaJson(c[3]) : c[1], descripcion: '', tipo: c[2], opciones: [] });
    }
  }
  return { texto: m ? cadenaJson(m[1]) : s, campos, recortada: true };
}

// "User responded: a=x, b=y, z" → campos, usando los ids del formulario para no partir valores que tienen comas.
export function respuestaDe(resultado, campos = []) {
  const cuerpo = String(resultado ?? '').replace(/^\s*User (responded|answered)\s*:\s*/i, '').trim();
  if (/^User (declined|cancel)/i.test(cuerpo)) return { texto: 'El usuario no respondió el formulario (lo cerró).', campos: [], rechazada: true };
  const obj = json(cuerpo);
  const titulo = (c, v) => {
    if (typeof v === 'boolean' || v === 'true' || v === 'false') return String(v) === 'true' ? 'Sí' : 'No';
    return c?.opciones?.find((o) => o.valor === String(v))?.titulo ?? String(v);
  };
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    return { texto: '', campos: Object.entries(obj).map(([id, v]) => { const c = campos.find((x) => x.id === id); return { id, titulo: c?.titulo ?? id, valor: titulo(c, Array.isArray(v) ? v.join(', ') : v) }; }) };
  }
  const marcas = campos
    .map((c) => ({ c, m: new RegExp(`(?:^|,\\s*)${c.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}=`).exec(cuerpo) }))
    .filter((x) => x.m)
    .sort((a, b) => a.m.index - b.m.index);
  if (!marcas.length) return { texto: cuerpo, campos: [] };
  const lista = marcas.map((x, i) => {
    const desde = x.m.index + x.m[0].length;
    const hasta = i + 1 < marcas.length ? marcas[i + 1].m.index : cuerpo.length;
    return { id: x.c.id, titulo: x.c.titulo, valor: titulo(x.c, cuerpo.slice(desde, hasta).trim()) };
  });
  return { texto: cuerpo.slice(0, marcas[0].m.index).replace(/,\s*$/, '').trim(), campos: lista.filter((x) => x.valor !== '') };
}

// Mensajes del orquestador en el registro de Copilot CLI (si la corrida corrió ahí). Se cachea por tamaño del archivo.
export function mensajesCopilot(sessionId) {
  if (!sessionId) return [];
  const archivo = archivoSesionCopilot(sessionId);
  let st;
  try { st = fs.statSync(archivo); } catch { return []; }
  const previo = cache.get(archivo);
  if (previo && previo.tam === st.size) return previo.lista;
  const lista = [];
  for (const linea of fs.readFileSync(archivo, 'utf8').split('\n')) {
    if (!linea.includes('"assistant.message"')) continue;
    let ev;
    try { ev = JSON.parse(linea); } catch { continue; }
    const texto = String(ev.data?.content ?? '').trim();
    if (ev.type === 'assistant.message' && !ev.agentId && texto) lista.push({ t: ev.timestamp, texto });
  }
  cache.set(archivo, { tam: st.size, lista });
  return lista;
}

// Fase de un momento: la que estaba en curso; si fue entre fases, la última que terminó (se habla de su resultado).
export function faseDe(estado, t, faseEvento) {
  if (faseEvento && IDS.includes(faseEvento)) return { fase: faseEvento };
  if (estado.creada && t < estado.creada) return { fase: 'pre' };
  let ultima = null;
  for (const id of IDS) {
    const f = estado.fases?.[id];
    if (!f) continue;
    const ventanas = [...(f.historial ?? []).map((h) => [h.inicio, h.fin]), ...(f.estado === 'en_curso' ? [[f.inicio, null]] : [])];
    for (const [ini, fin] of ventanas) {
      if (ini && t >= ini && (!fin || t <= fin)) return { fase: id };
      if (fin && t > fin && (!ultima || fin > ultima.fin)) ultima = { fase: id, fin };
    }
  }
  return ultima ? { fase: ultima.fase, entreFases: true } : { fase: null };
}

function preguntasDeContrato(ev) {
  if (Array.isArray(ev.preguntas)) return ev.preguntas;
  const { contrato } = extraer(String(ev.resultado ?? ''));
  return Array.isArray(contrato?.data?.preguntas) ? contrato.data.preguntas : [];
}

export function conversacion(estado, eventos, copilot = []) {
  const ids = new Set([estado.runId, ...(estado.unidas ?? []).map((u) => u.runId)]);
  const propios = eventos.filter((e) => !e.corrida || ids.has(e.corrida));
  const items = [];
  const abiertas = new Map();
  const ultimoDeSesion = new Map();
  for (const ev of propios) {
    const hilo = `${ev.sesion}|${ev.agentId ?? ''}`;
    if (ev.sesion && ev.evento !== 'control') ultimoDeSesion.set(hilo, ev.t);
    const quien = ev.padre ? (ev.agente ?? 'subagente') : 'orquestador';
    if (RE_PREGUNTA.test(ev.herramienta ?? '') && ev.evento === 'preToolUse') {
      const p = preguntaDe(ev.args);
      const item = { tipo: 'pregunta', t: ev.t, hilo, quien, ...faseDe(estado, ev.t, ev.fase), texto: p.texto, campos: p.campos, recortada: p.recortada, respuesta: null };
      items.push(item);
      abiertas.set(hilo, item);
    } else if (RE_PREGUNTA.test(ev.herramienta ?? '') && ['postToolUse', 'postToolUseFailure'].includes(ev.evento)) {
      const item = abiertas.get(hilo);
      if (!item) continue;
      abiertas.delete(hilo);
      item.respuesta = { t: ev.t, ...(ev.evento === 'postToolUseFailure' ? { texto: `No se pudo preguntar: ${ev.resultado ?? ''}`, campos: [], rechazada: true } : respuestaDe(ev.resultado, item.campos)) };
      item.esperaMs = Date.parse(ev.t) - Date.parse(item.t);
    } else if (ev.evento === 'userPromptSubmitted' && !ev.padre && ev.prompt && !RE_SISTEMA.test(ev.prompt)) {
      const previo = items.findLast((x) => x.tipo === 'usuario');
      if (previo && previo.texto === ev.prompt && Date.parse(ev.t) - Date.parse(previo.t) < 120000) continue;
      items.push({ tipo: 'usuario', t: ev.t, quien: 'usuario', ...faseDe(estado, ev.t, null), texto: ev.prompt });
    } else if (ev.evento === 'subagentStop' && ev.agente) {
      const preguntas = preguntasDeContrato(ev).map((q) => (typeof q === 'string' ? q : q?.pregunta ?? q?.texto ?? JSON.stringify(q))).filter(Boolean);
      if (preguntas.length) items.push({ tipo: 'preguntas-agente', t: ev.t, quien: ev.agente, ...faseDe(estado, ev.t, ev.fase), preguntas });
    }
  }
  // Lo que dijo el orquestador justo antes de cada mensaje del usuario: es lo que el usuario contestó.
  const usuarios = items.filter((x) => x.tipo === 'usuario');
  usuarios.forEach((u, i) => {
    const desde = i ? usuarios[i - 1].t : '';
    const dicho = copilot.filter((m) => m.t < u.t && m.t > desde).at(-1);
    if (dicho) items.push({ tipo: 'agente', t: dicho.t, quien: 'orquestador', ...faseDe(estado, dicho.t, null), texto: dicho.texto });
  });
  const ultimo = copilot.at(-1);
  if (ultimo && (!usuarios.length || ultimo.t > usuarios.at(-1).t)) items.push({ tipo: 'agente', t: ultimo.t, quien: 'orquestador', ...faseDe(estado, ultimo.t, null), texto: ultimo.texto, ultimo: true });
  // Una pregunta sin respuesta cuya sesión siguió trabajando se cerró sin contestar (Esc, interrupción): no se espera.
  for (const x of items) {
    if (x.tipo === 'pregunta' && !x.respuesta && ultimoDeSesion.get(x.hilo) > x.t) x.abandonada = true;
  }
  items.sort((a, b) => String(a.t).localeCompare(String(b.t)));
  const porFase = {};
  for (const x of items) {
    if (!x.fase || !['pregunta', 'preguntas-agente'].includes(x.tipo)) continue;
    const r = (porFase[x.fase] ??= { preguntas: 0, sinResponder: 0 });
    r.preguntas += x.tipo === 'pregunta' ? 1 : x.preguntas.length;
    if (x.tipo === 'pregunta' && !x.respuesta && !x.abandonada) r.sinResponder += 1;
  }
  const esperando = items.filter((x) => x.tipo === 'pregunta' && !x.respuesta && !x.abandonada);
  return { items, porFase, esperando: esperando.length ? esperando.at(-1) : null };
}

// Sección de la traza .md de una fase.
export function conversacionMarkdown(items) {
  if (!items.length) return '';
  const linea = (x) => {
    if (x.tipo === 'pregunta') {
      const r = x.respuesta;
      const respuesta = !r ? (x.abandonada ? '_Sin respuesta registrada (formulario cerrado o interrumpido)._' : '_Sin respuesta todavía._')
        : [r.texto, ...r.campos.map((c) => `- **${c.titulo}:** ${c.valor}`)].filter(Boolean).join('\n');
      return `### ❓ ${x.quien} preguntó · ${x.t}\n${x.texto}\n\n**👤 Respuesta${r ? ` · ${r.t}` : ''}:**\n${respuesta}`;
    }
    if (x.tipo === 'preguntas-agente') return `### ❓ ${x.quien} dejó preguntas · ${x.t}\n${x.preguntas.map((q) => `- ${q}`).join('\n')}`;
    if (x.tipo === 'usuario') return `### 👤 Usuario · ${x.t}\n${x.texto}`;
    return `### 🤖 ${x.quien} · ${x.t}\n${x.texto}`;
  };
  return `## Conversación con el usuario\n\n${items.map(linea).join('\n\n')}\n`;
}
