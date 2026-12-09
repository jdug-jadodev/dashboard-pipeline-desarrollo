// Validador de salida de Janus. No abre los archivos: solo revisa que los números declarados no se
// contradigan entre sí ni con los archivos que lista la misma entrega. Que el
// contenido sea cierto lo comprueban las evals (evals/evaluate.mjs).
import { require } from "../../../contracts/output/helpers.mjs";

const TOTAL = "product.extractedRequirements";

// Tipo de artefacto con el que Janus lista cada archivo de requerimiento, por métrica (ver SKILL.md).
const ARTIFACT_KIND = {
  "product.functionalRequirements": "functional_requirement",
  "product.nonFunctionalRequirements": "non_functional_requirement",
  "product.technicalRequirements": "technical_requirement",
  "product.designElements": "design_information",
};
const KINDS = Object.keys(ARTIFACT_KIND);

export function validateInvocation(result) {
  // Escenario: saludo, pregunta o entrega fallida. No hay extracción que medir.
  // Si quedan números en el bloque, la tarjeta los mostraría sin que nadie los haya revisado.
  if (result.status !== "completed" && result.status !== "partial") {
    require(!result.data?.metrics, "Sin entrega no hay métricas: si preguntas o fallas, omite data.metrics");
    return;
  }

  const metrics = result.data?.metrics;
  require(metrics, "Entrega sin métricas: declara data.metrics con los requerimientos por tipo y el total");

  const missing = [TOTAL, ...KINDS].filter((id) => !Object.hasOwn(metrics, id));
  require(!missing.length, `Faltan en data.metrics ${missing.join(", ")}`);

  const sum = KINDS.reduce((total, id) => total + metrics[id], 0);
  require(metrics[TOTAL] === sum, `data.metrics.${TOTAL} (${metrics[TOTAL]}) debe ser la suma de los cuatro tipos (${sum})`);

  // Escenario: declara 10 funcionales y lista un solo archivo funcional. El número no tiene respaldo
  // en su propia entrega. En el chat no hay archivos de requerimiento con qué compararlo, aunque
  // escriba el resumen ejecutivo.
  const files = result.artifacts.filter((artifact) => Object.hasOwn(artifact, "path"));
  if (files.some((artifact) => Object.values(ARTIFACT_KIND).includes(artifact.kind))) {
    for (const id of KINDS) {
      const listed = files.filter((artifact) => artifact.kind === ARTIFACT_KIND[id]).length;
      require(metrics[id] === listed, `data.metrics.${id} (${metrics[id]}) no cuadra con los ${listed} archivos ${ARTIFACT_KIND[id]} de artifacts`);
    }
  }
}
