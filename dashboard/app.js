// F1 y F2 ya no son parte del pipeline; se dejan para mostrar corridas viejas.
const FASES = [
  ['F1', 'Refinamiento'], ['F2', 'Arquitectura'], ['F3', 'Plan'], ['F4', 'Seguridad del plan'],
  ['F5', 'Implementación'], ['F6', 'Pruebas'], ['F7', 'SAST'], ['F8', 'Code review'], ['F9', 'Pruebas manuales'],
];
const visibles = (e) => FASES.filter(([id]) => e.fases?.[id] && !e.fases[id].noPedida && !(['F1', 'F2'].includes(id) && e.fases[id].estado === 'omitida'));
const ESTADOS = {
  en_curso: ['En curso', '#38bdf8'], esperando_aprobacion: ['Esperando tu aprobación', '#f59e0b'], esperando_input: ['Esperando información', '#f59e0b'],
  detenida: ['Detenida', '#ef4444'], lista_para_cierre: ['Lista para cierre', '#22c55e'], cerrada: ['Cerrada', '#22c55e'], interrumpida: ['Interrumpida', '#64748b'],
};
// En marcha no se borra: el agente sigue escribiendo en ella. Detenida o perdida sí.
const BORRABLE = (c) => c.perdida || ['cerrada', 'interrumpida', 'detenida'].includes(c.estado);
const FASE_ESTADO = { ok: '✓', fallo: '✗', en_curso: 'en curso', pendiente: 'pendiente', omitida: 'omitida', requiere_input: '⚠ requiere input', por_verificar: '⏳ verificando' };

