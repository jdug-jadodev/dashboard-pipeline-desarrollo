import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { PUERTO, RAIZ, archivoActual, archivoCorridas, archivoEstado, dirCorrida, dirDatos, dirEventos, escribirJson, leerJson } from '../lib/rutas.mjs';
import { IDS_HISTORICOS as IDS } from '../lib/fases.mjs';
import { activa, aprobar, sesionesDe, detenerPorUsuario, guardar, rechazarPlan, siguiente } from '../lib/estado.mjs';
import { leerSesion, registrar, registrarCorrida } from '../lib/eventos.mjs';
import { consumoDe } from '../lib/consumo.mjs';
import { conversacion, desdeConversacion, mensajesCopilot } from '../lib/conversacion.mjs';
import { agregarInstruccion, instruccionesConEstado, leerControl, pausar, permitirEscritura, reanudar, revocarEscritura } from '../lib/control.mjs';
import { crearPrCorrida, entregarCorrida, entregarTodo, prepararPr } from '../lib/pr.mjs';
import { crearVigia } from '../lib/esperas.mjs';
import { crearAlarma, guardarPreferencias, preferencias } from '../lib/alarma.mjs';
import { criteriosParaAceptar, registrarAceptacion } from '../lib/aceptacion.mjs';
import { dirEvidencia, leerRegistro } from '../lib/pruebas-manuales.mjs';

const creandoPr = new Set();
const alarma = crearAlarma();

const DIR_DASHBOARD = path.join(RAIZ, 'dashboard');
const INACTIVIDAD = Number(process.env.PDD_INACTIVIDAD_MIN || 480) * 60000;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const clientes = new Set();
let vigia = null;
let ultimaActividad = Date.now();

const porFecha = (a, b) => String(a.t).localeCompare(String(b.t));
// Eventos de todas las sesiones de la corrida (una corrida puede seguir en otro chat tras un ajuste).
const eventosDe = (e, desde) => sesionesDe(e).flatMap((s) => leerSesion(s, desde)).sort(porFecha);

function responder(res, codigo, datos, tipo = 'application/json; charset=utf-8') {
  res.writeHead(codigo, { 'content-type': tipo, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(typeof datos === 'string' || Buffer.isBuffer(datos) ? datos : JSON.stringify(datos));
}

function cuerpo(req, max = 5 * 1024 * 1024) {
  return new Promise((ok, mal) => {
    const partes = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > max) { mal(new Error('cuerpo demasiado grande')); req.destroy(); } else partes.push(c);
    });
    req.on('end', () => ok(Buffer.concat(partes)));
    req.on('error', mal);
  });
}

function json(texto) {
  try {
    return JSON.parse(texto || '{}');
  } catch {
    return null;
  }
}

// Órdenes del usuario desde el dashboard. El hook las aplica en el siguiente paso del agente.
function ordenar(e, accion, datos) {
  const texto = typeof datos.texto === 'string' ? datos.texto.trim() : '';
  if (!activa(e)) return { error: `la corrida está ${e.estado}` };
  if (e.estado === 'detenida') return { error: `la corrida está detenida: ${e.motivo}` };
  switch (accion) {
    case 'aprobar':
    case 'rechazar':
      if (e.estado !== 'esperando_aprobacion') return { error: `la corrida no está esperando aprobación (está ${e.estado})` };
      if (accion === 'aprobar') {
        if (texto) agregarInstruccion(e, texto);
        agregarInstruccion(e, `El usuario aprobó el plan desde el dashboard. ${siguiente({ ...e, estado: 'en_curso', aprobaciones: { ...e.aprobaciones, plan: { por: 'dashboard' } } })}`, 'pipeline');
        aprobar(e, 'dashboard', texto || 'aprobado desde el dashboard');
      } else {
        if (!texto) return { error: 'escribe por qué rechazas el plan: el agente lo usa para rehacerlo' };
        rechazarPlan(e, 'dashboard', texto);
      }
      guardar(e);
      registrarCorrida({ runId: e.runId, proyecto: e.proyecto, estado: e.estado, actualizada: e.actualizada });
      return {};
    case 'instruccion':
      return { instruccion: agregarInstruccion(e, texto) };
    case 'pausar':
      pausar(e, texto);
      return {};
    case 'reanudar':
      reanudar(e);
      return {};
    case 'escritura':
      permitirEscritura(e, 'dashboard', texto);
      agregarInstruccion(e, 'El usuario habilitó la escritura de documentos (.md, diagramas): ya puedes escribirlos aunque no haya una fase en curso. El código sigue gobernado por las fases.', 'pipeline');
      return {};
    case 'solo-lectura':
      revocarEscritura(e);
      agregarInstruccion(e, 'El usuario volvió a solo lectura: fuera de las fases que lo permiten no escribas documentos.', 'pipeline');
      return {};
    case 'detener':
      detenerPorUsuario(e, texto);
      reanudar(e);
      guardar(e);
      registrarCorrida({ runId: e.runId, proyecto: e.proyecto, estado: e.estado, actualizada: e.actualizada });
      return {};
    default:
      return { error: 'acción desconocida' };
  }
}

