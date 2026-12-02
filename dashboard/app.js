// F1 y F2 ya no son parte del pipeline; se dejan para mostrar corridas viejas.
const FASES = [
  ['F1', 'Refinamiento'], ['F2', 'Arquitectura'], ['F3', 'Plan'], ['F4', 'Seguridad del plan'],
  ['F5', 'Implementación'], ['F6', 'Pruebas'], ['F7', 'SAST'], ['F8', 'Code review'],
];
const visibles = (e) => FASES.filter(([id]) => e.fases?.[id] && !e.fases[id].noPedida && !(['F1', 'F2'].includes(id) && e.fases[id].estado === 'omitida'));
const ESTADOS = {
  en_curso: ['En curso', '#38bdf8'], esperando_aprobacion: ['Esperando tu aprobación', '#f59e0b'], esperando_input: ['Esperando información', '#f59e0b'],
  detenida: ['Detenida', '#ef4444'], lista_para_cierre: ['Lista para cierre', '#22c55e'], cerrada: ['Cerrada', '#22c55e'], interrumpida: ['Interrumpida', '#64748b'],
};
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
      html += `<a class="d-run${sel}" href="#corrida/${esc(c.runId)}"><b><span class="dot" style="background:${color}"></span>${esc(c.requerimiento || c.runId)}</b><span>${esc(txt)}${esc(fase)} · ${esc(cuando(c.actualizada))}</span></a>`;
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
const checksEnRojo = (e, id) => (e.contratos?.[id]?.checks ?? []).some((k) => k.passed === false);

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
  const extra = resultadoFase(id, f, e.contratos?.[id]).replace(/^[✓✗⚠]\s*/, '');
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
  const retenido = agenteRetenido(d);
  if (e.estado === 'esperando_aprobacion') {
    const seg = e.fases?.F4?.estado === 'ok' ? ' y Seguridad' : '';
    return `<div class="aviso espera">✋ <b>El chat de Copilot espera que apruebes o rechaces el plan.</b> Responde allí; aquí puedes revisarlo con calma en las pestañas Plan de implementación${seg}. <button class="btn sec" data-tab="plan">Ver el plan</button></div>`;
  }
  const preg = d.conversacion?.esperando;
  if (preg && !['detenida', 'cerrada', 'interrumpida'].includes(e.estado)) {
    return `<div class="aviso espera">❓ <b>${esc(preg.quien)} te está preguntando en el chat de Copilot</b>${preg.fase && preg.fase !== 'pre' ? ` (${esc(NOMBRE_FASE[preg.fase] ?? preg.fase)})` : ''} desde las ${esc(hora(preg.t).slice(0, 5))}: ${esc(recorte(preg.texto, 180))} <button class="btn sec" data-tab="conv">Ver la pregunta</button><div class="sutil">Responde en el chat; la respuesta queda registrada aquí, en la fase correspondiente.</div></div>`;
  }
  if (e.estado === 'detenida') return `<div class="aviso mal">⛔ <b>Corrida detenida:</b> ${esc(e.motivo)}</div>`;
  if (e.estado === 'esperando_input') return `<div class="aviso espera">❓ <b>El agente necesita información:</b> ${esc(e.motivo)}</div>`;
  const pr = e.pr?.url
    ? ` <a href="${esc(e.pr.url)}" target="_blank" rel="noopener">PR #${esc(e.pr.id)}</a> → ${esc(e.pr.destino)}.`
    : e.aceptacion?.aceptada ? ' Funcionalidad aceptada: ya puedes crear el PR. <button class="btn sec" data-tab="acep">Crear el PR</button>'
      : ' Prueba la funcionalidad y registra la aceptación antes del PR. <button class="btn sec" data-tab="acep">Aceptación y PR</button>';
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
    `⏱ ${duracion(e.creada, fin)}`,
    d.consumo && `🪙 ${cred(d.consumo.total.creditos)} créditos`,
  ].filter(Boolean).map((c) => `<span class="chip">${esc(c)}</span>`).join('');
}

