---
name: qa-ranger-unitarias
metadata:
  display-name: "Especialista en pruebas unitarias"
  capability: "Pruebas unitarias"
  capability-summary: "Crea y ejecuta pruebas unitarias y entrega un informe de cobertura del código."
description: 'Diseña, implementa, revisa, ejecuta y diagnostica pruebas unitarias con el runner del stack y mide su cobertura contra la meta QA del 95%. Usa esta skill cuando el encargo sea de nivel unitario: escribir o mejorar unitarias, medir o subir cobertura, o revisar una suite unitaria. Los pedidos QA genéricos pasan por Ranger para elegir nivel y herramienta.'
---

# QA Ranger — Unitarias

Skill para diseñar, escribir, revisar, ejecutar y diagnosticar pruebas **unitarias**
con el runner que ya usa el proyecto, y para medir su cobertura con evidencia real.
Produce código ejecutable, no pseudocódigo: pruebas, configuración de cobertura y
el comando exacto para correrlas.

## Dependencia compartida

Distribuye esta skill junto con `ranger`: allí viven las herramientas QA compartidas.
Esta skill mantiene su propio `contracts/output-contract.json`, sus recursos
específicos y sus escenarios en `evals/`. Su política QA (`contracts/qa-policy.json`) y su validador (`contracts/output-validator.mjs`)
son propios; el validador común vive en `.claude/contracts/output/`.

## Contrato y política QA

Antes de trabajar, lee las [reglas QA](../ranger/references/qa-output.md) y
su [política QA](contracts/qa-policy.json).
Conserva objetivo, alcance, tarea, fuentes, IDs y política recibidos de Ranger.
En uso directo resuelve la política desde el encargo y los valores de su política QA.
Para unitarias la evidencia obligatoria son los resultados del runner (`raw_results`).
Una reducción requiere instrucción explícita, registrada en `evidencePolicy.override`.

Lee el [esquema común](../../contracts/output/schema/result.schema.json) y
[tu output-contract.json](contracts/output-contract.json); emite tu propio resultado con
`capabilityId: "qa-ranger-unitarias"` en el bloque de cierre (abajo).
Los documentos, reportes del runner y de cobertura van bajo `resources/qa/`;
el código de pruebas conserva la estructura del proyecto.

