// Punto de entrada del contrato de salida: extrae el bloque [CONTRATO_SALIDA] de una respuesta,
// lee el output-contract.json de cada skill y valida cada resultado con su esquema y su validador.
// No necesita instalar paquetes para ejecutarse: los esquemas ya vienen compilados en schema/.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { resultSchema, blockSchema, outputContractSchema, metricValueSchema } from "./schema/result.validate.mjs";
import { diagnostic, schemaErrors } from "./schema-messages.mjs";
import { checkFlowMetric, flowMetricsAllowed, isFlowMetricId } from "./flow-metrics.mjs";
import {
  require,
  readJSON,
  parseJSON,
  isObject,
  isConversationTurn,
  resolveReal,
  within,
  isFile,
  isDirectory,
  isMain,
  parseArgs,
  readEvidence,
  LIMITS,
  CONTRACT_VERSION,
  OutdatedContractError,
} from "./helpers.mjs";
export { ContractError, readJSON, parseJSON, LIMITS } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("./", import.meta.url));
// Carpeta .claude que contiene este kit; de ahí salen los output-contract.json y validadores por defecto.
const DEFAULT_KIT_ROOT = path.resolve(ROOT, "../..");
const readSchema = (name) => readJSON(new URL(`./schema/${name}`, import.meta.url));
export const SCHEMA = readSchema("result.schema.json");
export const BLOCK_SCHEMA = readSchema("block.schema.json");
const OUTPUT_CONTRACT_SCHEMA = readSchema("base-output-contract.schema.json");
const METRIC_VALUE_SCHEMA = SCHEMA.$defs.metricValue;
// Familia de cada métrica: la dice el prefijo de su id (`product.`, `quality.`…). PAP agrupa con estos
// nombres, así ninguna familia queda escrita en su código.
export const METRIC_FAMILIES = readJSON(new URL("./metric-families.json", import.meta.url));

const OPEN = "[CONTRATO_SALIDA]";
const CLOSE = "[/CONTRATO_SALIDA]";
// Un bloque sin cierre al final (respuesta cortada) también se quita del texto guardado.
const BLOCKS = /\[CONTRATO_SALIDA\][\s\S]*?(?:\[\/CONTRATO_SALIDA\]|$)/g;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

// Ruta de archivo dentro de un resumen: `a/b/c`, `carpeta/archivo.ext` o un nombre con extensión de archivo común.
// "alta/baja" o "y/o" no cuentan: son lenguaje de negocio, no rutas.
const FILE_PATH_IN_TEXT = /(?:[\w.-]+[\/]){2,}[\w.-]+|[\w.-]+[\/][\w.-]*\.[A-Za-z0-9]{1,5}\b|\b[\w-]+\.(?:md|json|jsonl|ts|tsx|js|mjs|cjs|py|java|feature|html|css|yml|yaml|xml|csv|xlsx|docx|pptx|pdf|txt|jmx|jtl|png)\b/i;

/** Devuelve el último bloque del texto. `raw` es el JSON crudo, o null si no hay bloque. */
export function extractBlock(text) {
  const none = { raw: null, value: null, error: null };
  if (typeof text !== "string") {
    return none;
  }
  const start = text.lastIndexOf(OPEN);
  if (start < 0) {
    return none;
  }
  const end = text.indexOf(CLOSE, start);
  if (end < 0) {
    return { ...none, error: "El bloque [CONTRATO_SALIDA] no tiene su cierre [/CONTRATO_SALIDA]" };
  }
  let raw = text.slice(start + OPEN.length, end).trim();
  // Escenario: el modelo escribe el JSON entre ```json y ``` dentro del bloque [CONTRATO_SALIDA].
  const fenced = /^```[a-zA-Z]*\s*\n([\s\S]*?)\n?```$/.exec(raw);
  if (fenced) {
    raw = fenced[1].trim();
  }
  const bytes = Buffer.byteLength(raw, "utf8");
  if (bytes > LIMITS.blockBytes) {
    return { raw, value: null, error: `El bloque pesa ${bytes} bytes; máximo ${LIMITS.blockBytes}. Deja las listas en un archivo y referéncialo en artifacts` };
  }
  try {
    const value = parseJSON(raw);
    return isObject(value) ? { raw, value, error: null } : { raw, value: null, error: "El bloque debe ser un objeto JSON" };
  } catch (error) {
    return { raw, value: null, error: `JSON inválido en el bloque: ${error.message}` };
  }
}

