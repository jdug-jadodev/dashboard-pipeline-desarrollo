import fs from 'node:fs';
import path from 'node:path';
import { FASES, IDS, IDS_HISTORICOS, fase as defFase, indice, EXT_DOCS } from './fases.mjs';
import { PUERTO, RAIZ, archivoActual, archivoEstado, dirProyecto, escribirJson, leerJson } from './rutas.mjs';

export const RE_MARCADOR = /\[pipeline-de-desarrollo\s+corrida=([\w.-]+)\s+fase=(F[1-9])\]/;

export function marcador(runId, faseId) {
  return `[pipeline-de-desarrollo corrida=${runId} fase=${faseId}]`;
}

const ahora = () => new Date().toISOString();
const norm = (n) => String(n ?? '').toLowerCase().replace(/^(claude|github|usuario):/, '').trim();

const entradaFase = (f) => ({
  agente: f.agente, origen: f.origen, omitida: f.omitida, motivo: f.motivo, sinShell: Boolean(f.sinShell), noPedida: Boolean(f.noPedida),
  ...(f.modelo ? { modelo: f.modelo } : {}), ...(f.effort ? { effort: f.effort } : {}), ...(f.escrituraSoloClaude ? { escrituraSoloClaude: true } : {}),
  estado: f.omitida ? 'omitida' : 'pendiente', intentos: 0, bloqueos: 0, historial: [],
});

export function crearCorrida({ proyecto, runId, sessionId, requerimiento, rama, config }) {
  const fases = {};
  for (const f of config.fases) fases[f.id] = entradaFase(f);
  return {
    version: 2, runId, proyecto, sessionId: sessionId || null, requerimiento: requerimiento || '', rama: rama || '',
    autonomia: config.general.autonomia, coberturaMinima: config.general.coberturaMinima,
    reintentosMaximos: config.general.reintentosMaximos,
    creditosMaximos: config.general.creditosMaximos || 0, modoEntrega: config.general.entrega || 'pr', fasesPedidas: config.pedidas ?? null,
    comandos: { compilar: config.general.compilar || '', probar: config.general.probar || '', javaHome: config.general.javaHome || '', pruebasAjuste: config.general.pruebasAjuste ?? 'afectadas', paralelo: config.general.paralelo !== false, permisosAuto: config.general.permisosAuto !== false },
    estado: 'en_curso', motivo: '', faseActiva: null, agenteActivo: null,
    fases, contratos: {}, aprobaciones: { plan: null }, creada: ahora(), actualizada: ahora(),
  };
}

export function cargarActual(proyecto) {
  const actual = leerJson(archivoActual(proyecto));
  if (!actual?.runId) return null;
  return leerJson(archivoEstado(proyecto, actual.runId));
}

export function guardar(estado) {
  estado.actualizada = ahora();
  escribirJson(archivoEstado(estado.proyecto, estado.runId), estado);
  escribirJson(archivoActual(estado.proyecto), { runId: estado.runId });
}

export const activa = (e) => !!e && !['cerrada', 'interrumpida'].includes(e.estado);

// Una corrida puede seguir en otro chat (p. ej. un ajuste al día siguiente): se guardan todas sus sesiones.
export const sesionesDe = (e) => [...new Set([e?.sessionId, ...(e?.sesiones ?? [])].filter(Boolean))];

export function sumarSesion(e, sesion) {
  if (!sesion) return false;
  if (!e.sessionId) { e.sessionId = sesion; return true; }
  if (sesionesDe(e).includes(sesion)) return false;
  e.sesiones = [...(e.sesiones ?? []), sesion];
  return true;
}

// Suma fases a una corrida existente (p. ej. pruebas manuales cuando ya pasó todo lo demás), sin perder lo hecho.
// Solo fases posteriores a las que ya corrieron: una anterior obligaría a repetir las siguientes.
export function agregarFases(e, nuevas) {
  const errores = [];
  if (e.pr?.url) errores.push(`el PR de esta corrida ya se creó (${e.pr.url}); inicia una corrida nueva`);
  if (e.estado === 'detenida') errores.push(`la corrida está detenida${e.motivo ? ` (${e.motivo})` : ''}; inicia una corrida nueva`);
  if (e.faseActiva) errores.push(`${e.faseActiva} sigue en curso; espera a que termine`);
  const corridas = IDS.filter((id) => e.fases[id] && !['pendiente', 'omitida'].includes(e.fases[id].estado));
  const ultima = corridas.length ? Math.max(...corridas.map(indice)) : -1;
  const agregadas = [];
  for (const f of nuevas) {
    const actual = e.fases[f.id];
    if (actual && !actual.omitida && actual.estado !== 'omitida') { errores.push(`${f.id} · ${f.nombre} ya está en la corrida (${actual.estado})`); continue; }
    if (f.omitida) { errores.push(`${f.id} · ${f.nombre} no se puede ejecutar: ${f.motivo}`); continue; }
    if (indice(f.id) < ultima) { errores.push(`${f.id} · ${f.nombre} va antes de ${IDS[ultima]}, que ya corrió; inicia una corrida nueva`); continue; }
    agregadas.push(f);
  }
  if (errores.length) return { errores, agregadas: [] };
  for (const f of agregadas) e.fases[f.id] = { ...entradaFase({ ...f, noPedida: false }), agregada: ahora() };
  e.fasesPedidas = [...new Set([...(e.fasesPedidas ?? IDS.filter((id) => viva(e, id))), ...agregadas.map((f) => f.id)])];
  if (['lista_para_cierre', 'cerrada', 'interrumpida'].includes(e.estado)) {
    e.estado = 'en_curso';
    e.motivo = '';
  }
  return { errores, agregadas: agregadas.map((f) => f.id) };
}

