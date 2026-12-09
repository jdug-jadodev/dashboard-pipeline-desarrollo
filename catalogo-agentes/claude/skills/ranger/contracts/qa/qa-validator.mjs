// Reglas de aceptación de Ranger, el coordinador QA. Evalúan los datos y reportes declarados; no
// ejecutan pruebas. Cada especialista (qa-ranger-*) tiene su propio validador en su carpeta contracts/;
// de aquí solo comparten los scripts de Ranger la lectura del output-contract.json y la corrida.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readCtrf, executionFromCtrf } from "./read-test-results.mjs";
import { readCoverage } from "./read-coverage.mjs";
import { readOutputContract } from "../../../../contracts/output/validate.mjs";
import {
  require,
  readJSON,
  readEvidenceJSON,
  objectFields,
  nonempty,
  integer,
  isInteger,
  sequence,
  uniqueStrings,
  percentage,
  subset,
  equal,
  isObject,
  resolveReal,
  formatList,
} from "../../../../contracts/output/helpers.mjs";
export const SKILLS = fileURLToPath(new URL("../../../", import.meta.url));
// Todo lo que Ranger mide al entregar es su producto de trabajo; la calidad se ve después (CI, ADO).
const FAMILY = "product";
// La skill puede escribir 66.7 o redondear a 67 para 2 de 3: medio punto cubre ambos sin aceptar
// un porcentaje que no salga de sus conteos.
const PERCENT_TOLERANCE = 0.5;
const DESIGN_BASIS = "los requisitos, casos y exclusiones de data.design";
// Id de cada estado de la corrida. Un id es `<total>.<parte>`: aprobados, fallidos y bloqueados son
// partes de lo ejecutado; lo que no corrió es parte de lo previsto.
const CASE_STATE_METRICS = { passed: "casesExecuted.passed", failed: "casesExecuted.failed", blocked: "casesExecuted.blocked", "not-run": "casesPlanned.notRun" };
const RUN_BASIS = "el CTRF del runner y el archivo de casos";
// Id de cada porcentaje del reporte de cobertura; un porcentaje termina en Percent.
const COVERAGE_METRICS = { lines: "unitLineCoveragePercent", branches: "unitBranchCoveragePercent", functions: "unitFunctionCoveragePercent", statements: "unitStatementCoveragePercent" };
const COVERAGE_BASIS = "el reporte de cobertura del runner (coverage_report)";
const TARGET_BASIS = "la meta de la política QA o targetOverride";
const KIT_ROOT = path.dirname(SKILLS);
// Las skills QA que recorren los scripts de Ranger (evals, humo, reporte); cada una se valida con su output-contract.json.
export const CAPABILITIES = [
  "ranger",
  "qa-ranger-plan-pruebas",
  "qa-ranger-casos-prueba",
  "qa-ranger-playwright",
  "qa-ranger-karate",
  "qa-ranger-unitarias",
  "qa-ranger-selenium",
  "qa-ranger-jmeter",
];
export function validateInvocation(
  value,
  artifacts,
  checks,
  {
    projectRoot = null,
    outputContract = null,
    policy = null,
    expectedEvidencePolicy = null,
    expectedTask = null,
    expectedDeliverables = null,
    expectedScope = null,
    delegatedKinds = null,
  } = {},
) {
  const capability = value.capabilityId;
  require(capability === "ranger", `Este validador es de Ranger, no de ${capability}`);
  if (expectedTask !== null)
    require([
      "design",
      "implement",
      "review",
      "diagnose",
      "execute",
      "report",
    ].includes(expectedTask), "Tarea QA desconocida");
  require(expectedDeliverables === null, "expected_deliverables solo aplica al plan o runbook");
  if (value.data !== null && expectedTask !== null)
    require(value.data.task === expectedTask, "La tarea no coincide con el encargo del host");
  if (expectedScope !== null) sequence(expectedScope, "alcance esperado");
  if (outputContract === null || policy === null) [outputContract, policy] = loadContract(capability);
  else checkContract(outputContract, policy);
  return validate(value, artifacts, checks, outputContract, policy, expectedEvidencePolicy, projectRoot, expectedScope, delegatedKinds);
}
// El output-contract.json y la política ya pasaron el esquema cerrado; aquí se comprueba que sean de QA y coherentes.
function checkContract(outputContract, base) {
  require(base.policyId === "qa", "Identidad de política QA inconsistente");
  require(outputContract.contractVersion === base.contractVersion, "Versión de contrato no compatible");
  require(Array.isArray(outputContract.preconditions) && Array.isArray(outputContract.requiredArtifacts), "El output-contract.json QA debe declarar preconditions y requiredArtifacts");
  uniqueStrings(outputContract.preconditions.map((c) => c.id), "preconditions del contrato");
  for (const group of outputContract.requiredArtifacts)
    require(group.every((k) => Object.hasOwn(base.artifactKinds, k)), "Artefactos del contrato no admitidos");
}
/** output-contract.json y política QA de una skill, leídas igual que en validate.mjs. Para reportes y pruebas. */
export function loadContract(capability, kitRoot = KIT_ROOT) {
  require(CAPABILITIES.includes(capability), `Skill QA no registrada: ${capability}`);
  const outputContract = readOutputContract(capability, { kitRoot });
  require(outputContract !== null && outputContract.policy, `La skill QA ${capability} no tiene output-contract.json con policy`);
  const base = readJSON(resolveReal(path.resolve(kitRoot, "skills", capability, "contracts", outputContract.policy)));
  checkContract(outputContract, base);
  return [outputContract, base];
}
/** Política QA compartida, sin pasar por un output-contract.json (CTRF suelto en el generador del reporte). */
export const readQaPolicy = () => readJSON(new URL("./qa-policy.json", import.meta.url));
/**
 * Alcance acordado: lo lee del archivo de casos (artefacto test_cases con ruta .json), nunca del bloque.
 * El archivo es una lista `[{id, project, priority}]`; sin ese archivo el alcance es desconocido (null).
 */