function emitir(tipo, datos) {
  const msg = `event: ${tipo}\ndata: ${JSON.stringify(datos)}\n\n`;
  for (const c of clientes) c.write(msg);
}

function leerTexto(archivo) {
  try {
    return fs.readFileSync(archivo, 'utf8');
  } catch {
    return null;
  }
}

function corridas() {
  return leerJson(archivoCorridas(), [])
    .filter((c) => !c.unidaEn)
    .map((c) => {
      const e = c.proyecto ? leerJson(archivoEstado(c.proyecto, c.runId)) : null;
      if (!e) return { ...c, perdida: true };
      return {
        runId: e.runId, proyecto: e.proyecto, rama: e.rama, requerimiento: e.requerimiento, estado: e.estado, motivo: e.motivo,
        faseActiva: e.faseActiva, sessionId: e.sessionId, creada: e.creada, actualizada: e.actualizada,
        fases: Object.fromEntries(IDS.map((id) => [id, e.fases[id]?.estado])),
      };
    })
    .sort((a, b) => String(b.actualizada ?? '').localeCompare(String(a.actualizada ?? '')));
}

function buscarCorrida(runId) {
  const c = leerJson(archivoCorridas(), []).find((x) => x.runId === runId);
  return c?.proyecto ? leerJson(archivoEstado(c.proyecto, runId)) : null;
}

// Las corridas en marcha no se borran: el agente sigue escribiendo en ellas. Una detenida sí (ya no avanza sola).
const borrable = (e) => !activa(e) || e.estado === 'detenida';

function borrarCorrida(runId) {
  const registro = leerJson(archivoCorridas(), []);
  const c = registro.find((x) => x.runId === runId && !x.unidaEn);
  if (!c) return { codigo: 404, error: 'corrida no encontrada' };
  const e = c.proyecto ? leerJson(archivoEstado(c.proyecto, runId)) : null;
  if (e && !borrable(e)) return { codigo: 409, error: `la corrida está ${e.estado}: deténla o ciérrala antes de borrarla` };
  const ids = new Set([runId, ...registro.filter((x) => x.unidaEn === runId).map((x) => x.runId)]);
  for (const x of registro.filter((r) => ids.has(r.runId) && r.proyecto)) {
    const base = path.resolve(dirCorrida(x.proyecto, '.'));
    const dir = path.resolve(dirCorrida(x.proyecto, x.runId));
    if (dir.startsWith(base + path.sep)) fs.rmSync(dir, { recursive: true, force: true });
    const actual = archivoActual(x.proyecto);
    if (leerJson(actual)?.runId === x.runId) fs.rmSync(actual, { force: true });
  }
  escribirJson(archivoCorridas(), leerJson(archivoCorridas(), []).filter((x) => !ids.has(x.runId)));
  return { codigo: 200, borradas: [...ids] };
}