// Pestañas en el orden de trabajo; las de fases que no se pidieron no aparecen.
const TABS = [
  ['plan', 'Plan de implementación', ['F3']], ['impl', 'Implementación', ['F5']], ['conv', 'Conversación'], ['tl', 'Línea de tiempo'],
  ['arch', 'Archivos tocados'], ['qa', 'Pruebas y cobertura', ['F6']], ['seg', 'Seguridad', ['F4', 'F7']], ['cr', 'Code review', ['F8']],
  ['acep', 'Aceptación y PR', []], ['consumo', 'Consumo'], ['fin', 'Respuesta final'],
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
  html += '<h5>Por fase</h5><table class="dt"><tr><th>Fase</th><th>Agente</th><th>Intento</th><th>Llamadas</th><th>Entrada</th><th>Caché</th><th>Salida</th><th>Créditos</th><th>% total</th><th>Duración</th></tr>';
  html += `<tr><td>—</td><td>orquestador</td><td></td><td>${c.orquestador.llamadas}</td><td>${tok(c.orquestador.entrada)}</td><td>${tok(c.orquestador.cache)}</td><td>${tok(c.orquestador.salida)}</td><td><b>${cred(c.orquestador.creditos)}</b></td><td>${pct(c.orquestador.creditos)}%</td><td></td></tr>`;
  for (const [id] of FASES) {
    const f = c.fases[id];
    if (!f) continue;
    for (const i of f.intentos) {
      html += `<tr${i.intento > 1 ? ' class="reint"' : ''}><td>${id}</td><td>${esc(i.agente)}</td><td>${i.intento > 1 ? `↺ ${i.intento}` : i.intento}</td><td>${i.llamadas}</td><td>${tok(i.entrada)}</td><td>${tok(i.cache)}</td><td>${tok(i.salida)}</td><td><b>${cred(i.creditos)}</b></td><td>${pct(i.creditos)}%</td><td>${i.duracionMs != null ? `${Math.round(i.duracionMs / 1000)} s` : 'en curso'}</td></tr>`;
    }
  }
  html += `<tr class="tot"><td colspan="3">Total</td><td>${t.llamadas}</td><td>${tok(t.entrada)}</td><td>${tok(t.cache)}</td><td>${tok(t.salida)}</td><td><b>${cred(t.creditos)}</b></td><td>100%</td><td></td></tr></table>`;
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
  const f2 = e.contratos?.F2?.data;
  const f3 = e.contratos?.F3?.data;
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

function paneImpl(e) {
  const f5 = e.contratos?.F5?.data;
  const f3 = e.contratos?.F3?.data;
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

const ESTADO_CA = {
  verificado: ['✓', 't-ok', 'verificado con pruebas que pasan'],
  falla: ['✗', 't-hi', 'alguna de sus pruebas falla'],
  'sin-evidencia': ['⚠', 't-me', 'la prueba indicada no aparece en el reporte JUnit'],
  'sin-prueba': ['⚠', 't-me', 'sin prueba automatizada'],
  manual: ['👤', 't-lo', 'se valida manualmente'],
};
const ESTADO_PRUEBA = { ok: '✓', fallo: '✗', omitida: '–', 'no-encontrada': '?' };

// Matriz criterio → pruebas → resultado real (JUnit). Antes de verificar solo hay lo que dijo el agente.
function matrizCriterios(e) {
  const lista = e.contratos?.F6?.data?.criteriosAceptacion;
  if (!lista?.length) return e.item?.criterios ? `<h5>Criterios de aceptación</h5>${nada('El agente de Pruebas no entregó qué prueba verifica cada criterio (data.criteriosAceptacion).')}` : '';
  const cruzado = lista.some((c) => c.estado);
  let html = `<h5>Criterios de aceptación: qué prueba verifica cada uno</h5>${cruzado ? '' : '<div class="sutil">Pendiente: el pipeline aún no cruza esto con el resultado real de las pruebas.</div>'}`;
  html += '<table class="dt"><tr><th>Criterio</th><th>Resultado</th><th>Pruebas</th><th>Cómo se verifica</th></tr>';
  for (const c of lista) {
    const [ic, cl, txt] = ESTADO_CA[c.estado] ?? ['', 't-lo', 'según el agente'];
    const pruebas = (c.pruebas ?? []).map((p) => (typeof p === 'string' ? `<code>${esc(p)}</code>` : `${ESTADO_PRUEBA[p.estado] ?? ''} <code>${esc(p.ref)}</code>`)).join('<br>');
    html += `<tr><td><b>${esc(c.id)}</b>${c.titulo ? `<br><span class="sutil">${esc(c.titulo)}</span>` : ''}</td><td>${tg(`${ic} ${txt}`, cl)}</td><td>${pruebas || '—'}</td><td>${esc(c.como ?? '')}</td></tr>`;
  }
  return `${html}</table>`;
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
  const f4 = e.contratos?.F4;
  const f7 = e.contratos?.F7;
  let html = '<h5>F4 · Seguridad del plan (antes de implementar)</h5>';
  html += f4 ? `<div style="margin-bottom:6px">Veredicto ${tg(f4.veredicto ?? '—', f4.veredicto === 'GO' ? 't-ok' : 't-hi')} ${esc(f4.summary)}</div>${tablaHallazgos(f4.data?.riesgos, [['severidad', 'Severidad'], ['riesgo', 'Riesgo'], ['donde', 'Dónde'], ['cwe', 'CWE'], ['correccion', 'Corrección']])}` : nada(e.fases.F4?.estado === 'omitida' ? `Omitida: ${e.fases.F4.motivo}` : 'Todavía no se ejecuta.');
  html += '<h5>F7 · SAST sobre el código</h5>';
  html += f7 ? `<div style="margin-bottom:6px">Veredicto ${tg(f7.veredicto ?? '—', f7.veredicto === 'GO' ? 't-ok' : 't-hi')} ${esc(f7.summary)}</div>${tablaHallazgos(f7.data?.hallazgos, [['severidad', 'Severidad'], ['cwe', 'CWE'], ['archivo', 'Archivo'], ['linea', 'Línea'], ['fuente', 'Fuente'], ['sumidero', 'Sumidero'], ['correccion', 'Corrección']])}` : nada(e.fases.F7?.estado === 'omitida' ? `Omitida: ${e.fases.F7.motivo}` : 'Todavía no se ejecuta.');
  return html;
}

function barra(valor, minimo, color) {
  return `<span class="bar"><i style="width:${Math.min(100, valor)}%;background:${color}"></i>${minimo != null ? `<span class="min" style="left:${minimo}%"></span>` : ''}</span>${valor}%`;
}

function paneQa(e) {
  const est = e.contratos?.F3?.data?.coberturaEstimada;
  const f6 = e.contratos?.F6?.data;
  let html = '';
  if (f6?.pruebas) {
    const p = f6.pruebas;
    html += `<div style="margin-bottom:10px"><b>${p.total - p.fallidas} de ${p.total} pruebas pasan</b>${p.fallidas ? ` · <span style="color:#f87171">${p.fallidas} fallan</span>` : ''}${f6.verificadoPor ? ' <span class="sutil">(ejecutadas por el pipeline)</span>' : ''}</div>`;
  }
  if (f6?.cobertura != null) html += `<div style="margin-bottom:6px">Cobertura real ${barra(f6.cobertura, e.coberturaMinima, f6.cobertura >= e.coberturaMinima ? '#22c55e' : '#ef4444')} <span class="sutil">mínima ${e.coberturaMinima}%</span></div>`;
  if (est != null) html += `<div style="margin-bottom:10px">Estimada en el plan ${barra(est, e.coberturaMinima, '#64748b')}</div>`;
  html += matrizCriterios(e);
  if (f6?.coberturaPorClase?.length) {
    html += `<details><summary>Cobertura por clase (${f6.coberturaPorClase.length})</summary><table class="dt"><tr><th>Clase</th><th>Cobertura</th><th>Pruebas</th></tr>`;
    for (const c of f6.coberturaPorClase) html += `<tr><td><code>${esc(c.clase)}</code></td><td>${barra(Number(c.cobertura) || 0, e.coberturaMinima, Number(c.cobertura) >= e.coberturaMinima ? '#22c55e' : '#f59e0b')}</td><td>${esc(c.pruebas)}</td></tr>`;
    html += '</table></details>';
  }
  if (f6?.comando) html += `<div class="sutil" style="margin-top:8px">Comando: <code>${esc(f6.comando)}</code></div>`;
  if (!f6) html += nada('Las pruebas (F6) todavía no se ejecutan.');
  return html;
}

const hallazgosCr = (f8) => f8?.data?.hallazgos ?? f8?.data?.comentarios ?? [];
const sevCr = (s) => (/bloq|blocker|cr[ií]t|alt|high/i.test(s ?? '') ? 't-hi' : /mayor|major|med/i.test(s ?? '') ? 't-me' : 't-lo');

function hallazgoCr(h) {
  const tags = [h.severidad && tg(h.severidad, sevCr(h.severidad)), h.categoria && tg(h.categoria, 't-mod'), h.regla && `<code>${esc(h.regla)}</code>`].filter(Boolean).join(' ');
  return `<div class="cm"><div class="loc">${h.linea ? `línea ${esc(h.linea)}` : 'sin línea'} ${tags}</div>
    <div><b>Por qué:</b> ${esc(h.porque ?? h.texto ?? '')}</div>${h.comoCorregir ? `<div class="fix"><b>Cómo corregir:</b> ${esc(h.comoCorregir)}</div>` : ''}</div>`;
}

function porArchivo(lista) {
  const g = new Map();
  for (const h of lista) {
    const k = h.archivo || '(sin archivo)';
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(h);
  }
  return [...g].map(([archivo, hs]) => `<div class="cr-arch"><div class="cr-nom"><code>${esc(archivo)}</code> <span class="sutil">${hs.length}</span></div>${hs.sort((a, b) => (a.linea ?? 0) - (b.linea ?? 0)).map(hallazgoCr).join('')}</div>`).join('');
}

function paneCr(e) {
  const f8 = e.contratos?.F8;
  const f = e.fases.F8;
  let html = '';
  if (!f8) {
    html += nada(f?.estado === 'omitida' || f?.omitida ? `Code review omitido: ${f.motivo}` : f?.estado === 'en_curso' ? 'El revisor está revisando los cambios…' : 'El code review (F8) todavía no se ejecuta.');
  } else {
    const lista = hallazgosCr(f8);
    const corregir = lista.filter((x) => x.tipo === 'corregir');
    const sug = lista.filter((x) => x.tipo === 'sugerencia');
    const fp = lista.filter((x) => x.tipo === 'falso-positivo');
    const paso = f.estado === 'ok';
    html += paso
      ? `<div class="aviso ok">✅ <b>Pasó el code review.</b> ${esc(f8.summary)}</div>`
      : f.estado === 'en_curso'
        ? `<div class="aviso info">🔄 Reintento ${f.intentos}: el revisor está revisando las correcciones. Resultado anterior abajo.</div>`
        : `<div class="aviso mal">⛔ <b>No pasó el code review: ${corregir.length} hallazgo(s) para corregir.</b> ${esc(f8.summary)}${e.fases.F5?.estado === 'en_curso' ? ' F5 los está corrigiendo.' : ''}</div>`;
    html += `<div class="kpis"><div class="kpi"><b>${corregir.length}</b><span>para corregir (bloquean)</span></div><div class="kpi"><b>${sug.length}</b><span>sugerencias</span></div><div class="kpi"><b>${fp.length}</b><span>falsos positivos</span></div>${f.diff ? `<div class="kpi"><b>${f.diff.archivos}</b><span>archivos revisados</span></div>` : ''}</div>`;
    if (corregir.length) html += `<h5>🔴 Para corregir</h5>${porArchivo(corregir)}`;
    if (sug.length) html += `<details${corregir.length ? '' : ' open'}><summary>🟡 Sugerencias (${sug.length})</summary>${porArchivo(sug)}</details>`;
    if (fp.length) html += `<details><summary>⚪ Falsos positivos (${fp.length})</summary>${porArchivo(fp)}</details>`;
    if (f8.data?.criterios?.length) html += `<div class="sutil" style="margin-top:8px">Criterios usados: ${esc(f8.data.criterios.join(' · '))}</div>`;
  }
  return html;
}

// ---------- aceptación funcional (manual) y PR ----------

const RESP_ACEP = [['ok', '✔ Funciona'], ['no', '✗ No funciona'], ['despues', '⏭ Después']];
const TEXTO_ACEP = { ok: '✔ funciona', no: '✗ no funciona: para revisión y solución', despues: '⏭ se revisa después' };

function borradorAcep(e) {
  const b = vista.borrador;
  if (b.acep?.run !== e.runId) {
    const previa = e.aceptacion?.criterios ?? {};
    b.acep = { run: e.runId, nota: e.aceptacion?.nota ?? '', criterios: Object.fromEntries(Object.entries(previa).map(([id, c]) => [id, { estado: c.estado, nota: c.nota }])) };
  }
  return b.acep;
}

function paneAcep(d) {
  const e = d.estado;
  const lista = d.aceptar ?? [];
  const habilitada = ['lista_para_cierre', 'cerrada'].includes(e.estado);
  let html = '<div class="sutil" style="margin-bottom:8px">Antes del PR pruebas tú la funcionalidad. Por cada criterio dices si funciona, si no funciona (queda para revisión y solución) o si lo dejas para después. Queda como evidencia en la corrida y en la descripción del PR.</div>';
  if (!habilitada && !e.pr?.url) {
    html += `<div class="aviso info">🔒 Se habilita cuando pasan todas las fases pedidas.</div>`;
    if (lista.length && lista[0].id !== 'GLOBAL') html += `<h5>Criterios que vas a probar (${lista.length})</h5><ul>${lista.map((c) => `<li><b>${esc(c.id)}</b> ${esc(c.titulo)}</li>`).join('')}</ul>`;
    return html;
  }
  const a = e.aceptacion;
  const editando = vista.borrador.acepEditar === e.runId;
  if (a && (!editando || e.pr?.url)) {
    html += a.aceptada
      ? `<div class="aviso ok">✅ <b>Funcionalidad aceptada</b> por ${esc(a.por)} · ${esc(cuando(a.fecha))}${a.pendientes ? ` · ${a.pendientes} criterio(s) para después` : ''}</div>`
      : `<div class="aviso mal">⛔ <b>No aceptada:</b> hay criterios que no funcionan. El PR queda bloqueado hasta corregirlos (o marcarlos para después).</div>`;
    html += `<table class="dt"><tr><th>Criterio</th><th>Tu resultado</th><th>Pruebas automáticas</th><th>Nota</th></tr>${Object.entries(a.criterios).map(([id, c]) => `<tr><td><b>${esc(id === 'GLOBAL' ? 'Funcionalidad' : id)}</b>${c.titulo ? `<br><span class="sutil">${esc(c.titulo)}</span>` : ''}</td><td>${esc(TEXTO_ACEP[c.estado])}</td><td>${esc(ESTADO_CA[c.pruebas]?.[2] ?? '—')}</td><td>${esc(c.nota)}</td></tr>`).join('')}</table>`;
    if (a.nota) html += `<div class="texto" style="margin-top:6px">${esc(a.nota)}</div>`;
    if (!e.pr?.url) html += '<div style="margin-top:8px"><button class="btn sec" data-acep="editar">✎ Cambiar la aceptación</button></div>';
    return html + (a.aceptada ? formularioPr(e) : '');
  }
  const b = borradorAcep(e);
  html += '<div class="acep">';
  for (const c of lista) {
    const r = b.criterios[c.id] ?? {};
    const prueba = ESTADO_CA[c.pruebas];
    html += `<div class="acep-c ${esc(r.estado ?? '')}"><div class="acep-t"><b>${esc(c.id === 'GLOBAL' ? 'Funcionalidad' : c.id)}</b> ${esc(c.titulo)}${prueba ? ` ${tg(`${prueba[0]} pruebas: ${prueba[2]}`, prueba[1])}` : ''}${c.texto ? `<details><summary>ver criterio completo</summary><div class="texto">${esc(c.texto)}</div></details>` : ''}</div>
      <div class="acep-r">${RESP_ACEP.map(([v, t]) => `<label class="${r.estado === v ? 'on' : ''}"><input type="radio" name="acep-${esc(c.id)}" data-acep-estado="${esc(c.id)}" value="${v}"${r.estado === v ? ' checked' : ''}> ${t}</label>`).join('')}</div>
      ${r.estado && r.estado !== 'ok' ? `<textarea data-acep-nota="${esc(c.id)}" rows="2" placeholder="${r.estado === 'no' ? '¿Qué falla? ¿Cómo lo probaste?' : '¿Por qué se deja para después?'}">${esc(r.nota ?? '')}</textarea>` : ''}</div>`;
  }
  html += `</div><label class="sutil" style="display:block;margin-top:8px">Observaciones generales (opcional)<textarea data-acep-nota="__general" rows="2" style="width:100%">${esc(b.nota ?? '')}</textarea></label>`;
  html += `<div style="margin-top:10px"><button class="btn ok" data-acep="registrar">Registrar aceptación</button>${editando ? ' <button class="btn sec" data-acep="cancelar">Cancelar</button>' : ''}</div>`;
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

// ---------- pull request ----------

function cargarPr(e) {
  const runId = e.runId;
  const clave = `${runId}:${e.estado}:${e.fases.F8?.estado}:${e.aceptacion?.fecha ?? ''}`;
  if (vista.pr?.clave === clave) return;
  vista.pr = { runId, clave, cargando: true };
  api(`/api/corridas/${encodeURIComponent(runId)}/pr`)
    .then((datos) => {
      vista.pr = { runId, clave, datos };
      const b = vista.borrador;
      if (b.prRun !== runId) {
        Object.assign(b, { prRun: runId, prDestino: datos.porDefecto ?? '', prOrigen: datos.origen ?? '', prTitulo: datos.titulo ?? '' });
        b.prArchivos = datos.archivos.filter((a) => a.delRun).map((a) => a.ruta);
      } else if (!b.prDestino && datos.porDefecto) b.prDestino = datos.porDefecto;
    })
    .catch((err) => { vista.pr = { runId, clave, error: err.message }; })
    .finally(() => renderConservando());
}

function formularioPr(e) {
  const listo = ['lista_para_cierre', 'cerrada'].includes(e.estado) || e.pr;
  if (!listo) return '';
  if (e.pr?.url) {
    return `<h5>Pull request</h5><div class="aviso ok">🔀 <b>PR #${esc(e.pr.id)} ${e.pr.existente ? 'ya existía' : 'creado'}</b>: <code>${esc(e.pr.origen)}</code> → <code>${esc(e.pr.destino)}</code>${e.pr.commit ? ` · commit ${esc(e.pr.commit)}` : ''} · <a href="${esc(e.pr.url)}" target="_blank" rel="noopener">abrir en Azure DevOps</a></div>`;
  }
  cargarPr(e);
  const p = vista.pr;
  let html = '<h5>Pull request</h5>';
  if (!p?.datos) return html + (p?.error ? `<div class="aviso mal">${esc(p.error)}</div>` : nada('Cargando ramas de Azure DevOps…'));
  const d = p.datos;
  if (d.bloqueo) return `${html}<div class="aviso espera">🔒 Todavía no se puede crear el PR: ${esc(d.bloqueo)}.</div>`;
  if (d.error) return `${html}<div class="aviso mal">${esc(d.error)}</div><div class="sutil">Corrígelo y vuelve a abrir esta pestaña (<button class="btn sec" data-pr="recargar">↻ reintentar</button>).</div>`;
  const b = vista.borrador;
  const omitida = e.fases.F8?.omitida || e.fases.F8?.estado === 'omitida';
  html += omitida ? '<div class="aviso espera">⚠ El code review (F8) se omitió en esta corrida: el PR sale sin revisión automática.</div>' : '';
  html += `<div class="prf">
    <label>Rama destino<input id="pr-destino" data-borrador="prDestino" list="pr-ramas" value="${esc(b.prDestino ?? '')}" placeholder="develop, main, release/…"></label>
    <datalist id="pr-ramas">${d.ramas.map((r) => `<option value="${esc(r)}">`).join('')}</datalist>
    <label>Rama origen (se crea si no existe)<input id="pr-origen" data-borrador="prOrigen" value="${esc(b.prOrigen ?? '')}"></label>
    <label class="ancho">Título<input id="pr-titulo" data-borrador="prTitulo" value="${esc(b.prTitulo ?? '')}"></label>
  </div>`;
  html += `<div class="sutil">Repositorio ${esc(d.azure.org)}/${esc(d.azure.proyecto)}/${esc(d.azure.repo)} · rama actual <code>${esc(d.ramaActual)}</code>${d.item ? ` · se enlaza a ${esc(d.item.tipo)} ${esc(d.item.id)}` : ''}</div>`;
  if (d.archivos.length) {
    const sel = new Set(b.prArchivos ?? []);
    html += `<h5>Archivos del commit (${sel.size} de ${d.archivos.length})</h5><div class="pr-arch">${d.archivos.map((a) => `<label><input type="checkbox" data-pr-archivo="${esc(a.ruta)}"${sel.has(a.ruta) ? ' checked' : ''}> ${tg(a.estado, a.estado === 'nuevo' ? 't-new' : a.estado === 'borrado' ? 't-del' : 't-mod')} <code>${esc(a.ruta)}</code>${a.delRun ? '' : ' <span class="sutil">(no lo tocó la corrida)</span>'}</label>`).join('')}</div>`;
  } else html += nada('No hay cambios sin commit: se crea el PR con los commits que ya tiene la rama origen.');
  html += `<details><summary>Descripción del PR</summary><div class="texto">${esc(d.descripcion)}</div></details>`;
  html += `<div style="margin-top:10px"><button class="btn ok" data-pr="crear"${d.enCurso || p.creando ? ' disabled' : ''}>${d.enCurso || p.creando ? '⏳ Subiendo rama y creando PR…' : '🔀 Crear pull request'}</button></div>`;
  return html;
}

async function crearPrDesdeDashboard() {
  const runId = vista.detalle?.estado?.runId;
  const b = vista.borrador;
  if (!b.prDestino?.trim()) { alert('Escribe o elige la rama destino del PR.'); return $('#pr-destino')?.focus(); }
  const archivos = b.prArchivos ?? [];
  if (vista.pr?.datos?.archivos.length && !archivos.length) { alert('Elige al menos un archivo para el commit.'); return; }
  if (!confirm(`Se hará commit de ${archivos.length} archivo(s) en "${b.prOrigen}", push a origin y PR hacia "${b.prDestino}". ¿Continuar?`)) return;
  vista.pr.creando = true;
  renderConservando();
  try {
    await api(`/api/corridas/${encodeURIComponent(runId)}/pr`, {
      method: 'POST',
      headers: { 'x-pdd': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ destino: b.prDestino.trim(), origen: b.prOrigen.trim(), titulo: b.prTitulo.trim(), archivos }),
    });
    vista.pr = null;
  } catch (err) {
    alert(`No se pudo crear el PR: ${err.message}`);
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
    case 'prCreado': color = '#22c55e'; titulo = `🔀 PR #${ev.pr} ${ev.existente ? 'ya existía' : 'creado'}: ${ev.origen} → ${ev.destino}`; det = [ev.url, ...(ev.archivos ?? [])].filter(Boolean).join('\n'); break;
    case 'prFallido': color = '#ef4444'; titulo = '🔀 No se pudo crear el PR'; det = ev.motivo ?? ''; break;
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

function paneFin(d) {
  if (d.resumen) return `<div class="texto">${esc(d.resumen)}</div>`;
  const ultima = [...FASES].reverse().find(([id]) => d.respuestas[id]);
  return ultima ? `<div class="sutil" style="margin-bottom:6px">Todavía no hay resumen final (F9). Última respuesta: ${ultima[0]}.</div><div class="texto">${esc(d.respuestas[ultima[0]])}</div>` : nada('Todavía no hay respuestas.');
}

function paneFase(d, id) {
  const e = d.estado;
  if (id === 'F9') return paneFin(d);
  const f = e.fases[id];
  const c = e.contratos?.[id];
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
  if (d.respuestas[id]) html += `<details open><summary>Respuesta del agente</summary><div class="texto">${esc(d.respuestas[id])}</div></details>`;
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
    cr: () => conFases(d, ['F8'], paneCr(e)), acep: () => paneAcep(d), consumo: () => paneConsumo(d), fin: () => paneFin(d),
  };
  const tabs = tabsDe(e);
  if (!vista.tab || !tabs.some(([k]) => k === vista.tab)) vista.tab = tabPorDefecto(e);
  const sin = Object.values(d.conversacion?.porFase ?? {}).reduce((s, f) => s + f.sinResponder, 0);
  const etiqueta = (k, t, ids) => {
    if (k === 'conv' && d.conversacion?.items?.length) return `${t} (${d.conversacion.items.length})${sin ? ' ⏳' : ''}`;
    if (k === 'acep') return `${t}${e.pr?.url ? ' ✓' : e.aceptacion ? (e.aceptacion.aceptada ? ' ✓' : ' ✗') : ['lista_para_cierre', 'cerrada'].includes(e.estado) ? ' ●' : ''}`;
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

async function ordenar(boton) {
  const accion = boton.dataset.orden;
  const runId = vista.detalle?.estado?.runId;
  if (!runId || accion !== 'detener') return;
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
  const t = ev.target.closest('[data-tab],[data-orden],[data-pr],[data-acep],[data-borrar-sesion],#sonido,.tl li');
  if (!t) return;
  if (t.dataset.tab) { vista.tab = t.dataset.tab; render(); }
  else if (t.dataset.orden) await ordenar(t);
  else if (t.dataset.pr === 'crear') await crearPrDesdeDashboard();
  else if (t.dataset.pr === 'recargar') { vista.pr = null; render(); }
  else if (t.dataset.acep === 'registrar') await registrarAceptacionDesdeDashboard();
  else if (t.dataset.acep === 'editar') { vista.borrador.acepEditar = vista.detalle?.estado?.runId; vista.borrador.acep = null; render(); }
  else if (t.dataset.acep === 'cancelar') { vista.borrador.acepEditar = null; render(); }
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
