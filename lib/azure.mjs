// Azure DevOps por su API REST (sin az ni gh). El PAT se guarda cifrado con DPAPI (usuario de Windows).

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { dirDatos, escribirJson, leerJson } from './rutas.mjs';

const API = '7.1';
const base = () => (process.env.PDD_AZURE_URL || 'https://dev.azure.com').replace(/\/$/, '');
const archivoCredenciales = () => path.join(dirDatos(), 'azure.json');
const MAX_DESCRIPCION_PR = 4000;

// https://dev.azure.com/org/proy/_git/repo · https://org@dev.azure.com/... · https://org.visualstudio.com/proy/_git/repo
// · git@ssh.dev.azure.com:v3/org/proy/repo
export function parsearRemoto(url) {
  const u = String(url ?? '').trim().replace(/\.git$/, '');
  let m = u.match(/^https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/?#]+)/i);
  if (!m) m = u.match(/^https?:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/?#]+)/i);
  if (!m) m = u.match(/^(?:ssh:\/\/)?git@(?:ssh\.)?dev\.azure\.com:(?:v3\/)?([^/]+)\/([^/]+)\/([^/?#]+)/i);
  if (!m) m = u.match(/^(?:ssh:\/\/)?[^@]+@vs-ssh\.visualstudio\.com:(?:v3\/)?([^/]+)\/([^/]+)\/([^/?#]+)/i);
  if (!m) return null;
  const d = (x) => decodeURIComponent(x);
  return { org: d(m[1]), proyecto: d(m[2]), repo: d(m[3]) };
}

// ---- PAT cifrado con DPAPI (solo lo puede descifrar el mismo usuario de Windows en el mismo equipo) ----

function dpapi(modo, texto) {
  const script = modo === 'cifrar'
    ? "Add-Type -AssemblyName System.Security; $t=[Console]::In.ReadToEnd(); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($t),$null,'CurrentUser'))"
    : "Add-Type -AssemblyName System.Security; $t=[Console]::In.ReadToEnd().Trim(); [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($t),$null,'CurrentUser'))";
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { input: texto, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  if (r.status !== 0) throw new Error(`no pude ${modo} el PAT con DPAPI: ${(r.stderr || r.error?.message || '').trim().slice(0, 300)}`);
  return r.stdout.trim();
}

export function guardarPat(org, pat, usuario = null) {
  if (process.platform !== 'win32') throw new Error('el guardado cifrado del PAT usa DPAPI y solo está disponible en Windows');
  const datos = leerJson(archivoCredenciales(), { organizaciones: {} });
  datos.organizaciones[org.toLowerCase()] = { pat: dpapi('cifrar', pat), usuario, fecha: new Date().toISOString() };
  escribirJson(archivoCredenciales(), datos);
}

export function olvidarPat(org) {
  const datos = leerJson(archivoCredenciales(), { organizaciones: {} });
  delete datos.organizaciones[org.toLowerCase()];
  escribirJson(archivoCredenciales(), datos);
}

export function conexion(org) {
  const c = leerJson(archivoCredenciales(), { organizaciones: {} }).organizaciones?.[String(org).toLowerCase()];
  return c ? { usuario: c.usuario, fecha: c.fecha } : null;
}

function leerPat(org) {
  if (process.env.PDD_AZURE_PAT) return process.env.PDD_AZURE_PAT;
  const c = leerJson(archivoCredenciales(), { organizaciones: {} }).organizaciones?.[String(org).toLowerCase()];
  if (!c) throw new ErrorAzure(`no hay PAT de Azure DevOps para la organización ${org}. Ejecuta en una terminal: pdd azure conectar`, 'sin-pat');
  return dpapi('descifrar', c.pat);
}

export class ErrorAzure extends Error {
  constructor(mensaje, codigo = 'azure', estado = 0) {
    super(mensaje);
    this.codigo = codigo;
    this.estado = estado;
  }
}

const seg = (x) => encodeURIComponent(x);

async function llamar(org, ruta, { method = 'GET', body, pat, version = API } = {}) {
  const sep = ruta.includes('?') ? '&' : '?';
  const url = `${base()}/${seg(org)}/${ruta}${sep}api-version=${version}`;
  const clave = pat ?? leerPat(org);
  let r;
  try {
    r = await fetch(url, {
      method,
      headers: { authorization: `Basic ${Buffer.from(`:${clave}`).toString('base64')}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
    });
  } catch (e) {
    throw new ErrorAzure(`no pude conectar con Azure DevOps (${e.cause?.code ?? e.message}). Revisa la VPN o el proxy.`, 'red');
  }
  const tipo = r.headers.get('content-type') ?? '';
  // Con un PAT inválido o vencido Azure responde 203/302 con la página de inicio de sesión (HTML).
  if (r.status === 401 || r.status === 203 || (r.status >= 300 && r.status < 400) || (r.ok && !/json/.test(tipo))) {
    throw new ErrorAzure(`Azure DevOps rechazó el PAT de ${org} (vencido, revocado o sin permisos). Genera uno nuevo y ejecuta: pdd azure conectar`, 'pat', r.status);
  }
  const datos = /json/.test(tipo) ? await r.json().catch(() => null) : null;
  if (!r.ok) {
    const msg = datos?.message ?? `HTTP ${r.status}`;
    if (r.status === 400 && !version.endsWith('-preview') && /-preview/.test(msg)) return llamar(org, ruta, { method, body, pat, version: `${version}-preview` });
    throw new ErrorAzure(r.status === 403 ? `el PAT no tiene permiso para esto: ${msg}` : r.status === 404 ? `no existe: ${msg}` : msg, datos?.typeKey ?? 'azure', r.status);
  }
  return datos;
}

export async function probar(org, pat) {
  const d = await llamar(org, '_apis/connectionData', { pat, version: `${API}-preview` });
  return { usuario: d?.authenticatedUser?.providerDisplayName ?? d?.authenticatedUser?.customDisplayName ?? null };
}

// ---- Work items ----

export function htmlATexto(html) {
  return String(html ?? '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '\n- ')
    .replace(/<\/\s*li\s*>/gi, '')
    .replace(/<\/\s*(p|div|h\d|tr|ul|ol)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const CAMPOS = ['System.Id', 'System.WorkItemType', 'System.Title', 'System.State', 'System.Description', 'Microsoft.VSTS.Common.AcceptanceCriteria', 'Microsoft.VSTS.TCM.ReproSteps', 'System.AssignedTo', 'System.IterationPath', 'System.AreaPath', 'System.Tags', 'System.TeamProject'];

function resumirItem(w) {
  const f = w.fields ?? {};
  return {
    id: w.id,
    tipo: f['System.WorkItemType'] ?? '',
    titulo: f['System.Title'] ?? '',
    estado: f['System.State'] ?? '',
    proyecto: f['System.TeamProject'] ?? '',
    descripcion: htmlATexto(f['System.Description'] ?? f['Microsoft.VSTS.TCM.ReproSteps']),
    criterios: htmlATexto(f['Microsoft.VSTS.Common.AcceptanceCriteria']),
    asignado: f['System.AssignedTo']?.displayName ?? f['System.AssignedTo'] ?? null,
    iteracion: f['System.IterationPath'] ?? '',
    area: f['System.AreaPath'] ?? '',
    etiquetas: String(f['System.Tags'] ?? '').split(';').map((t) => t.trim()).filter(Boolean),
    url: w._links?.html?.href ?? null,
  };
}

const idDeRelacion = (r) => Number(String(r.url ?? '').match(/workItems\/(\d+)$/i)?.[1]);

export async function leerItem(org, id) {
  const n = Number(String(id).replace(/^#/, ''));
  if (!Number.isInteger(n) || n <= 0) throw new ErrorAzure(`"${id}" no es un número de work item`, 'id');
  const w = await llamar(org, `_apis/wit/workitems/${n}?$expand=relations`);
  const item = resumirItem(w);
  if (!item.url) item.url = `${base()}/${seg(org)}/${seg(item.proyecto)}/_workitems/edit/${n}`;
  const rel = w.relations ?? [];
  const padreId = rel.filter((r) => r.rel === 'System.LinkTypes.Hierarchy-Reverse').map(idDeRelacion).find(Boolean);
  const hijas = rel.filter((r) => r.rel === 'System.LinkTypes.Hierarchy-Forward').map(idDeRelacion).filter(Boolean);
  const ids = [padreId, ...hijas].filter(Boolean).slice(0, 200);
  item.padre = null;
  item.hijas = [];
  if (ids.length) {
    const lote = await llamar(org, `_apis/wit/workitems?ids=${ids.join(',')}&fields=${CAMPOS.join(',')}`);
    const porId = new Map((lote?.value ?? []).map((x) => [x.id, resumirItem(x)]));
    item.padre = padreId ? porId.get(padreId) ?? null : null;
    item.hijas = hijas.map((h) => porId.get(h)).filter(Boolean).map(({ id: i, tipo, titulo, estado }) => ({ id: i, tipo, titulo, estado }));
  }
  return item;
}

export function markdownItem(item) {
  const sec = (titulo, texto) => (texto ? [`## ${titulo}`, texto, ''] : []);
  return [
    `# ${item.tipo} ${item.id} · ${item.titulo}`,
    '',
    `Estado: ${item.estado}${item.asignado ? ` · Asignada a: ${item.asignado}` : ''}${item.iteracion ? ` · Iteración: ${item.iteracion}` : ''}`,
    ...(item.etiquetas.length ? [`Etiquetas: ${item.etiquetas.join(', ')}`] : []),
    item.url ? `Azure DevOps: ${item.url}` : '',
    '',
    ...sec('Descripción', item.descripcion),
    ...sec('Criterios de aceptación', item.criterios),
    ...(item.padre ? [
      `## Pertenece a: ${item.padre.tipo} ${item.padre.id} · ${item.padre.titulo}`,
      ...(item.padre.descripcion ? ['', item.padre.descripcion] : []),
      ...(item.padre.criterios ? ['', 'Criterios de aceptación del padre:', item.padre.criterios] : []),
      '',
    ] : []),
    ...(item.hijas.length ? ['## Tareas hijas', ...item.hijas.map((h) => `- ${h.tipo} ${h.id} · ${h.titulo} (${h.estado})`), ''] : []),
  ].join('\n').trim();
}

// ---- Repositorio y pull requests ----

async function repositorio(r) {
  return llamar(r.org, `${seg(r.proyecto)}/_apis/git/repositories/${seg(r.repo)}`);
}

export async function ramas(r) {
  const repo = await repositorio(r);
  const refs = await llamar(r.org, `${seg(r.proyecto)}/_apis/git/repositories/${repo.id}/refs?filter=heads/&$top=1000`);
  return {
    porDefecto: String(repo.defaultBranch ?? '').replace(/^refs\/heads\//, '') || null,
    ramas: (refs?.value ?? []).map((x) => x.name.replace(/^refs\/heads\//, '')).sort(),
  };
}

export const urlPr = (r, id) => `${base()}/${seg(r.org)}/${seg(r.proyecto)}/_git/${seg(r.repo)}/pullrequest/${id}`;

export function recortarDescripcion(texto) {
  const t = String(texto ?? '');
  return t.length <= MAX_DESCRIPCION_PR ? t : `${t.slice(0, MAX_DESCRIPCION_PR - 60)}\n\n… (recortado: ver el reporte completo de la corrida)`;
}

export async function crearPr(r, { origen, destino, titulo, descripcion, items = [], borrador = false }) {
  const repo = await repositorio(r);
  const ref = (b) => `refs/heads/${b}`;
  try {
    const pr = await llamar(r.org, `${seg(r.proyecto)}/_apis/git/repositories/${repo.id}/pullrequests`, {
      method: 'POST',
      body: { sourceRefName: ref(origen), targetRefName: ref(destino), title: titulo.slice(0, 400), description: recortarDescripcion(descripcion), isDraft: borrador, workItemRefs: items.map((id) => ({ id: String(id) })) },
    });
    return { id: pr.pullRequestId, url: urlPr(r, pr.pullRequestId), existente: false };
  } catch (e) {
    // TF401179: ya hay un PR activo con la misma rama origen y destino.
    if (!/TF401179|ActivePullRequestExists/i.test(`${e.codigo} ${e.message}`)) throw e;
    const lista = await llamar(r.org, `${seg(r.proyecto)}/_apis/git/repositories/${repo.id}/pullrequests?searchCriteria.sourceRefName=${seg(ref(origen))}&searchCriteria.targetRefName=${seg(ref(destino))}&searchCriteria.status=active`);
    const pr = lista?.value?.[0];
    if (!pr) throw e;
    return { id: pr.pullRequestId, url: urlPr(r, pr.pullRequestId), existente: true };
  }
}

export function organizacionesConectadas() {
  return Object.keys(leerJson(archivoCredenciales(), { organizaciones: {} }).organizaciones ?? {});
}

export function existeCredencial() {
  return fs.existsSync(archivoCredenciales());
}