function detalleCorrida(runId) {
  const e = buscarCorrida(runId);
  if (!e) return null;
  const dir = dirCorrida(e.proyecto, runId);
  const respuestas = {};
  // Corridas unidas: si una fase no tiene respuesta propia, se muestra la última de las anteriores.
  const dirs = [dir, ...(e.unidas ?? []).map((u) => dirCorrida(e.proyecto, u.runId)).reverse()];
  for (const id of IDS) {
    const r = dirs.map((d) => leerTexto(path.join(d, `${id}.respuesta.md`))).find((x) => x !== null);
    if (r != null) respuestas[id] = r;
  }
  const eventos = eventosDe(e, e.creada);
  let conv = null;
  try {
    const desde = desdeConversacion(e);
    const amplios = eventosDe(e, desde);
    conv = conversacion(e, amplios, sesionesDe(e).flatMap((s) => mensajesCopilot(s)).filter((m) => !desde || m.t >= desde).sort(porFecha));
  } catch { /* registro ilegible: la corrida se muestra sin conversación */ }
  let consumo = null;
  try { consumo = consumoDe(e); } catch { /* registro de Copilot ilegible */ }
  const ctl = leerControl(e);
  const control = { pausa: ctl.pausa, escritura: ctl.escritura, instrucciones: instruccionesConEstado(e) };
  return { estado: e, respuestas, resumen: leerTexto(path.join(dir, 'resumen.md')), eventos, consumo, control, conversacion: conv, siguiente: siguiente(e), aceptar: criteriosParaAceptar(e), manuales: manualesDe(e) };
}

// Evidencia de las pruebas manuales: lo que registró el MCP pdd-pruebas (sin los textos largos).
function manualesDe(e) {
  if (!e.fases?.F9) return null;
  const registro = leerRegistro(e.proyecto, e.runId).map((x) => ({
    ...x,
    respuesta: typeof x.respuesta === 'string' ? x.respuesta.slice(0, 1500) : x.respuesta,
    texto: typeof x.texto === 'string' ? x.texto.slice(0, 800) : x.texto,
  }));
  return { registro };
}

function sesiones() {
  let archivos = [];
  try {
    archivos = fs.readdirSync(dirEventos()).filter((a) => a.endsWith('.jsonl'));
  } catch {
    return [];
  }
  return archivos
    .map((a) => ({ a, st: fs.statSync(path.join(dirEventos(), a)) }))
    .sort((x, y) => y.st.mtimeMs - x.st.mtimeMs)
    .slice(0, 60)
    .map(({ a, st }) => {
      const id = a.replace(/\.jsonl$/, '');
      const ev = leerSesion(id);
      const inicio = ev.find((e) => e.evento === 'sessionStart') ?? ev[0];
      return {
        id, eventos: ev.length, inicio: inicio?.t, fin: ev.at(-1)?.t, actualizada: st.mtime.toISOString(),
        proyecto: inicio?.proyecto ?? inicio?.cwd, prompt: ev.find((e) => e.prompt)?.prompt?.slice(0, 160) ?? null,
        corridas: [...new Set(ev.map((e) => e.corrida).filter(Boolean))],
        errores: ev.filter((e) => e.evento === 'errorOccurred' || e.evento === 'postToolUseFailure' || e.decision === 'deny').length,
        terminada: ev.some((e) => e.evento === 'sessionEnd'),
      };
    });
}

function estatico(res, ruta) {
  const rel = ruta === '/' ? 'index.html' : decodeURIComponent(ruta.slice(1));
  const archivo = path.resolve(DIR_DASHBOARD, rel);
  if (!archivo.startsWith(DIR_DASHBOARD + path.sep)) return responder(res, 403, { error: 'ruta inválida' });
  fs.readFile(archivo, (err, datos) => {
    if (err) return responder(res, 404, { error: 'no existe' });
    responder(res, 200, datos, MIME[path.extname(archivo)] ?? 'application/octet-stream');
  });
}

function hostValido(req) {
  const host = String(req.headers.host ?? '').replace(/:\d+$/, '');
  return ['127.0.0.1', 'localhost', '[::1]'].includes(host);
}

