// Validador de salida de Epicureo. La rúbrica, el umbral de "lista para especificación" y el máximo de
// rondas viven en ambiguity-rubric.json (la `policy` del output-contract.json): son los mismos números que el
// procedimiento le muestra al usuario en el medidor, y cambiarlos no debe exigir tocar código.
// La skill declara todas sus métricas en data.metrics y el validador solo las comprueba:
// el índice contra la suma de evaluation, y la necesidad refinada solo al cerrar. Las rondas no son
// métrica: PAP ya las cuenta por su lado (ambig_index).
import { require } from "../../../contracts/output/helpers.mjs";

// El índice cambia en cada ronda, así que va en todo turno evaluado.
const INDEX = "product.ambiguityIndex";

// El entregable de Epicureo: una necesidad refinada por cierre. Va solo al cerrar porque antes no hay
// nada entregado, solo preguntas.
const REFINED_NEEDS = "product.refinedNeeds";

export function validateInvocation(result, artifacts, checks, { policy }) {
  require(policy?.dimensions, "Falta la rúbrica de ambigüedad (policy del output-contract.json de epicureo)");
  const { readyThreshold, maxClarificationRounds, dimensions } = policy;

  // El medidor muestra el índice sobre 100 («XX/100») y la tarjeta lo pinta en una escala de 0 a 100.
  const maxIndex = dimensions.reduce((sum, d) => sum + d.max, 0);
  require(maxIndex === 100, `La rúbrica de ambigüedad debe sumar 100: el índice se muestra sobre 100 (suma ${maxIndex})`);
  const data = result.data;
  // Escenario: entrega fallida o turno sin entrega nueva. No hay evaluación que medir.
  if (data === null) return;

  // Escenario: un saludo o un pedido sin necesidad todavía. Se pide la fuente, sin puntuar nada.
  if (data.phase === "awaiting_source") {
    require(data.evaluation === null && data.round === null, "awaiting_source no lleva evaluación ni ronda: un saludo no se puntúa");
    require(result.status === "input_required", "awaiting_source solo admite status input_required");
    return;
  }

  require(Array.isArray(data.evaluation) && Number.isInteger(data.round), `La fase ${data.phase} exige round y las seis dimensiones de evaluation`);
  require(data.round >= 0 && data.round <= maxClarificationRounds, `round debe estar entre 0 y ${maxClarificationRounds}`);
  const byId = new Map(data.evaluation.map((entry) => [entry.id, entry]));
  require(byId.size === data.evaluation.length && data.evaluation.length === dimensions.length && dimensions.every((d) => byId.has(d.id)),
    `evaluation debe traer exactamente las dimensiones ${dimensions.map((d) => d.id).join(", ")}, una vez cada una`);
  for (const dimension of dimensions) {
    const { score } = byId.get(dimension.id);
    require(Number.isInteger(score) && score >= 0 && score <= dimension.max, `${dimension.id}: el puntaje debe ser un entero entre 0 y ${dimension.max}`);
  }
  const index = data.evaluation.reduce((sum, entry) => sum + entry.score, 0);

  if (data.phase === "clarifying") {
    require(result.status === "input_required", "Una ronda de clarificación espera respuestas: status input_required");
    require(index > readyThreshold, `Con índice ${index} (≤ ${readyThreshold}) corresponde la especificación final, no otra ronda`);
    require(data.round < maxClarificationRounds, `Tras ${maxClarificationRounds} rondas corresponde cerrar la especificación, no otra ronda`);
  }
  // Escenario: muestra la especificación final y pregunta si guardarla, pero cierra `completed`. Contaría
  // como entrega una especificación que todavía espera la respuesta del usuario.
  if (data.phase === "specification_ready" || data.phase === "awaiting_destination")
    require(result.status === "input_required", `${data.phase} espera la respuesta del usuario: status input_required`);
  if (result.status === "completed")
    require(index <= readyThreshold, `completed exige índice ≤ ${readyThreshold} (llegó ${index}); un cierre con ambigüedad alta es partial con sus pendientes`);
  if (data.phase === "saved" || data.phase === "delivered")
    require(result.status === "completed" || result.status === "partial", `${data.phase} cierra el trabajo: status completed o partial`);
  if (data.phase === "saved")
    require([...artifacts.values()].some((a) => Object.hasOwn(a, "path")), "saved exige en artifacts la ruta del archivo guardado");

  const metrics = data.metrics;
  require(metrics && Object.hasOwn(metrics, INDEX), `Turno evaluado sin índice: declara data.metrics.${INDEX}`);

  const closing = data.phase === "saved" || data.phase === "delivered";
  const allowed = closing ? [INDEX, REFINED_NEEDS] : [INDEX];
  const extra = Object.keys(metrics).filter((id) => !allowed.includes(id));
  require(!extra.length, `En la fase ${data.phase} data.metrics solo lleva ${allowed.join(" y ")}; sobra ${extra.join(", ")}`);
  require(metrics[INDEX] === index, `data.metrics.${INDEX} (${metrics[INDEX]}) debe ser la suma de evaluation (${index})`);

  // Escenario: cierre que olvidó declarar la necesidad entregada. Sin ella PAP no la cuenta como entrega.
  if (closing)
    require(metrics[REFINED_NEEDS] === 1, `${data.phase} entrega una necesidad refinada: declara data.metrics.${REFINED_NEEDS} = 1`);
}