// Un ajuste que pide el usuario sobre lo ya hecho sigue en la MISMA corrida: vuelve a implementación (o al plan)
// y repite las fases siguientes, con los reintentos completos. La aceptación funcional anterior deja de valer.
export function ajustar(e, texto, { replanear = false } = {}) {
  const errores = [];
  const pedido = String(texto ?? '').trim();
  if (!pedido) errores.push('falta el ajuste: --pedido "qué hay que cambiar"');
  if (e.pr?.url) errores.push(`el PR de esta corrida ya se creó (${e.pr.url}); el ajuste va en una corrida nueva`);
  if (e.faseActiva) errores.push(`${e.faseActiva} sigue en curso; espera a que termine`);
  const desde = replanear && viva(e, 'F3') ? 'F3' : 'F5';
  if (!viva(e, desde)) errores.push('esta corrida no tiene implementación; agrégala con: pdd agregar --fases implementar');
  if (errores.length) return { errores };
  const repetir = IDS.slice(indice(desde)).filter((id) => viva(e, id));
  e.contratosPrevios = e.contratosPrevios ?? {};
  for (const id of repetir) {
    const f = e.fases[id];
    Object.assign(f, { estado: 'pendiente', motivo: '', ultimoFallo: null, extra: f.intentos });
    if (e.contratos[id]) e.contratosPrevios[id] = { ...e.contratos[id], previo: `antes del ajuste ${(e.ajustes?.length ?? 0) + 1}` };
    delete e.contratos[id];
  }
  if (desde === 'F3') e.aprobaciones.plan = null;
  e.ajustes = e.ajustes ?? [];
  const ajuste = { n: e.ajustes.length + 1, texto: pedido.slice(0, 4000), fecha: ahora(), desde, fases: repetir, ...(e.aceptacion ? { aceptacionAnterior: e.aceptacion } : {}) };
  e.ajustes.push(ajuste);
  delete e.aceptacion;
  e.estado = 'en_curso';
  e.motivo = '';
  return { errores, ajuste };
}