/** Quita todos los bloques del texto, para guardarlo o mostrarlo sin el JSON del contrato. */
export function stripBlocks(text) {
  return typeof text === "string" ? text.replace(BLOCKS, "").trimEnd() : text;
}

/**
 * Tipos de artefacto que ya entregaron los hijos de un coordinador en el mismo bloque.
 * Así el coordinador no vuelve a exigir lo que sus especialistas ya entregaron.
 */
function delegatedKinds(items, parent) {
  const kinds = new Set();
  for (const child of items) {
    if (!isObject(child) || child === parent || !Array.isArray(child.artifacts)) {
      continue;
    }
    const isChild = typeof child.parentResultId === "string"
      ? typeof parent.resultId === "string" && child.parentResultId === parent.resultId
      : child.parentCapabilityId === parent.capabilityId;
    if (isChild) {
      for (const artifact of child.artifacts) {
        if (isObject(artifact) && typeof artifact.kind === "string") {
          kinds.add(artifact.kind);
        }
      }
    }
  }
  return kinds;
}

/**
 * Escenario: el usuario responde una pregunta de la capacidad principal y el agente cierra el turno solo con el
 * resultado de una especialista, sin el de la principal ni el enlace. La invocación de la principal quedaría en
 * "Requiere información" y el resultado de la especialista, suelto.
 */
function orphanErrors(items, primary, resultIds, capabilities) {
  const hint = `Incluye el resultado de ${primary} de este turno y enlaza las demás con parentCapabilityId: "${primary}".`;
  if (!capabilities.has(primary)) {
    return [`Falta el resultado de la capacidad principal ${primary} en results[]. ${hint}`];
  }
  const parentOf = (item) => typeof item.parentResultId === "string" ? resultIds.get(item.parentResultId)?.item
    : typeof item.parentCapabilityId === "string" ? capabilities.get(item.parentCapabilityId)?.[0]?.item : undefined;
  const reachesPrimary = (item, seen = new Set([item])) => {
    const parent = parentOf(item);
    if (!parent || seen.has(parent)) {
      return false;
    }
    return parent.capabilityId === primary || reachesPrimary(parent, seen.add(parent));
  };
  return items.flatMap((item, index) => isObject(item) && item.capabilityId !== primary && !reachesPrimary(item)
    ? [`results[${index}] (${item.capabilityId ?? "sin capabilityId"}): no está enlazado a ${primary}. ${hint}`] : []);
}

/**
 * Valida el bloque completo. Cada resultado se valida aparte: uno inválido no descarta los demás.
 * @param {string|null} [opts.primaryCapabilityId] - Capacidad principal del turno en PAP (PAP_CAPABILITY_ID). Si viene,
 *   el bloque debe traer su resultado y enlazar a él las demás: así una especialista no queda suelta y la invocación
 *   de la principal no se queda abierta para siempre.
 * @returns {Promise<{results: object[], errors: string[]}>} resultados con sus `metrics` ({ id, value }).
 */