const vista = { corridas: [], sesiones: [], sel: null, detalle: null, eventos: [], tab: 'plan', fase: null, filtro: '', borrador: {}, sonido: localStorage.getItem('pdd-sonido') !== '0', sonidoServidor: false, foto: null, esperas: [] };
const $ = (s) => document.querySelector(s);

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hora = (t) => (t ? new Date(t).toLocaleTimeString('es-CO', { hour12: false }) : '');
const cuando = (t) => {
  if (!t) return '';
  const d = new Date(t);
  const hoy = new Date();
  return d.toDateString() === hoy.toDateString() ? `hoy ${hora(t).slice(0, 5)}` : d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short' });
};
const duracion = (a, b) => {
  if (!a) return '';
  const s = Math.max(0, Math.round(((b ? Date.parse(b) : Date.now()) - Date.parse(a)) / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
};
const base = (p) => String(p ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';
const json = (s) => {
  if (s && typeof s === 'object') return s;
  try { return JSON.parse(s); } catch { return null; }
};

async function api(ruta, opciones) {
  const r = await fetch(ruta, opciones);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  return r.json();
}

// ---------- barra lateral ----------

function lado() {
  const grupos = new Map();
  for (const c of vista.corridas) {
    const k = base(c.proyecto) || 'sin proyecto';
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(c);
  }
  let html = '';
  for (const [proyecto, lista] of grupos) {
    html += `<h4>Corridas · ${esc(proyecto)}</h4>`;
    for (const c of lista.slice(0, 15)) {
      const [txt, color] = ESTADOS[c.estado] ?? [c.estado ?? '¿?', '#64748b'];
      const sel = vista.sel === `corrida/${c.runId}` ? ' sel' : '';
      const fase = c.faseActiva ? ` · ${NOMBRE_FASE[c.faseActiva] ?? c.faseActiva}` : '';
      const borrar = BORRABLE(c) ? `<button class="borrar" data-borrar-corrida="${esc(c.runId)}" title="Borrar esta corrida y su carpeta de evidencia">🗑</button>` : '';
      html += `<a class="d-run${sel}" href="#corrida/${esc(c.runId)}">${borrar}<b><span class="dot" style="background:${color}"></span>${esc(c.requerimiento || c.runId)}</b><span>${esc(txt)}${esc(fase)} · ${esc(cuando(c.actualizada))}</span></a>`;
    }
  }
  const ses = vista.sesiones.filter((s) => !s.corridas.length).slice(0, 25);
  if (ses.length) {
    const abierta = vista.sesionesAbiertas || ses.some((s) => vista.sel === `sesion/${s.id}`);
    html += `<details id="sesiones"${abierta ? ' open' : ''}><summary><h4>Sesiones de Copilot sin corrida (${ses.length})</h4></summary>`;
    for (const s of ses) {
      const sel = vista.sel === `sesion/${s.id}` ? ' sel' : '';
      const color = s.errores ? '#f59e0b' : s.terminada ? '#22c55e' : '#38bdf8';
      html += `<a class="d-run${sel}" href="#sesion/${esc(s.id)}"><button class="borrar" data-borrar-sesion="${esc(s.id)}" title="Borrar esta sesión del dashboard">🗑</button><b><span class="dot" style="background:${color}"></span>${esc(s.prompt || s.id.slice(0, 8))}</b><span>${esc(base(s.proyecto))} · ${s.eventos} eventos · ${esc(cuando(s.actualizada))}</span></a>`;
    }
    html += '</details>';
  }
  $('#lado').innerHTML = html || '<div class="sutil" style="padding:8px">Todavía no hay actividad. Usa Copilot con los hooks instalados.</div>';
}

// ---------- corrida ----------

function resultadoFase(id, f, c) {
  if (!f) return '';
  const d = c?.data ?? {};
  const reint = f.intentos > 1 ? ` · ↺${f.intentos - 1}` : '';
  if (f.estado === 'omitida') return esc(f.motivo || 'omitida');
  if (f.estado === 'en_curso') return `intento ${f.intentos}`;
  if (f.estado === 'pendiente') return f.sinEscritura && f.historial?.at(-1)?.resultado === 'sin_escritura' ? '⚠ sin herramientas de escritura · se repite con otro modelo' : 'pendiente';
  if (f.estado === 'por_verificar') return '⏳ el pipeline verifica';
  const pre = f.estado === 'ok' ? '✓' : f.estado === 'fallo' ? '✗' : '⚠';
  let extra = '';
  if (id === 'F1' && typeof d.ambiguedad === 'number') extra = `ambigüedad ${d.ambiguedad}`;
  if (id === 'F2' && d.decisiones) extra = `${d.decisiones.length} decisiones`;
  if (id === 'F3' && d.cambios) extra = `${d.cambios.length} cambios`;
  if (id === 'F4') extra = `${c?.veredicto ?? ''} · ${(d.riesgos ?? []).length} riesgos`;
  if (id === 'F5' && d.archivos) extra = `${d.archivos.length} archivos${d.verificadoPor ? ' · compila ✔' : ''}`;
  if (id === 'F6' && d.pruebas) extra = `${d.pruebas.total - d.pruebas.fallidas}/${d.pruebas.total} · ${d.cobertura != null ? `${d.cobertura}%` : 'sin cobertura'}`;
  if (id === 'F7') extra = `${c?.veredicto ?? ''} · ${(d.hallazgos ?? []).length} hallazgos`;
  if (id === 'F8' && (d.hallazgos || d.comentarios)) extra = `${(d.hallazgos ?? d.comentarios).filter((x) => x.tipo === 'corregir').length} por corregir`;
  const motivo = f.estado !== 'ok' && f.motivo ? f.motivo : extra;
  return `${pre} ${esc(motivo || FASE_ESTADO[f.estado])}${reint}`;
}

const tok = (n) => (n >= 1e6 ? `${(n / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 2 })} M` : n >= 1e3 ? `${Math.round(n / 1e3)} mil` : String(n ?? 0));
const cred = (n) => (n ?? 0).toLocaleString('es-CO', { maximumFractionDigits: 2 });

// ---------- estado de cada fase (va dentro de su pestaña, no en cuadros aparte) ----------

const viva = (e, id) => e.fases?.[id] && !e.fases[id].noPedida && !(['F1', 'F2'].includes(id) && e.fases[id].estado === 'omitida');
// Si la fase se está repitiendo (ajuste o corridas unidas), se muestra el resultado anterior hasta que haya uno nuevo.
const ct = (e, id) => e.contratos?.[id] ?? e.contratosPrevios?.[id];
const checksEnRojo = (e, id) => (ct(e, id)?.checks ?? []).some((k) => k.passed === false);

function iconoFase(e, id) {
  const f = e.fases?.[id];
  if (!f) return '';
  if (f.estado === 'ok') return checksEnRojo(e, id) ? '⚠' : '✓';
  return { fallo: '✗', en_curso: '⏳', por_verificar: '⏳', requiere_input: '⚠', omitida: '–' }[f.estado] ?? '';
}

// Lo peor de las fases de una pestaña manda: ✗ > ⏳ > ⚠ > ✓.
function iconoTab(e, ids) {
  const iconos = ids.filter((id) => viva(e, id)).map((id) => iconoFase(e, id));
  return ['✗', '⏳', '⚠'].find((i) => iconos.includes(i)) ?? (iconos.length && iconos.every((i) => i === '✓' || i === '–') && iconos.includes('✓') ? '✓' : '');
}

const TEXTO_FASE = { ok: 'Terminó bien', fallo: 'Falló', en_curso: 'En curso', pendiente: 'Pendiente', omitida: 'Omitida', requiere_input: 'Necesita información', por_verificar: 'El pipeline está verificando' };

function cabeceraFase(d, id) {
  const e = d.estado;
  const f = e.fases?.[id];
  if (!f) return '';
  if (f.noPedida) return `<div class="fase-cab pendiente"><b>${esc(NOMBRE_FASE[id])}</b> <span class="sutil">no se pidió en esta corrida</span></div>`;
  const ic = iconoFase(e, id);
  const clase = ic === '⚠' ? 'aviso-fase' : f.estado;
  const texto = ic === '⚠' && f.estado === 'ok' ? 'Terminó con observaciones' : TEXTO_FASE[f.estado] ?? f.estado;
  const previo = !e.contratos?.[id] && e.contratosPrevios?.[id]?.previo;
  const extra = `${resultadoFase(id, f, ct(e, id)).replace(/^[✓✗⚠]\s*/, '')}${previo ? ` · resultado ${previo}` : ''}`;
  const cs = d.consumo?.fases?.[id];
  const datos = [
    `🤖 ${esc(f.agenteReal || f.agente || 'sin agente')}`,
    f.intentos > 1 && `↺ ${f.intentos} intentos`,
    f.inicio && `⏱ ${esc(duracion(f.inicio, f.fin))}`,
    cs && `🪙 ${cred(cs.creditos)} créditos`,
  ].filter(Boolean).join(' · ');
  return `<div class="fase-cab ${esc(clase)}"><div><b>${ic ? `${ic} ` : ''}${esc(NOMBRE_FASE[id])}: ${esc(texto)}</b>${extra && extra !== texto.toLowerCase() ? ` <span>— ${extra}</span>` : ''}</div><div class="sutil">${datos}</div></div>`;
}

const detalleFase = (d, id) => (d.estado.fases?.[id] && !d.estado.fases[id].noPedida
  ? `<details class="fase-det"><summary>Detalle técnico de ${esc(NOMBRE_FASE[id])}: contrato, checks, intentos y respuesta del agente</summary>${paneFase(d, id)}</details>`
  : '');

// Pestaña de una fase: cabecera con su estado, el contenido propio y el detalle técnico plegado.
const conFases = (d, ids, contenido) => {
  const vivas = ids.filter((id) => d.estado.fases?.[id]);
  return `${vivas.map((id) => cabeceraFase(d, id)).join('')}${contenido}${vivas.map((id) => detalleFase(d, id)).join('')}`;
};

function aviso(d) {
  const e = d.estado;
  if (e.unidaEn) return `<div class="aviso info">🔗 Esta corrida se unió a <a href="#corrida/${esc(e.unidaEn)}">${esc(e.unidaEn)}</a>, donde se ve todo el requerimiento.</div>`;
  const retenido = agenteRetenido(d);
  if (e.estado === 'esperando_aprobacion') {
    const seg = e.fases?.F4?.estado === 'ok' ? ' y Seguridad' : '';
    return `<div class="aviso espera">✋ <b>El chat de Copilot espera que apruebes o rechaces el plan.</b> Responde allí o decide aquí; puedes revisarlo con calma en las pestañas Plan de implementación${seg}. <button class="btn ok" data-orden="aprobar">✓ Aprobar plan</button> <button class="btn mal" data-orden="rechazar">✗ Rechazar</button> <button class="btn sec" data-tab="plan">Ver el plan</button></div>`;
  }
  const preg = d.conversacion?.esperando;
  if (preg && !['detenida', 'cerrada', 'interrumpida'].includes(e.estado)) {
    return `<div class="aviso espera">❓ <b>${esc(preg.quien)} te está preguntando en el chat de Copilot</b>${preg.fase && preg.fase !== 'pre' ? ` (${esc(NOMBRE_FASE[preg.fase] ?? preg.fase)})` : ''} desde las ${esc(hora(preg.t).slice(0, 5))}: ${esc(recorte(preg.texto, 180))} <button class="btn sec" data-tab="conv">Ver la pregunta</button><div class="sutil">Responde en el chat; la respuesta queda registrada aquí, en la fase correspondiente.</div></div>`;
  }
  if (e.estado === 'detenida') return `<div class="aviso mal">⛔ <b>Corrida detenida:</b> ${esc(e.motivo)}</div>`;
  if (e.estado === 'esperando_input') return `<div class="aviso espera">❓ <b>El agente necesita información:</b> ${esc(e.motivo)}</div>`;
  const pr = e.pr?.url
    ? ` <a href="${esc(e.pr.url)}" target="_blank" rel="noopener">PR #${esc(e.pr.id)}</a> → ${esc(e.pr.destino)}.`
    : e.entrega ? ` Entregada${textoEntregas(e)}${e.entrega.modo === 'push' ? ' (con push)' : ' (local)'}.${e.aceptacion?.pendientes ? ` ⏭ ${e.aceptacion.pendientes} criterio(s) para después. <button class="btn sec" data-tab="acep">Probar los pendientes</button>` : ''}`
      : e.aceptacion?.aceptada ? ` Funcionalidad aceptada: ya puedes entregar (${esc(MODOS_ENTREGA.find(([v]) => v === (e.modoEntrega ?? 'pr'))[2].toLowerCase())}). <button class="btn sec" data-tab="acep">Entregar</button>`
        : ' Prueba la funcionalidad y registra la aceptación antes de entregar. <button class="btn sec" data-tab="acep">Aceptación y entrega</button>';
  if (e.estado === 'cerrada') return `<div class="aviso ok">✅ Corrida cerrada. La respuesta final está en la pestaña Respuesta final.${pr}</div>`;
  if (e.estado === 'lista_para_cierre') return `<div class="aviso ok">✅ Todas las fases pasaron.${pr}</div>`;
  if (d.control?.pausa) return `<div class="aviso espera">⏸ <b>Corrida en pausa.</b> ${retenido === 'pausa' ? 'El agente está detenido en su siguiente paso hasta que reanudes.' : 'El agente se detendrá en su siguiente paso.'}</div>`;
  return `<div class="aviso info">➜ ${esc(d.siguiente)}</div>`;
}

// El hook publica "retenido" al empezar a esperar; cualquier evento posterior de la corrida indica que ya lo soltó.
function agenteRetenido(d) {
  const ultimo = [...d.eventos].reverse().find((x) => x.evento !== 'control');
  return ultimo?.evento === 'retenido' ? ultimo.motivo : null;
}

// El dashboard es de monitoreo: lo único que se decide aquí es detener la corrida (y el PR, en Code review).
function botonesCorrida(d) {
  const e = d.estado;
  const activa = !['cerrada', 'interrumpida', 'detenida'].includes(e.estado);
  return `<div class="acciones">${activa ? '<button class="btn mal" data-orden="detener" title="Bloquea editar, ejecutar y delegar en esta corrida">⏹ Detener</button>' : ''}
    <button class="btn sec" id="sonido" title="Avisos con sonido">${vista.sonido ? '🔔 Sonido' : '🔕 Sin sonido'}</button></div>`;
}

function chipsCorrida(d) {
  const e = d.estado;
  const [txt] = ESTADOS[e.estado] ?? [e.estado];
  const fin = e.cerrada ?? (['cerrada', 'interrumpida', 'detenida'].includes(e.estado) ? e.actualizada : null);
  return [
    e.item?.id && `${e.item.tipo} ${e.item.id}`,
    e.rama && `🌿 ${e.rama}`,
    `⚑ ${txt}`,
    e.ajustes?.length && `🔁 ${e.ajustes.length} ${e.ajustes.length === 1 ? 'ajuste' : 'ajustes'}`,
    `⏱ ${duracion(e.creada, fin)}`,
    d.consumo && `🪙 ${cred(d.consumo.total.creditos)} créditos`,
  ].filter(Boolean).map((c) => `<span class="chip">${esc(c)}</span>`).join('');
}

// Pestañas en el orden de trabajo; las de fases que no se pidieron no aparecen.
const TABS = [
  ['plan', 'Plan de implementación', ['F3']], ['impl', 'Implementación', ['F5']], ['conv', 'Conversación'], ['tl', 'Línea de tiempo'],
  ['arch', 'Archivos tocados'], ['qa', 'Pruebas y cobertura', ['F6']], ['seg', 'Seguridad', ['F4', 'F7']], ['cr', 'Code review', ['F8']],
  ['manual', 'Pruebas manuales', ['F9']], ['acep', 'Aceptación y entrega', []], ['consumo', 'Consumo'], ['fin', 'Respuesta final'],
];
const tabsDe = (e) => TABS.filter(([k, , ids]) => !ids || k === 'acep' || ids.some((id) => viva(e, id)));

// Al abrir una corrida: la pestaña de lo que está pasando ahora.
function tabPorDefecto(e) {
  if (['lista_para_cierre', 'cerrada'].includes(e.estado) && !e.pr?.url) return 'acep';
  const activa = e.faseActiva ?? Object.keys(e.fases ?? {}).find((id) => ['en_curso', 'por_verificar'].includes(e.fases[id].estado));
  const t = TABS.find(([, , ids]) => ids?.includes(activa));
  if (t) return t[0];
  return e.estado === 'cerrada' ? 'fin' : tabsDe(e)[0]?.[0] ?? 'tl';
}

// ---------- conversación ----------

const recorte = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
// Markdown mínimo y seguro (se escapa primero): negritas, código en línea y títulos.
const mdLite = (s) => esc(String(s ?? '').trim())
  .replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>')
  .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
  .replace(/`([^`\n]+)`/g, '<code>$1</code>');
const cuerpo = (s, max = 900) => {
  const t = String(s ?? '').trim();
  if (t.length <= max) return `<div class="bt">${mdLite(t)}</div>`;
  return `<div class="bt">${mdLite(t.slice(0, max))}…</div><details><summary>Ver mensaje completo (${t.length.toLocaleString('es-CO')} caracteres)</summary><div class="bt">${mdLite(t)}</div></details>`;
};
const espera = (ms) => (ms == null ? '' : ms < 60000 ? `${Math.round(ms / 1000)} s` : ms < 3600000 ? `${Math.round(ms / 60000)} min` : `${(ms / 3600000).toFixed(1)} h`);
const NOMBRE_FASE = Object.fromEntries(FASES);

function burbuja(x) {
  const pie = (t, extra = '') => `<div class="bp">${esc(hora(t).slice(0, 5))}${extra}</div>`;
  if (x.tipo === 'usuario') return `<div class="bb yo"><div class="bq">👤 Tú</div>${cuerpo(x.texto)}${pie(x.t)}</div>`;
  if (x.tipo === 'agente') return `<div class="bb ag"><div class="bq">🤖 ${esc(x.quien)}${x.ultimo ? ' · último mensaje' : ''}</div>${cuerpo(x.texto)}${pie(x.t)}</div>`;
  if (x.tipo === 'preguntas-agente') return `<div class="bb ag preg"><div class="bq">❓ ${esc(x.quien)} dejó preguntas en su contrato</div><ul>${x.preguntas.map((q) => `<li>${mdLite(q)}</li>`).join('')}</ul>${pie(x.t)}</div>`;
  const campos = x.campos?.length ? `<ol class="bc">${x.campos.map((c) => `<li><b>${esc(c.titulo)}</b>${c.descripcion ? `<div class="sutil">${esc(c.descripcion)}</div>` : ''}${c.opciones?.length ? `<div class="op">${c.opciones.map((o) => `<span>${esc(o.titulo)}</span>`).join('')}</div>` : ''}</li>`).join('')}</ol>` : '';
  let html = `<div class="bb ag preg"><div class="bq">❓ ${esc(x.quien)} preguntó${x.recortada ? ' <span class="sutil">(pregunta registrada parcialmente)</span>' : ''}</div>${cuerpo(x.texto)}${campos}${pie(x.t)}</div>`;
  const r = x.respuesta;
  if (r) {
    const tabla = r.campos.length ? `<table class="dt">${r.campos.map((c) => `<tr><th>${esc(c.titulo)}</th><td>${mdLite(c.valor)}</td></tr>`).join('')}</table>` : '';
    html += `<div class="bb yo${r.rechazada ? ' no' : ''}"><div class="bq">👤 Tu respuesta</div>${r.texto ? cuerpo(r.texto) : ''}${tabla}${pie(r.t, x.esperaMs != null ? ` · respondida en ${espera(x.esperaMs)}` : '')}</div>`;
  } else if (x.abandonada) {
    html += '<div class="bb yo no"><div class="bq">👤 Sin respuesta registrada</div><div class="bt sutil">La sesión siguió sin que llegara la respuesta (formulario cerrado o interrumpido).</div></div>';
  } else {
    html += '<div class="bb yo espera"><div class="bq">⏳ Esperando tu respuesta en el chat de Copilot</div></div>';
  }
  return html;
}

function conversacionHtml(items) {
  let html = '';
  let grupo = null;
  for (const x of items) {
    const clave = `${x.fase}|${x.entreFases ? 1 : 0}`;
    if (clave !== grupo) {
      if (grupo !== null) html += '</div>';
      grupo = clave;
      const titulo = x.fase === 'pre' ? 'Antes de iniciar la corrida' : !x.fase ? 'Sin fase' : `${x.fase} · ${NOMBRE_FASE[x.fase] ?? ''}${x.entreFases ? ' — después de cerrar la fase (entre fases)' : ''}`;
      html += `<div class="cv-grupo"><div class="cv-tit${x.entreFases ? ' entre' : ''}">${esc(titulo)}</div>`;
    }
    html += burbuja(x);
  }
  return grupo === null ? '' : `${html}</div>`;
}

function paneConv(d) {
  const c = d.conversacion;
  if (!c?.items?.length) return nada('Todavía no hay conversación. Aquí aparecen las preguntas que te hacen los agentes (formularios de Copilot), lo que respondes y lo que te dijo el orquestador, cada cosa en su fase.');
  const total = Object.values(c.porFase).reduce((s, f) => s + f.preguntas, 0);
  const sin = Object.values(c.porFase).reduce((s, f) => s + f.sinResponder, 0);
  const usuario = c.items.filter((x) => x.tipo === 'usuario').length;
  return `<div class="kpis"><div class="kpi"><b>${total}</b><span>preguntas de los agentes</span></div><div class="kpi"><b>${usuario}</b><span>mensajes tuyos en el chat</span></div><div class="kpi"><b>${sin}</b><span>sin responder</span></div></div>
    <div class="sutil" style="margin-bottom:8px">No se muestran los prompts internos entre el orquestador y los agentes; solo lo que se habló contigo.${d.consumo ? '' : ' Los mensajes del orquestador solo se ven cuando la corrida es de Copilot CLI.'}</div>
    <div class="chat">${conversacionHtml(c.items)}</div>`;
}

// Modelo real de cada llamada (session.usage_record) y, si difiere, lo configurado para la fase.
function modelosUsados(a, f) {
  const usados = Object.entries(a.modelos ?? {}).sort((x, y) => y[1] - x[1]).map(([m, n]) => `${esc(m)}${Object.keys(a.modelos).length > 1 ? ` (${n})` : ''}`);
  const conf = f && (f.modelo || f.effort) ? [f.modelo, f.effort].filter(Boolean).join(' · ') : '';
  const distinto = conf && !Object.keys(a.modelos ?? {}).some((m) => m === conf || (!f.effort && m.startsWith(f.modelo)));
  return `${usados.join('<br>') || '—'}${distinto ? `<br><span class="sutil" title="configurado en .pipeline-de-desarrollo.yml">config: ${esc(conf)}</span>` : ''}`;
}

function paneConsumo(d) {
  const c = d.consumo;
  if (!c) return nada('El consumo se lee del registro de Copilot CLI (~/.copilot/session-state). Esta corrida no tiene ese registro (p. ej. chat de VS Code o IntelliJ).');
  const t = c.total;
  const pct = (x) => (t.creditos ? Math.round((x / t.creditos) * 100) : 0);
  const reintentos = Object.values(c.fases).flatMap((f) => f.intentos.filter((i) => i.intento > 1)).reduce((s, i) => s + i.creditos, 0);
  let html = '<div class="kpis">';
  html += `<div class="kpi"><b>${cred(t.creditos)}</b><span>créditos IA</span></div>`;
  html += `<div class="kpi"><b>${tok(t.entrada)}</b><span>tokens de entrada (${t.entrada ? Math.round((t.cache / t.entrada) * 100) : 0}% desde caché)</span></div>`;
  html += `<div class="kpi"><b>${tok(t.salida)}</b><span>tokens de salida</span></div>`;
  html += `<div class="kpi"><b>${t.llamadas}</b><span>llamadas al modelo</span></div>`;
  html += `<div class="kpi"><b>${cred(reintentos)}</b><span>créditos en reintentos</span></div>`;
  html += '</div>';
  const agentes = t.creditos - c.orquestador.creditos - c.otros.creditos;
  html += `<h5>Orquestador vs agentes de fase</h5><div class="reparto"><i style="width:${pct(c.orquestador.creditos)}%;background:#a78bfa" title="orquestador"></i><i style="width:${pct(agentes)}%;background:#38bdf8" title="agentes"></i>${c.otros.creditos ? `<i style="width:${pct(c.otros.creditos)}%;background:#64748b" title="otros"></i>` : ''}</div>`;
  html += `<div class="sutil">🟣 orquestador ${cred(c.orquestador.creditos)} (${pct(c.orquestador.creditos)}%) · 🔵 agentes ${cred(agentes)} (${pct(agentes)}%)${c.otros.creditos ? ` · ⚪ otros subagentes ${cred(c.otros.creditos)}` : ''} · modelo ${esc(c.modelos.join(', '))}</div>`;
  html += '<h5>Por fase</h5><table class="dt"><tr><th>Fase</th><th>Agente</th><th>Modelo · esfuerzo</th><th>Intento</th><th>Llamadas</th><th>Entrada</th><th>Caché</th><th>Salida</th><th>Créditos</th><th>% total</th><th>Duración</th></tr>';
  html += `<tr><td>—</td><td>orquestador</td><td>${modelosUsados(c.orquestador)}</td><td></td><td>${c.orquestador.llamadas}</td><td>${tok(c.orquestador.entrada)}</td><td>${tok(c.orquestador.cache)}</td><td>${tok(c.orquestador.salida)}</td><td><b>${cred(c.orquestador.creditos)}</b></td><td>${pct(c.orquestador.creditos)}%</td><td></td></tr>`;
  for (const [id] of FASES) {
    const f = c.fases[id];
    if (!f) continue;
    for (const i of f.intentos) {
      html += `<tr${i.intento > 1 ? ' class="reint"' : ''}><td>${id}</td><td>${esc(i.agente)}</td><td>${modelosUsados(i, d.estado?.fases?.[id])}</td><td>${i.intento > 1 ? `↺ ${i.intento}` : i.intento}</td><td>${i.llamadas}</td><td>${tok(i.entrada)}</td><td>${tok(i.cache)}</td><td>${tok(i.salida)}</td><td><b>${cred(i.creditos)}</b></td><td>${pct(i.creditos)}%</td><td>${i.duracionMs != null ? `${Math.round(i.duracionMs / 1000)} s` : 'en curso'}</td></tr>`;
    }
  }
  html += `<tr class="tot"><td colspan="4">Total</td><td>${t.llamadas}</td><td>${tok(t.entrada)}</td><td>${tok(t.cache)}</td><td>${tok(t.salida)}</td><td><b>${cred(t.creditos)}</b></td><td>100%</td><td></td></tr></table>`;
  html += `<div class="sutil" style="margin-top:8px">Fuente: registro de sesión de Copilot CLI (session.usage_record). Los créditos son las unidades de IA (AIU) que reporta Copilot por llamada.</div>`;
  return html;
}

function tg(texto, clase) {
  return `<span class="tg ${clase}">${esc(texto)}</span>`;
}
const sev = (s) => (/cr[ií]t|alt|high/i.test(s) ? 't-hi' : /med/i.test(s) ? 't-me' : 't-lo');
const accion = (a) => (/crear|add|nuev/i.test(a) ? 't-new' : /elim|del/i.test(a) ? 't-del' : 't-mod');
const nada = (t) => `<div class="sutil">${esc(t)}</div>`;

function panePlan(e) {
  const f2 = ct(e, 'F2')?.data;
  const f3 = ct(e, 'F3')?.data;
  let html = '';
  if (f3?.cambios?.length) {
    html += `<h5>Qué se va a tocar y por qué (${f3.cambios.length})</h5><table class="dt"><tr><th>Acción</th><th>Archivo / clase</th><th>Capa</th><th>Métodos</th><th>Por qué</th></tr>`;
    for (const c of f3.cambios) {
      html += `<tr><td>${tg(c.accion, accion(c.accion))}</td><td><code>${esc(c.archivo)}</code>${c.clase ? `<br>${esc(c.clase)}` : ''}</td><td>${esc(c.capa)}</td><td>${esc((c.metodos ?? []).join(', '))}</td><td>${esc(c.porque)}</td></tr>`;
    }
    html += '</table>';
    if (f3.flujo?.length) html += `<h5>Flujo de la implementación</h5><div class="flujo">${f3.flujo.map((x) => `<span>${esc(typeof x === 'string' ? x : JSON.stringify(x))}</span>`).join('<i>→</i>')}</div>`;
    if (typeof f3.coberturaEstimada === 'number') html += `<div>Cobertura estimada: <b>${f3.coberturaEstimada}%</b> (mínima ${e.coberturaMinima}%)</div>`;
    if (f3.riesgos?.length) html += `<h5>Riesgos técnicos</h5><ul>${f3.riesgos.map((r) => `<li>${esc(typeof r === 'string' ? r : JSON.stringify(r))}</li>`).join('')}</ul>`;
    if (f3.librerias?.length) html += `<h5>Librerías</h5><ul>${f3.librerias.map((r) => `<li>${esc(typeof r === 'string' ? r : `${r.nombre}: ${r.motivo ?? ''}`)}</li>`).join('')}</ul>`;
  } else html += nada('El plan (F3) todavía no está.');
  if (f2?.decisiones?.length) {
    html += `<h5>Decisiones de arquitectura (F2)</h5><ul>${f2.decisiones.map((x) => `<li>${esc(typeof x === 'string' ? x : JSON.stringify(x))}</li>`).join('')}</ul>`;
    if (f2.patrones?.length) html += `<div class="sutil">Patrones: ${esc(f2.patrones.join(', '))}</div>`;
  }
  return html;
}

const texto = (x) => (typeof x === 'string' ? x : x?.descripcion ?? x?.texto ?? x?.motivo ?? JSON.stringify(x));

// Ajustes que pidió el usuario sobre lo ya hecho: la corrida siguió, no se abrió otra.
function ajustesHtml(e) {
  const unidas = e.unidas?.length ? `<div class="aviso info">🔗 <b>Esta corrida reúne ${e.unidas.length + 1} corridas del mismo requerimiento:</b> ${e.unidas.map((u) => `<a href="#corrida/${esc(u.runId)}">${esc(u.runId)}</a>`).join(' · ')} · ${esc(e.runId)} (actual)</div>` : '';
  return unidas + ajustesLista(e);
}

function ajustesLista(e) {
  if (!e.ajustes?.length) return '';
  const filas = e.ajustes.map((a) => `<li><b>Ajuste ${a.n}</b> · ${esc(hora(a.fecha))} · repite desde ${esc(a.desde)}${a.aceptacionAnterior ? ' · invalidó la aceptación anterior' : ''}<div style="color:#cbd5e1;white-space:pre-wrap;margin:2px 0 6px">${esc(a.texto)}</div></li>`).join('');
  return `<div class="aviso info">🔁 <b>Ajustes pedidos en esta corrida</b><ul style="margin:6px 0 0 18px">${filas}</ul></div>`;
}

function paneImpl(e) {
  return ajustesHtml(e) + paneImplBase(e);
}

function paneImplBase(e) {
  const f5 = ct(e, 'F5')?.data;
  const f3 = ct(e, 'F3')?.data;
  if (!f5) return nada(e.fases.F5?.estado === 'en_curso' ? 'El agente está implementando…' : 'La implementación (F5) todavía no tiene resultado.');
  let html = '';
  if (f5.compila != null || f5.verificadoPor) {
    html += f5.compila === false
      ? `<div class="aviso mal">✗ <b>No compila</b> (lo verificó el pipeline con <code>${esc(f5.comando ?? '')}</code>).</div>`
      : `<div class="aviso ok">✓ <b>Compila</b>${f5.verificadoPor ? ` — lo verificó el pipeline${f5.comando ? ` con <code>${esc(f5.comando)}</code>` : ''}, no solo el agente` : ''}.</div>`;
  }
  const archivos = (f5.archivos ?? []).map((a) => (typeof a === 'string' ? { archivo: a } : a));
  const enPlan = new Set((f3?.cambios ?? []).map((c) => base(c.archivo)));
  if (archivos.length) {
    html += `<h5>Archivos que cambió (${archivos.length})</h5><table class="dt"><tr><th>Archivo</th>${archivos.some((a) => a.accion) ? '<th>Acción</th>' : ''}${f3?.cambios?.length ? '<th>¿Estaba en el plan?</th>' : ''}${archivos.some((a) => a.porque || a.cambio) ? '<th>Qué y por qué</th>' : ''}</tr>`;
    for (const a of archivos) {
      html += `<tr><td><code>${esc(a.archivo)}</code></td>${archivos.some((x) => x.accion) ? `<td>${a.accion ? tg(a.accion, accion(a.accion)) : ''}</td>` : ''}${f3?.cambios?.length ? `<td>${enPlan.has(base(a.archivo)) ? '✓ sí' : '⚠ fuera del plan'}</td>` : ''}${archivos.some((x) => x.porque || x.cambio) ? `<td>${esc(a.porque ?? a.cambio ?? '')}</td>` : ''}</tr>`;
    }
    html += '</table>';
  }
  if (f3?.cambios?.length && archivos.length) {
    const hechos = new Set(archivos.map((a) => base(a.archivo)));
    const faltan = f3.cambios.filter((c) => !hechos.has(base(c.archivo)));
    html += `<div style="margin-top:6px">${f3.cambios.length - faltan.length} de ${f3.cambios.length} archivos del plan tocados.${faltan.length ? ` Sin tocar: ${faltan.map((c) => `<code>${esc(c.archivo)}</code>`).join(' ')}` : ''}</div>`;
  }
  if (f5.desviaciones?.length) html += `<h5>Desviaciones del plan y por qué</h5><ul>${f5.desviaciones.map((x) => `<li>${esc(texto(x))}</li>`).join('')}</ul>`;
  return html;
}

// ---------- piezas gráficas ----------

const dir = (p) => String(p ?? '').replace(/[\\/][^\\/]*$/, '');
const verde = '#22c55e';
const rojo = '#ef4444';
const ambar = '#f59e0b';
const colorCob = (v, min) => (v >= min ? verde : v >= min - 10 ? ambar : rojo);
const num = (n) => Number(n ?? 0).toLocaleString('es-CO', { maximumFractionDigits: 1 });

// Anillo de progreso en SVG; `minimo` dibuja la marca del umbral.
function dona(pct, { color = '#38bdf8', tam = 108, grosor = 11, centro, sub, minimo } = {}) {
  const m = tam / 2;
  const r = (tam - grosor) / 2 - 3;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, Number(pct) || 0));
  let marca = '';
  if (minimo != null) {
    const a = (minimo / 100) * 2 * Math.PI - Math.PI / 2;
    const p = (d) => [m + d * Math.cos(a), m + d * Math.sin(a)].map((x) => x.toFixed(1));
    const [x1, y1] = p(r - grosor / 2 - 2);
    const [x2, y2] = p(r + grosor / 2 + 2);
    marca = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#f8fafc" stroke-width="2.5" stroke-linecap="round"><title>Mínimo ${minimo}%</title></line>`;
  }
  const arco = v ? `<circle cx="${m}" cy="${m}" r="${r}" fill="none" stroke="${color}" stroke-width="${grosor}" stroke-linecap="round" stroke-dasharray="${((c * v) / 100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${m} ${m})"/>` : '';
  return `<div class="dona" style="width:${tam}px;height:${tam}px"><svg viewBox="0 0 ${tam} ${tam}" width="${tam}" height="${tam}"><circle cx="${m}" cy="${m}" r="${r}" fill="none" stroke="#1e293b" stroke-width="${grosor}"/>${arco}${marca}</svg><div class="dona-c"><b>${centro ?? `${num(v)}%`}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div></div>`;
}