export function expectedFromCasesFile(artifacts, projectRoot, base) {
  const files = [...artifacts.values()].filter((a) => a.kind === "test_cases" && typeof a.path === "string" && a.path.endsWith(".json"));
  require(files.length <= 1, "Declara un solo archivo de casos .json (test_cases) por resultado");
  if (!files.length) return null;
  const list = readEvidenceJSON(path.resolve(projectRoot, files[0].path));
  scopeKeys(list, base, `archivo de casos ${files[0].path}`);
  return list;
}
function sourceArtifact(id, artifacts, kinds = null) {
  require(typeof id === "string" &&
    artifacts.has(id), "Referencia a evidencia no declarada");
  require(kinds === null ||
    kinds.includes(artifacts.get(id).kind), "Tipo de evidencia incorrecto");
}
function planMetrics(data, base) {
  objectFields(
    data,
    ["requirements", "cases", "exclusions"],
    ["deliverables"],
    "data de plan",
  );
  if (Object.hasOwn(data, "deliverables")) {
    const selected = uniqueStrings(data.deliverables, "deliverables");
    require(selected.size &&
      subset(
        selected,
        new Set(["test_plan", "test_runbook"]),
      ), "Entregables de plan no admitidos");
  }
  const requirements = uniqueStrings(data.requirements, "requirements");
  const covered = new Set(),
    caseIds = new Set(),
    excluded = new Set(),
    casesByLevel = {};
  sequence(data.cases, "cases");
  for (const c of data.cases) {
    objectFields(
      c,
      ["id", "requirements", "expectedResult"],
      ["level"],
      "caso de prueba",
    );
    // El nivel es opcional y usa los mismos de la política de evidencia (browser, api, unit),
    // así el host puede contar cuántos casos hay de cada tipo sin leer los archivos de caso.
    if (Object.hasOwn(c, "level")) {
      require(Object.hasOwn(base.evidencePolicy.defaults, c.level), "Nivel de caso no admitido");
      casesByLevel[c.level] = (casesByLevel[c.level] ?? 0) + 1;
    }
    nonempty(c.id, "case.id");
    require(/^(?:TC|SEC|FRAUD|API|A11Y|PERF|UT)-[0-9]+$/.test(c.id), "ID de caso inválido: usar prefijo QA y dígitos");
    require(!caseIds.has(c.id), "Caso duplicado en los casos de prueba");
    caseIds.add(c.id);
    const refs = uniqueStrings(c.requirements, "case.requirements");
    require(refs.size &&
      subset(
        refs,
        requirements,
      ), "Caso sin requisito o con requisito desconocido");
    nonempty(c.expectedResult, "case.expectedResult");
    refs.forEach((r) => covered.add(r));
  }
  sequence(data.exclusions, "exclusions");
  for (const e of data.exclusions) {
    objectFields(e, ["requirement", "reason"], [], "exclusión");
    const ref = e.requirement;
    require(typeof ref === "string" &&
      requirements.has(ref) &&
      !excluded.has(ref) &&
      !covered.has(ref), "Exclusión duplicada, desconocida o ya cubierta");
    nonempty(e.reason, "exclusion.reason");
    excluded.add(ref);
  }
  return {
    requirementsTotal: requirements.size,
    requirementsCovered: covered.size,
    requirementsExcluded: excluded.size,
    casesDesigned: caseIds.size,
    ...(Object.keys(casesByLevel).length ? { casesByLevel } : {}),
    requirementsCoveredPercent: percentage(covered.size, requirements.size - excluded.size),
    requirementsWithoutDecision: [...requirements]
      .filter((r) => !covered.has(r) && !excluded.has(r))
      .sort(),
  };
}
/**
 * Mide la cobertura unitaria leyendo el reporte nativo declarado como coverage_report.
 * @param {{scope: string, include?: string[], exclude?: string[]} | null} coverage - Alcance medido.
 */