export async function validateBlock(value, { projectRoot, kitRoot = DEFAULT_KIT_ROOT, primaryCapabilityId = null } = {}) {
  if (!blockSchema(value)) {
    return { results: [], errors: [`Bloque inválido: ${diagnostic(BLOCK_SCHEMA, value)}`] };
  }
  const bytes = Buffer.byteLength(JSON.stringify(value), "utf8");
  if (bytes > LIMITS.blockBytes) {
    return { results: [], errors: [`El bloque pesa ${bytes} bytes; máximo ${LIMITS.blockBytes}`] };
  }
  const results = [];
  const errors = [];
  const resultIds = new Map();
  const capabilities = new Map();
  for (const [index, item] of value.results.entries()) {
    if (!isObject(item)) {
      continue;
    }
    if (typeof item.resultId === "string") {
      if (resultIds.has(item.resultId)) {
        errors.push(`results[${index}] (${item.capabilityId ?? "sin capabilityId"}): resultId duplicado: ${item.resultId}`);
      } else {
        resultIds.set(item.resultId, { index, item });
      }
    }
    if (typeof item.capabilityId === "string") {
      const entries = capabilities.get(item.capabilityId) ?? [];
      entries.push({ index, item });
      capabilities.set(item.capabilityId, entries);
    }
  }
  const relationErrors = new Set();
  for (const [index, item] of value.results.entries()) {
    if (!isObject(item)) {
      continue;
    }
    if (typeof item.parentResultId === "string") {
      const parent = resultIds.get(item.parentResultId);
      if (!parent) {
        relationErrors.add(`results[${index}] (${item.capabilityId ?? "sin capabilityId"}): parentResultId no existe en el bloque: ${item.parentResultId}`);
      } else if (parent.index === index) {
        relationErrors.add(`results[${index}] (${item.capabilityId ?? "sin capabilityId"}): un resultado no puede ser su propio padre`);
      }
    } else if (typeof item.parentCapabilityId === "string") {
      const parents = capabilities.get(item.parentCapabilityId) ?? [];
      if (parents.length === 0) {
        relationErrors.add(`results[${index}] (${item.capabilityId ?? "sin capabilityId"}): parentCapabilityId no existe en el bloque: ${item.parentCapabilityId}`);
      } else if (parents.length > 1) {
        relationErrors.add(`results[${index}] (${item.capabilityId ?? "sin capabilityId"}): parentCapabilityId es ambiguo; asigna resultId al padre y usa parentResultId`);
      } else if (parents[0].index === index) {
        relationErrors.add(`results[${index}] (${item.capabilityId ?? "sin capabilityId"}): un resultado no puede ser su propio padre`);
      }
    }
  }
  errors.push(...relationErrors);
  if (primaryCapabilityId && value.results.length) {
    errors.push(...orphanErrors(value.results, primaryCapabilityId, resultIds, capabilities));
  }
  for (const [index, item] of value.results.entries()) {
    try {
      results.push((await validateResult(item, { projectRoot, kitRoot, delegatedKinds: delegatedKinds(value.results, item) })).result);
    } catch (error) {
      const id = typeof item?.capabilityId === "string" ? item.capabilityId : "sin capabilityId";
      errors.push(`results[${index}] (${id}): ${error.message}`);
    }
  }
  return { results, errors };
}

// Las rutas que declara un output-contract.json se resuelven a su ruta real y deben quedar dentro de .claude:
// el output-contract.json lo puede editar cualquiera con acceso al repo, y nunca se ejecuta una ruta arbitraria.
function contractFilePath(outputContract, field, kitRoot) {
  const kit = resolveReal(kitRoot);
  const folder = path.join(kit, "skills", outputContract.capabilityId, "contracts");
  const file = resolveReal(path.resolve(folder, outputContract[field]));
  require(within(file, kit) && isFile(file), `${field} del output-contract.json de ${outputContract.capabilityId} fuera de .claude o inexistente: ${outputContract[field]}`);
  return file;
}

/**
 * Une un output-contract.json con su base (`extends`): los campos del output-contract.json reemplazan completos a los de la base.
 * La base es un archivo parcial dentro de .claude y no hereda de otra, para que la cadena no crezca.
 */
function withBase(outputContract, kit) {
  const base = readJSON(contractFilePath(outputContract, "extends", kit));
  require(!Object.hasOwn(base, "extends"), `La base del output-contract.json de ${outputContract.capabilityId} no puede heredar de otra`);
  const { extends: _unused, ...own } = outputContract;
  return { ...base, ...own };
}

/** El esquema no puede saber si el pattern compila ni cuántos grupos tiene: lo comprueba aquí. */
function checkLive(live, capabilityId) {
  if (live.count === "writes") {
    return;
  }
  let groups;
  try {
    groups = new RegExp(`${live.pattern}|`, "u").exec("").length - 1;
  } catch (error) {
    require(false, `output-contract.json de ${capabilityId} inválido: live.pattern no compila (${error.message})`);
  }
  if (live.count !== "lastMatch") {
    return;
  }
  require(live.valueGroup <= groups, `output-contract.json de ${capabilityId} inválido: live.valueGroup ${live.valueGroup} no existe en live.pattern`);
  const refs = [...(live.detail ?? "").matchAll(/\{(\d+)\}/g)].map((match) => Number(match[1]));
  require(refs.every((group) => group >= 1 && group <= groups), `output-contract.json de ${capabilityId} inválido: live.detail cita un grupo que live.pattern no tiene`);
}

