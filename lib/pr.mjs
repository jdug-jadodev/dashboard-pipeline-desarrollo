// Pull request de la corrida: qué se sube, a qué rama y con qué descripción. Lo usan el dashboard y "pdd pr".

import path from 'node:path';
import { dirCorrida, escribirJson, leerJson, archivoEstado } from './rutas.mjs';
import { guardar } from './estado.mjs';
import { hallazgosRevision } from './contrato.mjs';
import { cambios, commitYPush, esProtegida, ramaActual, remoto, slug } from './git.mjs';
import { conexion, crearPr, parsearRemoto, ramas } from './azure.mjs';
import { lineasPr } from './aceptacion.mjs';

const rel = (proyecto, a) => {
  const r = path.isAbsolute(a) ? path.relative(proyecto, a) : a;
  return r.replace(/\\/g, '/').replace(/^\.\//, '');
};

// Archivos que tocó la corrida según los contratos (plan, implementación, pruebas) y los eventos de edición.
export function archivosDeLaCorrida(e, eventos = []) {
  const c = e.contratos ?? {};
  const nombres = [
    ...(c.F5?.data?.archivos ?? []).map((a) => (typeof a === 'string' ? a : a?.archivo)),
    ...(c.F6?.data?.pruebasCreadas ?? []).map((a) => (typeof a === 'string' ? a : a?.archivo)),
    ...(c.F3?.data?.cambios ?? []).map((a) => a?.archivo),
    ...eventos.filter((ev) => ev.evento === 'postToolUse' && ev.corrida === e.runId && ev.decision !== 'deny').flatMap((ev) => ev.archivos ?? []),
  ].filter(Boolean).map((a) => rel(e.proyecto, a).toLowerCase());
  return new Set(nombres);
}

export function bloqueoPr(e) {
  if (e.pr?.url) return null;
  if (!['lista_para_cierre', 'cerrada'].includes(e.estado)) return `la corrida está ${e.estado}: la entrega (PR, push o commit) se habilita cuando pasan todas las fases`;
  const f8 = e.fases?.F8;
  if (f8 && !f8.omitida && f8.estado !== 'ok') return `el code review (F8) está ${f8.estado}`;
  const f9 = e.fases?.F9;
  if (f9 && !f9.omitida && !['ok', 'omitida'].includes(f9.estado)) return `las pruebas manuales están ${f9.estado}`;
  if (!e.aceptacion) return 'falta la aceptación funcional: prueba la funcionalidad y registra el resultado de cada criterio';
  if (!e.aceptacion.aceptada) return 'la aceptación funcional tiene criterios que no funcionan: corrígelos o márcalos para después';
  return null;
}

export function tituloPr(e) {
  if (e.item?.id) return `${e.item.id} ${e.item.titulo}`.slice(0, 200);
  return String(e.requerimiento ?? '').split(/\r?\n/)[0].slice(0, 200) || `Corrida ${e.runId}`;
}

function ramaPropuesta(e, actual) {
  if (actual && actual !== 'HEAD' && !esProtegida(actual)) return actual;
  const base = slug(e.item?.titulo ?? e.requerimiento ?? '') || e.runId;
  return `feature/${e.item?.id ? `${e.item.id}-` : ''}${base}`;
}

export function descripcionPr(e) {
  const c = e.contratos ?? {};
  const lineas = [];
  if (e.item?.id) lineas.push(`**${e.item.tipo} ${e.item.id}** · ${e.item.titulo}`, '');
  else if (e.requerimiento) lineas.push(`**Requerimiento:** ${String(e.requerimiento).split(/\r?\n/)[0].slice(0, 300)}`, '');
  const cambiosPlan = c.F3?.data?.cambios ?? [];
  if (cambiosPlan.length) {
    lineas.push('### Cambios');
    for (const x of cambiosPlan.slice(0, 25)) lineas.push(`- \`${x.archivo}\` (${x.accion}): ${x.porque}`);
    if (cambiosPlan.length > 25) lineas.push(`- … y ${cambiosPlan.length - 25} más`);
    lineas.push('');
  }
  lineas.push('### Calidad');
  const f6 = c.F6?.data;
  if (f6?.pruebas) lineas.push(`- Pruebas: ${f6.pruebas.total - f6.pruebas.fallidas}/${f6.pruebas.total} verdes`);
  if (f6?.cobertura != null) lineas.push(`- Cobertura: ${f6.cobertura}% (mínima ${e.coberturaMinima}%${c.F3?.data?.coberturaEstimada != null ? `, estimada ${c.F3.data.coberturaEstimada}%` : ''})`);
  const riesgos = c.F4?.data?.riesgos ?? [];
  if (c.F4) lineas.push(`- Seguridad del plan: ${c.F4.veredicto ?? '—'}, ${riesgos.length} riesgo(s) con corrección incluida`);
  const sast = c.F7?.data?.hallazgos ?? [];
  if (c.F7) lineas.push(`- SAST: ${c.F7.veredicto ?? '—'}, ${sast.length} hallazgo(s)${sast.length ? ` (${sast.map((h) => h.severidad).join(', ')})` : ''}`);
  const rev = hallazgosRevision(c.F8?.data) ?? [];
  const sugerencias = rev.filter((x) => x.tipo === 'sugerencia');
  if (c.F8) lineas.push(`- Code review: sin hallazgos para corregir${sugerencias.length ? `, ${sugerencias.length} sugerencia(s)` : ''}`);
  const casos = c.F9?.data?.casos ?? [];
  if (casos.length) {
    const n = (k) => casos.filter((x) => x.veredicto === k).length;
    lineas.push(`- Pruebas manuales (agente): ${n('cumple')}/${casos.length} criterios cumplen${n('bloqueado') ? `, ${n('bloqueado')} bloqueado(s)` : ''}, ${c.F9.data.registro ?? 0} evidencia(s) registradas`);
  }
  const omitidas = Object.entries(e.fases ?? {}).filter(([, f]) => f.omitida || f.estado === 'omitida').map(([id]) => id);
  if (omitidas.length) lineas.push(`- Fases omitidas: ${omitidas.join(', ')}`);
  if (sugerencias.length) {
    lineas.push('', '### Sugerencias del code review (no bloquean)');
    for (const s of sugerencias.slice(0, 10)) lineas.push(`- \`${s.archivo ?? ''}${s.linea ? `:${s.linea}` : ''}\` ${s.porque ?? s.texto ?? ''}`);
  }
  if (e.aceptacion) lineas.push('', ...lineasPr(e.aceptacion));
  lineas.push('', `_Generado por pipeline-de-desarrollo · corrida ${e.runId}_`);
  return lineas.join('\n');
}

export async function prepararPr(e, eventos = []) {
  const url = remoto(e.proyecto);
  const azure = parsearRemoto(url);
  const actual = ramaActual(e.proyecto);
  const tocados = archivosDeLaCorrida(e, eventos);
  const archivos = cambios(e.proyecto).map((a) => ({ ...a, delRun: tocados.has(a.ruta.toLowerCase()) }));
  const r = {
    bloqueo: bloqueoPr(e), pr: e.pr ?? null, remoto: url, azure, conectado: false, ramaActual: actual,
    origen: ramaPropuesta(e, actual), titulo: tituloPr(e), descripcion: descripcionPr(e), archivos,
    item: e.item ?? null, ramas: [], porDefecto: null, error: null,
    modoEntrega: e.modoEntrega ?? 'pr', entrega: e.entrega ?? null, protegida: esProtegida(actual),
  };
  if (!azure) {
    r.error = url ? `el remoto origin (${url}) no es de Azure DevOps` : 'el repositorio no tiene remoto origin';
    return r;
  }
  r.conectado = Boolean(process.env.PDD_AZURE_PAT || conexion(azure.org));
  if (!r.conectado) {
    r.error = `no hay PAT de Azure DevOps para ${azure.org}. En una terminal ejecuta: pdd azure conectar`;
    return r;
  }
  try {
    Object.assign(r, await ramas(azure));
  } catch (err) {
    r.error = err.message;
  }
  return r;
}

export async function crearPrCorrida(e, { destino, origen, titulo, archivos } = {}) {
  const bloqueo = bloqueoPr(e);
  if (bloqueo) throw new Error(bloqueo);
  if (e.pr?.url) return { ...e.pr, existente: true };
  const azure = parsearRemoto(remoto(e.proyecto));
  if (!azure) throw new Error('el remoto origin no es de Azure DevOps');
  const rama = String(origen || ramaPropuesta(e, ramaActual(e.proyecto))).trim();
  const dest = String(destino ?? '').trim().replace(/^refs\/heads\//, '');
  if (!dest) throw new Error('falta la rama destino del PR');
  if (dest === rama) throw new Error('la rama origen y la destino son la misma');
  if (esProtegida(rama)) throw new Error(`no subo cambios directo a "${rama}": usa una rama de feature como origen`);
  const disponibles = new Map(cambios(e.proyecto).map((a) => [a.ruta.toLowerCase(), a.ruta]));
  const elegidos = (archivos ?? []).map((a) => disponibles.get(String(a).replace(/\\/g, '/').toLowerCase())).filter(Boolean);
  if (archivos?.length && elegidos.length !== archivos.length) throw new Error('algunos archivos elegidos ya no tienen cambios; recarga el formulario');
  const t = String(titulo || tituloPr(e)).trim();
  const mensaje = e.item?.id && !t.startsWith(String(e.item.id)) ? `${e.item.id} ${t}` : t;
  let subida = null;
  if (elegidos.length) subida = await commitYPush(e.proyecto, { rama, archivos: elegidos, mensaje });
  else if (ramaActual(e.proyecto) !== rama) throw new Error('elige al menos un archivo para el commit');
  // Si antes se entregó solo con commit local, la rama aún no está en origin.
  else if (e.entrega?.modo === 'commit') subida = await commitYPush(e.proyecto, { rama, archivos: [], mensaje });
  const pr = await crearPr(azure, { origen: rama, destino: dest, titulo: t, descripcion: descripcionPr(e), items: e.item?.id ? [e.item.id] : [] });
  // Releer el estado: el agente pudo cerrar la corrida mientras se subía la rama.
  const fresco = leerJson(archivoEstado(e.proyecto, e.runId)) ?? e;
  fresco.pr = { ...pr, origen: rama, destino: dest, titulo: t, commit: subida?.commit ?? null, archivos: elegidos, fecha: new Date().toISOString() };
  guardar(fresco);
  escribirJson(path.join(dirCorrida(e.proyecto, e.runId), 'pr.json'), fresco.pr);
  return fresco.pr;
}

// Entrega sin PR: commit en la rama y push (modo "push") o solo commit local (modo "commit"). Mismos bloqueos que el PR.
export async function entregarCorrida(e, { modo, origen, titulo, archivos } = {}) {
  if (!['push', 'commit'].includes(modo)) throw new Error('modo de entrega desconocido: usa push o commit (el PR va por crearPrCorrida)');
  const bloqueo = bloqueoPr(e);
  if (bloqueo) throw new Error(bloqueo);
  if (e.pr?.url) throw new Error(`la corrida ya tiene PR (${e.pr.url})`);
  const rama = String(origen || ramaPropuesta(e, ramaActual(e.proyecto))).trim();
  if (esProtegida(rama)) throw new Error(`no subo cambios directo a "${rama}": usa una rama de feature`);
  const disponibles = new Map(cambios(e.proyecto).map((a) => [a.ruta.toLowerCase(), a.ruta]));
  const elegidos = (archivos ?? []).map((a) => disponibles.get(String(a).replace(/\\/g, '/').toLowerCase())).filter(Boolean);
  if (archivos?.length && elegidos.length !== archivos.length) throw new Error('algunos archivos elegidos ya no tienen cambios; recarga el formulario');
  if (!elegidos.length && modo === 'commit') throw new Error('elige al menos un archivo para el commit');
  if (!elegidos.length && ramaActual(e.proyecto) !== rama) throw new Error('elige al menos un archivo para el commit');
  const t = String(titulo || tituloPr(e)).trim();
  const mensaje = e.item?.id && !t.startsWith(String(e.item.id)) ? `${e.item.id} ${t}` : t;
  const r = await commitYPush(e.proyecto, { rama, archivos: elegidos, mensaje, subir: modo === 'push' });
  const fresco = leerJson(archivoEstado(e.proyecto, e.runId)) ?? e;
  const previas = fresco.entrega ? [...(fresco.entrega.previas ?? []), { ...fresco.entrega, previas: undefined }] : [];
  fresco.entrega = { modo, rama, commit: r.commit, archivos: elegidos, mensaje, ramaAnterior: r.ramaAnterior, fecha: new Date().toISOString(), ...(previas.length ? { previas } : {}) };
  guardar(fresco);
  escribirJson(path.join(dirCorrida(e.proyecto, e.runId), 'entrega.json'), fresco.entrega);
  return fresco.entrega;
}