// Une en `destino` otras corridas del mismo requerimiento (p. ej. una por cada ajuste o reintento en un chat nuevo).
// La destino sigue; de las demás conserva historial, contratos, sesiones y lo que se pidió. Las otras quedan marcadas.
export function unirCorridas(destino, fuentes) {
  const errores = [];
  if (destino.pr?.url) errores.push(`la corrida ${destino.runId} ya tiene PR (${destino.pr.url})`);
  if (destino.faseActiva) errores.push(`${destino.faseActiva} sigue en curso en ${destino.runId}; espera a que termine`);
  for (const f of fuentes) {
    if (f.runId === destino.runId) errores.push(`${f.runId} es la corrida destino`);
    if (f.pr?.url) errores.push(`${f.runId} ya tiene PR (${f.pr.url}); no se une`);
    if (f.faseActiva && activa(f)) errores.push(`${f.runId} tiene ${f.faseActiva} en curso`);
  }
  if (!fuentes.length) errores.push('no hay corridas para unir');
  if (errores.length) return { errores };
  const orden = [...fuentes].sort((a, b) => String(a.creada).localeCompare(String(b.creada)));
  const base = orden[0];
  const previas = destino.ajustes ?? [];
  const ajustes = [];
  const agregarAjuste = (c, texto) => ajustes.push({ n: 0, texto: texto.slice(0, 4000), fecha: c.creada, desde: IDS.find((id) => viva(c, id)) ?? 'F5', fases: IDS.filter((id) => viva(c, id)), corrida: c.runId });
  for (const c of [...orden.slice(1), destino]) {
    if (c.requerimiento && c.requerimiento !== base.requerimiento) agregarAjuste(c, c.requerimiento);
    if (c !== destino) ajustes.push(...(c.ajustes ?? []).map((a) => ({ ...a, corrida: c.runId })));
  }
  ajustes.push(...previas);
  ajustes.forEach((a, i) => { a.n = i + 1; });
  destino.contratosPrevios = destino.contratosPrevios ?? {};
  for (const id of IDS_HISTORICOS) {
    const con = orden.filter((c) => c.fases[id]?.historial?.length);
    if (!con.length) continue;
    const hist = con.flatMap((c) => c.fases[id].historial.map((h) => ({ ...h, corrida: c.runId })));
    const ultima = con.at(-1);
    const contrato = ultima.contratos?.[id];
    const d = destino.fases[id];
    if (d && !d.omitida && d.estado !== 'omitida') {
      d.historial = [...hist, ...d.historial];
      if (contrato && !destino.contratos[id]) destino.contratosPrevios[id] = { ...contrato, previo: `de la corrida ${ultima.runId}` };
      continue;
    }
    const { agentId, ...f } = ultima.fases[id];
    const ok = f.estado === 'ok';
    destino.fases[id] = { ...f, historial: hist, importadaDe: ultima.runId, noPedida: false, ...(ok ? { omitida: false } : { estado: 'omitida', omitida: true, motivo: `quedó ${f.estado} en la corrida ${ultima.runId}` }) };
    if (contrato && ok) destino.contratos[id] = contrato;
    else if (contrato) destino.contratosPrevios[id] = { ...contrato, previo: `de la corrida ${ultima.runId}` };
  }
  for (const c of orden) for (const s of sesionesDe(c)) sumarSesion(destino, s);
  destino.unidas = [...(destino.unidas ?? []), ...orden.map((c) => ({ runId: c.runId, requerimiento: c.requerimiento, creada: c.creada, estado: c.estado }))];
  if (!destino.item && base.item) destino.item = base.item;
  if (base.requerimiento) destino.requerimiento = base.requerimiento;
  if (String(base.creada) < String(destino.creada)) destino.creada = base.creada;
  destino.ajustes = ajustes;
  for (const c of orden) {
    c.unidaEn = destino.runId;
    if (activa(c)) { c.estado = 'interrumpida'; c.motivo = `se unió a la corrida ${destino.runId}`; }
  }
  return { errores, unidas: orden.map((c) => c.runId), ajustes: ajustes.length };
}

const general = (e) => ({ coberturaMinima: e.coberturaMinima });
// Los rechazos del usuario no consumen los reintentos automáticos de la fase.
const maxIntentos = (e, f) => 1 + e.reintentosMaximos + (f.extra ?? 0);
export { general as generalDe };

const viva = (e, id) => Boolean(e.fases[id]) && !e.fases[id].omitida && e.fases[id].estado !== 'omitida';
// En supervisado, si la corrida tiene plan e implementación, el usuario aprueba el plan en el chat antes de implementar.
const pideAprobacion = (e) => e.autonomia === 'supervisado' && viva(e, 'F5') && Boolean(ultimaAntesDeImplementar(e));

export function puedeIniciar(e, faseId, agente) {
  const f = e.fases[faseId];
  const def = defFase(faseId);
  if (!f || !def) return { ok: false, motivo: `fase desconocida ${faseId}` };
  if (['detenida', 'cerrada', 'interrumpida'].includes(e.estado)) return { ok: false, motivo: `la corrida está ${e.estado}${e.motivo ? `: ${e.motivo}` : ''}` };
  if (f.omitida) return { ok: false, motivo: `${faseId} · ${def.nombre} está omitida (${f.motivo})` };
  if (agente && f.agente && norm(agente) !== norm(f.agente)) {
    return { ok: false, motivo: `${faseId} · ${def.nombre} está configurada con "${f.agente}" y delegaste a "${agente}"` };
  }
  if (e.faseActiva && e.faseActiva !== faseId) return { ok: false, motivo: `${e.faseActiva} sigue en curso; espera su resultado antes de iniciar ${faseId}` };
  for (const p of IDS.slice(0, indice(faseId))) {
    const fp = e.fases[p];
    if (!fp || fp.omitida || fp.estado === 'omitida') continue;
    if (fp.estado !== 'ok') return { ok: false, motivo: `antes de ${faseId} tiene que pasar ${p} · ${defFase(p).nombre} (está ${fp.estado}${fp.estado === 'fallo' && fp.motivo ? `: ${fp.motivo}` : ''})` };
  }
  if (def.requiereAprobacion && pideAprobacion(e) && !e.aprobaciones?.plan) {
    return { ok: false, motivo: 'falta que el usuario apruebe el plan en el chat (modo supervisado)' };
  }
  if (f.intentos >= maxIntentos(e, f)) {
    return { ok: false, motivo: `${faseId} ya usó ${f.intentos} intentos (máximo ${maxIntentos(e, f)})`, detener: true };
  }
  return { ok: true };
}

