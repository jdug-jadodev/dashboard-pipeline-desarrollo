// Reglas de aceptación del plan de pruebas. El plan no ejecuta nada: cuenta los criterios de la fuente
// que quedan en alcance y los que se excluyen con motivo.
import {
  require,
  objectFields,
  nonempty,
  sequence,
  uniqueStrings,
  subset,
  equal,
  isObject,
  formatList,
} from "../../../contracts/output/helpers.mjs";

const DELIVERABLE = "test_plan";
// Todo lo que la skill mide al entregar es su producto de trabajo; la calidad se ve después.
const FAMILY = "product";

export function validateInvocation(value, artifacts, checks, { outputContract, policy, expectedTask = null, expectedDeliverables = null } = {}) {
  // El host puede encargar cualquier tarea QA; esta skill solo diseña.
  if (expectedTask !== null) {
    require(["design", "implement", "review", "diagnose", "execute", "report"].includes(expectedTask), "Tarea QA desconocida");
    if (value.data !== null) require(expectedTask === "design", "La tarea no coincide con el encargo del host");
  }
  if (expectedDeliverables !== null) {
    require(expectedDeliverables.length && expectedDeliverables.every((x) => x === DELIVERABLE), "Entregables desconocidos");
    if (value.data !== null)
      require(equal(new Set(value.data.deliverables ?? [DELIVERABLE]), new Set(expectedDeliverables)), "Los entregables no coinciden con el encargo del host");
  }
  require(policy?.policyId === "qa", "Identidad de política QA inconsistente");
  require(outputContract.contractVersion === policy.contractVersion, "Versión de contrato no compatible");

  const requiredChecks = new Set(outputContract.preconditions.map((c) => c.id));
  // Escenario: el modelo no sabe qué check le falta y adivina (agrega un campo "preconditions").
  const missingChecks = [...requiredChecks].filter((id) => !checks.has(id));
  require(!missingChecks.length, `Faltan precondiciones de la capacidad QA en checks: ${missingChecks.join(", ")}`);
  for (const a of artifacts.values()) {
    require(Object.hasOwn(policy.artifactKinds, a.kind), "Tipo de artefacto QA desconocido");
    const prefix = policy.artifactKinds[a.kind];
    require(!Object.hasOwn(a, "path") || prefix === null || a.path.startsWith(prefix), "Los documentos y evidencias QA deben estar en resources/qa/");
  }
  const kinds = new Set([...artifacts.values()].map((a) => a.kind));
  const completed = value.status === "completed";
  if (completed) {
    require([...requiredChecks].every((c) => checks.get(c).passed === true), "completed exige precondiciones satisfechas");
    for (const alternatives of outputContract.requiredArtifacts)
      require(alternatives.some((k) => kinds.has(k)), `Falta entregable requerido: ${formatList(alternatives)}`);
  }

  // Escenario: sin requisitos el plan saldría de supuestos; la skill pregunta en vez de inventarlo.
  if (checks.get("requirements_available").passed !== true) {
    require(value.data === null, "Sin requisitos disponibles, data debe ser null; registrar preguntas en pending");
    require(!artifacts.size, "Sin requisitos disponibles, artifacts debe estar vacío; no se entrega un plan basado en supuestos");
  }
  require(!Object.hasOwn(value, "verdict"), "verdict solo aplica con un reporte CTRF (test_results)");
  if (value.data === null) return;

  const counted = scopeMetrics(value.data);
  if (completed)
    require(equal(new Set(value.data.deliverables ?? [DELIVERABLE]), new Set([DELIVERABLE])) && kinds.has(DELIVERABLE) && !kinds.has("test_runbook"),
      "Falta un entregable solicitado o se incluyó uno de otra skill");

  // La skill declara sus métricas; aquí solo se comprueba que cuadren con los requisitos y exclusiones de data.
  const metrics = value.data.metrics;
  require(isObject(metrics), "Declara en data.metrics los requisitos en alcance y los excluidos");
  for (const [key, count] of Object.entries(counted)) {
    const id = `${FAMILY}.${key}`;
    require(Object.hasOwn(metrics, id), `Falta en data.metrics ${id}`);
    require(metrics[id] === count, `data.metrics.${id} (${metrics[id]}) no cuadra con los ${count} de data.requirements y data.exclusions`);
  }
}

/** Lo que el usuario cuenta como alcance del plan: los requisitos menos los que se excluyen con motivo. */
function scopeMetrics(data) {
  objectFields(data, ["requirements", "exclusions"], ["deliverables", "metrics"], "data de plan");
  if (Object.hasOwn(data, "deliverables")) {
    const selected = uniqueStrings(data.deliverables, "deliverables");
    require(selected.size && subset(selected, new Set([DELIVERABLE])), "Entregables de plan no admitidos");
  }
  const requirements = uniqueStrings(data.requirements, "requirements");
  const excluded = new Set();
  sequence(data.exclusions, "exclusions");
  for (const e of data.exclusions) {
    objectFields(e, ["requirement", "reason"], [], "exclusión");
    const ref = e.requirement;
    require(typeof ref === "string" && requirements.has(ref) && !excluded.has(ref), "Exclusión duplicada o desconocida");
    nonempty(e.reason, "exclusion.reason");
    excluded.add(ref);
  }
  return { requirementsInScope: requirements.size - excluded.size, requirementsExcluded: excluded.size };
}