// Tarjeta de métrica: gráfico + título + detalle (HTML ya escapado por quien llama).
const metrica = (grafico, titulo, detalle, clase = '') => `<div class="met ${clase}">${grafico}<div class="met-t"><b>${titulo}</b>${detalle ? `<span>${detalle}</span>` : ''}</div></div>`;

// Barra horizontal con etiqueta, valor y marca del mínimo.
const fila = (etiqueta, v, min, color) => `<div class="hb"><span class="hb-l" title="${esc(etiqueta)}">${esc(etiqueta)}</span><span class="hb-b"><i style="width:${Math.min(100, v)}%;background:${color}"></i>${min != null ? `<em style="left:${min}%" title="Mínimo ${min}%"></em>` : ''}</span><b>${num(v)}%</b></div>`;

// Barra segmentada con leyenda: partes = [[cantidad, color, etiqueta]].
function reparto(partes) {
  const total = partes.reduce((s, [n]) => s + n, 0);
  if (!total) return '';
  return `<div class="seg-bar">${partes.filter(([n]) => n).map(([n, c, t]) => `<i style="flex:${n};background:${c}" title="${esc(t)}: ${n}"></i>`).join('')}</div><div class="leyenda">${partes.map(([n, c, t]) => `<span${n ? '' : ' class="cero"'}><i style="background:${c}"></i>${esc(t)} <b>${n}</b></span>`).join('')}</div>`;
}

const cifra = (n, titulo, sub, clase) => `<div class="cif ${clase}"><b>${n}</b><span>${esc(titulo)}</span>${sub ? `<em>${esc(sub)}</em>` : ''}</div>`;

// Tarjeta de veredicto: clase ok | mal | curso | espera.
const veredicto = (clase, icono, titulo, texto = '') => `<div class="hero ${clase}"><div class="hero-ic">${icono}</div><div><div class="hero-t">${titulo}</div>${texto ? `<div class="hero-s">${texto}</div>` : ''}</div></div>`;

// Markdown seguro: se escapa todo y solo se generan etiquetas conocidas.
const enLinea = (t) => String(t ?? '').split(/`([^`]+)`/).map((p, k) => (k % 2 ? `<code>${esc(p)}</code>` : esc(p)
  .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:]|$)/g, '$1<i>$2</i>')
  .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>'))).join('');

function md(src) {
  const ls = String(src ?? '').replace(/\r/g, '').split('\n');
  const celdas = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((x) => x.trim());
  const especial = (l, sig) => /^\s*(#{1,6}\s|```|>|[-*+]\s|\d+[.)]\s|(-{3,}|\*{3,})\s*$)/.test(l) || (/^\s*\|/.test(l) && /^\s*\|?\s*:?-{2,}/.test(sig ?? ''));
  let html = '';
  let i = 0;
  while (i < ls.length) {
    const l = ls[i];
    if (!l.trim()) { i++; continue; }
    if (/^\s*```/.test(l)) {
      const bloque = [];
      for (i++; i < ls.length && !/^\s*```/.test(ls[i]); i++) bloque.push(ls[i]);
      i++;
      html += `<pre class="md-pre"><code>${esc(bloque.join('\n'))}</code></pre>`;
      continue;
    }
    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h) { const n = Math.min(h[1].length, 4); html += `<div class="md-h${n}">${enLinea(h[2])}</div>`; i++; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { html += '<hr class="md-hr">'; i++; continue; }
    if (/^\s*\|/.test(l) && /^\s*\|?\s*:?-{2,}/.test(ls[i + 1] ?? '')) {
      const cab = celdas(l);
      i += 2;
      const filas = [];
      for (; i < ls.length && /^\s*\|/.test(ls[i]); i++) filas.push(celdas(ls[i]));
      html += `<div class="md-tabla"><table><tr>${cab.map((c) => `<th>${enLinea(c)}</th>`).join('')}</tr>${filas.map((f) => `<tr>${f.map((c) => `<td>${enLinea(c)}</td>`).join('')}</tr>`).join('')}</table></div>`;
      continue;
    }
    if (/^\s*>/.test(l)) {
      const q = [];
      for (; i < ls.length && /^\s*>/.test(ls[i]); i++) q.push(ls[i].replace(/^\s*>\s?/, ''));
      html += `<blockquote class="md-q">${enLinea(q.join(' '))}</blockquote>`;
      continue;
    }
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
    if (li.test(l)) {
      const ord = /\d/.test(l.match(li)[2]);
      const items = [];
      for (; i < ls.length && (li.test(ls[i]) || (/^\s{2,}\S/.test(ls[i]) && items.length)); i++) {
        const m = ls[i].match(li);
        if (m) items.push({ sangria: m[1].length >= 2, t: m[3] });
        else items[items.length - 1].t += ` ${ls[i].trim()}`;
      }
      html += `<${ord ? 'ol' : 'ul'} class="md-l">${items.map((x) => `<li${x.sangria ? ' class="sub"' : ''}>${enLinea(x.t.replace(/^\[( |x)\]\s*/i, (_, c) => (c.trim() ? '☑ ' : '☐ ')))}</li>`).join('')}</${ord ? 'ol' : 'ul'}>`;
      continue;
    }
    const p = [];
    for (; i < ls.length && ls[i].trim() && !especial(ls[i], ls[i + 1]); i++) p.push(ls[i].trim());
    if (!p.length) { p.push(l.trim()); i++; }
    html += `<p>${enLinea(p.join(' '))}</p>`;
  }
  return `<div class="md">${html}</div>`;
}

// Criterio en Gherkin: resalta Dado / Cuando / Entonces y los valores entre comillas (placas, códigos).
const CLAVE_GK = { dado: 'dado', dada: 'dado', given: 'dado', cuando: 'cuando', when: 'cuando', entonces: 'entonces', then: 'entonces', y: 'y', and: 'y', pero: 'y', but: 'y' };
function gherkin(t) {
  return String(t ?? '').split('\n').filter((l) => l.trim()).map((l) => {
    const m = l.trim().match(/^(Dado|Dada|Cuando|Entonces|Y|Pero|Given|When|Then|And|But)\b\s*(.*)$/i);
    const resaltar = (s) => esc(s).replace(/&quot;([^&]{1,60})&quot;/g, '<span class="gk-v">$1</span>');
    return m ? `<div class="gk-l"><span class="gk-k ${CLAVE_GK[m[1].toLowerCase()]}">${esc(m[1])}</span><span>${resaltar(m[2])}</span></div>` : `<div class="gk-l"><span></span><span>${resaltar(l.trim())}</span></div>`;
  }).join('');
}

// ---------- pruebas y cobertura ----------