export function iniciarFase(e, faseId, agente) {
  const f = e.fases[faseId];
  f.intentos += 1;
  Object.assign(f, { estado: 'en_curso', inicio: ahora(), fin: null, bloqueos: 0, ediciones: 0, archivosEditados: [], verificaPipeline: false, agenteReal: agente || f.agente, rondas: 1, retomada: false, segundoPlano: false });
  e.faseActiva = faseId;
  e.agenteActivo = agente || f.agente;
  for (const p of IDS.slice(indice(faseId) + 1)) {
    const fp = e.fases[p];
    if (fp && ['ok', 'fallo', 'requiere_input'].includes(fp.estado)) fp.estado = 'pendiente';
  }
  if (indice(faseId) <= indice('F4')) e.aprobaciones.plan = null;
  e.estado = 'en_curso';
  e.motivo = '';
}

// El orquestador puede retomar al mismo subagente (write_agent) para otra ronda de la fase, p. ej. con las
// respuestas del usuario a las preguntas de refinamiento. Esa ronda cuenta en su fase, no "entre fases".
export function faseRetomable(e, agentId) {
  if (!agentId || !activa(e) || e.faseActiva || e.estado === 'detenida') return null;
  const id = IDS.find((x) => e.fases[x]?.agentId === agentId);
  if (!id || !['ok', 'fallo', 'requiere_input'].includes(e.fases[id].estado)) return null;
  const despues = IDS.slice(indice(id) + 1).every((x) => ['pendiente', 'omitida'].includes(e.fases[x]?.estado));
  return despues ? id : null;
}

export function retomarFase(e, faseId) {
  const f = e.fases[faseId];
  f.rondas = (f.rondas ?? 1) + 1;
  Object.assign(f, { estado: 'en_curso', inicio: ahora(), fin: null, bloqueos: 0, ediciones: 0, archivosEditados: [], verificaPipeline: false, retomada: true });
  e.faseActiva = faseId;
  e.agenteActivo = f.agenteReal || f.agente;
  if (indice(faseId) <= indice('F4')) e.aprobaciones.plan = null;
  e.estado = 'en_curso';
  e.motivo = '';
}

export const nombreTraza = (faseId) => `${faseId}-${defFase(faseId)?.clave ?? 'fase'}.md`;
export const rutaTraza = (e, faseId) => `.pipeline-de-desarrollo/runs/${e.runId}/${nombreTraza(faseId)}`;

function ultimaAntesDeImplementar(e) {
  return ['F4', 'F3'].find((id) => viva(e, id)) ?? null;
}

export function cerrarFase(e, faseId, contrato, ev) {
  const f = e.fases[faseId];
  Object.assign(f, { estado: ev.resultado, motivo: ev.motivo, fin: ahora() });
  f.historial.push({ intento: f.intentos, ronda: f.rondas ?? 1, resultado: ev.resultado, motivo: ev.motivo, inicio: f.inicio, fin: f.fin, veredicto: contrato?.veredicto ?? null });
  f.ultimoFallo = ev.resultado === 'fallo' ? ev.motivo : null;
  e.contratos[faseId] = contrato;
  e.faseActiva = null;
  e.agenteActivo = null;
  aplicarResultado(e, faseId, ev);
  return siguiente(e, faseId);
}

// Resultado de "pdd verificar": el pipeline compiló o ejecutó las pruebas y decide el gate de la fase.
export function registrarVerificacion(e, faseId, ev, verificacion) {
  const f = e.fases[faseId];
  const { data, ...resto } = verificacion;
  f.verificacion = resto;
  const c = e.contratos[faseId] ?? { fase: faseId, status: 'partial', summary: '', checks: [], data: {} };
  c.data = { ...(c.data ?? {}), ...data };
  c.checks = [...(c.checks ?? []).filter((k) => k.id !== 'verificacion-pipeline'), { id: 'verificacion-pipeline', passed: ev.resultado === 'ok', evidence: `${resto.comando} → código ${resto.codigo}` }];
  e.contratos[faseId] = c;
  Object.assign(f, { estado: ev.resultado, motivo: ev.motivo, fin: ahora() });
  const ultimo = f.historial.at(-1);
  if (ultimo) Object.assign(ultimo, { resultado: ev.resultado, motivo: ev.motivo, fin: f.fin });
  f.ultimoFallo = ev.resultado === 'fallo' ? [ev.motivo, ev.detalle].filter(Boolean).join('\n') : null;
  aplicarResultado(e, faseId, ev);
  return siguiente(e, faseId);
}