function coverageMetrics(coverage, override, artifacts, base, projectRoot = null) {
  const policy = base.unitCoverage;
  let target = policy.defaultTarget;
  if (override !== null) {
    objectFields(override, ["value", "reason"], [], "targetOverride");
    target = override.value;
    require(typeof target === "number" &&
      Number.isFinite(target) &&
      target >= 0 &&
      target <= 100, "Meta unitaria fuera de rango");
    nonempty(override.reason, "targetOverride.reason");
  }
  if (coverage === null)
    return {
      unitCoverage: null,
      unitCoverageTarget: target,
      unitCoverageTargetMet: null,
    };
  objectFields(coverage, ["scope"], ["include", "exclude"], "coverage");
  nonempty(coverage.scope, "coverage.scope");
  const filters = {};
  for (const key of ["include", "exclude"])
    if (Object.hasOwn(coverage, key)) filters[key] = [...uniqueStrings(coverage[key], `coverage.${key}`)];
  const reports = [...artifacts.values()].filter((a) => a.kind === "coverage_report");
  require(reports.length === 1 && typeof reports[0].path === "string" && projectRoot !== null,
    "La cobertura requiere un solo artefacto coverage_report con el archivo nativo del runner");
  const totals = readCoverage(reports[0].path, projectRoot, filters);
  return coverageFromTotals(totals, target, policy);
}
export function coverageFromTotals(totals, target, policy) {
  const percentages = {},
    measured = [];
  for (const metric of policy.metrics) {
    const counts = totals[metric];
    if (!counts) {
      percentages[metric] = null;
      continue;
    }
    require(counts.covered <= counts.total, "Cobertura mayor al denominador");
    percentages[metric] = percentage(counts.covered, counts.total);
    measured.push(
      counts.total ? (100 * counts.covered) / counts.total >= target : null,
    );
  }
  return {
    unitCoverage: percentages,
    unitCoverageTarget: target,
    unitCoverageTargetMet: !measured.length
      ? null
      : measured.includes(false)
        ? false
        : measured.includes(null)
          ? null
          : true,
  };
}
const SPEC_LINE = /^- Ruta del spec automatizado:[ \t]*(.*)$/m;
/**
 * Escenario: el agente automatiza los casos pero deja en cada test-case.md "Ruta del spec
 * automatizado: pendiente"; sin esa ruta el caso no se puede ejecutar desde PAP (Casos de prueba).
 * Al cerrar una automatización, todo caso que ya tiene su spec debe apuntar a la ruta real y existente.
 */