/** Lee y valida el output-contract.json de una skill; null si la skill no tiene output-contract.json. */
export function readOutputContract(capabilityId, { kitRoot = DEFAULT_KIT_ROOT } = {}) {
  require(typeof capabilityId === "string" && ID.test(capabilityId) && !capabilityId.includes(".."), `capabilityId inválido: ${capabilityId}`);
  const kit = resolveReal(kitRoot);
  const file = path.join(kit, "skills", capabilityId, "contracts", "output-contract.json");
  if (!isFile(file)) {
    return null;
  }
  require(within(resolveReal(file), kit), `El output-contract.json de ${capabilityId} está fuera de .claude`);
  const own = readJSON(file);

  // Escenario: el proyecto conserva el output-contract.json de una versión anterior porque nadie lo reabrió en PAP.
  // Se rechaza antes del esquema y con su versión a la vista, para que el hook lo reporte como
  // desactualizado y no como dañado.
  const ownVersion = isObject(own) ? own.contractVersion : undefined;
  if (typeof ownVersion === "string" && ownVersion !== CONTRACT_VERSION) {
    throw new OutdatedContractError(capabilityId, ownVersion);
  }

  require(outputContractSchema(own), `output-contract.json de ${capabilityId} inválido: ${diagnostic(OUTPUT_CONTRACT_SCHEMA, own)}`);
  const outputContract = Object.hasOwn(own, "extends") ? withBase(own, kit) : own;
  if (outputContract !== own) {
    require(outputContractSchema(outputContract), `output-contract.json de ${capabilityId} inválido: ${diagnostic(OUTPUT_CONTRACT_SCHEMA, outputContract)}`);
  }
  require(outputContract.capabilityId === capabilityId, `El output-contract.json de ${capabilityId} declara otro capabilityId`);
  if (outputContract.verdicts) {
    require(outputContract.verdicts.bad.every((value) => outputContract.verdicts.values.includes(value)),
      `output-contract.json de ${capabilityId} inválido: verdicts.bad debe ser un subconjunto de verdicts.values`);
  }
  if (outputContract.primaryMetric) {
    require(Object.hasOwn(outputContract.metrics ?? {}, outputContract.primaryMetric), `output-contract.json de ${capabilityId} inválido: primaryMetric ${outputContract.primaryMetric} no está en metrics`);
  }

  // Escenario: un output-contract.json con métricas pero sin ninguna entregable. PAP nunca contaría como entrega un
  // turno sin archivos de esa skill, aunque haya producido algo.
  if (outputContract.metrics) {
    const deliverables = Object.values(outputContract.metrics).filter((metric) => metric.deliverable === true);
    require(deliverables.length > 0, `output-contract.json de ${capabilityId} inválido: metrics debe marcar al menos una métrica con deliverable: true (lo que la skill produjo y cuenta como entrega)`);
  }
  for (const field of ["validator", "policy"]) {
    if (Object.hasOwn(outputContract, field)) {
      contractFilePath(outputContract, field, kit);
    }
  }
  if (outputContract.live) {
    checkLive(outputContract.live, capabilityId);
  }
  return outputContract;
}

export function validateArtifacts(items, projectRoot) {
  const artifacts = new Map();
  for (const item of items) {
    require(!artifacts.has(item.id), `artifact.id duplicado: ${item.id}`);
    if (Object.hasOwn(item, "path")) {
      const relative = item.path;
      require(!relative.includes("\\") && !relative.startsWith("/") && !/^[A-Za-z]:/.test(relative) && !relative.split("/").includes(".."),
        "artifact.path debe ser relativo al proyecto y usar /, sin ..");
      const file = resolveReal(path.resolve(projectRoot, relative));
      require(within(file, projectRoot) && isFile(file), `Artefacto inexistente o fuera del proyecto: ${relative}`);
      if (item.digest) {
        require(createHash("sha256").update(readEvidence(file, null)).digest("hex") === item.digest.sha256,
          `El digest no coincide con el contenido: ${relative}`);
      }
    }
    artifacts.set(item.id, item);
  }
  return artifacts;
}

function finite(value) {
  if (typeof value === "number") {
    require(Number.isFinite(value), "Número no finito");
    require(!Number.isInteger(value) || Number.isSafeInteger(value), "Número fuera del rango entero seguro de Node");
  } else if (value && typeof value === "object") {
    Object.values(value).forEach(finite);
  }
}

/**
 * Valida un resultado suelto y le agrega sus `metrics`: cada métrica de data.metrics como { id, value }.
 * `hostOptions` (expectedCapabilityId, expectedTask…) se pasan tal cual al validador de la skill.
 */
