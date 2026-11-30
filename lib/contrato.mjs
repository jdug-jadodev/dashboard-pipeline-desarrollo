// Contrato de fase: mismo formato que el 0.1.0 de PAP (status, summary, checks, artifacts, pending, data)
// más `fase` y, en F4/F7, `veredicto`. El agente lo entrega al final de su respuesta en un bloque
// ```pipeline-de-desarrollo ... ```.

export const ETIQUETA = 'pipeline-de-desarrollo';
const STATUS = ['completed', 'partial', 'input_required', 'failed'];
const SEVERIDAD_BLOQUEA = /^(cr[ií]tica|critical|alta|high)$/i;

export function extraer(texto) {
  const t = String(texto ?? '');
  const bloques = [...t.matchAll(/```[ \t]*pipeline-de-desarrollo[ \t]*\r?\n([\s\S]*?)```/g)].map((m) => m[1]);
  if (!bloques.length) {
    for (const m of t.matchAll(/```[ \t]*json[ \t]*\r?\n([\s\S]*?)```/g)) {
      if (/"fase"\s*:\s*"F\d"/.test(m[1]) && /"status"\s*:/.test(m[1])) bloques.push(m[1]);
    }
  }
  if (!bloques.length) return { contrato: null, error: 'no encontré el bloque ```pipeline-de-desarrollo``` al final de la respuesta' };
  try {
    return { contrato: JSON.parse(bloques.at(-1)), error: null };
  } catch (e) {
    return { contrato: null, error: `el bloque ${ETIQUETA} no es JSON válido (${e.message})` };
  }
}

// F8 entrega data.hallazgos; data.comentarios se acepta por compatibilidad.
export const hallazgosRevision = (d) => d?.hallazgos ?? d?.comentarios;

// El motivo del fallo de F8 viaja a F5 en el reintento: tiene que decir dónde, qué y cómo corregir.
function motivoRevision(corregir) {
  const lineas = corregir.slice(0, 25).map((x) => {
    const donde = `${x.archivo ?? '?'}${x.linea ? `:${x.linea}` : ''}`;
    const regla = x.regla ? ` [${x.regla}]` : '';
    const arreglo = x.comoCorregir ? ` → ${x.comoCorregir}` : '';
    return `  - ${donde}${regla} ${x.porque ?? x.texto ?? ''}${arreglo}`;
  });
  const resto = corregir.length > 25 ? [`  - … y ${corregir.length - 25} más (ver F8.json)`] : [];
  return [`${corregir.length} hallazgo(s) para corregir:`, ...lineas, ...resto].join('\n');
}

const esArr = (x) => Array.isArray(x);
const esNum = (x) => typeof x === 'number' && Number.isFinite(x);

export function validar(faseId, c, { verificaPipeline = false } = {}) {
  const f = [];
  if (!c || typeof c !== 'object' || Array.isArray(c)) return ['el contrato debe ser un objeto JSON'];
  if (!STATUS.includes(c.status)) f.push(`status debe ser uno de ${STATUS.join(', ')}`);
  if (typeof c.summary !== 'string' || !c.summary.trim()) f.push('summary es obligatorio (texto corto)');
  if (c.checks !== undefined && (!esArr(c.checks) || c.checks.some((k) => typeof k?.id !== 'string' || typeof k?.passed !== 'boolean'))) {
    f.push('checks debe ser una lista de {"id": "...", "passed": true|false, "evidence": "..."}');
  }
  const d = c.data && typeof c.data === 'object' ? c.data : null;
  if (!d) return [...f, 'data es obligatorio (objeto)'];
  if (c.status === 'failed' || c.status === 'input_required') return f;
  switch (faseId) {
    case 'F1':
      if (!esNum(d.ambiguedad) || d.ambiguedad < 0 || d.ambiguedad > 1) f.push('data.ambiguedad debe ser un número entre 0 y 1');
      break;
    case 'F2':
      if (!esArr(d.decisiones) || !d.decisiones.length) f.push('data.decisiones debe listar al menos una decisión');
      break;
    case 'F3':
      if (!esArr(d.cambios) || !d.cambios.length) f.push('data.cambios debe listar al menos un cambio');
      else if (d.cambios.some((x) => !x?.archivo || !x?.accion || !x?.porque)) f.push('cada cambio necesita archivo, accion y porque');
      if (!esArr(d.flujo)) f.push('data.flujo debe ser la lista ordenada de clases del flujo');
      if (!esNum(d.coberturaEstimada)) f.push('data.coberturaEstimada debe ser un número (0-100)');
      break;
    case 'F4':
    case 'F7':
      if (!/^(GO|NO-GO)$/.test(c.veredicto ?? '')) f.push('veredicto debe ser "GO" o "NO-GO"');
      if (!esArr(faseId === 'F4' ? d.riesgos : d.hallazgos)) f.push(`data.${faseId === 'F4' ? 'riesgos' : 'hallazgos'} debe ser una lista (puede estar vacía)`);
      break;
    case 'F5':
      if (!esArr(d.archivos)) f.push('data.archivos debe listar los archivos tocados');
      if (!verificaPipeline && typeof d.compila !== 'boolean') f.push('data.compila debe ser true o false');
      break;
    case 'F6':
      if (verificaPipeline) break;
      if (!esNum(d.pruebas?.total) || !esNum(d.pruebas?.fallidas)) f.push('data.pruebas debe ser {"total": n, "fallidas": n}');
      if (!esNum(d.cobertura)) f.push('data.cobertura debe ser el % de líneas cubiertas (según la herramienta de cobertura del proyecto)');
      break;
    case 'F8': {
      const lista = hallazgosRevision(d);
      if (!esArr(lista)) f.push('data.hallazgos debe ser una lista (puede estar vacía)');
      else if (lista.some((x) => !/^(corregir|sugerencia|falso-positivo)$/.test(x?.tipo ?? ''))) {
        f.push('cada hallazgo necesita tipo: corregir | sugerencia | falso-positivo');
      } else if (lista.some((x) => x.tipo === 'corregir' && (!x.archivo || !(x.porque ?? x.texto)))) {
        f.push('cada hallazgo "corregir" necesita archivo, linea, porque y comoCorregir');
      }
      break;
    }
    default:
  }
  return f;
}