function aplicarResultado(e, faseId, ev) {
  if (ev.resultado === 'fallo') {
    const destino = defFase(faseId).reintentaEn;
    if (e.fases[destino].intentos >= maxIntentos(e, e.fases[destino])) {
      e.estado = 'detenida';
      e.motivo = `${faseId} falló (${ev.motivo}) y ya no quedan reintentos en ${destino}`;
    }
  } else if (ev.resultado === 'requiere_input') {
    e.estado = 'esperando_input';
    e.motivo = ev.motivo;
  } else if (ev.resultado !== 'por_verificar') {
    const pendientes = FASES.filter((d) => viva(e, d.id) && e.fases[d.id].estado !== 'ok');
    if (!pendientes.length) e.estado = 'lista_para_cierre';
    else if (faseId === ultimaAntesDeImplementar(e) && pideAprobacion(e) && !e.aprobaciones.plan) e.estado = 'esperando_aprobacion';
  }
}

function proxima(e) {
  return FASES.find((d) => viva(e, d.id) && e.fases[d.id].estado !== 'ok');
}

const tablero = (e) => `http://127.0.0.1:${PUERTO}/#corrida/${e.runId}`;

// Modelo y esfuerzo configurados por fase (ahorro de créditos); las fases que escriben necesitan un modelo con Write/Edit.
const parametrosModelo = (f) => [f.modelo && `model "${f.modelo}"`, f.effort && `reasoning_effort "${f.effort}"`].filter(Boolean);

function modeloPara(e, id) {
  const f = e.fases[id];
  if (!f) return '';
  const p = parametrosModelo(f);
  const base = p.length ? ` En la herramienta de subagentes pasa ${p.join(' y ')} (configurado para esta fase; se cambia con pdd modelo). Si tu herramienta no acepta alguno, omítelo.` : '';
  if (!f.modelo && (f.escrituraSoloClaude || f.sinEscritura)) return `${base} Si la herramienta de subagentes acepta "model", pasa un modelo Claude de los que ofrece: ${f.agente} declara tools Write/Edit y con modelos GPT queda sin herramientas de escritura.`;
  return base;
}

// El subagente terminó sin poder escribir (sus tools no existen con el modelo que le tocó): no es un fallo del código.
export function cerrarSinEscritura(e, faseId, motivo) {
  const f = e.fases[faseId];
  f.sinEscritura = (f.sinEscritura ?? 0) + 1;
  f.extra = (f.extra ?? 0) + 1;
  Object.assign(f, { estado: 'pendiente', motivo, fin: ahora() });
  f.historial.push({ intento: f.intentos, ronda: f.rondas ?? 1, resultado: 'sin_escritura', motivo, inicio: f.inicio, fin: f.fin, veredicto: null });
  e.faseActiva = null;
  e.agenteActivo = null;
  const pre = `Resultado ${faseId} · ${defFase(faseId).nombre}: sin herramientas de escritura (${motivo}). No es un fallo del código y no consume reintentos. `;
  if (f.sinEscritura >= 2) {
    e.estado = 'detenida';
    e.motivo = `${f.agente} no recibió herramientas de escritura en ${defFase(faseId).nombre} (${f.sinEscritura} veces)`;
    return `${pre}La corrida se detuvo: ${e.motivo}. Explícale al usuario que el modelo con el que corre el subagente no le da herramientas de edición y que fije un modelo Claude (con /model en la sesión, o para ${f.agente} en /subagents, o con modelo-escritura en .pipeline-de-desarrollo.yml) y vuelva a iniciar. No edites tú los archivos.`;
  }
  return `${pre}Vuelve a delegar ${faseId} · ${defFase(faseId).nombre} a ${f.agente} con ${marcador(e.runId, faseId)}.${modeloPara(e, faseId) || ` Pasa en la herramienta de subagentes un modelo Claude de los que ofrece (con modelos GPT el agente queda sin herramientas de escritura).`} Si tu herramienta no acepta "model", dile al usuario que fije un modelo Claude (/model o /subagents) y detente.`;
}

// Copilot CLI (tool "task") acepta model y reasoning_effort: si el orquestador no los pasa, el subagente hereda el modelo
// de la sesión (p. ej. Opus/high) y gasta 10–15× más. Se exige hasta 2 veces por fase para no trabar al orquestador.
export function faltaModelo(e, faseId, herramienta, args) {
  const f = e.fases[faseId];
  if (!f || !/^task$/i.test(String(herramienta)) || (f.avisosModelo ?? 0) >= 2) return '';
  const faltan = [f.modelo && !args?.model && `model "${f.modelo}"`, f.effort && !args?.reasoning_effort && `reasoning_effort "${f.effort}"`].filter(Boolean);
  if (!faltan.length) return '';
  f.avisosModelo = (f.avisosModelo ?? 0) + 1;
  return `Delega ${faseId} · ${defFase(faseId).nombre} pasando ${faltan.join(' y ')} en la herramienta task (configurado para ahorrar créditos; se cambia con pdd modelo). Repite la misma delegación con esos parámetros.`;
}