export async function validateResult(value, opts = {}) {
  const { projectRoot, kitRoot = DEFAULT_KIT_ROOT, ...hostOptions } = opts;
  require(isObject(value), "El resultado debe ser un objeto");
  require(!Object.hasOwn(value, "metrics"), "metrics no lo escribe el agente: lo calcula el validador de la skill");
  require(resultSchema(value), diagnostic(SCHEMA, value) || "Resultado inválido según el esquema");

  if (hostOptions.expectedCapabilityId != null) {
    require(value.capabilityId === hostOptions.expectedCapabilityId, "capabilityId no coincide con la invocación esperada");
  }
  require(
    !FILE_PATH_IN_TEXT.test(value.summary),
    "El resumen (summary) debe ser una frase corta para el usuario, sin rutas de archivo (van en artifacts)",
  );
  finite(value);

  const outputContract = readOutputContract(value.capabilityId, { kitRoot });
  require(outputContract !== null, `La skill ${value.capabilityId} no tiene contracts/output-contract.json`);

  if (Object.hasOwn(value, "verdict")) {
    require(outputContract.verdicts, `${value.capabilityId} no emite veredicto: quita verdict`);
    require(outputContract.verdicts.values.includes(value.verdict), `verdict debe ser uno de: ${outputContract.verdicts.values.join(", ")}`);
  }

  if (outputContract.dataSchema && value.data !== null) {
    const problems = schemaErrors(outputContract.dataSchema, value.data, outputContract.dataSchema, "$.data").slice(0, 20);
    require(!problems.length, problems.map((problem) => `${problem.path}: ${problem.message}`).join("; "));
  }

  // Escenario: la skill escribe metrics como lista o como texto. Sin esto el error sería técnico.
  const metrics = value.data?.metrics;
  require(metrics === undefined || isObject(metrics), "data.metrics debe ser un objeto { id: valor }, p. ej. {\"product.slides\": 8}");

  // Escenario: la skill escribe una métrica con un nombre que el output-contract.json no declara. PAP la enviaría sin etiqueta.
  for (const id of Object.keys(metrics ?? {}))
    require(Object.hasOwn(outputContract.metrics ?? {}, id), `data.metrics.${id} no está declarada en metrics del output-contract.json`);

  const root = resolveReal(projectRoot);
  require(isDirectory(root), "Raíz del proyecto inexistente");
  const artifacts = validateArtifacts(value.artifacts, root);

  const checks = new Map(value.checks.map((check) => [check.id, check]));
  require(checks.size === value.checks.length, "Comprobaciones duplicadas en checks");

  // En un turno de conversación no hay nada que medir: el validador de la skill exigiría el entregable.
  const conversational = isConversationTurn(value);
  if (value.status === "completed") {
    require(value.data !== null || conversational, "completed con artifacts requiere data con los datos de la skill");
  } else {
    require(value.pending.length, "Una entrega no completada debe decir en pending qué falta y quién lo resuelve");
  }

  if (outputContract.validator && !conversational) {
    const module = await import(pathToFileURL(contractFilePath(outputContract, "validator", kitRoot)).href);
    require(typeof module.validateInvocation === "function", `El validador de ${value.capabilityId} no exporta validateInvocation`);
    const policy = outputContract.policy ? readJSON(contractFilePath(outputContract, "policy", kitRoot)) : null;
    // El validador de la skill solo comprueba: si algo no cuadra lanza el error y no devuelve métricas.
    await module.validateInvocation(value, artifacts, checks, {
      ...hostOptions,
      projectRoot: root,
      kitRoot: resolveReal(kitRoot),
      outputContract,
      policy,
    });
  }

  const result = structuredClone(value);
  result.metrics = Object.entries(value.data?.metrics ?? {}).map(([id, metricValue]) => ({ id, value: metricValue }));

  const problems = result.metrics.map((metric) => metricValueProblem(outputContract, metric)).filter(Boolean);
  require(!problems.length, `Métricas inválidas de ${value.capabilityId}: ${problems.join("; ")}`);
  return { valid: true, result };
}

/**
 * Motivo por el que el valor no cabe en la clase de número (kind) que el output-contract.json declara para la
 * métrica, o null. La métrica no trae su kind: el output-contract.json es la única fuente, y si una métrica cambia
 * de sentido cambia de id. Escenario: la skill escribe 2.5 en un conteo; el mensaje nombra la métrica de
 * data.metrics que debe corregir.
 */
function metricValueProblem(outputContract, metric) {
  const kind = outputContract.metrics[metric.id].kind ?? "count";
  const probe = { kind, value: metric.value };
  if (metricValueSchema(probe)) {
    return null;
  }

  const reason = diagnostic(METRIC_VALUE_SCHEMA, probe, false);
  return `data.metrics.${metric.id}: ${reason}`;
}