const ESTADO_CA = {
  verificado: ['✓', 't-ok', 'verificado con pruebas que pasan'],
  falla: ['✗', 't-hi', 'alguna de sus pruebas falla'],
  'sin-evidencia': ['⚠', 't-me', 'la prueba indicada no aparece en el reporte JUnit'],
  'sin-prueba': ['⚠', 't-me', 'sin prueba automatizada'],
  manual: ['👤', 't-lo', 'se valida manualmente'],
};
const ESTADO_PRUEBA = { ok: '✓', fallo: '✗', omitida: '–', 'no-encontrada': '?' };
const prueba = (ref) => {
  const s = String(ref ?? '').replace(/\(.*\)\s*$/, '');
  const [cl, m] = s.split(/\s*(?:#|::|>)\s*/);
  return m ? `${cl.split('.').pop()} › ${m}` : s.split('.').slice(-2).join(' › ');
};

// Criterio → pruebas → resultado real (JUnit). Antes de verificar solo hay lo que dijo el agente.
function matrizCriterios(e) {
  const lista = ct(e, 'F6')?.data?.criteriosAceptacion;
  if (!lista?.length) {
    return e.item?.criterios
      ? '<h5>Criterios de aceptación</h5><div class="vacio-c">🔗 Esta corrida no trae la relación criterio → prueba. Aparece en las corridas nuevas: el agente de pruebas la entrega y el pipeline la cruza con el resultado real de JUnit.</div>'
      : '';
  }
  const cruzado = lista.some((c) => c.estado);
  const n = (...k) => lista.filter((c) => k.includes(c.estado)).length;
  let html = `<h5>Criterios de aceptación (${lista.length})</h5>`;
  html += cruzado
    ? reparto([[n('verificado'), verde, 'Verificados'], [n('falla'), rojo, 'Fallan'], [n('sin-evidencia', 'sin-prueba'), ambar, 'Sin evidencia'], [n('manual'), '#a78bfa', 'Manuales']])
    : '<div class="sutil">Según el agente: el pipeline aún no lo cruza con el resultado real.</div>';
  html += '<div class="cas">';
  for (const c of lista) {
    const [ic, , txt] = ESTADO_CA[c.estado] ?? ['•', '', 'según el agente'];
    const pruebas = (c.pruebas ?? []).map((p) => (typeof p === 'string'
      ? `<span class="pr" title="${esc(p)}">${esc(prueba(p))}</span>`
      : `<span class="pr ${esc(p.estado)}" title="${esc(p.ref)}">${ESTADO_PRUEBA[p.estado] ?? ''} ${esc(prueba(p.ref))}</span>`)).join('');
    html += `<div class="ca ${esc(c.estado ?? '')}"><div class="ca-ic">${ic}</div><div class="ca-cu"><div class="ca-tit"><b>${esc(c.id)}</b> ${esc(c.titulo ?? '')}</div><div class="ca-st">${esc(txt)}</div>${pruebas ? `<div class="prs">${pruebas}</div>` : ''}${c.como ? `<div class="sutil">${esc(c.como)}</div>` : ''}</div></div>`;
  }
  return `${html}</div>`;
}

function tablaHallazgos(lista, cols) {
  if (!lista?.length) return nada('Sin hallazgos.');
  let html = `<table class="dt"><tr>${cols.map(([, t]) => `<th>${esc(t)}</th>`).join('')}</tr>`;
  for (const h of lista) {
    html += `<tr>${cols.map(([k]) => (k === 'severidad' ? `<td>${tg(h[k], sev(h[k]))}</td>` : `<td>${esc(h[k])}</td>`)).join('')}</tr>`;
  }
  return `${html}</table>`;
}

function paneSeg(e) {
  const f4 = ct(e, 'F4');
  const f7 = ct(e, 'F7');
  let html = '<h5>F4 · Seguridad del plan (antes de implementar)</h5>';
  html += f4 ? `<div style="margin-bottom:6px">Veredicto ${tg(f4.veredicto ?? '—', f4.veredicto === 'GO' ? 't-ok' : 't-hi')} ${esc(f4.summary)}</div>${tablaHallazgos(f4.data?.riesgos, [['severidad', 'Severidad'], ['riesgo', 'Riesgo'], ['donde', 'Dónde'], ['cwe', 'CWE'], ['correccion', 'Corrección']])}` : nada(e.fases.F4?.estado === 'omitida' ? `Omitida: ${e.fases.F4.motivo}` : 'Todavía no se ejecuta.');
  html += '<h5>F7 · SAST sobre el código</h5>';
  html += f7 ? `<div style="margin-bottom:6px">Veredicto ${tg(f7.veredicto ?? '—', f7.veredicto === 'GO' ? 't-ok' : 't-hi')} ${esc(f7.summary)}</div>${tablaHallazgos(f7.data?.hallazgos, [['severidad', 'Severidad'], ['cwe', 'CWE'], ['archivo', 'Archivo'], ['linea', 'Línea'], ['fuente', 'Fuente'], ['sumidero', 'Sumidero'], ['correccion', 'Corrección']])}` : nada(e.fases.F7?.estado === 'omitida' ? `Omitida: ${e.fases.F7.motivo}` : 'Todavía no se ejecuta.');
  return html;
}

function paneQa(e) {
  const f6 = ct(e, 'F6')?.data;
  const est = ct(e, 'F3')?.data?.coberturaEstimada;
  const min = e.coberturaMinima ?? f6?.coberturaEsperada ?? 80;
  if (!f6) return nada(e.fases.F6?.estado === 'en_curso' ? 'El agente de pruebas está trabajando…' : 'Las pruebas (F6) todavía no se ejecutan.');
  let html = '<div class="mets">';
  if (f6.pruebas) {
    const p = f6.pruebas;
    const ok = p.total - (p.fallidas ?? 0);
    html += metrica(
      dona(p.total ? (ok / p.total) * 100 : 0, { color: p.fallidas ? rojo : verde, centro: num(ok), sub: `de ${num(p.total)}` }),
      'Pruebas que pasan',
      p.fallidas ? `<em class="rojo">${p.fallidas} fallan</em>` : `ninguna falla${p.omitidas ? ` · ${p.omitidas} omitidas` : ''}`,
    );
  }
  if (f6.cobertura != null) {
    html += metrica(
      dona(f6.cobertura, { color: colorCob(f6.cobertura, min), minimo: min }),
      `Cobertura de ${esc(f6.alcanceCobertura ?? 'lo cambiado')}`,
      f6.cobertura >= min ? `<em class="verde">✓ cumple</em> la mínima de ${min}%` : `<em class="rojo">✗ no cumple</em> la mínima de ${min}%`,
    );
  }
  const multi = f6.repos?.length > 1;
  if (f6.coberturaTotal != null) html += metrica(dona(f6.coberturaTotal, { color: '#38bdf8' }), multi ? 'Cobertura total (repo más bajo)' : 'Cobertura total del proyecto', 'todo el código, no solo lo cambiado');
  if (est != null && f6.cobertura != null) {
    const dif = f6.cobertura - est;
    html += metrica(
      `<div class="vs">${fila('Estimada en el plan', est, min, '#64748b')}${fila('Real', f6.cobertura, min, colorCob(f6.cobertura, min))}</div>`,
      'Plan frente a resultado',
      `${dif >= 0 ? '<em class="verde">▲' : '<em class="rojo">▼'} ${num(Math.abs(dif))} puntos</em> frente a lo estimado`,
      'ancha',
    );
  }
  html += '</div>';
  if (multi) html += pruebasPorRepo(f6, min);
  html += f6.verificadoPor
    ? '<div class="sello">🛡 <span><b>Verificado por el pipeline:</b> ejecutó las pruebas y leyó los reportes (JUnit, JaCoCo, lcov); no se toma la palabra del agente.</span></div>'
    : '<div class="sello me">⚠ <span>Resultados según el agente: el pipeline no las ejecutó.</span></div>';
  html += matrizCriterios(e);
  if (f6.pruebasCreadas?.length) {
    html += `<h5>Pruebas nuevas o modificadas (${f6.pruebasCreadas.length})</h5><div class="lista-arch">${f6.pruebasCreadas.map((x) => {
      const a = typeof x === 'string' ? { archivo: x } : x;
      return `<div><span class="ic">🧪</span><b>${esc(base(a.archivo))}</b><span class="ruta" title="${esc(a.archivo)}">${esc(dir(a.archivo))}</span>${a.casos ? `<span class="pill">${a.casos} casos</span>` : ''}</div>`;
    }).join('')}</div>`;
  }
  if (f6.coberturaPorClase?.length) {
    const grupos = multi ? [...new Set(f6.coberturaPorClase.map((c) => c.repo ?? ''))] : [''];
    for (const g of grupos) {
      const clases = f6.coberturaPorClase.filter((c) => !multi || (c.repo ?? '') === g);
      html += `<h5>Cobertura por clase${multi && g ? ` · 📁 ${esc(g)}` : ''}</h5><div class="hbs">${clases.map((c) => fila(c.clase, Number(c.cobertura) || 0, min, colorCob(Number(c.cobertura) || 0, min))).join('')}</div>`;
    }
  }
  if (f6.comando) html += `<details><summary>Comando que ejecutó el pipeline</summary><code class="bloque">${esc(f6.comando)}</code></details>`;
  return html;
}

// Corrida de varios repos: pruebas y cobertura de cada uno (la de la corrida es la del repo más bajo).
function pruebasPorRepo(f6, min) {
  const tarjeta = (r) => {
    const p = r.pruebas ?? { total: 0, fallidas: 0 };
    const ok = p.total - (p.fallidas ?? 0);
    const cob = r.cobertura;
    const estadoPr = r.codigo ? `<em class="rojo">terminó con código ${esc(r.codigo)}</em>` : p.fallidas ? `<em class="rojo">${p.fallidas} fallan</em>` : p.total ? `<em class="verde">${num(ok)}/${num(p.total)} pasan</em>` : '<em>sin reporte de pruebas</em>';
    const estadoCob = cob == null ? 'cobertura no medida' : `${cob >= min ? '<em class="verde">✓</em>' : '<em class="rojo">✗</em>'} ${esc(r.alcanceCobertura ?? 'cobertura')}${r.coberturaTotal != null && r.alcanceCobertura !== 'proyecto' ? ` · total ${num(r.coberturaTotal)}%` : ''}`;
    return metrica(dona(cob ?? 0, { color: cob == null ? '#475569' : colorCob(cob, min), minimo: min, centro: cob == null ? '—' : undefined }), `📁 ${esc(r.repo)}`, `${estadoPr}<br>${estadoCob}`);
  };
  return `<h5>Por repositorio (${f6.repos.length})</h5><div class="mets">${f6.repos.map(tarjeta).join('')}</div>`;
}

// ---------- pruebas manuales (F9) ----------

const VER_MANUAL = { cumple: ['✓', 't-ok', 'Cumple'], 'no-cumple': ['✗', 't-hi', 'No cumple'], bloqueado: ['⛔', 't-me', 'Bloqueado'] };
const ICONO_EV = { api: '⇄', navegador: '🖥', bd: '🗄' };
const colorHttp = (s) => (!s ? 't-hi' : s < 300 ? 't-ok' : s < 400 ? 't-lo' : s < 500 ? 't-me' : 't-hi');
const urlEvidencia = (e, archivo) => `/api/corridas/${encodeURIComponent(e.runId)}/evidencia/${encodeURIComponent(archivo)}`;

function evidenciaHtml(e, r) {
  const cab = `<span class="ev-n">#${esc(r.n)}</span><span class="ev-ic">${ICONO_EV[r.tipo] ?? '•'}</span>`;
  let cuerpo = '';
  if (r.tipo === 'api') {
    cuerpo = `<code>${esc(r.metodo)} ${esc(recorte(r.url, 90))}</code>${r.estado ? tg(`HTTP ${r.estado}`, colorHttp(r.estado)) : tg(r.error ? 'error' : '—', 't-hi')}${r.ms != null ? `<span class="sutil">${esc(r.ms)} ms</span>` : ''}`;
    if (r.respuesta || r.error) cuerpo += `<details><summary>Respuesta</summary><pre class="bloque">${esc(r.error ?? r.respuesta)}</pre></details>`;
  } else if (r.tipo === 'bd') {
    cuerpo = `<span>${esc(r.proposito || 'Consulta de solo lectura')}</span>${r.error ? tg('error', 't-hi') : tg(`${r.filas ?? 0} fila(s)`, 't-lo')}<details><summary>SQL${r.muestra?.length ? ' y resultado' : ''}</summary><pre class="bloque">${esc(r.sql)}${r.error ? `\n\n${esc(r.error)}` : ''}${r.muestra?.length ? `\n\n${esc(JSON.stringify(r.muestra.slice(0, 5), null, 2))}` : ''}</pre></details>`;
  } else {
    cuerpo = `<span>${esc(r.accion)}${r.objetivo ? ` «${esc(recorte(r.objetivo, 60))}»` : ''}</span>${r.error ? tg('error', 't-hi') : ''}${r.sesionExpirada ? tg('sesión expirada', 't-me') : ''}`;
  }
  return `<div class="ev">${cab}<div class="ev-c">${r.paso ? `<b>${esc(r.paso)}</b>` : ''}<div class="ev-l">${cuerpo}</div></div></div>`;
}

const galeria = (e, entradas) => {
  const fotos = entradas.filter((r) => r.captura);
  return fotos.length ? `<div class="galeria">${fotos.map((r) => `<a href="${urlEvidencia(e, r.captura)}" target="_blank" rel="noopener" title="#${esc(r.n)} ${esc(r.paso || r.accion || '')}"><img loading="lazy" src="${urlEvidencia(e, r.captura)}" alt="captura #${esc(r.n)}"><span>#${esc(r.n)}${r.paso ? ` · ${esc(recorte(r.paso, 40))}` : ''}</span></a>`).join('')}</div>` : '';
};

function casoManual(e, c, registro) {
  const v = VER_MANUAL[c.veredicto] ?? ['•', 't-lo', c.veredicto ?? '—'];
  const citadas = new Set((c.evidencias ?? []).map(Number));
  const mismo = (x) => String(x ?? '').trim().toLowerCase() === String(c.criterio ?? '').trim().toLowerCase();
  const entradas = registro.filter((r) => citadas.has(r.n) || (c.criterio && mismo(r.criterio)));
  return `<div class="pm-caso ${esc(c.veredicto ?? '')}">
    <div class="acep-cab"><span class="ca-id">${esc(c.criterio)}</span><b>${esc(c.titulo ?? '')}</b>${tg(`${v[0]} ${v[2]}`, v[1])}${c.tipo ? `<span class="pill">${esc(c.tipo)}</span>` : ''}</div>
    ${c.datos ? `<div class="sutil">Datos de prueba: <b>${esc(c.datos)}</b></div>` : ''}
    <div class="pm-vs"><div><em>Esperado</em>${esc(c.esperado ?? '—')}</div><div class="${c.veredicto === 'no-cumple' ? 'mal' : c.veredicto === 'cumple' ? 'ok' : ''}"><em>Obtenido</em>${esc(c.obtenido ?? '—')}</div></div>
    ${c.porque ? `<div class="nota">${esc(c.porque)}</div>` : ''}
    ${c.pasos?.length ? `<details class="gk"><summary>Pasos que siguió (${c.pasos.length})</summary><ol class="pm-pasos">${c.pasos.map((p) => `<li>${esc(p)}</li>`).join('')}</ol></details>` : ''}
    ${galeria(e, entradas)}
    ${entradas.length ? `<details class="gk"${entradas.length <= 4 ? ' open' : ''}><summary>Evidencia registrada por el pipeline (${entradas.length})</summary>${entradas.map((r) => evidenciaHtml(e, r)).join('')}</details>` : c.veredicto !== 'bloqueado' ? '<div class="aviso mal">⚠ Sin evidencia registrada para este criterio.</div>' : ''}
  </div>`;
}

function paneManual(d) {
  const e = d.estado;
  const f = e.fases.F9;
  const c = ct(e, 'F9');
  const registro = d.manuales?.registro ?? [];
  const casos = c?.data?.casos ?? [];
  if (!c || f?.estado === 'en_curso') {
    if (f?.estado !== 'en_curso') return nada(f?.estado === 'omitida' || f?.omitida ? `Pruebas manuales omitidas: ${f.motivo}` : 'Las pruebas manuales todavía no se ejecutan.');
    let html = veredicto('curso', '⟳', 'El probador está probando la funcionalidad…', `${registro.length} acción(es) registradas hasta ahora.${c ? ' Abajo está el resultado anterior.' : ''}`);
    html += galeria(e, registro.slice(-6));
    if (registro.length) html += `<h5>Últimas acciones</h5>${registro.slice(-8).reverse().map((r) => evidenciaHtml(e, r)).join('')}`;
    return html;
  }
  const n = (k) => casos.filter((x) => x.veredicto === k).length;
  const [si, no, bloq] = [n('cumple'), n('no-cumple'), n('bloqueado')];
  let html = no
    ? veredicto('mal', '✗', `${no} criterio(s) no cumplen`, esc(c.summary ?? ''))
    : bloq
      ? veredicto('espera', '⛔', `${bloq} criterio(s) no se pudieron probar`, esc(c.summary ?? ''))
      : veredicto('ok', '✓', 'Todos los criterios cumplen en la prueba manual', esc(c.summary ?? ''));
  html += `<div class="cifras">${cifra(si, 'Cumplen', '', 'verde')}${cifra(no, 'No cumplen', 'vuelven a implementación', 'rojo')}${cifra(bloq, 'Bloqueados', 'necesitan algo de ti', 'ambar')}${cifra(registro.length, 'Evidencias', `${registro.filter((r) => r.captura).length} capturas`, 'azul')}</div>`;
  html += reparto([[si, verde, 'Cumplen'], [no, rojo, 'No cumplen'], [bloq, ambar, 'Bloqueados']]);
  html += '<div class="sello">🛡 <span><b>Evidencia del pipeline:</b> cada captura, petición y consulta la registró el MCP pdd-pruebas al momento de ejecutarla; los secretos se enmascaran.</span></div>';
  html += casos.map((x) => casoManual(e, x, registro)).join('');
  if (registro.length) html += `<details class="grupo"><summary>Registro completo (${registro.length} acciones)</summary>${registro.map((r) => evidenciaHtml(e, r)).join('')}</details>`;
  return html;
}

// ---------- code review ----------

const hallazgosCr = (f8) => f8?.data?.hallazgos ?? f8?.data?.comentarios ?? [];
const sevCr = (s) => (/bloq|blocker|cr[ií]t|alt|high/i.test(s ?? '') ? 't-hi' : /mayor|major|med/i.test(s ?? '') ? 't-me' : 't-lo');

function hallazgoCr(h) {
  const s = sevCr(h.severidad);
  const cab = [h.linea && `<span class="ln">línea ${esc(h.linea)}</span>`, h.severidad && tg(h.severidad, s), h.categoria && `<span class="pill">${esc(h.categoria)}</span>`, h.regla && `<code>${esc(h.regla)}</code>`].filter(Boolean).join('');
  return `<div class="hz ${s}">${cab ? `<div class="hz-cab">${cab}</div>` : ''}<div class="hz-p">${esc(h.porque ?? h.texto ?? '')}</div>${h.comoCorregir ? `<div class="hz-fix"><b>💡 Cómo corregirlo</b>${esc(h.comoCorregir)}</div>` : ''}</div>`;
}

function porArchivo(lista) {
  const g = new Map();
  for (const h of lista) {
    const k = h.archivo || '(sin archivo)';
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(h);
  }
  return [...g].map(([archivo, hs]) => `<div class="arch-card"><div class="arch-cab"><span>📄</span><b>${esc(base(archivo))}</b><span class="ruta" title="${esc(archivo)}">${esc(dir(archivo))}</span><span class="pill">${hs.length}</span></div>${hs.sort((a, b) => (a.linea ?? 0) - (b.linea ?? 0)).map(hallazgoCr).join('')}</div>`).join('');
}

function paneCr(e) {
  const f8 = ct(e, 'F8');
  const f = e.fases.F8;
  if (!f8) return nada(f?.estado === 'omitida' || f?.omitida ? `Code review omitido: ${f.motivo}` : f?.estado === 'en_curso' ? 'El revisor está revisando los cambios…' : 'El code review (F8) todavía no se ejecuta.');
  const lista = hallazgosCr(f8);
  const corregir = lista.filter((x) => x.tipo === 'corregir');
  const sug = lista.filter((x) => x.tipo === 'sugerencia');
  const fp = lista.filter((x) => x.tipo === 'falso-positivo');
  let html = f.estado === 'en_curso'
    ? veredicto('curso', '⟳', `Revisando las correcciones (intento ${f.intentos})`, 'Abajo está el resultado anterior.')
    : f.estado === 'ok' && !corregir.length
      ? veredicto('ok', '✓', 'Aprobado por el revisor', `${esc(f8.summary ?? '')}${checksEnRojo(e, 'F8') ? `<div class="obs-roja">⚠ Observación: ${(f8.checks ?? []).filter((k) => k.passed === false).map((k) => `<b>${esc(k.id)}</b>${k.evidence ? ` (${esc(recorte(k.evidence, 160))})` : ''}`).join(', ')}</div>` : ''}`)
      : veredicto('mal', '✗', `Requiere correcciones: ${corregir.length} hallazgo(s) bloquean el PR`, `${esc(f8.summary ?? '')}${e.fases.F5?.estado === 'en_curso' ? ' La implementación los está corrigiendo.' : ''}`);
  html += `<div class="cifras">${cifra(corregir.length, 'Para corregir', 'bloquean el PR', 'rojo')}${cifra(sug.length, 'Sugerencias', 'opcionales', 'ambar')}${cifra(fp.length, 'Falsos positivos', 'descartados', 'gris')}${f.diff ? cifra(f.diff.archivos, 'Archivos revisados', 'del diff de la corrida', 'azul') : ''}</div>`;
  if (lista.length) html += reparto([[corregir.length, rojo, 'Para corregir'], [sug.length, ambar, 'Sugerencias'], [fp.length, '#64748b', 'Falsos positivos']]);
  else html += '<div class="vacio-c ok">🎉 El revisor no encontró nada que corregir ni sugerir.</div>';
  if (corregir.length) html += `<h5>🔴 Para corregir</h5>${porArchivo(corregir)}`;
  if (sug.length) html += `<details class="grupo"${corregir.length ? '' : ' open'}><summary>🟡 Sugerencias (${sug.length})</summary>${porArchivo(sug)}</details>`;
  if (fp.length) html += `<details class="grupo"><summary>⚪ Falsos positivos (${fp.length})</summary>${porArchivo(fp)}</details>`;
  if (f8.data?.criterios?.length) html += `<h5>Qué revisó</h5><div class="chips-cr">${f8.data.criterios.map((c) => `<span>✓ ${esc(typeof c === 'string' ? c : texto(c))}</span>`).join('')}</div>`;
  return html;
}

// ---------- aceptación funcional (manual) y PR ----------

const RESP_ACEP = [['ok', '✔ Funciona'], ['no', '✗ No funciona'], ['despues', '⏭ Después']];
const TEXTO_ACEP = { ok: '✔ funciona', no: '✗ no funciona: para revisión y solución', despues: '⏭ se revisa después' };
const ICONO_ACEP = { ok: '✔', no: '✗', despues: '⏭' };

function borradorAcep(e) {
  const b = vista.borrador;
  if (b.acep?.run !== e.runId) {
    const previa = e.aceptacion?.criterios ?? {};
    b.acep = { run: e.runId, nota: e.aceptacion?.nota ?? '', criterios: Object.fromEntries(Object.entries(previa).map(([id, c]) => [id, { estado: c.estado, nota: c.nota }])) };
  }
  return b.acep;
}

// Pasos hacia el PR: fases completas → prueba funcional → aceptada → PR.
function pasosAcep(e) {
  const a = e.aceptacion;
  const pasos = [
    ['Fases completas', ['lista_para_cierre', 'cerrada'].includes(e.estado) || !!e.pr?.url || !!e.entrega],
    ['Pruebas la funcionalidad', !!a],
    ['Aceptada', a ? (a.aceptada ? true : 'mal') : false],
    [MODOS_ENTREGA.find(([v]) => v === (e.pr?.url ? 'pr' : e.entrega?.modo ?? modoEntrega(e)))[2], !!e.pr?.url || !!e.entrega],
  ];
  const actual = pasos.findIndex(([, h]) => h !== true);
  return `<div class="pasos">${pasos.map(([t, h], i) => `<div class="paso ${h === true ? 'hecho' : h === 'mal' ? 'mal' : i === actual ? 'actual' : ''}"><span>${h === true ? '✓' : h === 'mal' ? '✗' : i + 1}</span><b>${t}</b></div>`).join('<i></i>')}</div>`;
}

const nombreCa = (id) => (id === 'GLOBAL' ? 'Funcionalidad' : id);

function paneAcep(d) {
  const e = d.estado;
  const lista = d.aceptar ?? [];
  const habilitada = ['lista_para_cierre', 'cerrada'].includes(e.estado);
  let html = pasosAcep(e);
  if (!habilitada && !e.pr?.url && !e.entrega) {
    html += '<div class="vacio-c">🔒 Se habilita cuando pasan todas las fases pedidas. Entonces pruebas tú la funcionalidad criterio por criterio y, si funciona, entregas desde aquí (PR, commit y push, o solo commit).</div>';
    if (lista.length && lista[0].id !== 'GLOBAL') html += `<h5>Criterios que vas a probar (${lista.length})</h5><div class="acep">${lista.map((c) => `<div class="acep-c"><div class="acep-cab"><span class="ca-id">${esc(c.id)}</span><b>${esc(c.titulo)}</b></div></div>`).join('')}</div>`;
    return html;
  }
  const a = e.aceptacion;
  const editando = vista.borrador.acepEditar === e.runId;
  if (a && (!editando || e.pr?.url)) {
    const cs = Object.entries(a.criterios);
    const n = (k) => cs.filter(([, c]) => c.estado === k).length;
    html += a.aceptada
      ? veredicto('ok', '✓', 'Funcionalidad aceptada', `Por ${esc(a.por)} · ${esc(cuando(a.fecha))}${a.pendientes ? ` · ${a.pendientes} criterio(s) para después` : ''}`)
      : veredicto('mal', '✗', 'No aceptada: hay criterios que no funcionan', 'La entrega queda bloqueada hasta corregirlos o marcarlos para después.');
    if (cs.length > 1) html += `<div class="cifras">${cifra(n('ok'), 'Funcionan', '', 'verde')}${cifra(n('no'), 'No funcionan', 'para revisión y solución', 'rojo')}${cifra(n('despues'), 'Para después', '', 'morado')}</div>`;
    html += `<div class="acep">${cs.map(([id, c]) => `<div class="acep-c ${esc(c.estado)}"><div class="acep-cab"><span class="ca-id">${esc(nombreCa(id))}</span><b>${esc(c.titulo ?? '')}</b><span class="res ${esc(c.estado)}">${esc(TEXTO_ACEP[c.estado])}</span></div>${ESTADO_CA[c.pruebas] ? `<div class="sutil">Pruebas automáticas: ${esc(ESTADO_CA[c.pruebas][2])}</div>` : ''}${VER_MANUAL[c.manual] ? `<div class="sutil">Prueba manual del agente: ${esc(VER_MANUAL[c.manual][2].toLowerCase())}</div>` : ''}${c.nota ? `<div class="nota">${esc(c.nota)}</div>` : ''}</div>`).join('')}</div>`;
    if (a.nota) html += `<div class="nota grande"><b>Observaciones</b>${esc(a.nota)}</div>`;
    if (!e.pr?.url && a.pendientes) html += `<div class="aviso espera">⏭ <b>${a.pendientes} criterio(s) quedaron para después.</b> Cuando los pruebes, regístralos aquí: <button class="btn ok" data-acep="editar">Probar los pendientes</button></div>`;
    else if (!e.pr?.url) html += '<div class="botonera"><button class="btn sec" data-acep="editar">✎ Cambiar la aceptación</button></div>';
    return html + (a.aceptada ? formularioPr(e) : '');
  }
  const b = borradorAcep(e);
  const hechos = lista.filter((c) => b.criterios[c.id]?.estado).length;
  html += `<div class="progreso"><div><b>${hechos} de ${lista.length}</b> criterios respondidos</div><span class="hb-b"><i style="width:${lista.length ? (hechos / lista.length) * 100 : 0}%;background:#38bdf8"></i></span></div>`;
  html += '<div class="acep">';
  for (const c of lista) {
    const r = b.criterios[c.id] ?? {};
    const auto = ESTADO_CA[c.pruebas];
    html += `<div class="acep-c ${esc(r.estado ?? '')}">
      <div class="acep-cab"><span class="ca-id">${esc(nombreCa(c.id))}</span><b>${esc(c.titulo)}</b>${auto ? tg(`${auto[0]} pruebas: ${auto[2]}`, auto[1]) : ''}${c.manual && VER_MANUAL[c.manual.veredicto] ? tg(`${VER_MANUAL[c.manual.veredicto][0]} probador: ${VER_MANUAL[c.manual.veredicto][2].toLowerCase()}`, VER_MANUAL[c.manual.veredicto][1]) : ''}</div>
      ${c.manual?.obtenido || c.manual?.porque ? `<div class="sutil">🧭 El probador obtuvo: ${esc(recorte(c.manual.obtenido || c.manual.porque, 220))}${c.manual.evidencias ? ` · ${c.manual.evidencias} evidencia(s) en «Pruebas manuales»` : ''}</div>` : ''}
      ${c.texto ? `<details class="gk"><summary>Ver el criterio</summary>${gherkin(c.texto)}</details>` : ''}
      <div class="seg">${RESP_ACEP.map(([v, t]) => `<label class="${v}${r.estado === v ? ' on' : ''}"><input type="radio" name="acep-${esc(c.id)}" data-acep-estado="${esc(c.id)}" value="${v}"${r.estado === v ? ' checked' : ''}>${t}</label>`).join('')}</div>
      ${r.estado && r.estado !== 'ok' ? `<textarea data-acep-nota="${esc(c.id)}" rows="2" placeholder="${r.estado === 'no' ? '¿Qué falla? ¿Con qué dato lo probaste?' : '¿Por qué se deja para después?'}">${esc(r.nota ?? '')}</textarea>` : ''}</div>`;
  }
  html += `</div><label class="obs">Observaciones generales (opcional)<textarea data-acep-nota="__general" rows="2">${esc(b.nota ?? '')}</textarea></label>`;
  html += `<div class="botonera"><button class="btn ok" data-acep="registrar">✔ Registrar aceptación</button>${editando ? ' <button class="btn sec" data-acep="cancelar">Cancelar</button>' : ''}</div>`;
  return html;
}

async function registrarAceptacionDesdeDashboard() {
  const e = vista.detalle?.estado;
  const b = borradorAcep(e);
  const faltan = (vista.detalle.aceptar ?? []).filter((c) => !b.criterios[c.id]?.estado);
  if (faltan.length) { alert(`Falta indicar el resultado de: ${faltan.map((c) => (c.id === 'GLOBAL' ? 'la funcionalidad' : c.id)).join(', ')}`); return; }
  try {
    await api(`/api/corridas/${encodeURIComponent(e.runId)}/aceptacion`, {
      method: 'POST',
      headers: { 'x-pdd': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ criterios: b.criterios, nota: b.nota }),
    });
    vista.borrador.acepEditar = null;
    vista.pr = null;
  } catch (err) {
    alert(`No se pudo registrar: ${err.message}`);
  }
  refrescar();
}

// Multi-repo: un commit por repo; con un solo repo, el de la corrida.
function textoEntregas(e) {
  const hechas = Object.entries(e.porRepo ?? {}).filter(([, x]) => x.entrega);
  if (hechas.length < 2) return `: commit ${esc(e.entrega.commit)} en ${esc(e.entrega.rama)}`;
  return ` en ${hechas.length} repos (${hechas.map(([n, x]) => `${esc(n)} ${esc(x.entrega.commit)}`).join(', ')}) · rama ${esc(e.entrega.rama)}`;
}

// ---------- pull request ----------

function cargarPr(e) {
  const runId = e.runId;
  const repoSel = vista.borrador.prRepoRun === runId ? vista.borrador.prRepo ?? '' : '';
  const clave = `${runId}:${repoSel}:${e.estado}:${e.fases.F8?.estado}:${e.aceptacion?.fecha ?? ''}:${e.entrega?.fecha ?? ''}:${e.pr?.fecha ?? ''}`;
  if (vista.pr?.clave === clave) return;
  vista.pr = { runId, clave, cargando: true };
  api(`/api/corridas/${encodeURIComponent(runId)}/pr${repoSel ? `?repo=${encodeURIComponent(repoSel)}` : ''}`)
    .then((datos) => {
      vista.pr = { runId, clave, datos };
      const b = vista.borrador;
      // Rama, destino y título son comunes a todos los repos; los archivos son del repo elegido.
      if (b.prRun !== runId) {
        Object.assign(b, { prRun: runId, prDestino: datos.porDefecto ?? '', prOrigen: datos.ramaComun ?? datos.origen ?? '', prTitulo: datos.titulo ?? '' });
      } else if (!b.prDestino && datos.porDefecto) b.prDestino = datos.porDefecto;
      const llave = `${runId}:${datos.repo ?? ''}`;
      if (b.prArchRun !== llave) Object.assign(b, { prArchRun: llave, prArchivos: datos.archivos.filter((a) => a.delRun).map((a) => a.ruta) });
    })
    .catch((err) => { vista.pr = { runId, clave, error: err.message }; })
    .finally(() => renderConservando());
}

const MODOS_ENTREGA = [
  ['pr', '🔀', 'Pull request', 'commit, push y PR en Azure DevOps'],
  ['push', '⬆', 'Commit y push', 'a la rama, sin PR'],
  ['commit', '💾', 'Solo commit', 'local, sin subir'],
];
const modoEntrega = (e) => (vista.borrador.entRun === e.runId && vista.borrador.entModo) || e.modoEntrega || 'pr';

function resultadoEntrega(en) {
  const subido = en.modo === 'push';
  const ramas = `<div class="ramas"><span class="rama">🌿 ${esc(en.rama)}</span>${subido ? '<span class="flecha">→</span><span class="rama destino">☁ origin</span>' : '<span class="sutil">solo en tu equipo (sin push)</span>'}</div>`;
  return `${veredicto('ok', '✓', subido ? 'Commit y push hechos' : 'Commit local hecho', `commit ${esc(en.commit)} · ${en.archivos.length} archivo(s) · ${esc(cuando(en.fecha))}`)}${ramas}<details class="grupo"><summary>📄 ${esc(en.mensaje)}</summary><div class="sutil">${en.archivos.map((a) => `<code>${esc(a)}</code>`).join(' ')}</div></details>`;
}

const estadoRepo = (r) => (r.pr?.url ? `🔀 PR #${r.pr.id}` : r.entrega ? `${r.entrega.modo === 'push' ? '⬆ push' : '💾 commit'} ${r.entrega.commit}` : r.cambios ? `${r.cambios} cambio(s) sin entregar` : 'sin cambios');
const reposPendientes = (d) => (d.repos ?? []).filter((r) => !r.pr?.url && r.cambios > 0);

function prsDeRepos(pr) {
  return `<div class="card pr-card"><div class="card-t">🔀 Pull requests (${pr.repos.length} repos)</div>${veredicto('ok', '✓', 'Todos los repos tienen PR', esc(cuando(pr.fecha)))}${pr.repos.map((x) => `<div class="sutil">📁 <b>${esc(x.repo)}</b> · <a href="${esc(x.url)}" target="_blank" rel="noopener">PR #${esc(x.id)} ↗</a></div>`).join('')}</div>`;
}

function reposEntrega(d) {
  return `<h5>Repositorios de la corrida (${d.repos.length})</h5><div class="repos-ent">${d.repos.map((r) => `<button class="repo-ent${r.nombre === d.repo ? ' on' : ''}" data-pr="repo" data-repo="${esc(r.nombre)}" title="${esc(r.ruta)}"><b>📁 ${esc(r.nombre)}</b><em>🌿 ${esc(r.ramaActual ?? '—')} · ${esc(estadoRepo(r))}</em></button>`).join('')}</div><div class="sutil">La rama, el destino y el título son comunes; los archivos son los del repo elegido (<b>${esc(d.repo)}</b>).</div>`;
}

function formularioPr(e) {
  const listo = ['lista_para_cierre', 'cerrada'].includes(e.estado) || e.pr || e.entrega;
  if (!listo) return '';
  const ramas = (o, d) => `<div class="ramas"><span class="rama">🌿 ${esc(o)}</span><span class="flecha">→</span><span class="rama destino">🎯 ${esc(d)}</span></div>`;
  if (e.pr?.url && e.pr.repos) return prsDeRepos(e.pr);
  if (e.pr?.url) {
    return `<div class="card pr-card"><div class="card-t">🔀 Pull request</div>${veredicto('ok', '✓', `PR #${esc(e.pr.id)} ${e.pr.existente ? 'ya existía' : 'creado'}`, `${e.pr.commit ? `commit ${esc(e.pr.commit)} · ` : ''}<a href="${esc(e.pr.url)}" target="_blank" rel="noopener">Abrir en Azure DevOps ↗</a>`)}${ramas(e.pr.origen, e.pr.destino)}</div>`;
  }
  const modo = modoEntrega(e);
  let html = '<div class="card pr-card"><div class="card-t">📦 Entrega</div>';
  cargarPr(e);
  const multi = Boolean(vista.pr?.datos?.repos);
  if (e.entrega && !multi) html += resultadoEntrega(e.entrega) + '<h5>¿Algo más?</h5>';
  html += `<div class="modos">${MODOS_ENTREGA.map(([v, i, t, s]) => `<button class="modo${v === modo ? ' on' : ''}" data-pr="modo" data-modo="${v}"><span>${i}</span><b>${t}</b><em>${s}${v === (e.modoEntrega ?? 'pr') ? ' · configurado' : ''}</em></button>`).join('')}</div>`;
  const p = vista.pr;
  if (!p?.datos) return `${html}${p?.error ? `<div class="aviso mal">${esc(p.error)}</div>` : nada('Cargando…')}</div>`;
  const d = p.datos;
  if (d.bloqueo) return `${html}<div class="aviso espera">🔒 Todavía no se puede entregar: ${esc(d.bloqueo)}.</div></div>`;
  const esPr = modo === 'pr';
  if (esPr && d.error) return `${html}<div class="aviso mal">${esc(d.error)}</div><div class="sutil">Corrígelo y vuelve a abrir esta pestaña (<button class="btn sec" data-pr="recargar">↻ reintentar</button>), o entrega sin PR.</div></div>`;
  const b = vista.borrador;
  if (multi) {
    html += reposEntrega(d);
    if (d.pr?.url) return `${html}${veredicto('ok', '✓', `${esc(d.repo)}: PR #${esc(d.pr.id)}`, `<a href="${esc(d.pr.url)}" target="_blank" rel="noopener">Abrir en Azure DevOps ↗</a>`)}${botonesTodo(d, modo, d.enCurso || p.creando)}</div>`;
    if (d.entrega) html += resultadoEntrega(d.entrega);
  }
  const omitida = e.fases.F8?.omitida || e.fases.F8?.estado === 'omitida';
  html += omitida ? '<div class="aviso espera">⚠ El code review (F8) se omitió en esta corrida: la entrega sale sin revisión automática.</div>' : '';
  html += `<div class="prf">
    ${esPr ? `<label>Rama destino<input id="pr-destino" data-borrador="prDestino" list="pr-ramas" value="${esc(b.prDestino ?? '')}" placeholder="develop, main, release/…"></label>
    <datalist id="pr-ramas">${d.ramas.map((r) => `<option value="${esc(r)}">`).join('')}</datalist>` : ''}
    <label>${esPr ? 'Rama origen (se crea si no existe)' : 'Rama del commit (se crea si no existe)'}<input id="pr-origen" data-borrador="prOrigen" value="${esc(b.prOrigen ?? '')}"></label>
    <label class="ancho">${esPr ? 'Título' : 'Mensaje del commit'}<input id="pr-titulo" data-borrador="prTitulo" value="${esc(b.prTitulo ?? '')}"></label>
  </div>`;
  if (esPr) html += `<div class="sutil">📦 ${esc(d.azure.org)} / ${esc(d.azure.proyecto)} / <b>${esc(d.azure.repo)}</b> · rama actual <code>${esc(d.ramaActual)}</code>${d.item ? ` · se enlaza a ${esc(d.item.tipo)} ${esc(d.item.id)}` : ''}</div>`;
  else html += `<div class="sutil">Rama actual <code>${esc(d.ramaActual)}</code>${d.protegida ? ' (protegida: el commit va a una rama de feature)' : ''} · nunca se sube directo a main, master ni develop.</div>`;
  if (esPr && (b.prOrigen || b.prDestino)) html += ramas(b.prOrigen || '—', b.prDestino || '¿destino?');
  if (!esPr && b.prOrigen) html += ramas(b.prOrigen, modo === 'push' ? 'origin' : 'solo local');
  if (d.archivos.length) {
    const sel = new Set(b.prArchivos ?? []);
    html += `<h5>Archivos del commit (${sel.size} de ${d.archivos.length})</h5><div class="pr-arch">${d.archivos.map((a) => `<label class="${sel.has(a.ruta) ? 'on' : ''}"><input type="checkbox" data-pr-archivo="${esc(a.ruta)}"${sel.has(a.ruta) ? ' checked' : ''}>${tg(a.estado, a.estado === 'nuevo' ? 't-new' : a.estado === 'borrado' ? 't-del' : 't-mod')}<b>${esc(base(a.ruta))}</b><span class="ruta" title="${esc(a.ruta)}">${esc(dir(a.ruta))}</span>${a.delRun ? '' : '<span class="sutil">no lo tocó la corrida</span>'}</label>`).join('')}</div>`;
  } else if (modo === 'commit') return `${html}${nada('No hay cambios sin commit.')}</div>`;
  else html += nada(esPr ? 'No hay cambios sin commit: se crea el PR con los commits que ya tiene la rama origen.' : 'No hay cambios sin commit: se suben los commits pendientes de la rama.');
  if (esPr) html += `<details class="grupo"><summary>👁 Vista previa de la descripción del PR</summary><div class="doc">${md(d.descripcion)}</div></details>`;
  const ocupado = d.enCurso || p.creando;
  const textos = { pr: ['🔀 Crear pull request', '⏳ Subiendo rama y creando PR…'], push: ['⬆ Hacer commit y push', '⏳ Haciendo commit y push…'], commit: ['💾 Hacer commit', '⏳ Haciendo commit…'] };
  const enRepo = multi ? ` en ${esc(d.repo)}` : '';
  html += `<div class="botonera"><button class="btn ok grande" data-pr="crear"${ocupado ? ' disabled' : ''}>${textos[modo][ocupado ? 1 : 0]}${ocupado ? '' : enRepo}</button>${multi ? botonesTodo(d, modo, ocupado, true) : ''}</div></div>`;
  return html;
}

function botonesTodo(d, modo, ocupado, enLinea = false) {
  const n = reposPendientes(d).length;
  const texto = { pr: '🔀 PR en todos', push: '⬆ Commit y push en todos', commit: '💾 Commit en todos' }[modo];
  const boton = `<button class="btn ok grande" data-pr="todos"${ocupado || !n ? ' disabled' : ''} title="Misma rama en cada repo con cambios; si uno no se puede, no toca ninguno">📦 Entregar todo · ${texto} (${n} repo${n === 1 ? '' : 's'})</button>`;
  return enLinea ? boton : `<div class="botonera">${boton}</div>`;
}

async function entregarTodoDesdeDashboard() {
  const e = vista.detalle?.estado;
  const modo = modoEntrega(e);
  const b = vista.borrador;
  const d = vista.pr?.datos;
  if (!d?.repos) return;
  if (modo === 'pr' && !b.prDestino?.trim()) { alert('Escribe o elige la rama destino del PR (se usa la misma en todos los repos).'); return $('#pr-destino')?.focus(); }
  if (!b.prOrigen?.trim()) { alert('Escribe la rama del commit (se usa la misma en todos los repos).'); return $('#pr-origen')?.focus(); }
  const nombres = reposPendientes(d).map((r) => r.nombre);
  const accion = { pr: `commit, push y PR hacia "${b.prDestino}"`, push: 'commit y push', commit: 'commit local' }[modo];
  if (!confirm(`Entregar todo: ${accion} en la rama "${b.prOrigen}" de ${nombres.join(', ')}.\nEn cada repo van los archivos que tocó la corrida (si no identifica ninguno, todos sus cambios).\nPrimero se valida todo: si un repo no se puede entregar, no se toca ninguno. ¿Continuar?`)) return;
  vista.pr.creando = true;
  renderConservando();
  try {
    const r = await api(`/api/corridas/${encodeURIComponent(e.runId)}/pr`, {
      method: 'POST',
      headers: { 'x-pdd': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ todos: true, modo, destino: b.prDestino?.trim(), origen: b.prOrigen.trim(), titulo: b.prTitulo.trim() }),
    });
    vista.pr = null;
    Object.assign(b, { prArchRun: null });
    if (r?.resultados?.length) alert(`✓ Entregados: ${r.resultados.map((x) => x.repo).join(', ')}`);
  } catch (err) {
    alert(`No se pudo entregar todo: ${err.message}`);
    vista.pr = null;
  }
  refrescar();
}