// Aplica a la corrida el modelo y el esfuerzo de la configuración actual (pdd modelo), sin tocar lo ya hecho.
export function aplicarModelos(e, fasesConfig) {
  const cambios = [];
  for (const c of fasesConfig) {
    const f = e.fases[c.id];
    if (!f || f.omitida) continue;
    const antes = `${f.modelo ?? ''}|${f.effort ?? ''}`;
    for (const k of ['modelo', 'effort']) {
      if (c[k]) f[k] = c[k];
      else delete f[k];
    }
    f.avisosModelo = 0;
    if (antes !== `${f.modelo ?? ''}|${f.effort ?? ''}`) cambios.push(c.id);
  }
  return cambios;
}

export function siguiente(e, ultima) {
  const fa = ultima ? e.fases[ultima] : null;
  const pre = fa ? `Resultado ${ultima} · ${defFase(ultima)?.nombre ?? ''}: ${fa.estado}${fa.motivo ? ` (${fa.motivo})` : ''}. ` : '';
  switch (e.estado) {
    case 'detenida':
      return `${pre}La corrida se detuvo: ${e.motivo}. Explícale al usuario en lenguaje natural qué falló y por qué; el detalle queda en el dashboard (${tablero(e)}). No sigas con otras fases.`;
    case 'esperando_aprobacion':
      return `${pre}Punto de control (modo supervisado): explícale al usuario en el chat, en lenguaje natural y breve, qué se va a cambiar y por qué (archivos y clases, el flujo de entrada a salida) y cada riesgo con su porqué y cómo se mitiga. El plan completo y su diagrama quedan en el dashboard (${tablero(e)}). Pídele la decisión con ask_user: campo booleano "aprobar_plan" y un campo de texto "comentario" opcional. Si aprueba, el pipeline lo registra y te dice que sigas. Si no aprueba, vuelve a delegar F3 · Plan con su comentario. No inicies F5 · Implementación sin su aprobación: la registra el pipeline, no tú.`;
    case 'esperando_input':
      return `${pre}Falta información del usuario: ${e.motivo}. Pregúntale con ask_user y vuelve a delegar la fase con sus respuestas.`;
    case 'lista_para_cierre': {
      const hayCodigo = e.fases.F5?.estado === 'ok' || e.fases.F6?.estado === 'ok';
      const pr = hayCodigo
        ? ` No hagas commit, push ni PR tú: la entrega (${TEXTO_ENTREGA[e.modoEntrega ?? 'pr']}) la hace el usuario desde el dashboard (${tablero(e)}), después de su aceptación y con la evidencia de la revisión, las pruebas y la seguridad.`
        : ` La evidencia completa queda en el dashboard (${tablero(e)}).`;
      return `${pre}Todas las fases pedidas pasaron. Cierre: escribe el resumen final en .pipeline-de-desarrollo/runs/${e.runId}/resumen.md y entrégale al usuario la respuesta final en lenguaje natural (qué se hizo, por qué y qué queda pendiente).${pr}`;
    }
    default: {
      const pv = FASES.find((d) => e.fases[d.id]?.estado === 'por_verificar');
      if (pv) {
        return `${pre}${pv.id} espera la verificación del pipeline: ${e.fases[pv.id].sinShell ? `${e.fases[pv.id].agente} no tiene terminal en este sistema` : 'el agente editó archivos pero no cerró con contrato'}. Ejecuta \`node "${path.join(RAIZ, 'bin', 'pdd.mjs')}" verificar\` en la raíz del repositorio y espera a que termine (puede tardar varios minutos; usa una espera larga). El pipeline ${pv.id === 'F5' ? 'compila' : 'ejecuta las pruebas y mide la cobertura'} y decide el gate. No compiles ni ejecutes pruebas tú.`;
      }
      if (fa?.estado === 'fallo') {
        const destino = defFase(ultima).reintentaEn;
        const fd = e.fases[destino];
        return `${pre}Reintenta: delega ${destino} · ${defFase(destino).nombre} a ${fd.agente} (intento ${fd.intentos + 1} de ${maxIntentos(e, fd)}) con ${marcador(e.runId, destino)}; el pipeline le pasa lo que falló.${modeloPara(e, destino)}`;
      }
      const p = proxima(e);
      if (!p) return `${pre}No quedan fases pendientes.`;
      return `${pre}Siguiente: delega ${p.id} · ${p.nombre} a ${e.fases[p.id].agente} con ${marcador(e.runId, p.id)} al inicio del prompt.${modeloPara(e, p.id)}`;
    }
  }
}

