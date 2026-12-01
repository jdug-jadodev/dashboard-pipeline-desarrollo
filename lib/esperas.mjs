// Lo que la terminal de Copilot espera del usuario, leído en vivo del registro de cada sesión
// (~/.copilot/session-state/<sesión>/events.jsonl): permisos sin decidir (permission.requested sin
// permission.completed) y preguntas sin responder (ask_user sin tool.execution_complete).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VENTANA = 6 * 60 * 60 * 1000;
const COLA_INICIAL = 4 * 1024 * 1024;
const RE_PREGUNTA = /^(ask_user|askuser|ask_questions|askuserquestion)$/i;

const dirSesiones = () => path.join(process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot'), 'session-state');
const recorte = (t, n) => {
  const s = String(t ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

const QUE = {
  shell: 'ejecutar un comando',
  write: 'escribir un archivo',
  read: 'leer un archivo',
  url: 'acceder a una URL',
  mcp: 'usar una herramienta MCP',
  'custom-tool': 'usar una herramienta',
};

export function describirPermiso(pr = {}) {
  const detalle = pr.fullCommandText ?? pr.fileName ?? pr.path ?? pr.url ?? (pr.toolName ? `${pr.serverName ? `${pr.serverName} · ` : ''}${pr.toolName}` : '');
  return {
    titulo: `La terminal pide permiso para ${QUE[pr.kind] ?? (pr.kind ? `«${pr.kind}»` : 'continuar')}`,
    porque: recorte(pr.intention, 300),
    detalle: recorte(detalle, 600),
  };
}

function datosSesion(dir) {
  try {
    const y = fs.readFileSync(path.join(dir, 'workspace.yaml'), 'utf8');
    const campo = (k) => y.match(new RegExp(`^${k}:\\s*(.+)$`, 'm'))?.[1]?.trim() ?? '';
    return { cwd: campo('cwd'), nombre: campo('name'), rama: campo('branch') };
  } catch {
    return { cwd: '', nombre: '', rama: '' };
  }
}

// La sesión sigue abierta mientras Copilot CLI mantiene su archivo inuse.<pid>.lock.
function abierta(dir) {
  try {
    return fs.readdirSync(dir).some((a) => /^inuse\.\d+\.lock$/.test(a));
  } catch {
    return false;
  }
}

export function aplicarLinea(pendientes, o, base) {
  const d = o?.data ?? {};
  switch (o?.type) {
    case 'permission.requested': {
      if (!d.requestId) return false;
      pendientes.set(d.requestId, { id: d.requestId, tipo: 'permiso', clase: d.permissionRequest?.kind ?? '', t: o.timestamp, subagente: Boolean(o.agentId), ...base, ...describirPermiso(d.permissionRequest) });
      return true;
    }
    case 'permission.completed':
      return pendientes.delete(d.requestId);
    case 'tool.execution_start': {
      if (!RE_PREGUNTA.test(d.toolName ?? '') || !d.toolCallId) return false;
      const a = d.arguments ?? {};
      pendientes.set(d.toolCallId, { id: d.toolCallId, tipo: 'pregunta', t: o.timestamp, subagente: Boolean(o.agentId), ...base, titulo: 'Copilot te hace una pregunta en la terminal', porque: '', detalle: recorte(a.message ?? a.question ?? a.prompt ?? '', 600) });
      return true;
    }
    case 'tool.execution_complete':
      return pendientes.delete(d.toolCallId);
    case 'session.shutdown': {
      const habia = pendientes.size > 0;
      pendientes.clear();
      return habia;
    }
    default:
      return false;
  }
}

export function crearVigia({ alCambiar = () => {}, intervalo = 1000, dir = dirSesiones() } = {}) {
  const sesiones = new Map();
  let firma = '';

  function leerNuevo(id, ruta) {
    let s = sesiones.get(id);
    const st = fs.statSync(ruta);
    if (!s) {
      s = { offset: Math.max(0, st.size - COLA_INICIAL), resto: '', pendientes: new Map(), base: null, saltarPrimera: st.size > COLA_INICIAL };
      sesiones.set(id, s);
    }
    if (st.size < s.offset) Object.assign(s, { offset: 0, resto: '', saltarPrimera: false });
    if (st.size === s.offset) return;
    const fd = fs.openSync(ruta, 'r');
    try {
      const buf = Buffer.alloc(st.size - s.offset);
      fs.readSync(fd, buf, 0, buf.length, s.offset);
      s.offset = st.size;
      const lineas = (s.resto + buf.toString('utf8')).split('\n');
      s.resto = lineas.pop();
      if (s.saltarPrimera) {
        lineas.shift();
        s.saltarPrimera = false;
      }
      s.base ??= { sesion: id, ...datosSesion(path.dirname(ruta)) };
      for (const l of lineas) {
        if (!l.includes('"permission.') && !l.includes('"tool.execution_') && !l.includes('"session.shutdown"')) continue;
        try {
          aplicarLinea(s.pendientes, JSON.parse(l), s.base);
        } catch { /* línea incompleta */ }
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  function revisar() {
    let ids = [];
    try {
      ids = fs.readdirSync(dir);
    } catch { /* sin Copilot CLI */ }
    const ahora = Date.now();
    for (const id of ids) {
      const carpeta = path.join(dir, id);
      const ruta = path.join(carpeta, 'events.jsonl');
      try {
        if (ahora - fs.statSync(ruta).mtimeMs > VENTANA && !sesiones.has(id)) continue;
        leerNuevo(id, ruta);
        const s = sesiones.get(id);
        if (s.pendientes.size && !abierta(carpeta)) s.pendientes.clear();
      } catch { /* sesión sin registro */ }
    }
    const lista = esperas();
    const nueva = lista.map((x) => x.id).join(',');
    if (nueva !== firma) {
      firma = nueva;
      alCambiar(lista);
    }
  }

  function esperas() {
    return [...sesiones.values()].flatMap((s) => [...s.pendientes.values()]).sort((a, b) => String(a.t).localeCompare(String(b.t)));
  }

  revisar();
  const reloj = setInterval(revisar, intervalo);
  reloj.unref?.();
  return { esperas, revisar, detener: () => clearInterval(reloj) };
}