export function checkSpecPaths(artifacts, projectRoot) {
  if (projectRoot === null) return;
  const files = new Set();
  for (const a of artifacts.values()) {
    const m = typeof a.path === "string" && /^(resources\/qa\/.+?)\/[^/]+\/test-case\.md$/.exec(a.path);
    if (!m) continue;
    files.add(a.path);
    const feature = path.resolve(projectRoot, m[1]);
    if (fs.existsSync(feature))
      for (const d of fs.readdirSync(feature, { withFileTypes: true }))
        if (d.isDirectory() && fs.existsSync(path.join(feature, d.name, "test-case.md")))
          files.add(`${m[1]}/${d.name}/test-case.md`);
  }
  const code = [...artifacts.values()].filter((a) => a.kind === "test_code" && typeof a.path === "string")
    .map((a) => { try { return fs.readFileSync(path.resolve(projectRoot, a.path), "utf8"); } catch { return ""; } });
  const problems = [];
  for (const file of [...files].sort()) {
    const text = fs.readFileSync(path.resolve(projectRoot, file), "utf8");
    const value = SPEC_LINE.exec(text)?.[1].trim();
    if (value === undefined) continue;
    const caseId = file.split("/").at(-2);
    if (/^pendiente/i.test(value)) {
      if (code.some((c) => c.includes(caseId)))
        problems.push(`${file}: dice "pendiente" pero el caso ${caseId} ya está automatizado`);
      continue;
    }
    const spec = value.replace(/`/g, "").split(/\s/)[0];
    if (!spec || spec.includes("..") || path.isAbsolute(spec) || !fs.existsSync(path.resolve(projectRoot, spec)))
      problems.push(`${file}: la ruta del spec no existe (${value})`);
  }
  require(!problems.length,
    `Reemplaza en cada test-case.md la línea "Ruta del spec automatizado" por la ruta real del spec escrito (sin tocar los demás campos). Pendientes: ${problems.join("; ")}`);
}
export function evidencePolicy(value, base) {
  objectFields(value, ["level", "required", "override"], [], "evidencePolicy");
  require(Object.hasOwn(
    base.evidencePolicy.defaults,
    value.level,
  ), "Nivel de evidencia no admitido");
  const required = uniqueStrings(value.required, "evidencePolicy.required");
  require(required.size &&
    subset(
      required,
      new Set(base.evidencePolicy.kinds),
    ), "Tipos de evidencia no admitidos");
  const defaults = new Set(base.evidencePolicy.defaults[value.level]);
  if (value.override !== null) {
    objectFields(value.override, ["reason"], [], "evidencePolicy.override");
    nonempty(value.override.reason, "evidencePolicy.override.reason");
  }
  require(subset(defaults, required) ||
    value.override !==
      null, "Reducir evidencia requiere una excepción explícita del encargo");
  return required;
}
export function executionMetrics(data, artifacts, base) {
  objectFields(
    data,
    [
      "expected",
      "cases",
      "runErrors",
      "exitCriteria",
      "sourceArtifact",
      "evidencePolicy",
    ],
    [],
    "data de ejecución",
  );
  const requiredEvidence = evidencePolicy(data.evidencePolicy, base);
  sourceArtifact(data.sourceArtifact, artifacts, ["raw_results", "test_results"]);
  const expected = new Map(),
    actual = new Map(),
    knownScope = data.expected !== null;
  const key = (c) => JSON.stringify([c.id, c.project]);
  if (knownScope) {
    sequence(data.expected, "expected");
    for (const c of data.expected) {
      objectFields(c, ["id", "project", "priority"], [], "caso previsto");
      nonempty(c.id, "expected.id");
      require(typeof c.project === "string", "expected.project inválido");
      require(base.priorities.includes(c.priority), "Prioridad no admitida");
      require(!expected.has(key(c)), "Caso/proyecto previsto duplicado");
      expected.set(key(c), c);
    }
  }
  sequence(data.cases, "cases");
  for (const c of data.cases) {
    objectFields(
      c,
      ["id", "project", "priority", "status", "retries", "evidence"],
      [],
      "caso ejecutado",
    );
    nonempty(c.id, "case.id");
    require(typeof c.project === "string", "case.project inválido");
    require(base.priorities.includes(c.priority), "Prioridad no admitida");
    require(Object.hasOwn(
      base.caseStates,
      c.status,
    ), "Estado de caso no admitido");
    integer(c.retries, "case.retries", c, "retries");
    uniqueStrings(c.evidence, "case.evidence");
    c.evidence.forEach((id) =>
      sourceArtifact(id, artifacts, base.evidencePolicy.kinds),
    );
    require(!actual.has(key(c)), "Caso/proyecto ejecutado duplicado");
    actual.set(key(c), c);
  }
  uniqueStrings(data.runErrors, "runErrors");
  sequence(data.exitCriteria, "exitCriteria");
  const criterionIds = new Set();
  for (const c of data.exitCriteria) {
    objectFields(c, ["id", "status", "evidence"], [], "criterio de salida");
    nonempty(c.id, "criterion.id");
    require(!criterionIds.has(c.id), "Criterio de salida duplicado");
    criterionIds.add(c.id);
    require(["met", "failed", "unknown"].includes(
      c.status,
    ), "Estado de criterio inválido");
    nonempty(c.evidence, "criterion.evidence");
  }
  const counts = { passed: 0, failed: 0, blocked: 0, "not-run": 0 };
  let criticalUnpassed = false,
    missingEvidence = 0,
    retried = 0;
  const evidenceGaps = [];
  const keys = [...new Set([...expected.keys(), ...actual.keys()])].sort(
    (a, b) => {
      const x = JSON.parse(a),
        y = JSON.parse(b);
      return compare(x[0], y[0]) || compare(x[1], y[1]);
    },
  );
  for (const k of keys) {
    const c = actual.get(k),
      state = c ? base.caseStates[c.status] : "not-run";
    counts[state]++;
    const critical = [c, expected.get(k)].some(
      (v) => v && v.priority === base.assessmentPolicy.blockingPriority,
    );
    criticalUnpassed ||= critical && state !== "passed";
    if (c && ["passed", "failed"].includes(state)) {
      const captured = new Set(
        c.evidence.map((ref) => artifacts.get(ref).kind),
      );
      const missing = [...requiredEvidence]
        .filter((kind) => !captured.has(kind))
        .sort();
      if (missing.length) {
        missingEvidence++;
        evidenceGaps.push({ id: c.id, project: c.project, missing });
      }
    }
    retried += c && c.retries ? 1 : 0;
  }
  const executed = counts.passed + counts.failed,
    plannedExecuted = [...expected.keys()].filter(
      (k) =>
        actual.has(k) &&
        ["passed", "failed"].includes(base.caseStates[actual.get(k).status]),
    ).length;
  const policy = base.assessmentPolicy;
  let verdict;
  if (data.runErrors.length) verdict = policy.runErrors;
  else if (criticalUnpassed) verdict = policy.unpassedCritical;
  else if (!executed || !counts.passed) verdict = policy.emptyRun;
  else if (data.exitCriteria.some((c) => c.status === "failed"))
    verdict = policy.unmetExitCriteria;
  else if (
    !knownScope ||
    !expected.size ||
    !equal(new Set(actual.keys()), new Set(expected.keys())) ||
    counts.failed ||
    counts.blocked ||
    counts["not-run"] ||
    retried ||
    missingEvidence ||
    !data.exitCriteria.length ||
    data.exitCriteria.some((c) => c.status !== "met")
  )
    verdict = policy.incompleteOrUnknown;
  else verdict = policy.allSatisfied;
  return {
    casesPlanned: knownScope ? expected.size : null,
    casesExecuted: executed,
    plannedExecutedCases: knownScope ? plannedExecuted : null,
    casesExecutedPercent: knownScope
      ? percentage(plannedExecuted, expected.size)
      : null,
    casesPassedPercent: percentage(counts.passed, executed),
    counts,
    retriedCases: retried,
    casesMissingEvidence: missingEvidence,
    recommendation: verdict,
    evidenceGaps,
  };
}
export function compare(a, b) {
  const x = [...a],
    y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const delta = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (delta) return delta;
  }
  return x.length - y.length;
}
function scopeKeys(list, base, label = "alcance esperado") {
  sequence(list, label);
  const keys = new Set();
  for (const c of list) {
    objectFields(c, ["id", "project", "priority"], [], `caso previsto (${label})`);
    nonempty(c.id, "expected.id");
    require(typeof c.project === "string", "expected.project inválido");
    require(base.priorities.includes(c.priority), "Prioridad no admitida");
    const key = JSON.stringify([c.id, c.project]);
    require(!keys.has(key), "Caso/proyecto previsto duplicado");
    keys.add(key);
  }
  return new Set(list.map((c) => JSON.stringify([c.id, c.project, c.priority])));
}
const DATA_FIELDS = ["task", "design", "coverage", "targetOverride", "coverageTargetRequired", "exitCriteria", "evidencePolicy", "metrics"];
// Lista exacta de campos de data: el agente suele inventar cases, deliverables o reportFormat.
function dataFields(data) {
  const extra = Object.keys(data).filter((k) => !DATA_FIELDS.includes(k)).sort();
  require(!extra.length,
    "data QA: campos no admitidos " + formatList(extra) + ". Solo se admiten: " + DATA_FIELDS.join(", ") + ". Los casos y reportes van en archivos declarados como artefactos (test_cases, test_results), no en data");
  require(Object.hasOwn(data, "task"), "data QA: falta task (design, implement, review, diagnose, execute o report) porque declaras artefactos");
}
// Toda corrida QA llega como CTRF del runner (artefacto test_results); el agente no la transcribe.
export function validate(
  result,
  artifacts,
  checks,
  contract,
  base,
  expectedEvidencePolicy = null,
  projectRoot = null,
  expectedScope = null,
  delegatedKinds = null,
) {
  if (expectedScope !== null) scopeKeys(expectedScope, base);
  // Escenario: revisión, diagnóstico o propuesta de diseño entregados en el chat, sin artefactos ni ejecución. Las
  // precondiciones (entorno, runner) solo condicionan trabajo que ejecuta o entrega archivos.
  const chatOnly = !artifacts.size &&
    (!isObject(result.data) || !Object.hasOwn(result.data, "task") || ["review", "diagnose", "design"].includes(result.data.task));
  const requiredChecks = new Set(chatOnly ? [] : contract.preconditions.map((c) => c.id));
  // Escenario: el modelo no sabe qué check le falta y adivina (agrega un campo "preconditions").
  const missingChecks = [...requiredChecks].filter((id) => !checks.has(id));
  require(!missingChecks.length, `Faltan precondiciones de la capacidad QA en checks: ${missingChecks.join(", ")}`);
  const completed = result.status === "completed";
  for (const a of artifacts.values()) {
    require(Object.hasOwn(
      base.artifactKinds,
      a.kind,
    ), "Tipo de artefacto QA desconocido");
    const prefix = base.artifactKinds[a.kind];
    require(!Object.hasOwn(a, "path") ||
      prefix === null ||
      a.path.startsWith(
        prefix,
      ), "Los documentos y evidencias QA deben estar en resources/qa/");
  }
  const kinds = new Set([...artifacts.values()].map((a) => a.kind));
  // Escenario: el coordinador delegó en una skill hija del mismo bloque que ya entregó
  // (p. ej. el plan). No se le vuelve a exigir lo que entregó la hija, y la tarea declarada
  // decide qué entregables aplican (taskArtifacts) en vez de la lista genérica del output-contract.json.
  const deliveredKinds = new Set([...kinds, ...(delegatedKinds ?? [])]);
  const declaredTask = result.data?.task;
  // Escenario: saludo, pregunta o "input_required": no hay artefactos ni tarea, así que no se exige
  // "task" ni entregables por tarea.
  const conversational = isObject(result.data) && !Object.hasOwn(result.data, "task") && !artifacts.size;
  const taskDriven = Boolean(contract.taskArtifacts) && typeof declaredTask === "string" && Object.hasOwn(contract.taskArtifacts, declaredTask);
  if (completed) {
    require([...requiredChecks].every(
      (c) => checks.get(c).passed === true,
    ), "completed exige precondiciones satisfechas");
    if (!taskDriven && !conversational)
    for (const alternatives of contract.requiredArtifacts)
      require(alternatives.some((k) =>
        deliveredKinds.has(k),
      ), `Falta entregable requerido: ${formatList(alternatives)}`);
  }
  const data = result.data;
  if (expectedEvidencePolicy !== null) {
    evidencePolicy(expectedEvidencePolicy, base);
    const declared = isObject(data) ? data.evidencePolicy : undefined;
    if (declared !== undefined)
      require(equal(
        declared,
        expectedEvidencePolicy,
      ), "La política de evidencia no coincide con el encargo del host");
    else
      require(!completed, "Falta ejecución con la política de evidencia del host");
  }
  if (data === null) {
    require(!Object.hasOwn(result, "verdict"), "verdict solo aplica con un reporte CTRF (test_results)");
    return;
  }
  const metrics = {};
  if (conversational) {
    const extra = Object.keys(data).sort();
    require(!extra.length, "data QA: " + formatList(extra) + " requieren task y los artefactos de la tarea; un resultado sin artefactos (saludo, pregunta, respuesta en el chat) va con data: null");
  } else {
    dataFields(data);
    const task = data.task;
    require(contract.tasks.includes(task), "Tarea QA no admitida");
    const reports = [...artifacts.values()].filter((a) => a.kind === "test_results");
    require(reports.length <= 1, "Declara un solo reporte test_results por resultado");
    const runFields = ["exitCriteria", "evidencePolicy"].filter((k) => Object.hasOwn(data, k));
    let ctrf = null;
    if (reports.length) {
      require(typeof reports[0].path === "string" && projectRoot !== null,
        "El reporte test_results debe ser un archivo local del proyecto");
      // Escenario: la lista de casos crece con el trabajo; vive en el archivo de casos y no en el bloque.
      const expected = expectedFromCasesFile(artifacts, projectRoot, base);
      if (expectedScope !== null)
        require(expected !== null && equal(scopeKeys(expected, base), scopeKeys(expectedScope, base)),
          "El archivo de casos no coincide con el alcance esperado");
      ctrf = executionFromCtrf(reports[0].id, readCtrf(reports[0].path, projectRoot), projectRoot, {
        expected,
        exitCriteria: data.exitCriteria ?? [],
        evidencePolicy: data.evidencePolicy,
      });
    } else
      require(!runFields.length, `${formatList(runFields)} solo aplican con un reporte test_results (CTRF)`);
    const execution = ctrf?.execution;
    const runArtifacts = ctrf ? new Map([...artifacts, ...ctrf.artifacts]) : artifacts;
    if (task === "design") {
      require(!Object.hasOwn(data, "coverage") && !ctrf, "Diseño no acredita ejecución ni cobertura");
      require(!kinds.has(
        "test_code",
      ), "Código implementado debe usar task implement");
    }
    if (Object.hasOwn(data, "design")) {
      require(task === "design", "design solo aplica a la tarea de diseño");
      Object.assign(metrics, planMetrics(data.design, base));
      if (completed) {
        require(metrics.requirementsTotal > 0, "Diseño incompleto: data.design.requirements está vacío; lista los requisitos que cubre el diseño");

        const undecided = metrics.requirementsWithoutDecision.join(", ");
        require(!metrics.requirementsWithoutDecision.length, `Diseño incompleto: requisitos de data.design sin caso ni exclusión (${undecided}); dale a cada uno un caso o una exclusión con su motivo`);
      }
    }
    // Escenario: una revisión, un diagnóstico o un diseño pedido solo en el chat no deja archivos; solo si
    // declaran artefactos se exige su tipo.
    const inChat = ["review", "diagnose", "design"].includes(task) && !deliveredKinds.size;
    if (completed && contract.taskArtifacts && !inChat) {
      for (const alternatives of contract.taskArtifacts[task])
        require(alternatives.some((k) =>
          deliveredKinds.has(k),
        ), `Falta entregable de ${task}: ${formatList(alternatives)}`);
    }
    require(Object.hasOwn(data, "coverage") ===
      Object.hasOwn(
        data,
        "targetOverride",
      ), "coverage y targetOverride se declaran juntos");
    if (Object.hasOwn(data, "coverage"))
      Object.assign(
        metrics,
        coverageMetrics(data.coverage, data.targetOverride, artifacts, base, projectRoot),
      );
    if (Object.hasOwn(data, "coverageTargetRequired")) {
      require(typeof data.coverageTargetRequired ===
        "boolean", "coverageTargetRequired debe ser booleano");
      if (completed && data.coverageTargetRequired)
        require(metrics.unitCoverageTargetMet ===
          true, "Meta unitaria acordada sin acreditar");
    }
    if (completed && (task === "implement" || task === "execute" || kinds.has("test_code")))
      checkSpecPaths(artifacts, projectRoot);
    const implementation = task === "implement" || kinds.has("test_code");
    if (implementation) {
      const { passed = 0, failed = 0 } = ctrf?.summary ?? {};
      const verification = ctrf === null ? "no hay reporte CTRF (test_results)" : `el CTRF trae ${passed} aprobados y ${failed} fallidos`;
      if (completed) {
        require(failed === 0 && passed > 0, `Implementación sin verificación satisfactoria en el resultado de ${contract.capabilityId}: ${verification}; hace falta al menos un aprobado y ningún fallido, o entrega partial o failed`);
      }
    }
    if (execution !== undefined) Object.assign(metrics, executionMetrics(execution, runArtifacts, base));
    // El coordinador puede entregar código sin corrida (la ejecuta un especialista); si trae corrida, debe estar completa.
    const requiresRun = task === "execute" || (task === "implement" && execution !== undefined);
    if (completed && requiresRun) {
      require(execution !== undefined, "La tarea requiere el reporte CTRF del runner (artefacto test_results)");

      const incomplete = incompleteRunReason(metrics, execution.runErrors, contract.capabilityId);
      require(incomplete === null, incomplete);

      const requiredEvidence = execution.evidencePolicy.required.join(", ");
      require(!metrics.casesMissingEvidence, `Falta evidencia obligatoria en el resultado de ${contract.capabilityId}: ${metrics.casesMissingEvidence} caso(s) del CTRF no adjuntan toda la evidencia exigida (${requiredEvidence}); adjúntala o entrega partial o failed`);
    }
    if (completed && task === "report")
      require(execution !== undefined, "Reporte de corrida requiere el reporte CTRF del runner (artefacto test_results)");
  }
  // El veredicto lo escribe el agente, pero tiene que ser el que dan las reglas QA sobre el CTRF.
  const verdict = metrics.recommendation ?? null;
  delete metrics.recommendation;
  if (verdict !== null)
    require(result.verdict === verdict, `verdict debe ser "${verdict}" según las reglas QA sobre el CTRF${Object.hasOwn(result, "verdict") ? ` (llegó "${result.verdict}")` : ""}`);
  else require(!Object.hasOwn(result, "verdict"), "verdict solo aplica con un reporte CTRF (test_results)");

  checkMetrics(data.metrics, contract, expectedMetrics(metrics, base));
}

/**
 * Qué le falta a una corrida para cerrar completed, o null si no le falta nada.
 * Escenario: la especialista corre las pruebas, pero declara el archivo de casos en el resultado de ranger.
 * El mensaje nombra qué falta y en qué resultado va, para que la corrección no se gaste adivinando.
 */
function incompleteRunReason(metrics, runErrors, capability) {
  const prefix = `Ejecución incompleta en el resultado de ${capability}`;

  if (metrics.casesPlanned === null) {
    const elsewhere = capability === "ranger" ? "" : ", no en el de ranger";
    return `${prefix}: falta el archivo de casos .json (kind test_cases); ponlo en este resultado, junto al reporte test_results${elsewhere}`;
  }

  if (metrics.casesPlanned === 0) {
    return `${prefix}: el archivo de casos .json (test_cases) no lista casos; agrega los previstos con id, project y priority`;
  }

  const { blocked, "not-run": notRun } = metrics.counts;
  if (metrics.plannedExecutedCases !== metrics.casesPlanned || blocked || notRun) {
    return `${prefix}: según el CTRF corrieron ${metrics.plannedExecutedCases} de ${metrics.casesPlanned} casos previstos (bloqueados: ${blocked}, sin correr: ${notRun}); corre los que faltan o entrega partial o failed`;
  }

  if (runErrors.length) {
    return `${prefix}: el CTRF trae errores de corrida (${runErrors.join("; ")}); corrígelos y vuelve a correr, o entrega partial o failed`;
  }

  return null;
}

/**
 * Lo que cada métrica del output-contract.json debe valer según la entrega: id → {value, basis, optional}.
 * Una métrica opcional solo se revisa si la skill la declara.
 */
function expectedMetrics(values, base) {
  const expected = new Map();
  // Escenario: una métrica sin con qué calcularse (porcentaje sobre 0 casos, alcance sin archivo de
  // casos, cobertura sin medir) vale null; la skill la omite o la declara null.
  const add = (id, value, basis, optional = value === null) => expected.set(`${FAMILY}.${id}`, { value, basis, optional });

  if (Object.hasOwn(values, "requirementsTotal")) {
    for (const key of ["requirementsTotal", "requirementsExcluded", "casesDesigned", "requirementsCoveredPercent"])
      add(key, values[key], DESIGN_BASIS);

    // Escenario: el diseño no trae casos de API. Declarar 0 es cierto y omitirla también.
    for (const level of Object.keys(base.evidencePolicy.defaults)) {
      const count = values.casesByLevel?.[level] ?? 0;
      add(`casesDesigned.${level}`, count, DESIGN_BASIS, count === 0);
    }
  }

  if (Object.hasOwn(values, "unitCoverageTarget")) {
    add("unitCoverageTargetPercent", values.unitCoverageTarget, TARGET_BASIS);

    for (const [name, id] of Object.entries(COVERAGE_METRICS)) add(id, values.unitCoverage?.[name] ?? null, COVERAGE_BASIS);
  }

  if (Object.hasOwn(values, "casesExecuted")) {
    for (const key of ["casesPlanned", "casesExecuted", "casesExecutedPercent", "casesPassedPercent"]) add(key, values[key], RUN_BASIS);

    // Cada estado es parte de un total: lo aprobado, fallido o bloqueado salió de la corrida; lo que
    // no corrió sigue siendo parte de lo previsto.
    for (const [name, count] of Object.entries(values.counts)) add(CASE_STATE_METRICS[name], count, RUN_BASIS);
  }
  return expected;
}

/**
 * La skill declara sus métricas en data.metrics; aquí solo se comprueba que cada número cuadre con
 * lo que sale de su propia entrega. Que el contenido sea cierto lo comprueban las evals.
 */
function checkMetrics(declared = {}, outputContract, expected) {
  require(isObject(declared), "data.metrics debe ser un objeto: id de la métrica → número");

  // Escenario: tres métricas de la corrida sin archivo de casos. Nombrarlas de a una gasta cada
  // corrección en una sola, y el modelo se queda sin intentos.
  const incalculable = [...expected].filter(([id, { value }]) => value === null && Object.hasOwn(declared, id) && declared[id] !== null);
  require(!incalculable.length, `No se pueden calcular con lo entregado (${[...new Set(incalculable.map(([, { basis }]) => basis))].join("; ")}): ` +
    `${incalculable.map(([id]) => `data.metrics.${id}`).join(", ")}. Omítelas o decláralas null` +
    (incalculable.some(([, { basis }]) => basis === RUN_BASIS) ? "; las de la corrida necesitan el archivo de casos .json listado como test_cases" : ""));

  for (const [id, { value, basis, optional }] of expected) {
    if (!Object.hasOwn(declared, id)) {
      require(optional || value === null, `Falta en data.metrics ${id}: según ${basis} vale ${shown(value)}`);
      continue;
    }

    const got = declared[id];
    if (value === null) {
      require(got === null, `data.metrics.${id} (${got}) no se puede calcular con ${basis}: omítela o decláralo null`);
      continue;
    }

    const tolerance = outputContract.metrics?.[id]?.kind === "percent" ? PERCENT_TOLERANCE : 0;
    require(typeof got === "number" && Math.abs(got - value) <= tolerance, `data.metrics.${id} (${got}) no cuadra con ${basis} (${shown(value)})`);
  }

  // Escenario: declara casos aprobados sin CTRF. El número no tiene respaldo en lo que entregó.
  const unsupported = Object.keys(declared).filter((id) => !expected.has(id)).sort();
  require(!unsupported.length, `data.metrics sin respaldo en esta entrega: ${unsupported.join(", ")}. Declara solo las métricas de lo que entregaste (diseño, corrida con CTRF o cobertura)`);
}

// Un porcentaje como 66.666… se muestra con un decimal en el mensaje.
const shown = (value) => (value === null || Number.isInteger(value) ? value : Number(value.toFixed(1)));