export function aprobar(e, por, texto) {
  e.aprobaciones.plan = { por, texto: String(texto ?? '').slice(0, 300), fecha: ahora() };
  if (e.estado === 'esperando_aprobacion') e.estado = 'en_curso';
}

// El usuario rechaza el plan: el plan se rehace con su comentario.
export function rechazarPlan(e, por, texto) {
  const destino = 'F3';
  const f = e.fases[destino];
  const comentario = String(texto ?? '').trim().slice(0, 2000) || 'sin comentario';
  const motivo = `el usuario rechazó el plan: ${comentario}`;
  Object.assign(f, { estado: 'fallo', motivo, ultimoFallo: motivo, extra: (f.extra ?? 0) + 1 });
  const ultimo = f.historial.at(-1);
  if (ultimo) ultimo.rechazo = comentario;
  e.aprobaciones.plan = null;
  e.aprobaciones.rechazos = [...(e.aprobaciones.rechazos ?? []), { por, texto: comentario, fecha: ahora(), fase: destino }];
  e.estado = 'en_curso';
  e.motivo = '';
  return destino;
}

export function detenerPorUsuario(e, texto) {
  e.estado = 'detenida';
  e.detenidaPor = 'usuario';
  e.motivo = `detenida por el usuario desde el dashboard${texto ? `: ${String(texto).slice(0, 300)}` : ''}`;
}

export function esAfirmativo(texto) {
  const t = String(texto ?? '').trim().toLowerCase().replace(/^user (responded|selected|answered|said)\s*:?\s*/, '');
  const fin = '(?![\\wáéíóúñ])';
  if (new RegExp(`aprobar_plan\\W{0,4}(false|no)${fin}`).test(t)) return false;
  if (new RegExp(`aprobar_plan\\W{0,4}(true|s[ií]|yes)${fin}`).test(t)) return true;
  if (new RegExp(`^(no${fin}|nop|todav[ií]a no|a[uú]n no|espera|cancel|declin|false${fin})`).test(t)) return false;
  return new RegExp(`^(true${fin}|s[ií]${fin}|sip|ok${fin}|okay|dale|listo|aprob|apruebo|adelante|contin[uú]a|de acuerdo|h[aá]gale|yes|go${fin}|perfecto|vamos)`).test(t);
}

export function esNegativo(texto) {
  const t = String(texto ?? '').trim().toLowerCase().replace(/^user (responded|selected|answered|said)\s*:?\s*/, '');
  const fin = '(?![\\wáéíóúñ])';
  if (new RegExp(`aprobar_plan\\W{0,4}(false|no)${fin}`).test(t)) return true;
  return new RegExp(`^(no${fin}|nop|rechaz|no apruebo|cambia|corrige|false${fin})`).test(t);
}

// Comentario que acompaña la respuesta de ask_user ({"aprobar_plan": false, "comentario": "..."}).
export function comentarioDe(texto) {
  const t = String(texto ?? '');
  try {
    const j = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
    const c = j.comentario ?? j.comment ?? j.motivo;
    if (c) return String(c);
  } catch { /* texto libre */ }
  return t.replace(/^user (responded|selected|answered|said)\s*:?\s*/i, '').trim();
}

// ---- Ediciones y comandos ----

const PROTEGIDOS = /[\\/]\.pipeline-de-desarrollo[\\/](actual\.json|runs[\\/][^\\/]+[\\/](estado|control|entregas)\.json)$/i;
const PISTA_ESCRITURA = 'Si el usuario quiere que se escriba documentación, él puede habilitarlo con "pdd escritura docs" en su terminal; tú no puedes habilitarlo';

function relativa(proyecto, ruta) {
  const abs = path.resolve(proyecto, String(ruta));
  return { abs, rel: path.relative(proyecto, abs).replace(/\\/g, '/') };
}

const sonDocs = (rutas) => rutas.every((r) => r && EXT_DOCS.includes(path.extname(String(r)).toLowerCase()));

