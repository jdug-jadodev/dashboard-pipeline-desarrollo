// Reglas de aceptación del diseño de casos de prueba. No ejecuta nada: comprueba que cada requisito
// tenga un caso o una exclusión con motivo y cuenta los casos por nivel.
import {
  require,
  objectFields,
  nonempty,
  sequence,
  uniqueStrings,
  percentage,
  subset,
  equal,
  isObject,
  formatList,
} from "../../../contracts/output/helpers.mjs";

const DELIVERABLE = "test_runbook";
// Todo lo que la skill mide al entregar es su producto de trabajo; la calidad se ve después.
const FAMILY = "product";
// La skill puede escribir 66.7 o redondear a 67 para 2 de 3: medio punto cubre ambos sin aceptar
// un porcentaje que no salga de sus conteos.
const PERCENT_TOLERANCE = 0.5;
const PERCENT = `${FAMILY}.requirementsCoveredPercent`;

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

  // Escenario: sin requisitos los casos saldrían de supuestos; la skill pregunta en vez de inventarlos.
  if (checks.get("requirements_available").passed !== true) {
    require(value.data === null, "Sin requisitos disponibles, data debe ser null; registrar preguntas en pending");
    require(!artifacts.size, "Sin requisitos disponibles, artifacts debe estar vacío; no se entrega un plan basado en supuestos");
  }
  require(!Object.hasOwn(value, "verdict"), "verdict solo aplica con un reporte CTRF (test_results)");
  if (value.data === null) return;

  const metrics = designMetrics(value.data, policy);
  if (completed) {
    require(equal(new Set(value.data.deliverables ?? [DELIVERABLE]), new Set([DELIVERABLE])) && kinds.has(DELIVERABLE) && !kinds.has("test_plan"),
      "Falta un entregable solicitado o se incluyó uno de otra skill");
    require(metrics.requirementsTotal > 0 && !metrics.requirementsWithoutDecision.length, "Plan incompleto: requisitos sin caso ni exclusión justificada");
  }

  checkMetrics(value.data.metrics, metrics, policy);
}

/** Requisitos, casos y exclusiones: cuántos requisitos quedan cubiertos y cuántos casos hay por nivel. */
function designMetrics(data, policy) {
  objectFields(data, ["requirements", "cases", "exclusions"], ["deliverables", "metrics"], "data de plan");
  if (Object.hasOwn(data, "deliverables")) {
    const selected = uniqueStrings(data.deliverables, "deliverables");
    require(selected.size && subset(selected, new Set(["test_plan", DELIVERABLE])), "Entregables de plan no admitidos");
  }
  const requirements = uniqueStrings(data.requirements, "requirements");
  const covered = new Set(), caseIds = new Set(), excluded = new Set(), casesByLevel = {};
  sequence(data.cases, "cases");
  for (const c of data.cases) {
    objectFields(c, ["id", "requirements", "expectedResult"], ["level"], "caso de prueba");
    // El nivel es opcional y usa los de la política de evidencia (browser, api, unit), así el host
    // puede contar cuántos casos hay de cada tipo sin leer los archivos de caso.
    if (Object.hasOwn(c, "level")) {
      require(Object.hasOwn(policy.evidencePolicy.defaults, c.level), "Nivel de caso no admitido");
      casesByLevel[c.level] = (casesByLevel[c.level] ?? 0) + 1;
    }
    nonempty(c.id, "case.id");
    require(/^(?:TC|SEC|FRAUD|API|A11Y|PERF|UT)-[0-9]+$/.test(c.id), "ID de caso inválido: usar prefijo QA y dígitos");
    require(!caseIds.has(c.id), "Caso duplicado en los casos de prueba");
    caseIds.add(c.id);
    const refs = uniqueStrings(c.requirements, "case.requirements");
    require(refs.size && subset(refs, requirements), "Caso sin requisito o con requisito desconocido");
    nonempty(c.expectedResult, "case.expectedResult");
    refs.forEach((r) => covered.add(r));
  }
  sequence(data.exclusions, "exclusions");
  for (const e of data.exclusions) {
    objectFields(e, ["requirement", "reason"], [], "exclusión");
    const ref = e.requirement;
    require(typeof ref === "string" && requirements.has(ref) && !excluded.has(ref) && !covered.has(ref), "Exclusión duplicada, desconocida o ya cubierta");
    nonempty(e.reason, "exclusion.reason");
    excluded.add(ref);
  }
  return {
    requirementsTotal: requirements.size,
    requirementsCovered: covered.size,
    requirementsExcluded: excluded.size,
    casesDesigned: caseIds.size,
    casesByLevel,
    requirementsCoveredPercent: percentage(covered.size, requirements.size - excluded.size),
    requirementsWithoutDecision: [...requirements].filter((r) => !covered.has(r) && !excluded.has(r)).sort(),
  };
}

/**
 * La skill declara sus métricas en data.metrics; aquí solo se comprueba que cada número cuadre con
 * los requisitos, casos y exclusiones que entregó. Que el contenido sea cierto lo comprueban las evals.
 */
function checkMetrics(metrics, values, policy) {
  require(isObject(metrics), "Declara en data.metrics los requisitos, los casos diseñados y la cobertura de requisitos");

  const counts = {
    [`${FAMILY}.requirementsTotal`]: values.requirementsTotal,
    [`${FAMILY}.requirementsExcluded`]: values.requirementsExcluded,
    [`${FAMILY}.casesDesigned`]: values.casesDesigned,
  };
  const missing = Object.keys(counts).filter((id) => !Object.hasOwn(metrics, id));
  require(!missing.length, `Faltan en data.metrics ${missing.join(", ")}`);
  for (const [id, count] of Object.entries(counts))
    require(metrics[id] === count, `data.metrics.${id} (${metrics[id]}) no cuadra con los ${count} de data`);

  // Escenario: todos los requisitos quedaron excluidos. No hay sobre qué calcular el porcentaje:
  // se omite o va en null, como dicen las métricas QA.
  const percent = values.requirementsCoveredPercent;
  if (percent === null) require((metrics[PERCENT] ?? null) === null, `data.metrics.${PERCENT} se omite o va en null: no quedan requisitos sin excluir`);
  else
    require(typeof metrics[PERCENT] === "number" && Math.abs(metrics[PERCENT] - percent) <= PERCENT_TOLERANCE,
      `data.metrics.${PERCENT} (${metrics[PERCENT]}) no cuadra con ${values.requirementsCovered} cubiertos de ${values.requirementsTotal - values.requirementsExcluded} en alcance (${percent.toFixed(1)})`);

  // Escenario: el diseño no trae casos de API. Declarar 0 es cierto y omitirla también.
  for (const level of Object.keys(policy.evidencePolicy.defaults)) {
    const id = `${FAMILY}.casesDesigned.${level}`, count = values.casesByLevel[level] ?? 0;
    require(Object.hasOwn(metrics, id) ? metrics[id] === count : count === 0,
      `data.metrics.${id} (${metrics[id] ?? "sin declarar"}) no cuadra con los ${count} casos de nivel ${level} de data.cases`);
  }
}