async function crearPrDesdeDashboard() {
  const e = vista.detalle?.estado;
  const runId = e?.runId;
  const modo = modoEntrega(e);
  const b = vista.borrador;
  if (modo === 'pr' && !b.prDestino?.trim()) { alert('Escribe o elige la rama destino del PR.'); return $('#pr-destino')?.focus(); }
  if (!b.prOrigen?.trim()) { alert('Escribe la rama del commit.'); return $('#pr-origen')?.focus(); }
  const archivos = b.prArchivos ?? [];
  if (vista.pr?.datos?.archivos.length && !archivos.length) { alert('Elige al menos un archivo para el commit.'); return; }
  const pregunta = {
    pr: `Se hará commit de ${archivos.length} archivo(s) en "${b.prOrigen}", push a origin y PR hacia "${b.prDestino}". ¿Continuar?`,
    push: `Se hará commit de ${archivos.length} archivo(s) en "${b.prOrigen}" y push a origin, sin PR. ¿Continuar?`,
    commit: `Se hará commit local de ${archivos.length} archivo(s) en "${b.prOrigen}", sin push. ¿Continuar?`,
  }[modo];
  if (!confirm(pregunta)) return;
  vista.pr.creando = true;
  renderConservando();
  try {
    await api(`/api/corridas/${encodeURIComponent(runId)}/pr`, {
      method: 'POST',
      headers: { 'x-pdd': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ modo, destino: b.prDestino?.trim(), origen: b.prOrigen.trim(), titulo: b.prTitulo.trim(), archivos, ...(vista.pr?.datos?.repos ? { repo: vista.pr.datos.repo } : {}) }),
    });
    vista.pr = null;
    b.prArchRun = null;
  } catch (err) {
    alert(`No se pudo entregar: ${err.message}`);
    if (vista.pr) vista.pr.creando = false;
  }
  refrescar();
}

