import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { PUERTO, RAIZ, dirDatos, dirEventos, leerJson, escribirJson, archivoCorridas } from './rutas.mjs';
import { RE_PREGUNTA } from './conversacion.mjs';

const MAX_ARGS = 2000;
const MAX_RESULTADO = 4000;
// Las preguntas al usuario se guardan casi completas: el dashboard muestra el formulario y la respuesta.
const MAX_PREGUNTA = 12000;

export function recortar(valor, max) {
  if (valor === undefined || valor === null) return valor;
  const s = typeof valor === 'string' ? valor : JSON.stringify(valor);
  return s.length > max ? `${s.slice(0, max)}… (+${s.length - max})` : s;
}

const seguro = (id) => String(id || 'sin-sesion').replace(/[^\w.-]/g, '_').slice(0, 120);

export function archivoSesion(sesion) {
  return path.join(dirEventos(), `${seguro(sesion)}.jsonl`);
}

export function normalizar(evento, p, extra = {}) {
  const args = p.toolArgs ?? p.tool_input;
  const res = p.toolResult ?? p.tool_response;
  const pregunta = RE_PREGUNTA.test(p.toolName ?? p.tool_name ?? '');
  return {
    t: new Date(typeof p.timestamp === 'number' ? p.timestamp : Date.now()).toISOString(),
    evento,
    sesion: p.sessionId ?? p.session_id ?? null,
    cwd: p.cwd ?? null,
    agente: p.agentName ?? p.agentType ?? p.agent_type ?? null,
    agentId: p.agentId ?? p.agent_id ?? null,
    padre: p.parentAgentId ?? null,
    raiz: extra.raiz ?? p.parentAgentId ?? p.sessionId ?? p.session_id ?? null,
    herramienta: p.toolName ?? p.tool_name ?? null,
    args: recortar(args, pregunta ? MAX_PREGUNTA : MAX_ARGS),
    resultado: recortar(res?.textResultForLlm ?? res ?? p.response ?? p.error?.message ?? p.error, pregunta ? MAX_PREGUNTA : MAX_RESULTADO),
    tipoResultado: res?.resultType ?? null,
    prompt: recortar(p.prompt ?? p.initialPrompt, MAX_ARGS),
    motivoFin: p.stopReason ?? p.reason ?? null,
    ...extra,
  };
}

export function registrar(ev) {
  fs.mkdirSync(dirEventos(), { recursive: true });
  fs.appendFileSync(archivoSesion(ev.raiz ?? ev.sesion), `${JSON.stringify(ev)}\n`);
}

export function leerSesion(sesion, desde) {
  let texto = '';
  try {
    texto = fs.readFileSync(archivoSesion(sesion), 'utf8');
  } catch {
    return [];
  }
  const eventos = [];
  for (const linea of texto.split('\n')) {
    if (!linea.trim()) continue;
    try {
      const e = JSON.parse(linea);
      if (!desde || e.t >= desde) eventos.push(e);
    } catch { /* línea parcial */ }
  }
  return eventos;
}

export function ultimoPrompt(sesion) {
  const eventos = leerSesion(sesion).filter((e) => e.evento === 'userPromptSubmitted' && e.prompt);
  return eventos.at(-1)?.prompt ?? '';
}

export function registrarCorrida(info) {
  const lista = leerJson(archivoCorridas(), []);
  const resto = lista.filter((c) => c.runId !== info.runId);
  resto.push({ ...(lista.find((c) => c.runId === info.runId) ?? {}), ...info });
  escribirJson(archivoCorridas(), resto.slice(-300));
}

export function enviar(ev, { puerto = PUERTO, espera = 400 } = {}) {
  if (process.env.PDD_SIN_SERVIDOR === '1') return Promise.resolve(true);
  return new Promise((ok) => {
    const cuerpo = JSON.stringify(ev);
    const req = http.request({
      host: '127.0.0.1', port: puerto, path: '/events', method: 'POST', timeout: espera,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(cuerpo) },
    }, (res) => {
      res.resume();
      ok(true);
    });
    req.on('timeout', () => { req.destroy(); ok(true); });
    req.on('error', (e) => ok(e.code === 'ECONNREFUSED' ? 'caido' : true));
    req.end(cuerpo);
  });
}

export function arrancarServidor({ puerto = PUERTO } = {}) {
  const marca = path.join(dirDatos(), 'servidor.arrancando');
  try {
    const st = fs.statSync(marca);
    if (Date.now() - st.mtimeMs < 10000) return false;
  } catch { /* no existe */ }
  fs.mkdirSync(dirDatos(), { recursive: true });
  fs.writeFileSync(marca, String(Date.now()));
  const hijo = spawn(process.execPath, [path.join(RAIZ, 'server', 'server.mjs')], {
    detached: true, stdio: 'ignore', windowsHide: true,
    env: { ...process.env, PDD_PUERTO: String(puerto) },
  });
  hijo.unref();
  return true;
}

export async function publicar(ev) {
  registrar(ev);
  if ((await enviar(ev)) === 'caido') arrancarServidor();
}
