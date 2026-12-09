// Operaciones git del pipeline: lo que cambió la corrida, el diff que lee el revisor y el commit/push del PR.

import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const PROPIOS = /^\.pipeline-de-desarrollo(\/|\.yml$)/;
const MAX_ARCHIVO = 200 * 1024;
const MAX_DIFF = 1.5 * 1024 * 1024;
const PROTEGIDAS = /^(main|master|develop|development|dev|qa|trunk|release(\/.*)?|hotfix(\/.*)?)$/i;

export function git(proyecto, args, { timeout = 60000, input } = {}) {
  const r = spawnSync('git', ['-C', proyecto, '-c', 'core.quotepath=off', ...args], {
    encoding: 'utf8', timeout, input, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  const salida = (r.stdout ?? '').trimEnd();
  const error = (r.stderr ?? '').trim() || (r.error ? String(r.error.message) : '');
  return { ok: r.status === 0, salida, error, codigo: r.status };
}

function exigir(proyecto, args, opciones) {
  const r = git(proyecto, args, opciones);
  if (!r.ok) throw new Error(`git ${args.join(' ')}: ${r.error || r.salida || `código ${r.codigo}`}`);
  return r.salida;
}

// Versión asíncrona para lo que puede tardar (push) sin bloquear el servidor del dashboard.
function exigirAsync(proyecto, args, { timeout = 180000 } = {}) {
  return new Promise((ok, mal) => {
    const p = spawn('git', ['-C', proyecto, ...args], { windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    let salida = '';
    const reloj = setTimeout(() => p.kill(), timeout);
    p.stdout.on('data', (c) => { salida += c; });
    p.stderr.on('data', (c) => { salida += c; });
    p.on('error', (e) => { clearTimeout(reloj); mal(e); });
    p.on('close', (codigo) => {
      clearTimeout(reloj);
      if (codigo === 0) ok(salida.trim());
      else mal(new Error(`git ${args.join(' ')}: ${salida.trim() || `código ${codigo}`}`));
    });
  });
}

export const remoto = (proyecto) => git(proyecto, ['remote', 'get-url', 'origin']).salida || null;
export const ramaActual = (proyecto) => git(proyecto, ['rev-parse', '--abbrev-ref', 'HEAD']).salida || null;
export const esProtegida = (rama) => PROTEGIDAS.test(String(rama ?? ''));

const ARGS_STATUS = ['status', '--porcelain=v1', '-z', '--untracked-files=all'];

// Archivos modificados, nuevos o borrados respecto a HEAD (sin los del propio pipeline).
export function cambios(proyecto) {
  const r = git(proyecto, ARGS_STATUS);
  return r.ok ? parsearStatus(r.salida) : [];
}

function parsearStatus(salida) {
  const partes = salida.split('\0').filter(Boolean);
  const lista = [];
  for (let i = 0; i < partes.length; i++) {
    const p = partes[i];
    const xy = p.slice(0, 2);
    const ruta = p.slice(3);
    if (/^R|^C/.test(xy)) i++;
    if (PROPIOS.test(ruta)) continue;
    const estado = xy === '??' ? 'nuevo' : /D/.test(xy) ? 'borrado' : /A/.test(xy) ? 'nuevo' : 'modificado';
    lista.push({ ruta, estado });
  }
  return lista;
}

// Sin bloquear el servidor: git asíncrono que nunca falla (ok:false si algo sale mal).
function gitAsync(proyecto, args, { timeout = 60000 } = {}) {
  return new Promise((ok) => {
    const p = spawn('git', ['-C', proyecto, '-c', 'core.quotepath=off', ...args], { windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    let salida = '';
    const reloj = setTimeout(() => p.kill(), timeout);
    p.stdout.setEncoding('utf8').on('data', (c) => { salida += c; });
    p.on('error', () => { clearTimeout(reloj); ok({ ok: false, salida: '' }); });
    p.on('close', (codigo) => { clearTimeout(reloj); ok({ ok: codigo === 0, salida: salida.trimEnd() }); });
  });
}

// Remoto, rama y cambios de un repo en paralelo (para el formulario de entrega).
export async function infoRepo(proyecto) {
  const [r, b, s] = await Promise.all([
    gitAsync(proyecto, ['remote', 'get-url', 'origin']),
    gitAsync(proyecto, ['rev-parse', '--abbrev-ref', 'HEAD']),
    gitAsync(proyecto, ARGS_STATUS),
  ]);
  return { remoto: (r.ok && r.salida) || null, rama: (b.ok && b.salida) || null, cambios: s.ok ? parsearStatus(s.salida) : [] };
}

// Diff unificado de todo lo que cambió (los archivos nuevos van completos), para el revisor de F8.
export function diff(proyecto) {
  const lista = cambios(proyecto);
  const seguidos = lista.filter((c) => c.estado !== 'nuevo' || git(proyecto, ['ls-files', '--error-unmatch', c.ruta]).ok).map((c) => c.ruta);
  let texto = seguidos.length ? git(proyecto, ['diff', 'HEAD', '--unified=5', '--', ...seguidos]).salida : '';
  for (const c of lista.filter((x) => !seguidos.includes(x.ruta))) {
    let contenido = '';
    try {
      const buf = fs.readFileSync(path.join(proyecto, c.ruta));
      contenido = buf.includes(0) ? '(binario)' : buf.subarray(0, MAX_ARCHIVO).toString('utf8');
    } catch { continue; }
    const lineas = contenido.split(/\r?\n/);
    texto += `\ndiff --git a/${c.ruta} b/${c.ruta}\nnew file\n--- /dev/null\n+++ b/${c.ruta}\n@@ -0,0 +1,${lineas.length} @@\n${lineas.map((l) => `+${l}`).join('\n')}\n`;
  }
  if (texto.length > MAX_DIFF) texto = `${texto.slice(0, MAX_DIFF)}\n... (diff recortado: lee los archivos completos)`;
  return { archivos: lista, texto };
}

export function slug(texto, max = 40) {
  return String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/, '');
}

export function nombreRamaValido(rama) {
  return Boolean(rama) && git(process.cwd(), ['check-ref-format', '--branch', rama]).ok;
}

// Crea (o reutiliza) la rama, hace commit solo de los archivos elegidos y la sube a origin (subir:false = solo commit).
// Sin archivos solo sube los commits pendientes de la rama.
export async function commitYPush(proyecto, { rama, archivos, mensaje, subir = true }) {
  if (!archivos.length && !subir) throw new Error('no hay archivos para el commit');
  if (!nombreRamaValido(rama)) throw new Error(`"${rama}" no es un nombre de rama válido`);
  const actual = ramaActual(proyecto);
  if (actual !== rama) {
    const existe = git(proyecto, ['rev-parse', '--verify', '--quiet', `refs/heads/${rama}`]).ok;
    exigir(proyecto, existe ? ['switch', rama] : ['switch', '-c', rama]);
  }
  // Un borrado que ya está en stage no existe en disco ni en el índice: "git add -- <ruta>" abortaría todo el add.
  const enIndice = new Set(archivos.length ? git(proyecto, ['ls-files', '-z', '--', ...archivos]).salida.split('\0').filter(Boolean) : []);
  const porAgregar = archivos.filter((a) => enIndice.has(a.replace(/\\/g, '/')) || fs.existsSync(path.join(proyecto, a)));
  if (porAgregar.length) exigir(proyecto, ['add', '-A', '--', ...porAgregar]);
  const staged = archivos.length ? git(proyecto, ['diff', '--cached', '--name-only', '--', ...archivos]).salida : '';
  if (staged) exigir(proyecto, ['commit', '-q', '-F', '-', '--', ...archivos], { input: mensaje });
  else if (git(proyecto, ['rev-list', '--count', `origin/${rama}..${rama}`]).salida === '0') {
    throw new Error('no hay cambios para el commit y la rama no tiene commits sin subir');
  }
  if (!staged && !subir) throw new Error('los archivos elegidos no tienen cambios para el commit');
  if (subir) await exigirAsync(proyecto, ['push', '-u', 'origin', rama]);
  return { rama, commit: git(proyecto, ['rev-parse', '--short', 'HEAD']).salida, ramaAnterior: actual, subida: subir };
}