Distingue `data.task`: diseño, implementación, revisión, diagnóstico, ejecución
o reporte, según las [reglas de cierre](../ranger/references/qa-output.md#tareas-y-cierre).
Diseñar casos no acredita ejecución ni cobertura. Una implementación sin ejecución
verificada o sin evidencia obligatoria queda `partial` o `failed`. Una revisión
terminada puede encontrar defectos y un diagnóstico puede terminar con cobertura
insuficiente o desconocida.
Contrasta las referencias del resultado con los archivos y los resultados originales.

<!-- INICIO personalización personalsoft-desktop-agent (no viene de kit-ia, no sincronizar hacia kit-ia) -->
### Cierre con el contrato de salida

Cierra **siempre** tu respuesta con el bloque `[CONTRATO_SALIDA]`, también en saludos, preguntas y
fallos. Va al final de la respuesta y fuera de bloques de código Markdown: aquí se muestra dentro de
uno solo para que se lea.

#### Forma del bloque

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "qa-ranger-unitarias",
      "status": "completed",
      "verdict": "GO",
      "summary": "Qué recibió el usuario, en una frase.",
      "checks": [{ "id": "scope_defined", "passed": true, "evidence": "..." }],
      "artifacts": [{ "id": "...", "kind": "test_results", "path": "resources/qa/..." }],
      "pending": [{ "description": "...", "owner": "..." }],
      "data": { "task": "execute", "metrics": { "product.casesExecuted": 40 } }
    }
  ]
}
[/CONTRATO_SALIDA]
```

- `results` lleva un resultado por cada skill con contrato que aplicaste en el turno, en orden. Si
  Ranger te coordina, agrega `"parentCapabilityId": "ranger"`; no sustituyas el `capabilityId` por
  `ranger`. `contractVersion` va solo en el bloque, nunca dentro de un resultado.
- `summary`: máximo 160 caracteres.
- `artifacts`: una sola ubicación por artefacto, `path` relativo al proyecto y separado por `/`, o
  `uri`; nunca el contenido del archivo.
- **Tus números van en `data.metrics`.** No escribas un campo `metrics`: lo llena el validador a
  partir de tu `contracts/output-contract.json`.

#### Cuándo usar cada `status`

- `completed`: la tarea quedó terminada. Una ejecución completa con casos fallidos también es
  `completed`, con `verdict` `NO-GO`. Una revisión o un diagnóstico terminan `completed` aunque
  encuentren defectos; un diagnóstico, también con cobertura insuficiente o desconocida.
- `partial`: falta una parte. Una implementación sin ejecución verificada o sin la evidencia
  obligatoria queda `partial` o `failed`.
- `input_required`: necesitas una respuesta del usuario (un saludo, falta la historia o el flujo a
  verificar). `artifacts` va vacío y `data` en `{}`.
- `failed`: no pudiste entregar, por ejemplo sin acceso al ambiente. No fabriques resultados.

Salvo en `completed`, `pending` dice qué falta y quién lo resuelve. Cada pendiente lleva solo
`description` y `owner`.

`verdict` (`GO`, `GO with known risks` o `NO-GO`) solo va con un CTRF (`test_results`) y es el que
deriva `generate-execution-report.mjs`. Sin corrida real no hay `verdict` ni se evalúan números
hipotéticos: entrega `partial` o `input_required` y explica qué falta.

Turno sin entrega nueva (un agradecimiento, detener algo): `completed` con
`artifacts: []` y `data: null`. No repitas una entrega de un turno anterior, porque se contaría dos
veces. Si en este turno creaste o modificaste archivos, sí es una entrega: decláralos con sus datos
aunque ya los hayas entregado antes.

Un saludo o un pedido que todavía no dice qué hacer no es un turno sin entrega: cierra en
`input_required`, porque esperas la respuesta del usuario.

#### El `summary`

Una frase corta con lo que recibió el usuario (el contenido o el resultado), no cómo trabajaste ni a
quién derivaste. Sin rutas, nombres de skills ni prefijos como "Resumen:".

- Bien: "Pruebas unitarias del módulo de pagos con 96 % de cobertura."
- Mal: "Se escribieron tests en src/pagos/pagos.test.ts y la cobertura quedó en coverage/lcov.info."

No expliques el bloque ni te refieras a él. El hook del proyecto lo valida al cerrar el turno; si
llega inválido, recibirás los errores: corrígelo y vuelve a cerrar con el bloque completo.

#### Qué reporta Unitarias

**Tarea.** Con artefactos, `data.task` es obligatorio y define qué archivos declaras:

| `task` | Artefactos |
|---|---|
| `design` | `test_cases` o `test_plan`, con `data.design`. |
| `implement` | `test_code` y el CTRF (`test_results`) de su verificación. |
| `review` | `report`. |
| `diagnose` | `diagnostic` o `report`. |
| `execute` y `report` | El CTRF (`test_results`) y el `report`. |

- Una revisión o un diagnóstico pedidos en el chat van con `data: {task: "review"}` o
  `{task: "diagnose"}` y sin artefactos. Un diseño pedido solo en el chat va con
  `data: {task: "design"}`, sin `design` ni artefactos: el diseño va en la respuesta.
- Si declaras artefactos, deben ser del tipo de la tarea.
- El alcance acordado va en un archivo de casos `.json` (`test_cases`), no dentro del bloque.
- `artifacts[].kind` usa los tipos de `artifactKinds` en `contracts/qa-policy.json`, nunca otros
  (`code`, `spec`, `file`…): `test_code` para el código de prueba, `test_results` para el CTRF,
  `test_cases` para el archivo de casos, `coverage_report` para el reporte nativo de cobertura y `report` para el reporte.

**Campos de `data`.** Solo admite `task`, `design`, `coverage`, `targetOverride`, `coverageTargetRequired`, `exitCriteria`, `evidencePolicy` y `metrics`; no
inventes otros (`cases`, `deliverables`, `reportFormat`…).

- `design`: `{requirements, cases, exclusions}`; cada caso con `id`, `requirements` y `expectedResult`.
- `coverage`: `null` sin medición. Con medición, `{scope, include?, exclude?}` y un solo artefacto
  `coverage_report` con el archivo nativo del runner.
- `targetOverride` va junto a `coverage` y es `null` salvo pedido explícito de otra meta
  (`{value, reason}`).
- `coverageTargetRequired: true` cuando alcanzar la meta es parte del encargo.
- `exitCriteria` y `evidencePolicy`: solo con un CTRF.
- `evidencePolicy` tiene siempre esta forma:
  `{"level": "unit", "required": ["raw_results"], "override": null}`.
- No copies `evidencePolicy.defaults` de `contracts/qa-policy.json`: esos son los valores por
  nivel, no el campo de la entrega.

**Métricas.** En `completed` y `partial`, cuenta sobre lo que entregaste en este turno.

- Las del diseño las cuentas sobre `data.design`.
- Las de la corrida y las de cobertura (`source: machine_report`) las copias del CTRF y del
  reporte de cobertura. El validador las recalcula desde esos archivos.

| Métrica | Qué cuenta | Cuándo va en 0 |
|---|---|---|
| `product.requirementsTotal` | Requisitos de `design.requirements`. | Nunca; sin diseño se omite. |
| `product.requirementsExcluded` | Exclusiones de `design.exclusions`. | No excluiste requisitos. |
| `product.casesDesigned` | Casos de `design.cases`. | Nunca; sin diseño se omite. |
| `product.casesDesigned.<nivel>` | Casos de cada nivel (`browser`, `api`, `unit`) según su `level`. | Nunca; solo se declaran los niveles con casos. |
| `product.requirementsCoveredPercent` | Requisitos con caso ÷ (total − excluidos) × 100. | Ningún requisito tiene caso. Se omite si todos están excluidos. |
| `product.casesPlanned` | Casos del archivo de casos más los del CTRF. | Nunca; sin archivo de casos se omite. |
| `product.casesExecuted` | Aprobados más fallidos. | Ningún caso corrió. |
| `product.casesExecutedPercent` | Previstos ejecutados ÷ previstos × 100. | Ningún previsto corrió. |
| `product.casesPassedPercent` | Aprobados ÷ ejecutados × 100. | Ninguno aprobó. Se omite con 0 ejecutados. |
| `product.casesExecuted.passed` | Casos aprobados. | Ninguno aprobó. |
| `product.casesExecuted.failed` | Casos fallidos. | Ninguno falló. |
| `product.casesExecuted.blocked` | Casos bloqueados. | Ninguno quedó bloqueado. |
| `product.casesPlanned.notRun` | Previstos que no aparecen en el CTRF. | Todos los previstos corrieron. |
| `product.unitCoverageTargetPercent` | La meta: 95, o `targetOverride.value`. | Nunca; con `coverage: null` se omite. |
| `product.unitLineCoveragePercent` | Cobertura de líneas del resumen del runner para el alcance medido. | Ninguna línea cubierta. Se omite si el runner no la reporta. |
| `product.unitBranchCoveragePercent` | Cobertura de ramas, igual que la de líneas. | Ninguna rama cubierta. |
| `product.unitFunctionCoveragePercent` | Cobertura de funciones, igual que la de líneas. | Ninguna función cubierta. |
| `product.unitStatementCoveragePercent` | Cobertura de sentencias, igual que la de líneas. | Ninguna sentencia cubierta. |

El validador rechaza la métrica que no cuadra, la que falta o la que no tiene respaldo; el error dice
el número real. Los porcentajes admiten medio punto de redondeo: 2 de 3 es 66.7 o 67.
Una revisión, un diagnóstico sin cobertura o un saludo no llevan métricas.
Detalle en [métricas QA](../ranger/references/qa-output.md#métricas-de-cada-entrega).

#### Ejemplos

Implementación con corrida y cobertura:

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "qa-ranger-unitarias",
      "status": "completed",
      "verdict": "GO",
      "summary": "Dos pruebas unitarias de precios aprobadas, con 97,5 % de cobertura de líneas.",
      "checks": [
        { "id": "scope_defined", "passed": true, "evidence": "Funciones del módulo de precios, sin integración." }
      ],
      "artifacts": [
        { "id": "tests", "kind": "test_code", "path": "resources/qa/unit-tests/implementacion/tests.md" },
        { "id": "ctrf", "kind": "test_results", "path": "resources/qa/unit-tests/run-unitarias/ctrf.json", "mediaType": "application/json" },
        { "id": "coverage", "kind": "coverage_report", "path": "resources/qa/unit-tests/run-unitarias/coverage-summary.json", "mediaType": "application/json" },
        { "id": "report", "kind": "report", "path": "resources/qa/unit-tests/implementacion/report.md" },
        { "id": "casos", "kind": "test_cases", "path": "resources/qa/unit-tests/implementacion/expected-cases.json", "mediaType": "application/json" }
      ],
      "pending": [],
      "data": {
        "task": "implement",
        "coverageTargetRequired": true,
        "coverage": { "scope": "src/pricing" },
        "targetOverride": null,
        "exitCriteria": [
          { "id": "unitarias", "status": "met", "evidence": "Las dos pruebas unitarias pasaron." }
        ],
        "evidencePolicy": { "level": "unit", "required": ["raw_results"], "override": null },
        "metrics": {
          "product.casesPlanned": 2,
          "product.casesExecuted": 2,
          "product.casesExecutedPercent": 100,
          "product.casesPassedPercent": 100,
          "product.casesExecuted.passed": 2,
          "product.casesExecuted.failed": 0,
          "product.casesExecuted.blocked": 0,
          "product.casesPlanned.notRun": 0,
          "product.unitCoverageTargetPercent": 95,
          "product.unitLineCoveragePercent": 97.5,
          "product.unitBranchCoveragePercent": 95,
          "product.unitFunctionCoveragePercent": 100,
          "product.unitStatementCoveragePercent": 97.5
        }
      }
    }
  ]
}
[/CONTRATO_SALIDA]
```