function resumenArgs(ev) {
  const a = json(ev.args) ?? ev.args;
  if (!a) return '';
  if (typeof a === 'string') return a.slice(0, 300);
  if (a.command) return a.command;
  if (a.prompt) return `${a.agent_type ?? a.agentName ?? ''} ← ${String(a.prompt).slice(0, 240)}`;
  if (a.path || a.filePath) return a.path ?? a.filePath;
  if (a.pattern) return `${a.pattern}${a.path ? ` en ${a.path}` : ''}`;
  return JSON.stringify(a).slice(0, 300);
}

function lineaEvento(ev) {
  let color = '#64748b';
  let titulo = ev.evento;
  let det = '';
  switch (ev.evento) {
    case 'sessionStart': color = '#a78bfa'; titulo = 'Inicio de sesión'; det = ev.prompt ?? ''; break;
    case 'userPromptSubmitted': color = '#a78bfa'; titulo = ev.padre ? `📨 Instrucciones a ${ev.agente ?? 'subagente'}` : '👤 Prompt del usuario'; det = ev.prompt ?? ''; break;
    case 'corridaIniciada': color = '#38bdf8'; titulo = `▶ Corrida ${ev.corrida} iniciada`; break;
    case 'corridasUnidas': color = '#38bdf8'; titulo = `🔗 Corridas unidas en esta: ${(ev.unidas ?? []).join(', ')}`; break;
    case 'ajusteSolicitado': color = '#f59e0b'; titulo = `🔁 Ajuste ${ev.n ?? ''}: ${ev.texto ?? ''}`; break;
    case 'fasesAgregadas': color = '#38bdf8'; titulo = `➕ Fases agregadas a la corrida: ${(ev.fases ?? []).join(', ')}`; break;
    case 'verificacionIniciada': color = '#38bdf8'; titulo = `🛠 El pipeline verifica ${ev.fase}`; det = ev.comando ?? ''; break;
    case 'verificacion': color = ev.decision === 'ok' ? '#22c55e' : ev.decision === 'entorno' ? '#f59e0b' : '#ef4444'; titulo = `${ev.decision === 'ok' ? '✔' : ev.decision === 'entorno' ? '⚠' : '✗'} Verificación ${ev.fase}: ${ev.motivo ?? ''}`; det = [ev.comando, ev.resultado].filter(Boolean).join('\n'); break;
    case 'preToolUse':
      if (ev.decision === 'deny') { color = '#ef4444'; titulo = `⛔ Bloqueado: ${ev.herramienta}`; det = `${ev.motivo ?? ''}\n${resumenArgs(ev)}`; }
      else if (ev.decision === 'fase-iniciada') { color = '#38bdf8'; titulo = `▶ ${ev.fase} delegada`; det = resumenArgs(ev); }
      else return '';
      break;
    case 'postToolUse':
      if (/^(task|runsubagent|run_subagent|agent)$/i.test(ev.herramienta ?? '') && ev.fase) { color = '#38bdf8'; titulo = `↩ ${ev.fase} devuelta al orquestador${ev.decision ? ` · ${ev.decision}` : ''}`; det = ev.resultado ?? ''; break; }
      color = ev.tipoResultado === 'failure' ? '#f59e0b' : '#475569'; titulo = `🔧 ${ev.herramienta}${ev.agente ? ` · ${ev.agente}` : ''}`; det = resumenArgs(ev); break;
    case 'postToolUseFailure': color = '#f59e0b'; titulo = `⚠ ${ev.herramienta} falló`; det = `${resumenArgs(ev)}\n${ev.resultado ?? ''}`; break;
    case 'subagentStart': color = '#38bdf8'; titulo = `🤖 Subagente ${ev.agente} inicia${ev.fase ? ` (${ev.fase})` : ''}`; break;
    case 'subagentStop': color = ev.decision === 'fallo' ? '#ef4444' : ['block', 'sin-escritura'].includes(ev.decision) ? '#f59e0b' : '#22c55e'; titulo = `🤖 ${ev.agente} termina${ev.fase ? ` ${ev.fase}: ${ev.decision === 'sin-escritura' ? 'sin herramientas de escritura' : ev.decision ?? ''}` : ''}`; det = ev.motivo ?? (ev.resultado ?? '').slice(0, 400); break;
    case 'agentStop': color = '#22c55e'; titulo = '■ Turno del agente terminado'; break;
    case 'errorOccurred': color = '#ef4444'; titulo = '❌ Error'; det = ev.resultado ?? ''; break;
    case 'sessionEnd': color = '#a78bfa'; titulo = `Fin de sesión ${ev.motivoFin ?? ''}`; break;
    case 'planAprobado': color = '#f59e0b'; titulo = '✋ Plan aprobado desde el dashboard'; break;
    case 'control': {
      const t = { aprobar: '✋ Aprobaste el plan', rechazar: '✋ Rechazaste el plan', instruccion: '💬 Enviaste una instrucción', pausar: '⏸ Pausaste la corrida', reanudar: '▶ Reanudaste la corrida', detener: '⏹ Detuviste la corrida', escritura: '✍ Permitiste escribir documentos', 'solo-lectura': '🔒 Volviste a solo lectura' };
      color = ev.accion === 'rechazar' || ev.accion === 'detener' ? '#ef4444' : '#f59e0b'; titulo = `${t[ev.accion] ?? ev.accion} (dashboard)`; det = ev.texto ?? ''; break;
    }
    case 'retenido': color = '#f59e0b'; titulo = ev.motivo === 'pausa' ? `⏸ Agente retenido por la pausa · ${ev.herramienta ?? ''}` : '✋ Delegación de F5 retenida hasta tu decisión'; break;
    case 'prCreado': color = '#22c55e'; titulo = `🔀 PR #${ev.pr} ${ev.existente ? 'ya existía' : 'creado'}: ${ev.origen} → ${ev.destino}${ev.repo ? ` · 📁 ${ev.repo}` : ''}`; det = [ev.url, ...(ev.archivos ?? [])].filter(Boolean).join('\n'); break;
    case 'prFallido': color = '#ef4444'; titulo = `${ev.modo && ev.modo !== 'pr' ? `📦 No se pudo entregar (${ev.modo === 'push' ? 'commit y push' : 'commit'})` : '🔀 No se pudo crear el PR'}${ev.todos ? ' · entregar todo' : ev.repo ? ` · ${ev.repo}` : ''}`; det = ev.motivo ?? ''; break;
    case 'entregaHecha': color = '#22c55e'; titulo = `${ev.modo === 'push' ? '⬆ Commit y push' : '💾 Commit local'} ${ev.commit} en ${ev.rama}${ev.repo ? ` · 📁 ${ev.repo}` : ''}`; det = (ev.archivos ?? []).join('\n'); break;
    default:
  }
  if (ev.instrucciones?.length) titulo += ` · 💬 recibió ${ev.instrucciones.length} instrucción(es)`;
  if (ev.esperaMs > 1500) det += `${det ? '\n' : ''}esperó ${Math.round(ev.esperaMs / 1000)} s`;
  if (ev.errorHook) det += `\n[error del hook] ${ev.errorHook}`;
  return `<li style="--c:${color}"><span class="h">${esc(hora(ev.t))}</span>${esc(titulo)}${ev.fase && !titulo.includes(ev.fase) ? ` <span class="chip">${esc(ev.fase)}</span>` : ''}${det ? `<div class="det">${esc(det)}</div>` : ''}</li>`;
}