// Decide el punto de control de la fase. resultado: ok | fallo | requiere_input | por_verificar
export function evaluar(faseId, c, general, { verificaPipeline = false } = {}) {
  if (!c) return { resultado: 'fallo', motivo: 'el agente no entregó el contrato de la fase' };
  if (c.status === 'failed') return { resultado: 'fallo', motivo: `el agente reportó failed: ${c.summary ?? ''}`.trim() };
  if (c.status === 'input_required') return { resultado: 'requiere_input', motivo: c.summary || 'el agente necesita información' };
  if (verificaPipeline && ['F5', 'F6'].includes(faseId)) {
    return { resultado: 'por_verificar', motivo: `el pipeline ${faseId === 'F5' ? 'compila' : 'ejecuta las pruebas'} (el agente no tiene terminal)` };
  }
  if (c.generadoPor === 'pipeline-de-desarrollo') {
    return ['F1', 'F2', 'F5'].includes(faseId)
      ? { resultado: 'ok', motivo: 'sin contrato: se armó con la respuesta del agente' }
      : { resultado: 'fallo', motivo: 'el agente no entregó el contrato y esta fase lo necesita para decidir' };
  }
  const d = c.data ?? {};
  const malos = (lista, campo = 'severidad') => (lista ?? []).filter((x) => SEVERIDAD_BLOQUEA.test(x?.[campo] ?? ''));
  switch (faseId) {
    case 'F1':
      if (d.ambiguedad > general.umbralAmbiguedad) {
        return { resultado: 'requiere_input', motivo: `ambigüedad ${d.ambiguedad} > umbral ${general.umbralAmbiguedad}: hay que responder las preguntas` };
      }
      break;
    case 'F4': {
      const sinArreglo = malos(d.riesgos).filter((x) => !x.correccion);
      if (c.veredicto === 'NO-GO') return { resultado: 'fallo', motivo: `NO-GO: ${c.summary}` };
      if (sinArreglo.length) return { resultado: 'fallo', motivo: `${sinArreglo.length} riesgo(s) crítico(s)/alto(s) sin corrección` };
      break;
    }
    case 'F5':
      if (d.compila === false) return { resultado: 'fallo', motivo: 'no compila' };
      break;
    case 'F6':
      if (d.pruebas.fallidas > 0) return { resultado: 'fallo', motivo: `${d.pruebas.fallidas} de ${d.pruebas.total} pruebas fallan` };
      if (d.cobertura < general.coberturaMinima) return { resultado: 'fallo', motivo: `cobertura ${d.cobertura}% < mínima ${general.coberturaMinima}%` };
      break;
    case 'F7': {
      const graves = malos(d.hallazgos);
      if (c.veredicto === 'NO-GO' || graves.length) return { resultado: 'fallo', motivo: `NO-GO: ${graves.length} hallazgo(s) crítico(s)/alto(s)` };
      break;
    }
    case 'F8': {
      const corregir = (hallazgosRevision(d) ?? []).filter((x) => x.tipo === 'corregir');
      if (corregir.length) return { resultado: 'fallo', motivo: motivoRevision(corregir) };
      break;
    }
    default:
  }
  const checksFallidos = (c.checks ?? []).filter((k) => k.passed === false).map((k) => k.id);
  return { resultado: 'ok', motivo: checksFallidos.length ? `checks en rojo: ${checksFallidos.join(', ')}` : '' };
}

// Contrato mínimo cuando el agente no lo entrega tras los reintentos.
export function minimo(faseId, respuesta) {
  return {
    fase: faseId,
    status: 'partial',
    summary: String(respuesta ?? '').replace(/\s+/g, ' ').trim().slice(0, 400) || '(sin respuesta)',
    checks: [],
    data: {},
    generadoPor: 'pipeline-de-desarrollo',
  };
}