export function permisoEdicion(e, rutas, escritura = null) {
  for (const ruta of rutas) {
    const { abs } = relativa(e.proyecto, ruta);
    if (PROTEGIDOS.test(abs)) return { ok: false, motivo: 'el estado de la corrida solo lo modifica el pipeline' };
  }
  if (!activa(e)) return { ok: true };
  const libres = rutas.every((r) => {
    const { rel } = relativa(e.proyecto, r);
    return rel.startsWith('.pipeline-de-desarrollo/') || rel === '.pipeline-de-desarrollo.yml' || rel === '.git/info/exclude';
  });
  if (libres) return { ok: true };
  if (e.estado === 'detenida') return { ok: false, motivo: `la corrida está detenida (${e.motivo}); ciérrala o inicia otra antes de editar` };
  if (escritura?.nivel === 'docs' && sonDocs(rutas)) return { ok: true };
  const def = e.faseActiva ? defFase(e.faseActiva) : null;
  const politica = def?.edicion ?? 'ninguna';
  if (politica === 'todo') return { ok: true };
  if (politica === 'docs' && sonDocs(rutas)) return { ok: true };
  const donde = def ? `${def.id} · ${def.nombre}` : 'entre fases (el orquestador no edita código: delega la fase)';
  const pista = sonDocs(rutas) ? `. ${PISTA_ESCRITURA}` : '';
  return { ok: false, motivo: `en ${donde} no se edita ${politica === 'docs' ? 'código, solo documentación' : 'ningún archivo'}${pista}` };
}

const ESCRITURA = /(Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item|Rename-Item|Clear-Content|\[(System\.)?IO\.File\]::(Write|Append|Delete|Move|Copy)|WriteAll(Text|Lines|Bytes)|\bsed\s+-i|\btee\b|(^|[\s;&|])(rm|mv|cp|del|erase|rmdir|mkdir|touch)\s|git\s+(commit|checkout|switch|reset|apply|am|stash|merge|rebase|push|restore|clean|add|rm|mv|cherry-pick|revert)\b|spotlessApply|(^|[^0-9&>=\-])>{1,2}(?!\s*(\$null|nul\b|&))\s*\S)/i;
export const TEXTO_ENTREGA = { pr: 'commit, push y pull request', push: 'commit y push a la rama, sin PR', commit: 'solo commit local' };

const TRAMPA = /(estado\.json|actual\.json|control\.json|entregas\.json|pdd(\.mjs)?["']?\s+(aprobar|escritura|entregar)|\/api\/corridas\/)/i;
// Las credenciales de pruebas solo las usa el MCP pdd-pruebas; la BD solo se consulta por él (solo lectura).
const SECRETOS_PRUEBAS = /\.pipeline-de-desarrollo[\\/]+\.env\b|(^|[\s;&|("'])(psql|pg_dump|pg_dumpall|pgcli|mysql|sqlcmd|sqlplus|mongosh?)(\.exe)?(?=[\s"']|$)/i;

export function permisoComando(e, comando) {
  const c = String(comando ?? '');
  if (TRAMPA.test(c)) return { ok: false, motivo: 'el estado, la aprobación y la entrega (commit, push o PR) de la corrida solo los registran el usuario y el pipeline' };
  if (SECRETOS_PRUEBAS.test(c)) return { ok: false, motivo: 'las credenciales de pruebas y la base de datos solo se usan a través del MCP pdd-pruebas (consulta_bd es de solo lectura y deja evidencia)' };
  if (!activa(e) || e.estado === 'cerrada') return { ok: true };
  const politica = e.faseActiva ? defFase(e.faseActiva).edicion : 'ninguna';
  if (politica === 'todo' || !ESCRITURA.test(c)) return { ok: true };
  const donde = e.faseActiva ? `${e.faseActiva} · ${defFase(e.faseActiva).nombre}` : 'entre fases';
  return { ok: false, motivo: `en ${donde} no se ejecutan comandos que escriben archivos o cambian git` };
}

// En worktrees y submódulos .git es un archivo "gitdir: <ruta>"; info/exclude vive en el directorio común.
function dirGitComun(proyecto) {
  const punto = path.join(proyecto, '.git');
  if (!fs.existsSync(punto)) return null;
  if (fs.statSync(punto).isDirectory()) return punto;
  const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(punto, 'utf8'));
  if (!m) return null;
  const gitdir = path.resolve(proyecto, m[1].trim());
  const commondir = path.join(gitdir, 'commondir');
  return fs.existsSync(commondir) ? path.resolve(gitdir, fs.readFileSync(commondir, 'utf8').trim()) : gitdir;
}

export function excluirDeGit(proyecto) {
  try {
    const git = dirGitComun(proyecto);
    if (!git) return false;
    const exclude = path.join(git, 'info', 'exclude');
    const actual = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
    const faltan = ['/.pipeline-de-desarrollo/', '/.pipeline-de-desarrollo.yml'].filter((l) => !actual.split(/\r?\n/).includes(l));
    if (!faltan.length) return false;
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.appendFileSync(exclude, `${actual && !actual.endsWith('\n') ? '\n' : ''}# pipeline-de-desarrollo\n${faltan.join('\n')}\n`);
    return true;
  } catch {
    return false;
  }
}

export { dirProyecto };