function paneTl(eventos) {
  const f = vista.filtro.toLowerCase();
  const filtrados = eventos.filter((e) => !f || JSON.stringify(e).toLowerCase().includes(f));
  const html = filtrados.map(lineaEvento).filter(Boolean).join('');
  return `<div class="filtros"><label>Filtrar</label><input id="filtro" value="${esc(vista.filtro)}" placeholder="herramienta, archivo, agente…"><span class="sutil">${filtrados.length} eventos · clic en una línea para ver más</span></div><ul class="tl">${html || '<li>Sin eventos.</li>'}</ul>`;
}

function paneArch(eventos) {
  const filas = new Map();
  for (const ev of eventos) {
    if (!ev.archivos?.length || ev.evento !== 'postToolUse') continue;
    for (const a of ev.archivos) {
      const k = a.toLowerCase();
      const r = filas.get(k) ?? { archivo: a, fases: new Set(), veces: 0, ultima: ev.t, agentes: new Set() };
      r.veces += 1;
      r.ultima = ev.t;
      if (ev.fase) r.fases.add(ev.fase);
      if (ev.agente) r.agentes.add(ev.agente);
      filas.set(k, r);
    }
  }
  const bloqueados = eventos.filter((e) => e.decision === 'deny' && e.archivos?.length);
  if (!filas.size && !bloqueados.length) return nada('Ningún archivo editado todavía.');
  let html = '<table class="dt"><tr><th>Archivo</th><th>Fases</th><th>Agentes</th><th>Ediciones</th><th>Última</th></tr>';
  for (const r of filas.values()) html += `<tr><td><code>${esc(r.archivo)}</code></td><td>${esc([...r.fases].join(', '))}</td><td>${esc([...r.agentes].join(', '))}</td><td>${r.veces}</td><td>${esc(hora(r.ultima))}</td></tr>`;
  html += '</table>';
  if (bloqueados.length) html += `<h5>Ediciones bloqueadas por el pipeline</h5><table class="dt"><tr><th>Hora</th><th>Fase</th><th>Archivo</th><th>Motivo</th></tr>${bloqueados.map((b) => `<tr><td>${esc(hora(b.t))}</td><td>${esc(b.fase)}</td><td><code>${esc(b.archivos.join(', '))}</code></td><td>${esc(b.motivo)}</td></tr>`).join('')}</table>`;
  return html;
}

// Resumen de la corrida en cifras, arriba del documento final.
function resumenCorrida(d) {
  const e = d.estado;
  const f6 = ct(e, 'F6')?.data;
  const f8 = ct(e, 'F8');
  const f9 = ct(e, 'F9')?.data?.casos;
  const corregir = hallazgosCr(f8).filter((x) => x.tipo === 'corregir').length;
  const fin = e.cerrada ?? (['cerrada', 'interrumpida', 'detenida'].includes(e.estado) ? e.actualizada : null);
  const [txt] = ESTADOS[e.estado] ?? [e.estado];
  const fichas = [
    ['⚑', 'Estado', txt],
    f6?.pruebas && ['🧪', 'Pruebas', `${num(f6.pruebas.total - (f6.pruebas.fallidas ?? 0))} / ${num(f6.pruebas.total)} pasan`],
    f6?.cobertura != null && ['📈', 'Cobertura', `${num(f6.cobertura)}%`],
    f8 && ['🔍', 'Code review', corregir ? `${corregir} por corregir` : 'aprobado'],
    f9 && ['🧭', 'Pruebas manuales', `${f9.filter((x) => x.veredicto === 'cumple').length} / ${f9.length} cumplen`],
    e.aceptacion && ['👤', 'Aceptación', e.aceptacion.aceptada ? 'aceptada' : 'no aceptada'],
    e.repos?.length > 1 && ['📁', 'Repositorios', e.repos.map((r) => r.split(/[\\/]/).pop()).join(', ')],
    e.pr?.url && ['🔀', 'Pull request', e.pr.repos ? e.pr.repos.map((x) => `${x.repo} #${x.id}`).join(' · ') : `#${e.pr.id}`],
    !e.pr?.url && e.entrega && ['📦', 'Entrega', e.porRepo ? Object.entries(e.porRepo).filter(([, v]) => v.entrega || v.pr).map(([k, v]) => `${k} ${v.pr ? `PR #${v.pr.id}` : v.entrega.commit}`).join(' · ') : `${e.entrega.modo === 'push' ? 'push' : 'commit local'} ${e.entrega.commit}`],
    ['⏱', 'Duración', duracion(e.creada, fin)],
    d.consumo && ['🪙', 'Créditos', cred(d.consumo.total.creditos)],
  ].filter(Boolean);
  return `<div class="fichas">${fichas.map(([i, t, v]) => `<div class="ficha"><span>${i}</span><div><em>${esc(t)}</em><b>${esc(v)}</b></div></div>`).join('')}</div>`;
}

function paneFin(d) {
  if (d.resumen) return `${resumenCorrida(d)}<div class="doc">${md(d.resumen)}</div>`;
  const ultima = [...FASES].reverse().find(([id]) => d.respuestas[id]);
  return ultima ? `${resumenCorrida(d)}<div class="vacio-c">Todavía no hay resumen final. Abajo, la última respuesta: ${esc(NOMBRE_FASE[ultima[0]] ?? ultima[0])}.</div><div class="doc">${md(d.respuestas[ultima[0]])}</div>` : nada('Todavía no hay respuestas.');
}

function paneFase(d, id) {
  const e = d.estado;
  const f = e.fases[id];
  const c = ct(e, id);
  let html = '';
  if (f.motivo) html += `<div>Motivo del estado: ${esc(f.motivo)}</div>`;
  if (c) {
    html += `<h5>Contrato</h5><div>${tg(c.status, c.status === 'completed' ? 't-ok' : 't-me')} ${esc(c.summary)}${c.generadoPor ? ' <span class="sutil">(armado por el pipeline: el agente no entregó el bloque)</span>' : ''}</div>`;
    if (c.checks?.length) html += `<table class="dt" style="margin-top:6px"><tr><th>Check</th><th></th><th>Evidencia</th></tr>${c.checks.map((k) => `<tr><td>${esc(k.id)}</td><td>${k.passed ? '✓' : '✗'}</td><td>${esc(k.evidence)}</td></tr>`).join('')}</table>`;
    if (c.pending?.length) html += `<h5>Pendientes</h5><ul>${c.pending.map((p) => `<li>${esc(typeof p === 'string' ? p : JSON.stringify(p))}</li>`).join('')}</ul>`;
    html += `<details><summary>Datos del contrato (JSON)</summary><div class="texto">${esc(JSON.stringify(c.data, null, 2))}</div></details>`;
  }
  const ci = (n) => d.consumo?.fases?.[id]?.intentos.find((i) => i.intento === n);
  if (f.historial?.length) html += `<h5>Intentos</h5><table class="dt"><tr><th>#</th><th>Resultado</th><th>Motivo</th><th>Duración</th><th>Créditos</th><th>Tokens</th></tr>${f.historial.map((h) => `<tr><td>${h.intento}</td><td>${esc(h.resultado)}</td><td>${esc(h.motivo)}</td><td>${esc(duracion(h.inicio, h.fin))}</td><td>${ci(h.intento) ? cred(ci(h.intento).creditos) : '—'}</td><td>${ci(h.intento) ? tok(ci(h.intento).entrada + ci(h.intento).salida) : '—'}</td></tr>`).join('')}</table>`;
  const charla = (d.conversacion?.items ?? []).filter((x) => x.fase === id);
  if (charla.length) html += `<details open><summary>Conversación contigo en esta fase (${charla.length})</summary><div class="chat">${conversacionHtml(charla)}</div></details>`;
  if (d.respuestas[id]) html += `<details open><summary>Respuesta del agente</summary><div class="doc">${md(d.respuestas[id])}</div></details>`;
  const evs = d.eventos.filter((x) => x.fase === id);
  if (evs.length) html += `<details><summary>Eventos de la fase (${evs.length})</summary><ul class="tl">${evs.map(lineaEvento).filter(Boolean).join('')}</ul></details>`;
  return html;
}

function renderCorrida() {
  const d = vista.detalle;
  const e = d.estado;
  const panes = {
    plan: () => conFases(d, ['F3'], panePlan(e)), impl: () => conFases(d, ['F5'], paneImpl(e)), conv: () => paneConv(d), tl: () => paneTl(d.eventos),
    arch: () => paneArch(d.eventos), qa: () => conFases(d, ['F6'], paneQa(e)), seg: () => conFases(d, ['F4', 'F7'], paneSeg(e)),
    cr: () => conFases(d, ['F8'], paneCr(e)), manual: () => conFases(d, ['F9'], paneManual(d)), acep: () => paneAcep(d), consumo: () => paneConsumo(d), fin: () => paneFin(d),
  };
  const tabs = tabsDe(e);
  if (!vista.tab || !tabs.some(([k]) => k === vista.tab)) vista.tab = tabPorDefecto(e);
  const sin = Object.values(d.conversacion?.porFase ?? {}).reduce((s, f) => s + f.sinResponder, 0);
  const etiqueta = (k, t, ids) => {
    if (k === 'conv' && d.conversacion?.items?.length) return `${t} (${d.conversacion.items.length})${sin ? ' ⏳' : ''}`;
    if (k === 'acep') return `${t}${e.pr?.url || e.entrega ? ' ✓' : e.aceptacion ? (e.aceptacion.aceptada ? ' ✓' : ' ✗') : ['lista_para_cierre', 'cerrada'].includes(e.estado) ? ' ●' : ''}`;
    const ic = ids?.length ? iconoTab(e, ids) : '';
    return ic ? `${ic} ${t}` : t;
  };
  $('#principal').innerHTML = `
    <div class="d-head"><div><h3>${esc(e.requerimiento || `Corrida ${e.runId}`)}</h3><div class="chips">${chipsCorrida(d)}</div></div>${botonesCorrida(d)}</div>
    ${aviso(d)}
    <div class="tabs">${tabs.map(([k, t, ids]) => `<button class="tab${vista.tab === k ? ' on' : ''}" data-tab="${k}">${esc(etiqueta(k, t, ids))}</button>`).join('')}</div>
    <div class="pane">${(panes[vista.tab] ?? panes.tl)()}</div>
    <div class="sutil mono pie">${esc(e.runId)} · ${esc(base(e.proyecto))}</div>`;
}

function renderSesion() {
  const s = vista.sesiones.find((x) => `sesion/${x.id}` === vista.sel);
  const ev = vista.eventos;
  const herramientas = ev.filter((x) => x.evento === 'postToolUse').length;
  const agentes = new Set(ev.filter((x) => x.evento === 'subagentStart').map((x) => x.agente));
  const chips = [base(s?.proyecto), `⏱ ${duracion(ev[0]?.t, ev.at(-1)?.t)}`, `🔧 ${herramientas} herramientas`, `🤖 ${agentes.size} subagentes`, s?.errores && `⚠ ${s.errores} errores/bloqueos`].filter(Boolean);
  $('#principal').innerHTML = `
    <div class="d-head"><div><h3>${esc(s?.prompt || 'Sesión de Copilot')}</h3><div class="chips">${chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div></div><span class="sutil mono">${esc(s?.id ?? '')}</span></div>
    <div class="aviso info">Sesión sin corrida del pipeline: se muestra lo que hizo el agente paso a paso.${agentes.size ? ` Subagentes: ${esc([...agentes].join(', '))}.` : ''}</div>
    <div class="tabs"><button class="tab${vista.tab !== 'arch' ? ' on' : ''}" data-tab="tl">Línea de tiempo</button><button class="tab${vista.tab === 'arch' ? ' on' : ''}" data-tab="arch">Archivos tocados</button></div>
    <div class="pane">${vista.tab === 'arch' ? paneArch(ev) : paneTl(ev)}</div>`;
}

function render() {
  lado();
  if (vista.sel?.startsWith('corrida/') && vista.detalle) return renderCorrida();
  if (vista.sel?.startsWith('sesion/')) return renderSesion();
  $('#principal').innerHTML = '<div class="vacio">Elige una corrida o una sesión a la izquierda.<br><br>Para iniciar una corrida, en Copilot elige el agente <b>pipeline-de-desarrollo</b> y escribe el requerimiento.</div>';
}

// ---------- datos ----------

async function cargarLista() {
  [vista.corridas, vista.sesiones] = await Promise.all([api('/api/corridas'), api('/api/sesiones')]);
}

async function cargarSeleccion() {
  if (vista.sel?.startsWith('corrida/')) vista.detalle = await api(`/api/corridas/${encodeURIComponent(vista.sel.slice(8))}`).catch(() => null);
  else if (vista.sel?.startsWith('sesion/')) vista.eventos = await api(`/api/sesiones/${encodeURIComponent(vista.sel.slice(7))}/eventos`).catch(() => []);
}

async function navegar() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h !== vista.sel) {
    vista.sel = h || null;
    vista.tab = h.startsWith('sesion/') ? 'tl' : null;
  }
  if (!vista.sel) {
    await cargarLista();
    const primero = vista.corridas[0] ? `corrida/${vista.corridas[0].runId}` : vista.sesiones[0] ? `sesion/${vista.sesiones[0].id}` : null;
    if (primero) { location.hash = primero; return; }
  }
  await Promise.all([cargarLista(), cargarSeleccion()]);
  render();
}

// Re-renderiza sin perder el foco ni el cursor del campo en el que el usuario está escribiendo.
function renderConservando() {
  const a = document.activeElement;
  const id = a?.id && ['filtro', 'pr-destino', 'pr-origen', 'pr-titulo'].includes(a.id) ? a.id : null;
  const [ini, fin] = id ? [a.selectionStart, a.selectionEnd] : [];
  render();
  if (!id) return;
  const n = document.getElementById(id);
  if (n) { n.focus(); n.setSelectionRange(ini, fin); }
}

// ---------- avisos con sonido ----------
// El navegador solo deja sonar después de un clic en la página: hasta entonces se muestra un banner para activarlo.

let audio = null;
const TONOS = {
  atencion: [[880, 0], [1175, 0.16], [880, 0.32], [1175, 0.48]],
  ok: [[660, 0], [880, 0.14]],
  fallo: [[440, 0], [330, 0.18]],
  fin: [[523, 0], [659, 0.14], [784, 0.28]],
};

