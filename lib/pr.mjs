// Pull request de la corrida: qué se sube, a qué rama y con qué descripción. Lo usan el dashboard y "pdd pr".

import path from 'node:path';
import { dirCorrida, escribirJson, leerJson, archivoEstado } from './rutas.mjs';
import { guardar } from './estado.mjs';
import { hallazgosRevision } from './contrato.mjs';
import { cambios, commitYPush, esProtegida, infoRepo, ramaActual, remoto, slug } from './git.mjs';
import { conexion, crearPr, parsearRemoto, ramas } from './azure.mjs';
import { lineasPr } from './aceptacion.mjs';
import { buscarRepo, esMultiRepo, nombreRepo, reposDe } from './repos.mjs';

// Ruta relativa al repo; las de contratos y eventos vienen relativas al proyecto de la corrida (o absolutas).
const rel = (proyecto, a, repo = proyecto) => {
  const r = path.isAbsolute(a) || repo !== proyecto ? path.relative(repo, path.resolve(proyecto, a)) : a;
  return r.replace(/\\/g, '/').replace(/^\.\//, '');
};

// Archivos que tocó la corrida según los contratos (plan, implementación, pruebas) y los eventos de edición.
export function archivosDeLaCorrida(e, eventos = [], repo = e.proyecto) {
  const c = e.contratos ?? {};
  const nombres = [
    ...(c.F5?.data?.archivos ?? []).map((a) => (typeof a === 'string' ? a : a?.archivo)),
    ...(c.F6?.data?.pruebasCreadas ?? []).map((a) => (typeof a === 'string' ? a : a?.archivo)),
    ...(c.F3?.data?.cambios ?? []).map((a) => a?.archivo),
    ...eventos.filter((ev) => ev.evento === 'postToolUse' && ev.corrida === e.runId && ev.decision !== 'deny').flatMap((ev) => ev.archivos ?? []),
  ].filter(Boolean).map((a) => rel(e.proyecto, a, repo).toLowerCase());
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

export async function prepararPr(e, eventos = [], { repo: nombre } = {}) {
  const repos = reposDe(e);
  const multi = repos.length > 1;
  const repo = repoEntrega(e, nombre);
  const infos = new Map(await Promise.all((multi ? repos : [repo]).map(async (x) => [x, await infoRepo(x)])));
  const info = infos.get(repo) ?? (await infoRepo(repo));
  const url = info.remoto;
  const azure = parsearRemoto(url);
  const actual = info.rama;
  const tocados = archivosDeLaCorrida(e, eventos, repo);
  const archivos = info.cambios.map((a) => ({ ...a, delRun: tocados.has(a.ruta.toLowerCase()) }));
  const propio = delRepo(e, repo);
  const r = {
    bloqueo: bloqueoPr(e), pr: propio.pr ?? null, remoto: url, azure, conectado: false, ramaActual: actual,
    origen: ramaPropuesta(e, actual), titulo: tituloPr(e), descripcion: descripcionPr(e), archivos,
    item: e.item ?? null, ramas: [], porDefecto: null, error: null,
    modoEntrega: e.modoEntrega ?? 'pr', entrega: propio.entrega ?? null, protegida: esProtegida(actual),
  };
  if (multi) {
    r.repo = nombreRepo(repo);
    // Rama común para "Entregar todo": la del repo principal si ya es de feature, si no la propuesta por la HT.
    r.ramaComun = ramaPropuesta(e, infos.get(repos[0]).rama);
    r.repos = repos.map((x) => {
      const n = nombreRepo(x);
      const { rama: ra, cambios: lista, remoto: rx } = infos.get(x);
      const t = archivosDeLaCorrida(e, eventos, x);
      const d = delRepo(e, x);
      return {
        nombre: n, ruta: x, ramaActual: ra, protegida: esProtegida(ra), azure: Boolean(parsearRemoto(rx)),
        cambios: lista.length, delRun: lista.filter((a) => t.has(a.ruta.toLowerCase())).length, pr: d.pr ?? null, entrega: d.entrega ?? null,
      };
    });
  }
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

// Repo sobre el que se entrega: el pedido por nombre, o el único/primero de la corrida.
function repoEntrega(e, nombre) {
  if (!nombre) return reposDe(e)[0] ?? e.proyecto;
  const repo = buscarRepo(e, nombre);
  if (!repo) throw new Error(`el repositorio "${nombre}" no es parte de esta corrida`);
  return repo;
}

// PR y entrega de un repo: en corridas de un solo repo son los de la corrida (e.pr, e.entrega).
function delRepo(e, repo) {
  if (!esMultiRepo(e)) return { pr: e.pr, entrega: e.entrega };
  return e.porRepo?.[nombreRepo(repo)] ?? {};
}

function elegirArchivos(repo, archivos) {
  const disponibles = new Map(cambios(repo).map((a) => [a.ruta.toLowerCase(), a.ruta]));
  const elegidos = (archivos ?? []).map((a) => disponibles.get(String(a).replace(/\\/g, '/').toLowerCase())).filter(Boolean);
  if (archivos?.length && elegidos.length !== archivos.length) throw new Error('algunos archivos elegidos ya no tienen cambios; recarga el formulario');
  return elegidos;
}

const mensajeCommit = (e, t) => (e.item?.id && !t.startsWith(String(e.item.id)) ? `${e.item.id} ${t}` : t);

function guardarResultado(e, repo, clave, valor) {
  const fresco = leerJson(archivoEstado(e.proyecto, e.runId)) ?? e;
  const dir = dirCorrida(e.proyecto, e.runId);
  if (!esMultiRepo(fresco)) {
    fresco[clave] = valor;
    guardar(fresco);
    escribirJson(path.join(dir, `${clave}.json`), valor);
    return fresco;
  }
  const n = nombreRepo(repo);
  fresco.porRepo = { ...(fresco.porRepo ?? {}), [n]: { ...(fresco.porRepo?.[n] ?? {}), [clave]: valor } };
  if (clave === 'entrega') fresco.entrega = { ...valor, repo: n, previas: undefined };
  // El PR de la corrida queda completo cuando cada repo con cambios tiene el suyo.
  if (clave === 'pr' && reposDe(fresco).every((x) => fresco.porRepo[nombreRepo(x)]?.pr?.url || !cambios(x).length)) {
    const prs = Object.entries(fresco.porRepo).filter(([, v]) => v.pr?.url).map(([k, v]) => ({ repo: k, id: v.pr.id, url: v.pr.url }));
    fresco.pr = { ...prs[0], repos: prs, fecha: new Date().toISOString() };
  }
  guardar(fresco);
  escribirJson(path.join(dir, `${clave}.${n}.json`), valor);
  return fresco;
}

export async function crearPrCorrida(e, { destino, origen, titulo, archivos, repo: nombre } = {}) {
  const bloqueo = bloqueoPr(e);
  if (bloqueo) throw new Error(bloqueo);
  const repo = repoEntrega(e, nombre);
  const previo = delRepo(e, repo);
  if (previo.pr?.url) return { ...previo.pr, existente: true };
  const azure = parsearRemoto(remoto(repo));
  if (!azure) throw new Error(`el remoto origin${esMultiRepo(e) ? ` de ${nombreRepo(repo)}` : ''} no es de Azure DevOps`);
  const rama = String(origen || ramaPropuesta(e, ramaActual(repo))).trim();
  const dest = String(destino ?? '').trim().replace(/^refs\/heads\//, '');
  if (!dest) throw new Error('falta la rama destino del PR');
  if (dest === rama) throw new Error('la rama origen y la destino son la misma');
  if (esProtegida(rama)) throw new Error(`no subo cambios directo a "${rama}": usa una rama de feature como origen`);
  const elegidos = elegirArchivos(repo, archivos);
  const t = String(titulo || tituloPr(e)).trim();
  const mensaje = mensajeCommit(e, t);
  let subida = null;
  if (elegidos.length) subida = await commitYPush(repo, { rama, archivos: elegidos, mensaje });
  else if (ramaActual(repo) !== rama) throw new Error('elige al menos un archivo para el commit');
  // Si antes se entregó solo con commit local, la rama aún no está en origin.
  else if (previo.entrega?.modo === 'commit') subida = await commitYPush(repo, { rama, archivos: [], mensaje });
  const pr = await crearPr(azure, { origen: rama, destino: dest, titulo: t, descripcion: descripcionPr(e), items: e.item?.id ? [e.item.id] : [] });
  const valor = { ...pr, origen: rama, destino: dest, titulo: t, commit: subida?.commit ?? null, archivos: elegidos, fecha: new Date().toISOString(), ...(esMultiRepo(e) ? { repo: nombreRepo(repo) } : {}) };
  guardarResultado(e, repo, 'pr', valor);
  return valor;
}

// Entrega sin PR: commit en la rama y push (modo "push") o solo commit local (modo "commit"). Mismos bloqueos que el PR.
export async function entregarCorrida(e, { modo, origen, titulo, archivos, repo: nombre } = {}) {
  if (!['push', 'commit'].includes(modo)) throw new Error('modo de entrega desconocido: usa push o commit (el PR va por crearPrCorrida)');
  const bloqueo = bloqueoPr(e);
  if (bloqueo) throw new Error(bloqueo);
  const repo = repoEntrega(e, nombre);
  const previo = delRepo(e, repo);
  if (previo.pr?.url) throw new Error(`${esMultiRepo(e) ? `el repo ${nombreRepo(repo)}` : 'la corrida'} ya tiene PR (${previo.pr.url})`);
  const rama = String(origen || ramaPropuesta(e, ramaActual(repo))).trim();
  if (esProtegida(rama)) throw new Error(`no subo cambios directo a "${rama}": usa una rama de feature`);
  const elegidos = elegirArchivos(repo, archivos);
  if (!elegidos.length && modo === 'commit') throw new Error('elige al menos un archivo para el commit');
  if (!elegidos.length && ramaActual(repo) !== rama) throw new Error('elige al menos un archivo para el commit');
  const t = String(titulo || tituloPr(e)).trim();
  const mensaje = mensajeCommit(e, t);
  const r = await commitYPush(repo, { rama, archivos: elegidos, mensaje, subir: modo === 'push' });
  const anterior = previo.entrega;
  const previas = anterior ? [...(anterior.previas ?? []), { ...anterior, previas: undefined }] : [];
  const valor = {
    modo, rama, commit: r.commit, archivos: elegidos, mensaje, ramaAnterior: r.ramaAnterior, fecha: new Date().toISOString(),
    ...(esMultiRepo(e) ? { repo: nombreRepo(repo) } : {}), ...(previas.length ? { previas } : {}),
  };
  guardarResultado(e, repo, 'entrega', valor);
  return valor;
}

// "Entregar todo": misma rama y mismo modo en cada repo de la corrida con cambios.
// Primero valida todos los repos; si alguno no se puede entregar no toca ninguno. Si falla uno a mitad, se detiene ahí.
export async function entregarTodo(e, { modo = 'push', origen, titulo, destino } = {}, eventos = []) {
  const bloqueo = bloqueoPr(e);
  if (bloqueo) throw new Error(bloqueo);
  const repos = reposDe(e);
  const rama = String(origen || ramaPropuesta(e, ramaActual(repos[0] ?? e.proyecto))).trim();
  if (esProtegida(rama)) throw new Error(`no subo cambios directo a "${rama}": usa una rama de feature`);
  const tareas = [];
  const problemas = [];
  for (const repo of repos) {
    const n = nombreRepo(repo);
    const previo = delRepo(e, repo);
    if (previo.pr?.url) continue;
    const lista = cambios(repo);
    const t = archivosDeLaCorrida(e, eventos, repo);
    const delRun = lista.filter((a) => t.has(a.ruta.toLowerCase())).map((a) => a.ruta);
    const archivos = delRun.length ? delRun : lista.map((a) => a.ruta);
    const pendienteSubir = modo === 'pr' && previo.entrega?.modo === 'commit' && ramaActual(repo) === rama;
    if (!archivos.length && !pendienteSubir) continue;
    if (modo === 'pr') {
      if (!parsearRemoto(remoto(repo))) problemas.push(`${n}: el remoto origin no es de Azure DevOps`);
      if (!destino) problemas.push('falta la rama destino del PR');
      if (destino && String(destino).replace(/^refs\/heads\//, '') === rama) problemas.push('la rama origen y la destino son la misma');
    }
    tareas.push({ repo, nombre: n, archivos });
  }
  if (!tareas.length) throw new Error('ningún repo de la corrida tiene cambios pendientes de entregar');
  if (problemas.length) throw new Error([...new Set(problemas)].join('; '));
  const resultados = [];
  for (const x of tareas) {
    try {
      const fresco = leerJson(archivoEstado(e.proyecto, e.runId)) ?? e;
      const datos = { origen: rama, titulo, archivos: x.archivos, repo: x.nombre };
      const r = modo === 'pr' ? await crearPrCorrida(fresco, { ...datos, destino }) : await entregarCorrida(fresco, { ...datos, modo });
      resultados.push({ repo: x.nombre, ok: true, ...r });
    } catch (err) {
      resultados.push({ repo: x.nombre, ok: false, error: String(err.message ?? err) });
      const faltan = tareas.slice(resultados.length).map((y) => y.nombre);
      const hechos = resultados.filter((y) => y.ok).map((y) => y.repo);
      const error = new Error(`${x.nombre}: ${err.message ?? err}${hechos.length ? `. Ya entregados: ${hechos.join(', ')}` : ''}${faltan.length ? `. Sin tocar: ${faltan.join(', ')}` : ''}`);
      error.resultados = resultados;
      throw error;
    }
  }
  return { modo, rama, resultados };
}