/**
 * Revisa las métricas de un resultado reducido (el que llega a PAP por la bandeja (la carpeta `metrics/inbox/` de los datos de PAP, donde el hook deja un archivo por cada turno), sin data) contra la
 * output-contract.json: que la declare y que el valor quepa en la clase de número que dice el output-contract.json.
 * Escenario: alguien edita un archivo de la bandeja y deja pasar un 150 % o una métrica inventada;
 * PAP la confirmaría y la enviaría a la API.
 *
 * Escenario: un hook anterior escribía cada métrica con kind, source, scope y evidenceRefs. Esos campos no se
 * leen: cuentan el id y el valor, así una métrica válida de un archivo viejo no se pierde.
 * @returns El motivo del rechazo, o null si todas cuadran.
 */
export function checkReducedMetrics(outputContract, capabilityId, metrics) {
  const ids = metrics.map((metric) => metric.id);
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  if (repeated) {
    return `Métrica repetida: ${repeated}`;
  }

  // Las de flujo no salen del output-contract.json: las agrega el hook (ver flow-metrics.mjs).
  const flowProblem = metrics.filter((metric) => isFlowMetricId(metric.id)).map(checkFlowMetric).find(Boolean);
  if (flowProblem) {
    return flowProblem;
  }

  const declared = metrics.filter((metric) => !isFlowMetricId(metric.id));
  for (const metric of declared) {
    if (!Object.hasOwn(outputContract.metrics ?? {}, metric.id)) {
      return `${metric.id} no está declarada en metrics del output-contract.json`;
    }

    const problem = metricValueProblem(outputContract, metric);
    if (problem) {
      return `Métricas inválidas de ${capabilityId}: ${problem}`;
    }
  }
  return null;
}

/** CLI: valida un resultado, un bloque JSON o un texto con el bloque [CONTRATO_SALIDA]. */
/**
 * Revisa un resultado ya reducido (el que el hook escribe en la bandeja) contra su output-contract.json:
 * estado, veredicto y métricas. Es lo que PAP usa para confirmar un resultado al importarlo.
 * @returns El motivo del rechazo, o null si cuadra.
 */
export function checkReducedResult(outputContract, result) {
  if (!SCHEMA.properties.status.enum.includes(result.status)) {
    return `Estado desconocido: ${result.status}`;
  }
  if (result.verdict !== null && !outputContract.verdicts?.values.includes(result.verdict)) {
    return `Veredicto no permitido por el output-contract.json: ${result.verdict}`;
  }
  if (result.verdict !== null && result.verdict.length > SCHEMA.properties.verdict.maxLength) {
    return "Veredicto demasiado largo";
  }

  const hasFlow = result.metrics.some((metric) => isFlowMetricId(metric.id));
  if (hasFlow && !flowMetricsAllowed(result.status)) {
    return `Métricas de flujo en un resultado ${result.status}`;
  }

  return checkReducedMetrics(outputContract, result.capabilityId, result.metrics);
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const args = parseArgs(argv, { positional: "input", values: ["project-root", "kit-root"], required: ["project-root"] });
    if (args.help) {
      console.log("node validate.mjs <resultado.json|bloque.json|respuesta.txt> --project-root <proyecto> [--kit-root <.claude>]");
      return 0;
    }
    const opts = { projectRoot: args["project-root"], ...(args["kit-root"] ? { kitRoot: args["kit-root"] } : {}) };
    const text = fs.readFileSync(args.input, "utf8");
    let value;
    if (text.includes(OPEN)) {
      const block = extractBlock(text);
      if (block.error || !block.value) {
        console.log(JSON.stringify({ valid: false, errors: [block.error ?? "Sin bloque"] }));
        return 1;
      }
      value = block.value;
    } else {
      value = parseJSON(text);
    }
    if (isObject(value) && Object.hasOwn(value, "results")) {
      const outcome = await validateBlock(value, opts);
      console.log(JSON.stringify({ valid: !outcome.errors.length, ...outcome }, null, 2));
      return outcome.errors.length ? 1 : 0;
    }
    console.log(JSON.stringify(await validateResult(value, opts), null, 2));
    return 0;
  } catch (error) {
    if (error.exitCode === 2) {
      console.error(error.message);
      return 2;
    }
    console.log(JSON.stringify({ valid: false, errors: [error.message] }));
    return 1;
  }
}
// Escenario: un validador de skill (el de QA) importa este módulo. Con `await` aquí, el CLI quedaba esperando
// a que este mismo módulo terminara de cargar y Node salía con código 13 sin validar nada.
if (isMain(import.meta.url)) {
  main().then((code) => { process.exitCode = code; });
}