function pitar(tipo = 'atencion') {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume();
    for (const [freq, t] of TONOS[tipo] ?? TONOS.atencion) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.16, audio.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + t + 0.14);
      o.connect(g).connect(audio.destination);
      o.start(audio.currentTime + t);
      o.stop(audio.currentTime + t + 0.15);
    }
  } catch { /* sin audio disponible */ }
}

const audioBloqueado = () => vista.sonido && (!audio || audio.state !== 'running');

// Lo que necesita al usuario (atención, fallo) suena en bucle hasta 10 s o hasta que haga clic o pulse una tecla.
const DURACION_ALARMA = 10000;
const PAUSA_ALARMA = 2000;
let alarma = null;

function callar() {
  if (vista.esperas.length && vista.sonidoServidor) fetch('/api/alarma/callar', { method: 'POST', headers: { 'x-pdd': '1' } }).catch(() => {});
  if (!alarma) return;
  clearInterval(alarma.repetir);
  clearTimeout(alarma.fin);
  alarma = null;
  document.querySelectorAll('.toast .silenciar').forEach((b) => b.remove());
}

function sonarAlarma(tipo) {
  callar();
  pitar(tipo);
  alarma = {
    repetir: setInterval(() => (vista.sonido ? pitar(tipo) : callar()), PAUSA_ALARMA),
    fin: setTimeout(callar, DURACION_ALARMA),
  };
}

addEventListener('pointerdown', (ev) => { if (!ev.target.closest?.('#activar-sonido')) callar(); }, true);
addEventListener('keydown', callar, true);

function bannerSonido() {
  const b = $('#activar-sonido');
  if (b) b.hidden = !audioBloqueado();
}

function activarSonido() {
  audio ??= new AudioContext();
  audio.resume().then(bannerSonido);
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
}

const ICONO = { atencion: '🔔', ok: '✅', fallo: '❌', fin: '🏁' };

function notificar(tipo, titulo, texto, { mudo = false } = {}) {
  const caja = $('#avisos');
  if (caja) {
    const n = document.createElement('div');
    n.className = `toast ${tipo}`;
    const insiste = ['atencion', 'fallo'].includes(tipo) && vista.sonido;
    n.innerHTML = `<b>${ICONO[tipo] ?? ''} ${esc(titulo)}</b>${texto ? `<div>${esc(texto)}</div>` : ''}${insiste ? '<button class="silenciar" type="button">🔕 Silenciar</button>' : ''}`;
    n.onclick = () => n.remove();
    caja.prepend(n);
    setTimeout(() => n.remove(), tipo === 'atencion' ? 60000 : 15000);
  }
  if (vista.sonido && !mudo) (['atencion', 'fallo'].includes(tipo) ? sonarAlarma : pitar)(tipo);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    new Notification(`pipeline-de-desarrollo · ${titulo}`, { body: texto ?? '', tag: `${tipo}:${titulo}` });
  }
}

// Qué cambió entre dos lecturas de la misma corrida, en lenguaje natural.
function cambios(antes, d) {
  const e = d.estado;
  const lista = [];
  const titulo = e.requerimiento || e.runId;
  for (const [id, nombre] of visibles(e)) {
    const a = antes.fases?.[id]?.estado;
    const f = e.fases[id];
    if (a === f.estado) continue;
    if (f.estado === 'ok') lista.push(['ok', `${nombre}: terminó bien`, `${f.agenteReal || f.agente} · ${titulo}`]);
    if (f.estado === 'fallo') lista.push(['fallo', `${nombre}: falló`, f.motivo || f.ultimoFallo || titulo]);
    if (f.estado === 'en_curso' && a !== 'en_curso') lista.push(['ok', `${nombre}: empezó`, `${f.agenteReal || f.agente} trabaja en ${titulo}`]);
    if (f.estado === 'pendiente' && a === 'en_curso' && f.historial?.at(-1)?.resultado === 'sin_escritura') {
      lista.push(['atencion', `${nombre}: el agente no pudo escribir`, `${f.motivo}. No es un fallo del código: el modelo del subagente no le dio herramientas de edición. Fija un modelo Claude (/model o /subagents) si se repite.`]);
    }
  }
  if (antes.estado !== e.estado) {
    if (e.estado === 'esperando_aprobacion') lista.push(['atencion', 'El chat espera que apruebes el plan', `${titulo}. Revisa el plan aquí y responde en Copilot.`]);
    if (e.estado === 'esperando_input') lista.push(['atencion', 'El agente necesita información en el chat', e.motivo || titulo]);
    if (e.estado === 'detenida') lista.push(['fallo', 'Corrida detenida', e.motivo || titulo]);
    if (e.estado === 'lista_para_cierre') lista.push(['fin', 'Todas las fases pasaron', `${titulo}. Revisa y aprueba el PR en Code review.`]);
    if (e.estado === 'cerrada') lista.push(['fin', 'Corrida cerrada', titulo]);
  }
  const preg = d.conversacion?.esperando;
  if (preg?.t && preg.t !== antes.pregunta) lista.push(['atencion', `${preg.quien} te pregunta en el chat`, recorte(preg.texto, 160)]);
  return lista;
}

const foto = (d) => ({ runId: d.estado.runId, estado: d.estado.estado, fases: structuredClone(d.estado.fases ?? {}), pregunta: d.conversacion?.esperando?.t ?? null });

// Avisa de lo que cambió en la corrida abierta y de las otras corridas que pasan a necesitar al usuario.
function avisarCambio(listaAntes) {
  const d = vista.detalle;
  const abierta = d?.estado?.runId;
  if (d?.estado) {
    const antes = vista.foto?.runId === abierta ? vista.foto : null;
    vista.foto = foto(d);
    if (antes) for (const [tipo, t, x] of cambios(antes, d)) notificar(tipo, t, x);
  }
  const previo = new Map((listaAntes ?? []).map((c) => [c.runId, c.estado]));
  for (const c of vista.corridas) {
    if (c.runId === abierta || !previo.has(c.runId) || previo.get(c.runId) === c.estado) continue;
    const titulo = c.requerimiento || c.runId;
    if (c.estado === 'esperando_aprobacion') notificar('atencion', 'El chat espera que apruebes el plan', titulo);
    else if (c.estado === 'detenida') notificar('fallo', 'Corrida detenida', titulo);
    else if (c.estado === 'cerrada') notificar('fin', 'Corrida cerrada', titulo);
  }
  const espera = vista.corridas.filter((c) => ['esperando_aprobacion', 'esperando_input'].includes(c.estado)).length + (d?.conversacion?.esperando ? 1 : 0) + vista.esperas.length;
  document.title = espera ? `(${espera}) ✋ pipeline-de-desarrollo` : 'pipeline-de-desarrollo';
}

// ---------- lo que la terminal espera (permisos y preguntas de Copilot CLI) ----------

const hace = (t) => {
  const s = Math.max(0, Math.round((Date.now() - new Date(t).getTime()) / 1000));
  return s < 60 ? `hace ${s} s` : `hace ${Math.round(s / 60)} min`;
};

function pintarEsperas() {
  const caja = $('#esperas');
  if (!caja) return;
  caja.hidden = !vista.esperas.length;
  caja.innerHTML = vista.esperas.length ? `
    <div class="esperas-tit">✋ La terminal de Copilot te está esperando (${vista.esperas.length}) <span>Respóndelo en la terminal; este aviso se quita solo.</span></div>
    ${vista.esperas.map((x) => `
      <div class="espera ${x.tipo}">
        <b>${x.tipo === 'pregunta' ? '❓' : '🔐'} ${esc(x.titulo)}</b>
        <span class="sutil">${esc(x.cwd ? x.cwd.split(/[\\/]/).pop() : x.sesion)}${x.rama ? ` · ${esc(x.rama)}` : ''}${x.subagente ? ' · lo pide un subagente' : ''} · ${hace(x.t)}</span>
        ${x.porque ? `<div>Para qué: ${esc(x.porque)}</div>` : ''}
        ${x.detalle ? `<code>${esc(x.detalle)}</code>` : ''}
      </div>`).join('')}` : '';
}

function actualizarEsperas(lista, avisar = true) {
  const antes = new Set(vista.esperas.map((x) => x.id));
  vista.esperas = Array.isArray(lista) ? lista : [];
  const nuevas = vista.esperas.filter((x) => !antes.has(x.id));
  if (avisar && nuevas.length) {
    const x = nuevas.at(-1);
    // El servidor ya suena por su cuenta (no depende de que esta pestaña esté visible ni de un clic previo).
    notificar('atencion', x.titulo, [x.porque, x.detalle].filter(Boolean).join(' — '), { mudo: vista.sonidoServidor });
  }
  if (!vista.esperas.length && antes.size) callar();
  pintarEsperas();
  avisarCambio(vista.corridas);
}

setInterval(() => { if (vista.esperas.length) pintarEsperas(); }, 15000);

let pendiente = null;
function refrescar() {
  clearTimeout(pendiente);
  pendiente = setTimeout(async () => {
    const listaAntes = vista.corridas;
    await Promise.all([cargarLista(), cargarSeleccion()]).catch(() => {});
    avisarCambio(listaAntes);
    renderConservando();
  }, 350);
}

async function decidirPlan(boton, runId, accion) {
  const texto = accion === 'aprobar'
    ? prompt('¿Aprobar el plan? Comentario para el agente (opcional):', '')
    : prompt('¿Por qué rechazas el plan? El agente lo usa para rehacerlo:', '');
  if (texto === null) return;
  if (accion === 'rechazar' && !texto.trim()) { alert('Escribe por qué lo rechazas.'); return; }
  boton.disabled = true;
  try {
    await api(`/api/corridas/${encodeURIComponent(runId)}/${accion}`, {
      method: 'POST',
      headers: { 'x-pdd': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ texto: texto.trim() }),
    });
    refrescar();
  } catch (e) {
    alert(`No se pudo ${accion}: ${e.message}`);
    boton.disabled = false;
  }
}

async function ordenar(boton) {
  const accion = boton.dataset.orden;
  const runId = vista.detalle?.estado?.runId;
  if (!runId) return;
  if (accion === 'aprobar' || accion === 'rechazar') return decidirPlan(boton, runId, accion);
  if (accion !== 'detener') return;
  const nota = prompt('¿Detener la corrida? El agente no podrá editar, ejecutar ni delegar más. Motivo (opcional):', '');
  if (nota === null) return;
  boton.disabled = true;
  try {
    await api(`/api/corridas/${encodeURIComponent(runId)}/detener`, {
      method: 'POST',
      headers: { 'x-pdd': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ texto: nota.trim() }),
    });
    refrescar();
  } catch (e) {
    alert(`No se pudo detener: ${e.message}`);
    boton.disabled = false;
  }
}

function vivo() {
  const fuente = new EventSource('/stream');
  fuente.onopen = () => { $('#conexion').style.background = '#22c55e'; };
  fuente.onerror = () => { $('#conexion').style.background = '#ef4444'; };
  fuente.addEventListener('evento', refrescar);
  fuente.addEventListener('esperas', (ev) => actualizarEsperas(JSON.parse(ev.data)));
  fuente.addEventListener('open', () => {
    api('/api/esperas').then((l) => actualizarEsperas(l, false)).catch(() => {});
    api('/api/preferencias').then((p) => { vista.sonidoServidor = Boolean(p.sonidoServidor); }).catch(() => {});
  });
}

document.addEventListener('click', async (ev) => {
  if (audioBloqueado()) activarSonido();
  const t = ev.target.closest('[data-tab],[data-orden],[data-pr],[data-acep],[data-borrar-sesion],[data-borrar-corrida],#sonido,.tl li');
  if (!t) return;
  if (t.dataset.tab) { vista.tab = t.dataset.tab; render(); }
  else if (t.dataset.orden) await ordenar(t);
  else if (t.dataset.pr === 'crear') await crearPrDesdeDashboard();
  else if (t.dataset.pr === 'recargar') { vista.pr = null; render(); }
  else if (t.dataset.pr === 'todos') await entregarTodoDesdeDashboard();
  else if (t.dataset.pr === 'repo') { Object.assign(vista.borrador, { prRepoRun: vista.detalle?.estado?.runId, prRepo: t.dataset.repo }); vista.pr = null; renderConservando(); }
  else if (t.dataset.pr === 'modo') { Object.assign(vista.borrador, { entRun: vista.detalle?.estado?.runId, entModo: t.dataset.modo }); renderConservando(); }
  else if (t.dataset.acep === 'registrar') await registrarAceptacionDesdeDashboard();
  else if (t.dataset.acep === 'editar') { vista.borrador.acepEditar = vista.detalle?.estado?.runId; vista.borrador.acep = null; render(); }
  else if (t.dataset.acep === 'cancelar') { vista.borrador.acepEditar = null; render(); }
  else if (t.dataset.borrarCorrida) { ev.preventDefault(); await borrarCorrida(t.dataset.borrarCorrida); }
  else if (t.dataset.borrarSesion) { ev.preventDefault(); await borrarSesion(t.dataset.borrarSesion); }
  else if (t.id === 'sonido') {
    vista.sonido = !vista.sonido;
    localStorage.setItem('pdd-sonido', vista.sonido ? '1' : '0');
    if (vista.sonido) pitar('ok');
    fetch('/api/preferencias', { method: 'POST', headers: { 'x-pdd': '1', 'content-type': 'application/json' }, body: JSON.stringify({ sonidoServidor: vista.sonido }) })
      .then((r) => r.json()).then((p) => { vista.sonidoServidor = Boolean(p.sonidoServidor); }).catch(() => {});
    bannerSonido();
    render();
  } else t.classList.toggle('abre');
});

document.addEventListener('input', (ev) => {
  if (ev.target.dataset.borrador) {
    vista.borrador[ev.target.dataset.borrador] = ev.target.value;
    return;
  }
  const notaAcep = ev.target.dataset.acepNota;
  if (notaAcep && vista.borrador.acep) {
    if (notaAcep === '__general') vista.borrador.acep.nota = ev.target.value;
    else (vista.borrador.acep.criterios[notaAcep] ??= {}).nota = ev.target.value;
    return;
  }
  if (ev.target.id !== 'filtro') return;
  vista.filtro = ev.target.value;
  const pos = ev.target.selectionStart;
  render();
  const f = $('#filtro');
  f.focus();
  f.setSelectionRange(pos, pos);
});

document.addEventListener('change', (ev) => {
  const idAcep = ev.target.dataset?.acepEstado;
  if (idAcep && vista.borrador.acep) {
    (vista.borrador.acep.criterios[idAcep] ??= {}).estado = ev.target.value;
    renderConservando();
    return;
  }
  const ruta = ev.target.dataset?.prArchivo;
  if (ruta === undefined) return;
  const sel = new Set(vista.borrador.prArchivos ?? []);
  if (ev.target.checked) sel.add(ruta); else sel.delete(ruta);
  vista.borrador.prArchivos = [...sel];
  renderConservando();
});

async function borrarCorrida(id) {
  if (!confirm('¿Borrar esta corrida? Se quita del dashboard y se elimina su carpeta de evidencia (.pipeline-de-desarrollo/runs/' + id + '). No toca tu código ni git.')) return;
  try {
    await api(`/api/corridas/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'x-pdd': '1' } });
    if (vista.sel === `corrida/${id}`) { location.hash = ''; return; }
  } catch (err) {
    alert(`No se pudo borrar: ${err.message}`);
  }
  refrescar();
}

async function borrarSesion(id) {
  if (!confirm('¿Borrar esta sesión del dashboard? Se elimina su registro de eventos; no afecta a Copilot.')) return;
  try {
    await api(`/api/sesiones/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'x-pdd': '1' } });
    if (vista.sel === `sesion/${id}`) { location.hash = ''; return; }
  } catch (err) {
    alert(`No se pudo borrar: ${err.message}`);
  }
  refrescar();
}

document.addEventListener('toggle', (ev) => { if (ev.target.id === 'sesiones') vista.sesionesAbiertas = ev.target.open; }, true);

window.addEventListener('hashchange', navegar);
navegar();
vivo();
bannerSonido();
