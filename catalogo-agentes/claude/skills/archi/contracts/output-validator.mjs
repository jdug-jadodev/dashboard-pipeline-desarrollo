// Validador de salida de Archi. La skill declara todas sus métricas en data.metrics y
// aquí solo se comprueba que no se contradigan con su propia entrega: los documentos contra los
// archivos listados, y diagramas y decisiones contra lo que esos archivos contienen. En el chat no hay
// archivos con qué compararlos; ahí los comprueban las evals (evals/evaluate.mjs).
import path from "node:path";
import { require, readEvidence } from "../../../contracts/output/helpers.mjs";

const DOCUMENTS = "product.architectureDocuments";
const DIAGRAMS = "product.diagrams";
const DECISIONS = "product.architectureDecisions";
const METRICS = [DOCUMENTS, DIAGRAMS, DECISIONS];

// El reporte de scripts/validate_architecture_coherence.py es evidencia de la auditoría, no un documento entregado.
const COHERENCE_REPORT = "coherence_report";

// Mismas marcas que documenta el SKILL.md: un bloque Mermaid o un .drawio es un diagrama; una decisión es un
// encabezado con su id DA-xxx. Las evals recuentan con estas mismas, para que la respuesta esperada y el validador no midan distinto.
const MERMAID_FENCE = /^```mermaid\b/gm;
const DECISION_HEADING = /^#{1,6}[^\n]*?\b(DA-\d+)\b/gm;

/**
 * Ids de las decisiones registradas en un texto. Escenario: «según DA-001» en una vista C4 o «regístralo
 * como DA-001» en una recomendación solo citan una decisión; la decisión es la entrada que la encabeza.
 */
export const decisionIds = (text) => [...text.matchAll(DECISION_HEADING)].map(([, id]) => id);

/** Diagramas de una entrega: los bloques Mermaid de sus textos más sus archivos .drawio. */
export const countDiagrams = (markdownTexts, drawioCount) =>
  markdownTexts.reduce((total, text) => total + (text.match(MERMAID_FENCE) ?? []).length, drawioCount);

export function validateInvocation(result, artifacts, checks, { projectRoot }) {
  // Escenario: saludo, pregunta o entrega fallida. No hay arquitectura que medir.
  // Si quedan números en el bloque, la tarjeta los mostraría sin que nadie los haya revisado.
  if (result.status !== "completed" && result.status !== "partial") {
    require(!result.data?.metrics, "Sin entrega no hay métricas: si preguntas o fallas, omite data.metrics");
    return;
  }

  const metrics = result.data?.metrics;
  require(metrics, "Entrega sin métricas: declara data.metrics con documentos, diagramas y decisiones");

  const missing = METRICS.filter((id) => !Object.hasOwn(metrics, id));
  require(!missing.length, `Faltan en data.metrics ${missing.join(", ")}`);

  const files = result.artifacts.filter((artifact) => Object.hasOwn(artifact, "path"));
  const documents = files.filter((artifact) => artifact.kind !== COHERENCE_REPORT);

  // Escenario: declara 5 documentos y lista 3 archivos. En el chat no hay archivos con qué compararlo.
  if (documents.length) {
    require(metrics[DOCUMENTS] === documents.length, `data.metrics.${DOCUMENTS} (${metrics[DOCUMENTS]}) no cuadra con los ${documents.length} archivos de artifacts`);

    const read = (artifact) => readEvidence(path.resolve(projectRoot, artifact.path));
    const markdown = documents.filter((artifact) => artifact.path.endsWith(".md")).map(read);
    const diagrams = countDiagrams(markdown, documents.filter((artifact) => artifact.path.endsWith(".drawio")).length);
    require(metrics[DIAGRAMS] === diagrams, `data.metrics.${DIAGRAMS} (${metrics[DIAGRAMS]}) no cuadra con los ${diagrams} diagramas (bloques mermaid y archivos .drawio) de los archivos entregados`);

    const decisions = new Set(markdown.flatMap(decisionIds)).size;
    require(metrics[DECISIONS] === decisions, `data.metrics.${DECISIONS} (${metrics[DECISIONS]}) no cuadra con las ${decisions} decisiones (encabezados DA-xxx distintos) de los archivos entregados`);
  }
}
