# Contrato de salida — 0.2.0

Cuando una skill termina un turno, el agente cierra su respuesta con un bloque `[CONTRATO_SALIDA]`.
Ese bloque dice qué entregó, en qué estado quedó y cuánto produjo. Lo lee PAP. El validador de esta carpeta
no depende de PAP, así que también sirve desde el CLI o VS Code.

## Cómo funciona un turno

1. El agente aplica una o varias skills y al final escribe el bloque.
2. Al cerrar el turno, el hook `pap-hook` (eventos `Stop` y `SubagentStop` de Claude Code y Copilot
   CLI) lee el bloque y lo valida.
3. Si el bloque no es válido, el hook bloquea el cierre y le devuelve al agente los errores y un
   ejemplo de bloque correcto. El agente corrige hasta `maxBlocks` veces (`hook-config.json`).
4. Con el bloque válido, o agotados los intentos, el hook escribe un evento en la bandeja de PAP
   (`<datos de PAP>/metrics/inbox/`). PAP lo importa y pinta la tarjeta y el tablero.
   Si se agotaron los intentos, el evento guarda solo los resultados válidos y lleva en `discardedErrors`
   los errores que quedaron; PAP los anota en su log al importarlo.

PAP registra el hook en la configuración de usuario de cada CLI, no en el proyecto. Los
output-contract.json y los validadores de las skills los lee del `.claude/` del proyecto.

Deuda técnica: un proyecto que no se reabre en PAP conserva las skills, los agentes y los contratos de
la versión con que se abrió por última vez.

## El bloque

```text
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "cronos",
      "status": "completed",
      "summary": "Presentación de onboarding con 8 slides.",
      "checks": [],
      "artifacts": [{ "id": "deck", "kind": "presentation", "path": "docs/onboarding.html" }],
      "pending": [],
      "data": { "metrics": { "product.slides": 8 } }
    }
  ]
}
[/CONTRATO_SALIDA]
```

- **Un resultado por skill aplicada.** Si el agente usa dos skills en el turno, `results` trae dos.
- **Skill dentro de otra:** el resultado de la skill hija lleva `parentCapabilityId` con el id de la
  skill que la usó (p. ej. Specter dentro de Epicureo).
- **`status`:** `completed`, `partial` y `failed` cierran la invocación; `input_required` la deja
  abierta para el turno siguiente. Todo estado distinto de `completed` necesita un `pending` con
  responsable.
- **Turno de conversación:** un `completed` sin archivos ni datos («gracias», una pregunta) cierra la
  invocación y no cuenta como entrega.
- **`artifacts`:** cada uno con exactamente uno de `path` (relativo al proyecto, debe existir),
  `content` (texto en el chat) o `uri`. `kind` sale del catálogo `shared/config/deliverableKinds.ts`.

Los campos y sus límites están en [`schema/result.schema.json`](schema/result.schema.json) y
[`schema/block.schema.json`](schema/block.schema.json).

## El output-contract.json de la skill

Cada skill tiene su `contracts/output-contract.json`. Ahí declara todo lo suyo:

- **`metrics`:** cada métrica con su id, `label`, `unitLabel`, `kind` (clase de número), `source`
  (de dónde sale) y `deliverable`.
- **`primaryMetric`:** la métrica que la tarjeta muestra en grande.
- **`validator`:** el script que revisa que lo entregado cuadre con lo declarado.
- **`verdicts`, `live`, `agent`, `dataSchema`** y otros, descritos campo por campo en
  [`schema/base-output-contract.schema.json`](schema/base-output-contract.schema.json).

Una skill sin `output-contract.json` no puede cerrar con bloque: el validador la rechaza.

## Cómo se guarda una métrica

El agente escribe solo el id y el número:

```json
"data": { "metrics": { "product.slides": 8 } }
```

El validador la guarda igual, solo con su id y su valor:

```json
{ "id": "product.slides", "value": 8 }
```

- El validador comprueba que el `output-contract.json` declare la métrica y que el valor quepa en
  su `kind` (`count` si no lo declara): un conteo entero, un porcentaje de 0 a 100.
- La métrica no lleva copia de nada más. Quien necesita su `kind`, su `source` (`declared_data` si
  no lo declara), su `label` o su `unitLabel` los lee del `output-contract.json`.
- Si una métrica cambia de sentido, cambia de id: así el `output-contract.json` vigente siempre la
  describe bien.
- El agente no escribe el campo `metrics`; lo llena el validador.
- Un archivo de la bandeja de un hook anterior trae además `kind`, `source`, `scope` y
  `evidenceRefs` en cada métrica. PAP no los lee: la métrica se confirma con su id y su valor.

## Qué cuenta como entrega

Las métricas con `deliverable: true` son las que significan «la skill produjo algo» (slides, casos,
ADR). Un turno cuenta como entrega si deja archivos o si alguna de esas métricas viene mayor que 0.
Las métricas de calidad o de meta no llevan `deliverable`.

Lo declara la skill porque solo ella sabe cuáles de sus números son producto. PAP y el CLI aplican
la misma regla sin conocer ninguna skill.

