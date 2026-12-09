// Validador de salida de Specter. No abre los archivos, solo revisa que los
// números declarados no se contradigan con los archivos que lista la misma entrega. Que el contenido sea cierto lo comprueban las evals (evals/evaluate.mjs).
import { require } from "../../../contracts/output/helpers.mjs";

const SUBTASKS = "product.subtasks";

// Tipo de artefacto con el que Specter lista cada archivo, por métrica (ver SKILL.md).
const ARTIFACT_KIND = {
  "product.userStories": "user_story",
  "product.technicalTasks": "technical_task",
};
const KINDS = Object.keys(ARTIFACT_KIND);

export function validateInvocation(result) {
  // Escenario: falta la épica, una pregunta o una entrega fallida. No hay desglose que medir.
  // Si quedan números en el bloque, la tarjeta los mostraría sin que nadie los haya revisado.
  if (result.status !== "completed" && result.status !== "partial") {
    require(!result.data?.metrics, "Sin entrega no hay métricas: si preguntas o fallas, omite data.metrics");
    return;
  }

  const metrics = result.data?.metrics;
  require(metrics, "Entrega sin métricas: declara data.metrics con las historias, las tareas técnicas y las subtareas");

  const missing = [...KINDS, SUBTASKS].filter((id) => !Object.hasOwn(metrics, id));
  require(!missing.length, `Faltan en data.metrics ${missing.join(", ")}`);

  // Escenario: declara 7 historias y lista 4 archivos de historia. El número no tiene respaldo en
  // su propia entrega. En el chat no hay archivos con qué compararlo.
  const files = result.artifacts.filter((artifact) => Object.hasOwn(artifact, "path"));
  if (files.some((artifact) => Object.values(ARTIFACT_KIND).includes(artifact.kind))) {
    for (const id of KINDS) {
      const listed = files.filter((artifact) => artifact.kind === ARTIFACT_KIND[id]).length;
      require(metrics[id] === listed, `data.metrics.${id} (${metrics[id]}) no cuadra con los ${listed} archivos ${ARTIFACT_KIND[id]} de artifacts`);
    }
  }
}