async function manejar(req, res) {
  ultimaActividad = Date.now();
  const u = new URL(req.url, 'http://127.0.0.1');
  const ruta = u.pathname;
  if (!hostValido(req)) return responder(res, 403, { error: 'host no permitido' });

  if (req.method === 'POST' && ruta === '/events') {
    const ev = JSON.parse((await cuerpo(req)).toString('utf8') || '{}');
    if (ev.evento !== 'ping') emitir('evento', ev);
    return responder(res, 200, { ok: true });
  }
  if (req.method === 'POST' && ruta === '/v1/traces') {
    const datos = await cuerpo(req, 20 * 1024 * 1024);
    if (/json/i.test(req.headers['content-type'] ?? '')) {
      const dir = path.join(dirDatos(), 'otel');
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, `${new Date().toISOString().slice(0, 10)}.jsonl`), `${datos.toString('utf8').replace(/\r?\n/g, ' ')}\n`);
      emitir('otel', { t: new Date().toISOString(), bytes: datos.length });
    }
    return responder(res, 200, {});
  }
  if (req.method === 'GET' && ruta === '/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write('retry: 2000\n\n');
    clientes.add(res);
    req.on('close', () => clientes.delete(res));
    return undefined;
  }
  if (req.method === 'GET' && ruta === '/api/salud') return responder(res, 200, { ok: true, pid: process.pid, puerto: PUERTO, clientes: clientes.size });
  if (req.method === 'GET' && ruta === '/api/corridas') return responder(res, 200, corridas());
  if (req.method === 'GET' && ruta === '/api/sesiones') return responder(res, 200, sesiones());
  if (req.method === 'GET' && ruta === '/api/esperas') return responder(res, 200, vigia?.esperas() ?? []);
  if (ruta === '/api/preferencias' && req.method === 'GET') return responder(res, 200, preferencias());
  if (req.method === 'POST' && (ruta === '/api/preferencias' || ruta === '/api/alarma/callar')) {
    if (req.headers['x-pdd'] !== '1') return responder(res, 403, { error: 'falta cabecera x-pdd' });
    if (ruta === '/api/alarma/callar') {
      alarma.callar();
      return responder(res, 200, { ok: true });
    }
    const p = guardarPreferencias(json((await cuerpo(req, 4096)).toString('utf8')) ?? {});
    if (!p.sonidoServidor) alarma.callar();
    return responder(res, 200, p);
  }

  let m = ruta.match(/^\/api\/sesiones\/([\w.-]+)\/eventos$/);
  if (req.method === 'GET' && m) return responder(res, 200, leerSesion(m[1]));
  m = ruta.match(/^\/api\/sesiones\/([\w.-]+)$/);
  if (req.method === 'DELETE' && m) {
    if (req.headers['x-pdd'] !== '1') return responder(res, 403, { error: 'falta cabecera x-pdd' });
    const archivo = path.join(dirEventos(), `${m[1]}.jsonl`);
    if (!fs.existsSync(archivo)) return responder(res, 404, { error: 'sesión no encontrada' });
    if (leerJson(archivoCorridas(), []).some((c) => c.sessionId === m[1]) || leerSesion(m[1]).some((x) => x.corrida)) {
      return responder(res, 409, { error: 'la sesión pertenece a una corrida del pipeline: es su evidencia y no se borra' });
    }
    fs.rmSync(archivo, { force: true });
    emitir('evento', { evento: 'sesionBorrada', sesion: m[1], t: new Date().toISOString() });
    return responder(res, 200, { ok: true });
  }
  m = ruta.match(/^\/api\/corridas\/([\w.-]+)$/);
  if (req.method === 'DELETE' && m) {
    if (req.headers['x-pdd'] !== '1') return responder(res, 403, { error: 'falta cabecera x-pdd' });
    const r = borrarCorrida(m[1]);
    if (r.error) return responder(res, r.codigo, { error: r.error });
    emitir('evento', { evento: 'corridaBorrada', corrida: m[1], t: new Date().toISOString() });
    return responder(res, 200, { ok: true, borradas: r.borradas });
  }
  m = ruta.match(/^\/api\/corridas\/([\w.-]+)\/aceptacion$/);
  if (req.method === 'POST' && m) {
    if (req.headers['x-pdd'] !== '1') return responder(res, 403, { error: 'falta cabecera x-pdd' });
    const e = buscarCorrida(m[1]);
    if (!e) return responder(res, 404, { error: 'corrida no encontrada' });
    const r = registrarAceptacion(e, json((await cuerpo(req, 64 * 1024)).toString('utf8')) ?? {});
    if (r.error) return responder(res, 409, r);
    const ev = { evento: 'aceptacion', t: r.aceptacion.fecha, corrida: e.runId, sesion: e.sessionId, raiz: e.sessionId, proyecto: e.proyecto, fase: 'cierre', aceptada: r.aceptacion.aceptada, pendientes: r.aceptacion.pendientes, por: r.aceptacion.por };
    if (e.sessionId) registrar(ev);
    emitir('evento', ev);
    return responder(res, 200, r.aceptacion);
  }
  m = ruta.match(/^\/api\/corridas\/([\w.-]+)\/evidencia\/(\d{3,4}\.png)$/);
  if (req.method === 'GET' && m) {
    const e = buscarCorrida(m[1]);
    if (!e) return responder(res, 404, { error: 'corrida no encontrada' });
    return fs.readFile(path.join(dirEvidencia(e.proyecto, e.runId), m[2]), (err, datos) => (err ? responder(res, 404, { error: 'no existe' }) : responder(res, 200, datos, 'image/png')));
  }
  m = ruta.match(/^\/api\/corridas\/([\w.-]+)$/);
  if (req.method === 'GET' && m) {
    const d = detalleCorrida(m[1]);
    return d ? responder(res, 200, d) : responder(res, 404, { error: 'corrida no encontrada' });
  }
  m = ruta.match(/^\/api\/corridas\/([\w.-]+)\/(aprobar|rechazar|instruccion|pausar|reanudar|detener|escritura|solo-lectura)$/);
  if (req.method === 'POST' && m) {
    if (req.headers['x-pdd'] !== '1') return responder(res, 403, { error: 'falta cabecera x-pdd' });
    const e = buscarCorrida(m[1]);
    if (!e) return responder(res, 404, { error: 'corrida no encontrada' });
    const datos = json((await cuerpo(req, 64 * 1024)).toString('utf8')) ?? {};
    const r = ordenar(e, m[2], datos);
    if (r.error) return responder(res, 409, r);
    const ev = { evento: 'control', accion: m[2], t: new Date().toISOString(), corrida: e.runId, sesion: e.sessionId, raiz: e.sessionId, proyecto: e.proyecto, fase: e.faseActiva, texto: datos.texto ?? null };
    if (e.sessionId) registrar(ev);
    emitir('evento', ev);
    return responder(res, 200, { ok: true, ...r, siguiente: siguiente(leerJson(archivoEstado(e.proyecto, e.runId)) ?? e) });
  }
  m = ruta.match(/^\/api\/corridas\/([\w.-]+)\/pr$/);
  if (m && (req.method === 'GET' || req.method === 'POST')) {
    const e = buscarCorrida(m[1]);
    if (!e) return responder(res, 404, { error: 'corrida no encontrada' });
    const eventos = eventosDe(e, e.creada);
    if (req.method === 'GET') {
      try {
        return responder(res, 200, { ...(await prepararPr(e, eventos, { repo: u.searchParams.get('repo') || undefined })), enCurso: creandoPr.has(e.runId) });
      } catch (err) {
        return responder(res, 404, { error: String(err.message ?? err) });
      }
    }
    if (req.headers['x-pdd'] !== '1') return responder(res, 403, { error: 'falta cabecera x-pdd' });
    if (creandoPr.has(e.runId)) return responder(res, 409, { error: 'ya se está entregando esta corrida' });
    const datos = json((await cuerpo(req, 256 * 1024)).toString('utf8')) ?? {};
    creandoPr.add(e.runId);
    const base = { t: new Date().toISOString(), corrida: e.runId, sesion: e.sessionId, raiz: e.sessionId, proyecto: e.proyecto, fase: 'cierre' };
    const evRepo = (r) => (r.repo ? { repo: r.repo } : {});
    try {
      if (datos.todos) {
        const r = await entregarTodo(e, datos, eventos);
        for (const x of r.resultados) {
          const ev = r.modo === 'pr'
            ? { ...base, evento: 'prCreado', t: new Date().toISOString(), repo: x.repo, pr: x.id, url: x.url, origen: x.origen, destino: x.destino, existente: Boolean(x.existente), archivos: x.archivos }
            : { ...base, evento: 'entregaHecha', t: new Date().toISOString(), repo: x.repo, modo: x.modo, rama: x.rama, commit: x.commit, archivos: x.archivos };
          if (e.sessionId) registrar(ev);
          emitir('evento', ev);
        }
        return responder(res, 200, r);
      }
      if (['push', 'commit'].includes(datos.modo)) {
        const r = await entregarCorrida(e, datos);
        const ev = { ...base, evento: 'entregaHecha', t: new Date().toISOString(), ...evRepo(r), modo: r.modo, rama: r.rama, commit: r.commit, archivos: r.archivos };
        if (e.sessionId) registrar(ev);
        emitir('evento', ev);
        return responder(res, 200, r);
      }
      const pr = await crearPrCorrida(e, datos);
      const ev = { ...base, evento: 'prCreado', t: new Date().toISOString(), ...evRepo(pr), pr: pr.id, url: pr.url, origen: pr.origen, destino: pr.destino, existente: Boolean(pr.existente), archivos: pr.archivos };
      if (e.sessionId) registrar(ev);
      emitir('evento', ev);
      return responder(res, 200, pr);
    } catch (err) {
      for (const x of (err.resultados ?? []).filter((y) => y.ok)) {
        const hecho = x.url
          ? { ...base, evento: 'prCreado', t: new Date().toISOString(), repo: x.repo, pr: x.id, url: x.url, origen: x.origen, destino: x.destino, existente: Boolean(x.existente), archivos: x.archivos }
          : { ...base, evento: 'entregaHecha', t: new Date().toISOString(), repo: x.repo, modo: x.modo, rama: x.rama, commit: x.commit, archivos: x.archivos };
        if (e.sessionId) registrar(hecho);
        emitir('evento', hecho);
      }
      const ev = { ...base, evento: 'prFallido', t: new Date().toISOString(), modo: datos.modo ?? 'pr', ...(datos.repo ? { repo: datos.repo } : {}), ...(datos.todos ? { todos: true } : {}), motivo: String(err.message ?? err) };
      if (e.sessionId) registrar(ev);
      emitir('evento', ev);
      return responder(res, 409, { error: ev.motivo });
    } finally {
      creandoPr.delete(e.runId);
    }
  }
  if (req.method === 'GET') return estatico(res, ruta);
  return responder(res, 404, { error: 'no existe' });
}

