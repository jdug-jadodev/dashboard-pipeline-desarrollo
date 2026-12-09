// Validador de salida de Builder. La skill declara todas sus métricas en data.metrics
// y el validador revisa que vengan completas y que no se contradigan (cumplidos contra total,
// porcentaje contra sus dos conteos). Que los archivos generados sean los que dice lo comprueban las
// evals (evals/evaluate.mjs).
import { require } from "../../../contracts/output/helpers.mjs";

const FILES = "product.generatedFiles";
const MODULES = "product.generatedModules";
const TOTAL = "product.acceptanceCriteriaTotal";
const MET = "product.acceptanceCriteriaMet";
const PERCENT = "product.acceptanceCriteriaMetPercent";
const COUNTS = [FILES, MODULES, TOTAL, MET];

// La skill puede escribir 66.7 o redondear a 67 para 2 de 3: medio punto cubre ambos sin aceptar
// un porcentaje que no salga de sus conteos.
const PERCENT_TOLERANCE = 0.5;

export function validateInvocation(result) {
  // Escenario: falta la historia, una pregunta o una entrega fallida. No hay construcción que medir.
  // Si quedan números en el bloque, la tarjeta los mostraría sin que nadie los haya revisado.
  if (result.status !== "completed" && result.status !== "partial") {
    require(!result.data?.metrics, "Sin entrega no hay métricas: si preguntas o fallas, omite data.metrics");
    return;
  }

  const metrics = result.data?.metrics;
  require(metrics, `Entrega sin métricas: declara data.metrics con ${COUNTS.join(", ")} y, si hay criterios, ${PERCENT}`);

  const missing = COUNTS.filter((id) => !Object.hasOwn(metrics, id));
  require(!missing.length, `Faltan en data.metrics ${missing.join(", ")}`);

  const total = metrics[TOTAL];
  const met = metrics[MET];
  require(met <= total, `data.metrics.${MET} (${met}) no puede superar ${TOTAL} (${total})`);
  require(result.status !== "completed" || met === total,
    "completed exige todos los criterios cumplidos; si faltan, la entrega es partial con sus pendientes");

  // Escenario: la tarea no trae criterios de aceptación. Un porcentaje sobre cero no existe.
  if (total === 0) {
    require(!Object.hasOwn(metrics, PERCENT), `Sin criterios de aceptación no va ${PERCENT}`);
    return;
  }

  require(Object.hasOwn(metrics, PERCENT), `Faltan en data.metrics ${PERCENT}`);
  const exact = (100 * met) / total;
  require(Math.abs(metrics[PERCENT] - exact) <= PERCENT_TOLERANCE,
    `data.metrics.${PERCENT} (${metrics[PERCENT]}) no cuadra con ${met} de ${total} criterios (${exact.toFixed(1)})`);
}
