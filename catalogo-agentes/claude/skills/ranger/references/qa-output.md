# Contrato de salida QA: datos y validación

Este documento explica cómo la sesión entrega resultados al aplicar una skill QA.
La sesión que coordina conserva un resultado por capacidad aplicada: cuando hace
trabajo propio siguiendo Ranger, lo identifica como la skill `ranger`.
El [contrato común](../../../contracts/output/README.md#términos-para-leer-esta-documentación)
define host, agente, invocación, artefacto y normalización antes de describir sus campos.

Las ocho skills QA tienen contrato, política QA (`contracts/qa-policy.json`) y validador propios.
Ninguna hereda ni comparte los de otra skill.
Todas utilizan el [resultado común 0.2.0](../../../contracts/output/README.md).
Antes de producir un resultado, lee su
[esquema](../../../contracts/output/schema/result.schema.json): define los campos
y estados compartidos. Los archivos `contracts/output-contract.json`  definen
condiciones de aceptación, la métrica principal y cómo se muestra el resultado.
El schema común define la estructura del objeto emitido; QA añade las reglas de dominio.

## Términos QA

- **QA:** aseguramiento de calidad. En estas skills incluye diseño, revisión, ejecución y evaluación de pruebas.
- **UI:** interfaz con la que interactúa el usuario, como una pantalla web.
- **API:** interfaz que permite a un programa solicitar datos u operaciones a otro.
- **E2E:** prueba de un flujo completo y de la integración que se declara bajo prueba.
- **Suite:** conjunto de pruebas. El **runner** es el programa que las ejecuta.
- **Runbook:** documento con los pasos, datos y resultados esperados para ejecutar casos de prueba.
- **Locator:** expresión que identifica un elemento de la interfaz para interactuar con él o comprobarlo.
- **Aserción:** comprobación de un resultado esperado. Una aserción **web-first** reintenta hasta cumplirse o agotar su tiempo límite.
- **Trace:** registro de una ejecución que permite inspeccionar acciones, estados y peticiones al diagnosticar un fallo.
- **Fixture:** datos o recursos preparados para una prueba. En Playwright también designa el mecanismo que los crea y libera.
- **Worker:** proceso que ejecuta pruebas. Varios workers permiten ejecutar pruebas en paralelo.
- **Mock:** sustituto controlado de una dependencia. Sus resultados no demuestran el funcionamiento de la dependencia real.
- **Flaky:** prueba cuyo resultado cambia entre ejecuciones sin un cambio que lo justifique.
- **RTM:** matriz de trazabilidad que vincula requisitos, criterios de aceptación, casos y resultados.
- **HU y CA:** historia de usuario y criterio de aceptación. Sus IDs deben proceder de las fuentes del encargo.
- **Línea Base:** archivo que conserva versiones, configuración, decisiones y pendientes del proyecto de pruebas entre sesiones.
- **Scaffold:** conjunto inicial de archivos generado para preparar un proyecto. Requiere configurar dependencias, entorno y datos antes de ejecutar pruebas.
- **GO / NO-GO:** recomendación sobre la entrega evaluada. Completar una revisión o un reporte no implica obtener GO.

## Aplicación

1. Comprueba las precondiciones del contrato. Registra cada una en `checks` como
   `{id, passed, evidence}`, con evidencia concreta.
2. Produce el entregable solicitado y conserva las limitaciones en `pending`, cada
   una con su responsable. Una implementación sin ejecución satisfactoria queda
   `partial` o `failed`. Un diagnóstico o reporte puede completarse aunque describa
   resultados negativos. Usa `input_required` cuando falte información del usuario.
3. Usa en `capabilityId` la skill que produce este resultado (`ranger`,
   `qa-ranger-plan-pruebas`, `qa-ranger-casos-prueba`, `qa-ranger-playwright`, `qa-ranger-karate`,
   `qa-ranger-unitarias`, `qa-ranger-selenium` o `qa-ranger-jmeter`).
   No escribas identidad, tiempos ni costos: el hook los asigna.
4. Cierra la respuesta con un único bloque, fuera de bloques de código Markdown, con un
   resultado por cada skill QA aplicada en el turno, en orden de ejecución:
   `[CONTRATO_SALIDA]`, en la línea siguiente `{"contractVersion":"0.2.0","results":[ ... ]}`
   y después `[/CONTRATO_SALIDA]`. `contractVersion` va solo en el bloque.
   Omite `metrics` y declara tus métricas en `data.metrics` (ver
   [Métricas de cada entrega](#métricas-de-cada-entrega)). Al cerrar el turno, el hook del
   proyecto valida el bloque y te devuelve los errores si los hay; corrígelo y
   vuelve a cerrar con el bloque completo.
5. Validar estructura y aritmética no
   demuestra que la evidencia declarada sea verdadera o el análisis correcto.

Cada invocación conserva su resultado. Los planes declaran estrategia; los casos miden diseño. Las ejecuciones miden casos ejecutados.
Las unitarias miden su cobertura propia. No mezcles esos porcentajes.

Para un archivo local, el artefacto tiene únicamente `id`, `kind` y `path`:
`{"id": "plan", "kind": "test_plan", "path": "resources/qa/<feature>/test-plan.md"}`.
Nunca uses `content`: el contenido va en un archivo. Usa exactamente una ubicación por artefacto (`path` o `uri`).

## Datos de cada skill

`qa-ranger-plan-pruebas` exige `data: {requirements, exclusions, metrics}`.
`qa-ranger-casos-prueba` exige `data: {requirements, cases, exclusions, metrics}`.
El plan declara `deliverables: ["test_plan"]`; los casos declaran
`deliverables: ["test_runbook"]`.
Una evaluación corrobora la selección con la opción `expectedDeliverables`.
El plan del feature se guarda en `resources/qa/<feature>/test-plan.md`. La matriz de cada
feature se guarda en `resources/qa/<feature>/cases.md` y enlaza a cada
`./<CASE-ID>/test-case.md` de `resources/qa/<feature>/<CASE-ID>/test-case.md`.
Si la revision o el diagnostico se entregan como archivo, guardalos en
`resources/qa/<feature>/review.md` o `resources/qa/<feature>/diagnostic.md`.

En `ranger`, `qa-ranger-playwright`, `qa-ranger-karate`, `qa-ranger-unitarias`, `qa-ranger-selenium` y `qa-ranger-jmeter`, `data.task` es obligatorio cuando hay artefactos (un saludo o una respuesta en el chat sin artefactos no lo necesita):
`design`, `implement`, `review`, `diagnose`, `execute` o `report`.
El resto de campos depende de la tarea:

| Campo | Uso |
|---|---|
| `design` | `{requirements, cases, exclusions}`; campos de diseño de casos |
| `coverage` y `targetOverride` | Medición unitaria y ajuste explícito de la meta; se declaran juntos |
| `coverageTargetRequired` | Booleano: alcanzar la meta unitaria forma parte del encargo |
| `exitCriteria` | Criterios `{id, status, evidence}` evaluados |
| `evidencePolicy` | Política de evidencia recibida del encargo |
| `metrics` | Métricas de la entrega; ver [Métricas de cada entrega](#métricas-de-cada-entrega) |

Los campos pueden combinarse en una misma entrega de la skill `ranger`. Se omiten cuando
no aplican. Una entrega documental puede usar `data: {task: "diagnose"}`. Los documentos conservan
las otras mediciones y conclusiones. El validador rechaza campos desconocidos.

Para un diagnóstico sin ejecutar pruebas ni disponer de reportes previos,
usa `data: {task: "diagnose"}` y guarda stack, hallazgos, riesgos y acciones en el informe
Markdown. No encontrar tests no es una medición del 0%: la cobertura es desconocida.

`data: null` permite reportar una entrega incompleta cuando aún no hay datos.
Los artefactos tienen los tipos indicados en la política QA de cada skill (`contracts/qa-policy.json`). Los documentos y copias
de evidencia locales van en `resources/qa/`. `test_code` conserva la estructura
del proyecto. El validador comprueba que los archivos existan dentro del proyecto.

### Plan y casos

`requirements` contiene IDs únicos. En la salida de casos, cada caso declara
`{id, requirements: [IDs], expectedResult, level}` y cada exclusión `{requirement, reason}`.
`level` es `browser`, `api` o `unit`: el host cuenta los casos de cada nivel.
Para terminar, cada requisito tiene caso o exclusión justificada y existen
el documento solicitado en `deliverables`. Las exclusiones
permanecen en el denominador de cobertura.
Si `requirements_available` no tiene `passed: true`, `data` debe ser `null` y
`artifacts` debe estar vacío: las preguntas y los temas pendientes de definición
se registran en `pending`. No se entregan planes ni runbooks sin requisitos.
El resultado no genera métricas de requisitos hasta disponer de ellos.
Ejemplos: [plan](../../qa-ranger-plan-pruebas/contracts/examples/qa-ranger-plan-pruebas-completo.json),
[casos](../../qa-ranger-casos-prueba/contracts/examples/qa-ranger-casos-prueba-completo.json) y
[solicitud de requisitos](../../qa-ranger-plan-pruebas/contracts/examples/qa-ranger-plan-pruebas-sin-requisitos.json).

### Unitarias

`coverage` es `null` sin medición. Si existe, declara `{scope, include?, exclude?}`
y un solo artefacto `coverage_report` con `path` al archivo nativo del runner.
El validador lee LCOV, Istanbul json-summary, Cobertura XML o JaCoCo XML y con ellos
comprueba los porcentajes que declaras en `data.metrics`, copiados del resumen del runner.
`include` y `exclude` filtran archivos de LCOV e Istanbul; para XML delimita el
alcance al generar el reporte. El alcance debe ser exclusivamente unitario.
Las métricas faltantes y los denominadores cero no acreditan la meta.
La comparación usa la razón sin redondear.

La meta predeterminada es 95% en cada métrica soportada. Solo cambia por solicitud
explícita, registrada en `targetOverride: {value, reason}`. Normalmente es `null`.
`coverageTargetRequired: true` exige acreditar esa meta para completar el encargo.
Se omite o es `false` cuando alcanzar la meta no forma parte de la entrega.
Un diagnóstico puede terminar con cobertura insuficiente o desconocida.
[Ejemplo](../contracts/examples/ranger-unitarias.json).

### Verificación de pruebas implementadas

La verificación se deriva de los casos del CTRF declarado como `test_results`.
Al menos un test pasado y cero fallos acreditan verificación satisfactoria.
Una suite vacía o solo omitida no acredita éxito. No uses `data.verification`.
Una implementación (`task: "implement"`) necesita verificación satisfactoria.
En Ranger también se exige al entregar `test_code`. Los cambios ejecutables
solicitados forman parte de una tarea `implement`. Compilar o pasar un linter
no acredita pruebas ejecutadas.

### Ejecución y reporte

Todas las skills QA entregan su corrida como CTRF (<https://ctrf.io>).
Playwright usa `playwright-ctrf-json-reporter`; otros runners usan su reporter CTRF
o convierten el reporte nativo. Conserva también el original. Declara el CTRF
como artefacto `test_results` y no transcribas casos ni conteos:

```json
{"id": "ctrf", "kind": "test_results", "path": "resources/qa/<feature>/reports/<runId>/ctrf.json", "mediaType": "application/json"}
```

El validador lee del CTRF cada caso, su proyecto de navegador (`browser` o el
primer elemento de `suite` cuando no hay `browser`), estado,
reintentos y adjuntos (video, trace y screenshot). Los adjuntos deben existir en
`resources/qa/`. El ID y la prioridad salen del título (`TC-01 [critical] …`), de las
anotaciones `case` y `priority` o de los tags. Un caso sin ID o prioridad verificable
cuenta como error de la corrida. Fuera del nivel de navegador, una jerarquía
de clases en `suite` no se interpreta como proyecto: se usa `browser` explícito
o el proyecto vacío. En `data` declaras solo lo que el reporte no sabe:
`{task, expected, exitCriteria, evidencePolicy}`. `expected` es la lista acordada en el
plan (`null` si se desconoce) y `exitCriteria`, los criterios de salida evaluados.
Las métricas de la corrida que declaras salen de ese CTRF y viajan con fuente `machine_report`.
[Ejemplo](../../qa-ranger-playwright/contracts/examples/qa-ranger-playwright-ejecucion.json).

No declares `data.execution` ni `data.verification`: el validador los rechaza.
El CTRF aporta casos, estados, reintentos y adjuntos. Para unitarias sin IDs del plan,
el nombre del test conserva su identidad y la prioridad predeterminada es `medium`.
Los prefijos adicionales `UT-` y `PERF-` identifican unitarias y rendimiento.
No reconstruyas un CTRF a mano desde una descripción del agente.

El validador deriva ejecución, aprobación, omitidos, bloqueos y reintentos.
Un crítico faltante/omitido, corrida vacía, error global o criterio incumplido
impide `GO`. Alcance desconocido o evidencia incompleta impide un `GO` limpio.
Un reporte terminado con `NO-GO` es válido: el exit code del validador no es un
gate de release. [Ejemplo](../contracts/examples/ranger-ejecucion.json).

Contrasta los conteos con el runner y el plan.
[`generate-execution-report.mjs`](../scripts/generate-execution-report.mjs)
genera el reporte Markdown. El reporte puede listar los casos; su veredicto es
el que deriva el generador, no uno redactado aparte. El contrato referencia el
CTRF y no duplica esa lista. `validate.mjs` valida el resultado JSON.
Ambos usan las mismas reglas de `qa.mjs` y `qa-policy.json`. El reporte puede
consumir directamente `--result <resultado.json>`. Para un CTRF suelto usa
`--ctrf <ctrf.json>` con `--expected <casos.json>`, `--exit-criteria <criterios.json>`
y `--evidence-policy <politica.json>` cuando apliquen. Sin alcance previsto o
criterios acreditados no se emite un GO limpio.

### Métricas de cada entrega

Declara en `data.metrics` cada métrica de lo que entregaste: un objeto id → número, con los
ids de `metrics` de tu output-contract.json. El validador la recalcula
desde la entrega y rechaza la que no cuadra, la que falta o la que no tiene respaldo.
Los porcentajes admiten medio punto de redondeo: 2 de 3 es 66.7 o 67.

| Entrega | Métricas | Cómo se cuentan |
|---|---|---|
| Plan (`qa-ranger-plan-pruebas`) | `product.requirementsInScope`, `product.requirementsExcluded` | Requisitos menos exclusiones; exclusiones. |
| Diseño de casos (`data.design`, o `data` en `qa-ranger-casos-prueba`) | `product.requirementsTotal`, `product.requirementsExcluded`, `product.casesDesigned`, `product.requirementsCoveredPercent`, `product.casesDesigned.<nivel>` | Cobertura = cubiertos ÷ (total − excluidos) × 100. Por nivel (`browser`, `api`, `unit`), solo los niveles con casos. |
| Corrida con CTRF (`test_results`) | `product.casesPlanned`, `product.casesExecuted`, `product.casesExecutedPercent`, `product.casesPassedPercent`, `product.casesExecuted.passed`, `product.casesExecuted.failed`, `product.casesExecuted.blocked`, `product.casesPlanned.notRun` | Sobre los casos del archivo de casos más los del CTRF: un previsto que no está en el CTRF es `notRun`. Ejecutados = aprobados + fallidos. Ejecución = previstos ejecutados ÷ previstos × 100. Aprobación = aprobados ÷ ejecutados × 100. |
| Cobertura (`data.coverage`) | `product.unitCoverageTargetPercent`, `product.unitLineCoveragePercent`, `product.unitBranchCoveragePercent`, `product.unitFunctionCoveragePercent`, `product.unitStatementCoveragePercent` | La meta es 95 o `targetOverride.value`. Los porcentajes, los del resumen del runner para el alcance medido. |

- Sin con qué calcularla, la métrica se omite o va en `null`: alcance sin archivo de casos,
  0 casos ejecutados, todos los requisitos excluidos, una métrica que el runner no reporta
  o `coverage: null`.
- Una revisión, un diagnóstico sin cobertura o un saludo no llevan `metrics`.
- Ejemplo de una corrida con 2 previstos y 1 ausente del CTRF:
  `"metrics": {"product.casesPlanned": 2, "product.casesExecuted": 1, "product.casesExecutedPercent": 50, "product.casesPassedPercent": 100, "product.casesExecuted.passed": 1, "product.casesExecuted.failed": 0, "product.casesExecuted.blocked": 0, "product.casesPlanned.notRun": 1}`.

## Tareas y cierre

- `design`: casos diseñados con trazabilidad. Sin ejecución, verificación ni cobertura.
  Playwright, Karate, Selenium y JMeter requieren `design` y un artefacto `test_cases` o `test_plan`.
- `implement`: código y verificación satisfactoria. Playwright, Karate, Selenium y JMeter requieren
  además la corrida CTRF, con alcance
  completo y evidencia por caso. Sin entorno, conserva el código y entrega
  `partial` o `failed`, indicando el pendiente.
- `review` / `diagnose`: informe de hallazgos. Pueden completar aunque encuentren
  defectos. No inventes resultados de ejecución para cerrar la revisión.
- `execute`: resultados y reporte. `completed` exige alcance conocido no vacío,
  todos los casos previstos ejecutados, sin bloqueados/omitidos ni errores globales,
  y evidencia obligatoria completa. Casos fallidos pueden dar `NO-GO` con una
  ejecución completa: el estado expresa trabajo terminado, no aprobación del release.
- `report`: evaluación de resultados existentes. Puede completar con ejecución
  incompleta o evidencia faltante, conservando las brechas y la recomendación.
  Todas las capacidades requieren el CTRF (`test_results`) y un `report`.

## Política de evidencia y delegación

La política se resuelve antes de ejecutar, también sin carpeta de resultados.
El encargo explícito prevalece sobre los valores compartidos. Las plantillas
se adaptan a esa decisión y nunca reducen la retención por estar en CI.

Si una guía o ejemplo recomienda conservar menos evidencias, aplica la política
resuelta. Esa recomendación no autoriza una excepción al encargo. Antes de
ejecutar, comprueba que la configuración de la suite conserva las evidencias
exigidas también para los casos exitosos.

`data.evidencePolicy` contiene:

```json
{"level": "browser", "required": ["video", "trace", "screenshot"], "override": null}
```

Los valores predeterminados de la política QA (`contracts/qa-policy.json`) exigen video,
trace y screenshot por caso de navegador, incluidos los exitosos. Para API y
unitarias exigen `raw_results`. No se exige video. `required` puede añadir
`log` u otros tipos admitidos. Si se reduce el conjunto predeterminado,
`override: {"reason": "instrucción explícita del encargo"}` es obligatorio.
No inventes la excepción. Para suites mixtas separa resultados por nivel de
prueba e invocación, conservando sus IDs y fuentes originales.

`cases[].evidence` referencia artefactos del tipo solicitado, no cualquier
informe. Los videos, traces y screenshots se entregan como `path` o `uri`,
nunca como texto inline. Un caso sin la evidencia solicitada impide cerrar
`completed`; se detecta comparando lo solicitado con los artefactos capturados.
Validar referencias no demuestra que un archivo sea una captura auténtica.

El agente coordinador pasa a cada skill:
- Objetivo, alcance, tarea, fuentes e IDs de requisitos y casos.
- La política de evidencia resuelta, si aplica.

Cada skill emite su resultado en el contrato de salida único (ya no hay archivos `<capabilityId>-<n>.json`; ver `resources/architecture/output-contract-plan.md`). Ranger no
reescribe el resultado de Playwright o Karate como propio. En uso directo,
la skill resuelve la política con el encargo y los valores compartidos.
Una evaluación puede corroborarla con la opción `expectedEvidencePolicy`:
contiene el objeto `evidencePolicy` que pasó a la skill. Esto exige
la misma política cuando hay ejecución y evita aceptar una reducción unilateral.
`expectedTask: "execute"` corrobora también la tarea encargada para impedir
que se cierre cambiándola por un reporte. Una entrega incompleta sin datos de
corrida puede validarse sin inventar ejecución. Conserva los pendientes.

Ejemplos ficticios:
[Playwright: diseño](../../qa-ranger-playwright/contracts/examples/qa-ranger-playwright-diseno.json),
[Playwright: ejecución](../../qa-ranger-playwright/contracts/examples/qa-ranger-playwright-ejecucion.json),
[Karate: revisión](../../qa-ranger-karate/contracts/examples/qa-ranger-karate-revision.json),
[Karate: implementación pendiente](../../qa-ranger-karate/contracts/examples/qa-ranger-karate-sin-ejecucion.json),
[Selenium: ejecución](../../qa-ranger-selenium/contracts/examples/qa-ranger-selenium-ejecucion.json),
[Selenium: sin entorno](../../qa-ranger-selenium/contracts/examples/qa-ranger-selenium-sin-entorno.json),
[JMeter: ejecución](../../qa-ranger-jmeter/contracts/examples/qa-ranger-jmeter-ejecucion.json),
[JMeter: sin entorno](../../qa-ranger-jmeter/contracts/examples/qa-ranger-jmeter-sin-entorno.json).

## Cómo se valida y se muestra el bloque

El bloque `[CONTRATO_SALIDA]` lo valida el hook del contrato al cerrar el turno y PAP lo
muestra como tarjeta; no hay que preparar ningún manifiesto ni carpeta de resultados.
Las opciones `expected*` de `validateResult` (tarea, política de evidencia, entregables y
alcance) las usa solo `scripts/evaluate.mjs`, para comprobar una evaluación contra su encargo.

## Identidad y evidencia de Playwright

Usa títulos `TC-01 [critical] [HU-123][CA-2] <comportamiento>`: `TC` identifica
el caso, HU/CA su trazabilidad y la prioridad su riesgo. También se admiten
anotaciones `case`, `priority` y `req` (el reporter las conserva con `annotations: true`).
No inventes IDs de requisitos. La plantilla de Playwright organiza los adjuntos en
`resources/qa/<feature>/<CASE-ID>/<runId>/<proyecto>/attempt-<n>/`, conservando los originales
en `resources/qa/<feature>/test-results/<runId>/`, y el CTRF en `resources/qa/<feature>/reports/<runId>/ctrf.json`.
El CTRF trae los adjuntos del último intento y los previos con nombres
`attempt-<n>/<adjunto>`; `retries`
cuenta los intentos previos. La lista ejecutada no demuestra por sí sola que el
alcance esté completo: compárala con `expected`, la lista acordada en el plan.

## Uso desde otro programa Node

Otro programa Node (por ejemplo, PAP) puede importar `validateResult(json, {projectRoot, expectedCapabilityId, expectedTask,
expectedEvidencePolicy, expectedDeliverables, expectedScope})` desde
`.claude/contracts/output/validate.mjs`. Es asíncrona, devuelve el mismo JSON que la línea de comandos y una
entrega inválida lanza `ContractError`. `projectRoot` identifica el proyecto y sus artefactos.