## Métricas de flujo

- Las mide el hook, no la skill: `flow.turnsToDelivery` (turnos, `count`) y
  `flow.activeMinutesToDelivery` (minutos de tiempo activo, `minutes`), con `source: machine_report`.
- El hook guarda en su estado de sesión cuántos turnos y cuánto tiempo activo lleva cada invocación
  abierta (`input_required`). El tiempo de un turno va de su inicio a su cierre: las pausas entre
  mensajes no cuentan.
- Cuando la invocación cierra en `completed` o `partial`, el hook agrega las dos al resultado,
  después de validarlo. Los minutos solo van si hubo tiempo activo.
- Así la cifra es la misma en PAP, en la terminal o en VS Code. PAP solo las importa.
- Ninguna skill las declara y el agente no las escribe. `checkReducedMetrics` las acepta con las
  reglas de [`flow-metrics.mjs`](flow-metrics.mjs).
- Viajan también como `{ id, value }`. Su clase y su origen están solo en `FLOW_METRICS` de
  [`flow-metrics.mjs`](flow-metrics.mjs); su etiqueta y su unidad, en `FLOW_METRIC_INFO` de PAP
  (`shared/metrics/metricNames.ts`).
- Todo se mide en el padre: cuando una skill delega en una hija, el hook pone las dos solo en el
  resultado raíz, aunque la que entrega sea la hija. PAP cuenta al padre como entrega si entregó él
  o alguna de sus hijas. Las especialistas que usó salen de sus hijas (`parentInvocationId`).

## Para quien analiza los datos

- Los porcentajes se guardan sin redondear; se redondean solo al mostrar.
- Un veredicto («Apto», «NO-GO») es una categoría: no se promedia.
- No se suman métricas de skills distintas.

## Archivos de esta carpeta

| Archivo | Para qué sirve |
|---|---|
| [`validate.mjs`](validate.mjs) | Valida un bloque o un resultado, lee el `output-contract.json` de cada skill y arma `metrics`. También es la CLI. |
| [`pap-hook.mjs`](pap-hook.mjs) | Punto de entrada del hook: lee el evento, decide y escribe en la bandeja. |
| [`hook/`](hook/) | Piezas del hook: adaptadores de Claude Code y Copilot, lectura del turno y del uso, estado por sesión, decisión de cierre y escritura en la bandeja. |
| [`hook-config.json`](hook-config.json) | Valores del hook: intentos de corrección, tiempos y topes del bloque. |
| [`helpers.mjs`](helpers.mjs) | Comprobaciones comunes: textos, ids, turno de conversación y topes. |
| [`schema-messages.mjs`](schema-messages.mjs) | Mensajes de error cortos y en español para que el agente corrija su bloque. |
| [`flow-metrics.mjs`](flow-metrics.mjs) | Métricas de flujo que agrega el hook: cómo se suman los turnos y cómo se revisan al importar. |
| [`metric-families.json`](metric-families.json) | Nombre en español de cada familia de métricas (`product`, `quality`…). |
| [`schema/`](schema/) | Esquemas del bloque, del resultado y del `output-contract.json`, y el validador generado (`result.validate.mjs`). |
| [`scripts/generate-validator.mjs`](scripts/generate-validator.mjs) | Regenera `schema/result.validate.mjs` desde los esquemas. |
| [`../evals/skill-evals.mjs`](../evals/skill-evals.mjs) | Base común de las evaluaciones con agente real de cada skill (`evals/evaluate.mjs`). Vive fuera de esta carpeta porque no es parte del contrato. |
| [`tests/`](tests/README.md) | Pruebas de esta carpeta con datos locales. |

## Uso local

Requiere Node 22 o posterior. No necesita `npm install` para validar.

Validar una respuesta guardada, un bloque o un resultado:

```powershell
node .claude/contracts/output/validate.mjs respuesta.txt --project-root .
```

Sale con código 0 si es válido, 1 si no y 2 si el comando está mal escrito.

Pruebas y regeneración del validador, desde `.claude/contracts/output/`:

```powershell
npm test
npm ci --ignore-scripts
npm run generate
```

`npm test` falla si cambiaste un esquema y no regeneraste `schema/result.validate.mjs`.

## Cuándo subir la versión

- Se sube `contractVersion` cada vez que cambia la forma del bloque o del output-contract.json. La versión sale del `const` de `schema/block.schema.json`.
- El hook trabaja con una sola versión. Si un proyecto trae un output-contract.json de otra versión, porque nadie lo reabrió en PAP, el hook no mide esa skill ni bloquea el turno. Deja la skill y su versión en `outdatedContracts` del evento, y PAP lo anota en su log al importarlo.
- No se mantienen puentes entre versiones: el hook no entiende la versión anterior.
- Por qué (2026-11-16): `0.2.0` cambió el formato de las métricas pero seguía diciendo `0.1.0`. El hook no podía distinguir un contrato viejo de uno dañado, y los proyectos sin reabrir dejaban de medir sin dejar rastro.