Diagnóstico de cobertura sin implementar:

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "qa-ranger-unitarias",
      "status": "completed",
      "summary": "Diagnóstico terminado: líneas (77,6 %) y ramas (60 %) por debajo de la meta del 95 %.",
      "checks": [
        { "id": "scope_defined", "passed": true, "evidence": "Módulo de descuentos, sin los archivos de prueba." }
      ],
      "artifacts": [
        { "id": "coverage", "kind": "coverage_report", "path": "resources/qa/unit-tests/diagnostico/coverage-summary.json", "mediaType": "application/json" },
        { "id": "diagnostic", "kind": "diagnostic", "path": "resources/qa/unit-tests/diagnostico/diagnostic.md" },
        { "id": "plan", "kind": "coverage_plan", "path": "resources/qa/unit-tests/diagnostico/plan.md" }
      ],
      "pending": [
        { "description": "Implementar los casos del plan de mejora y volver a medir.", "owner": "QA" }
      ],
      "data": {
        "task": "diagnose",
        "coverage": { "scope": "descuentos.mjs" },
        "targetOverride": null,
        "metrics": {
          "product.unitCoverageTargetPercent": 95,
          "product.unitLineCoveragePercent": 77.6,
          "product.unitBranchCoveragePercent": 60,
          "product.unitFunctionCoveragePercent": 100,
          "product.unitStatementCoveragePercent": 77.6
        }
      }
    }
  ]
}
[/CONTRATO_SALIDA]
```

Más resultados de referencia en `contracts/examples/`.
<!-- FIN personalización personalsoft-desktop-agent -->

## Paso 0 — Identificar el runner y la cobertura (obligatorio)

Las unitarias **mantienen el runner del stack**. Antes de escribir una línea,
identifica cuál usa el proyecto y cómo mide cobertura:

| Señal | Runner | Cobertura |
|---|---|---|
| `vitest` en `package.json`, `vitest.config.*` | Vitest | `@vitest/coverage-v8` o `-istanbul` |
| `jest` en `package.json`, `jest.config.*` | Jest | `--coverage` (Istanbul) |
| `node:test` en las pruebas, sin otro runner | Node.js test runner | `--experimental-test-coverage` |
| `pytest.ini`, `[tool.pytest]`, `conftest.py` | pytest | `pytest-cov` / coverage.py con `--branch` |
| `junit-jupiter` en `pom.xml`/`build.gradle` | JUnit 5 | JaCoCo |
| `*.Tests.csproj` con xunit/nunit/mstest | xUnit/NUnit/MSTest | coverlet (Cobertura) |

Si hay varios runners, resuelve cuál corresponde al alcance solicitado. En un proyecto
sin runner, propone el nativo del stack y confirma antes de instalarlo. No migres
de runner ni impongas uno por palabras genéricas del encargo.
Para comandos, formatos de reporte y métricas soportadas lee
[runners y cobertura](references/01-runners-y-cobertura.md).

Si existe `resources/qa/project-context.md` (Paso 0.4 de Ranger), léelo y actualiza
solo la parte del runner y la cobertura que hayas verificado.

## Flujo de trabajo

Identifica el tipo de tarea y lee **solo** los recursos que necesita.

| Tarea | Recursos a leer |
|---|---|
| Diseñar casos unitarios desde requisitos o HU | 02 |
| Escribir o completar pruebas unitarias | 01, 02 |
| Medir cobertura o diagnosticar huecos | 01, luego `scripts/unit_report.py coverage` |
| Subir cobertura hasta la meta | 01, 02, 03 |
| Revisar una suite unitaria existente | 03 |
| Registrar la verificación de una corrida | 01, luego `scripts/unit_report.py junit` |

### Al escribir pruebas

1. **Entiende el comportamiento antes que el código.** Reglas, entradas válidas e
   inválidas, errores esperados y límites. Si falta una regla de negocio, pregúntala;
   no la deduzcas de la implementación.
2. **Diseña los casos** con partición de equivalencia, valores límite y caminos de
   error ([diseño de casos](references/02-diseno-de-casos.md)). Cubre siempre el camino
   feliz, cada rechazo y cada límite que cambia el resultado.
3. **Identifica cada caso** con su ID y prioridad en el nombre de la prueba,
   `UT-01 [high] [RF-02] <comportamiento>`, y añade HU/CA/RF solo cuando existan en la fuente.
4. **Aísla la unidad:** sin red, base de datos ni reloj real. Usa dobles de prueba
   solo para dependencias externas a la unidad; nunca simules la unidad que afirmas verificar.
5. **No toques el código bajo prueba** para subir la cobertura, salvo que el encargo
   lo pida. Si una rama es inalcanzable o un defecto impide probarla, regístralo.
6. **Ejecuta y mide**: corre el runner con cobertura y reporter CTRF, o convierte
   su JUnit XML a CTRF. Conserva ambos reportes en `resources/qa/unit-tests/<runId>/`.
   Declara el CTRF como `test_results` y la cobertura nativa como `coverage_report`.
   Usa `coverage: {scope: "<unidad>"}` y `targetOverride: null`; el validador calcula
   los conteos. Declara los casos acordados en el archivo de casos `.json` (`test_cases`)
   y `evidencePolicy` de nivel `unit`. No transcribas ejecución ni verificación.
   Excluye los archivos de prueba de la medición. Itera sobre los huecos hasta la
   meta o hasta documentar por qué no se alcanza.
<!-- INICIO personalización personalsoft-desktop-agent (no viene de kit-ia, no sincronizar hacia kit-ia) -->
7. **Cierra el vínculo caso → spec (obligatorio, sin que el usuario lo pida)**: en cada `resources/qa/<feature>/<CASO>/test-case.md` de un caso automatizado, reemplaza la línea "Ruta del spec automatizado: pendiente (propuesta: …)" por la ruta REAL del archivo que escribiste, sin tocar los demás campos del diseño. Sin esa ruta el caso no se ejecuta desde PAP y el validador rechaza la entrega.
<!-- FIN personalización personalsoft-desktop-agent -->

### Al medir la cobertura

- La meta es 95% en **cada** métrica que el runner soporta (`unitCoverage` de la
  política). Solo cambia por solicitud explícita, en `targetOverride: {value, reason}`.
- El validador identifica las métricas en el reporte nativo; el resto queda `null`.
  Declara en `data.metrics` los porcentajes que da el resumen del runner y omite los que no reporta.
  Un denominador cero o una métrica faltante no acredita la meta.
- `coverageTargetRequired: true` cuando alcanzar la meta forma parte del encargo.
- La cobertura unitaria no incluye integración ni E2E. Si el proyecto mezcla niveles
  en un solo reporte, sepáralos o declara la medición como no unitaria.
- No encontrar pruebas no es 0%: la cobertura es desconocida (`coverage: null`).

### Al revisar pruebas existentes

Ejecuta la suite si el entorno lo permite y revisa contra el
[checklist de revisión](references/03-revision-y-antipatrones.md). Entrega hallazgos
priorizados (Bloqueante / Mayor / Menor) con la corrección concreta de cada uno.
Una revisión no implementa los cambios salvo que el encargo lo pida.

## Formato de entrega

- Árbol de archivos primero (cuando son 3+ archivos), luego cada archivo completo.
- Nombres de prueba y comentarios en español salvo convención del equipo.
- Comando exacto para ejecutar las pruebas con cobertura.
- Tabla final por métrica: cubierto/total, porcentaje y si alcanza la meta.

## Reglas de exactitud

- No inventes opciones de runners ni de herramientas de cobertura. Si no estás seguro
  de que una opción exista en la versión del proyecto, verifícala con `--help` o su documentación.
- Conserva los archivos nativos del runner; no transcribas conteos desde la consola.
- Una suite vacía, solo omitida o que solo compila no acredita verificación.

## Recursos

- `references/01-runners-y-cobertura.md` — comandos por runner, formatos de reporte, métricas soportadas y exclusiones.
- `references/02-diseno-de-casos.md` — técnicas de diseño, dobles de prueba, determinismo y trazabilidad.
- `references/03-revision-y-antipatrones.md` — checklist de revisión y antipatrones con su corrección.
- [references/04-patrones-javascript.md](references/04-patrones-javascript.md) — factories, Jest/RTL, MSW, asincronía y snapshots.
- [references/05-buenas-practicas-javascript.md](references/05-buenas-practicas-javascript.md) — testeabilidad, aislamiento, mantenimiento y depuración.
- [references/06-ejemplos-y-organizacion.md](references/06-ejemplos-y-organizacion.md) — ejemplos React y organización/configuración de cobertura.
- [references/07-accesibilidad-componentes.md](references/07-accesibilidad-componentes.md) — jest-axe y RTL para componentes aislados.
- `scripts/unit_report.py` — utilidad Python de análisis para uso independiente; sus bloques antiguos no son datos del contrato vigente.
- `contracts/read-coverage.mjs` — lee cobertura nativa para el contrato en Node.

## Evaluación

Los casos están en [evals/evals.json](evals/evals.json). El
[harness QA](../ranger/references/evaluations.md) separa el encargo y los
fixtures de los oráculos, y distingue comprobación automática de evaluación con agente.