export function crearServidor({ vigiaEsperas = false } = {}) {
  if (vigiaEsperas && !vigia) {
    let conocidas = new Set();
    vigia = crearVigia({
      alCambiar: (lista) => {
        const ids = new Set(lista.map((x) => x.id));
        if (!ids.size) alarma.callar();
        else if ([...ids].some((id) => !conocidas.has(id))) alarma.sonar();
        conocidas = ids;
        emitir('esperas', lista);
      },
    });
  }
  return http.createServer((req, res) => {
    manejar(req, res).catch((e) => {
      if (!res.headersSent) responder(res, 400, { error: String(e.message ?? e) });
    });
  });
}

const esPrincipal = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === path.join(RAIZ, 'server', 'server.mjs').toLowerCase();
if (esPrincipal || process.argv[2] === 'servidor') {
  const servidor = crearServidor({ vigiaEsperas: true });
  servidor.on('error', (e) => {
    if (e.code === 'EADDRINUSE') process.exit(0);
    throw e;
  });
  servidor.listen(PUERTO, '127.0.0.1', () => {
    fs.rmSync(path.join(dirDatos(), 'servidor.arrancando'), { force: true });
    console.log(`pipeline-de-desarrollo · http://127.0.0.1:${PUERTO}`);
  });
  setInterval(() => emitir('latido', { t: Date.now() }), 20000).unref();
  setInterval(() => {
    if (!clientes.size && Date.now() - ultimaActividad > INACTIVIDAD) process.exit(0);
  }, 60000).unref();
}
