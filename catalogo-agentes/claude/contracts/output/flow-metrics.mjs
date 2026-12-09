// Métricas de flujo: cuántos turnos y cuánto tiempo activo le costó a una invocación llegar a su
// entrega. Las mide el hook en cada turno, así la cifra es la misma en PAP, en la terminal o en VS Code,
// aunque PAP solo se abra una vez por semana a importar la bandeja.
//
// Ninguna skill las declara y el agente nunca las escribe: el hook las agrega al resultado después de
// validarlo. Al importar, PAP las revisa con este mismo módulo: `checkReducedMetrics` de validate.mjs
// importa estas reglas y PAP carga ese validate.mjs del kit empaquetado (`loadContractKit`).
//
// Viajan como cualquier otra métrica, solo con id y valor: su clase de número y su origen se declaran
// una sola vez en FLOW_METRICS, como los de una skill en su output-contract.json.

const MS_PER_MINUTE = 60_000;

// Solo estos estados pueden ser una entrega. Si de verdad lo es (confirmada, deja algo y no repite
// una entrega anterior de la sesión) lo decide PAP al importar: el hook no conoce las entregas de turnos anteriores.
const DELIVERY_STATUSES = new Set(["completed", "partial"]);

export const FLOW_METRICS = {
  turnsToDelivery: { id: "flow.turnsToDelivery", kind: "count", source: "machine_report" },
  activeMinutesToDelivery: { id: "flow.activeMinutesToDelivery", kind: "minutes", source: "machine_report" },
};

const FLOW_METRIC_SPECS = new Map(Object.values(FLOW_METRICS).map((spec) => [spec.id, spec]));

// Escenario: el hook deja el resultado en un archivo de la bandeja y PAP lo importa después. Si alguien
// cambia ese archivo y escribe una cifra imposible, como 50.000 turnos, PAP rechaza el resultado y no la envía.
// Los límites son holgados: ningún encargo real llega a mil turnos ni a 30 días de tiempo activo.
const MAX_FLOW_TURNS = 1000;
const MAX_FLOW_ACTIVE_MINUTES = 30 * 24 * 60;

export function isFlowMetricId(id) {
  return FLOW_METRIC_SPECS.has(id);
}

/** Tiempo activo del turno, de su inicio a su cierre; 0 si el CLI no expuso el inicio. */
export function turnActiveMs(startedAt, endedAt) {
  const duration = Date.parse(endedAt) - Date.parse(startedAt ?? "");
  return Number.isFinite(duration) ? Math.max(0, duration) : 0;
}

/**
 * Lo que la invocación acumula con este turno: `previous` es lo que traía abierta (o nada si empieza).
 *
 * Escenario: el CLI entrega dos veces el mismo Stop después de guardar el estado. Ese turno ya está
 * sumado: no se cuenta otra vez.
 */
export function addTurn(previous, turnId, activeMs) {
  if (previous?.lastTurnId === turnId) {
    return { turns: previous.turns, activeMs: previous.activeMs, lastTurnId: turnId };
  }

  const turns = (previous?.turns ?? 0) + 1;
  const total = (previous?.activeMs ?? 0) + activeMs;
  return { turns, activeMs: total, lastTurnId: turnId };
}

/** El resultado con sus métricas de flujo si puede ser una entrega; los minutos solo si hubo tiempo activo. */
export function withFlowMetrics(result, tally) {
  if (!DELIVERY_STATUSES.has(result.status)) {
    return result;
  }

  const turns = { id: FLOW_METRICS.turnsToDelivery.id, value: tally.turns };
  const minutes = { id: FLOW_METRICS.activeMinutesToDelivery.id, value: tally.activeMs / MS_PER_MINUTE };
  const flow = tally.activeMs > 0 ? [turns, minutes] : [turns];
  return { ...result, metrics: [...result.metrics, ...flow] };
}

/**
 * Motivo por el que una métrica de flujo no cuadra, o null. Escenario: alguien edita un archivo de la
 * bandeja y manda 0 turnos, minutos negativos o una cifra absurda; PAP no debe confirmarlos.
 */
export function checkFlowMetric(metric) {
  const spec = FLOW_METRIC_SPECS.get(metric.id);
  const isCount = spec.kind === "count";
  const valid = isCount
    ? Number.isInteger(metric.value) && metric.value >= 1 && metric.value <= MAX_FLOW_TURNS
    : Number.isFinite(metric.value) && metric.value > 0 && metric.value <= MAX_FLOW_ACTIVE_MINUTES;
  return valid ? null : `${metric.id}: valor inválido ${JSON.stringify(metric.value)}`;
}

/** Escenario: un archivo de la bandeja trae métricas de flujo en un resultado que no puede ser entrega. */
export function flowMetricsAllowed(status) {
  return DELIVERY_STATUSES.has(status);
}
