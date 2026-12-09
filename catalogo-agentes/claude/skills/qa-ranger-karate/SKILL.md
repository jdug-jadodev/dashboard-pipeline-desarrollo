---
name: qa-ranger-karate
metadata:
  display-name: "Especialista en pruebas de API (Karate)"
  capability: "Pruebas con Karate"
  capability-summary: "Crea y ejecuta pruebas de servicios y aceptación con Karate, con resultados verificables."
description: 'Diseña, implementa, revisa, ejecuta y migra suites Karate de API y aceptación. Usa esta skill cuando el encargo o el proyecto seleccionan Karate; determina primero versión de Karate, Java y build tool. Los pedidos QA genéricos pasan por Ranger para elegir la herramienta.'
---

# QA Ranger — Karate

Skill para diseñar, escribir, revisar, ejecutar y migrar suites de pruebas con **Karate** (Karate Labs). Produce código ejecutable, no pseudocódigo: features, `karate-config.js`, runners, mocks, simulaciones y pipelines listos para correr.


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
Para navegador conserva video, trace y screenshot de cada caso, también en CI;
para API conserva resultados del runner. En UI Karate, consulta
[los límites y la integración de evidencia](references/13-evidencia-ui.md)
antes de comprometer una ejecución completa. Una reducción requiere instrucción
explícita, registrada en `evidencePolicy.override`.

Lee el [esquema común](../../contracts/output/schema/result.schema.json) y
[tu output-contract.json](contracts/output-contract.json); emite tu propio resultado con
`capabilityId: "qa-ranger-karate"` en el bloque de cierre (abajo).
Los documentos y evidencia van bajo `resources/qa/`; el código conserva la
estructura de la suite. La Línea Base permanece en la raíz del proyecto de pruebas.

Distingue `data.task`: diseño, implementación, revisión, diagnóstico, ejecución
o reporte, según las [reglas de cierre](../ranger/references/qa-output.md#tareas-y-cierre).
Diseñar casos no acredita ejecución. Una implementación sin ejecución verificada
o sin evidencia obligatoria queda `partial` o `failed`. Una revisión terminada
puede encontrar defectos y un reporte puede recomendar `NO-GO`.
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
      "capabilityId": "qa-ranger-karate",
      "status": "completed",
      "verdict": "GO",
      "summary": "Qué recibió el usuario, en una frase.",
      "checks": [{ "id": "scope_defined", "passed": true, "evidence": "..." }],
      "artifacts": [{ "id": "...", "kind": "test_results", "path": "resources/qa/..." }],
      "pending": [{ "description": "...", "owner": "..." }],
      "data": { "task": "execute", "metrics": { "product.casesExecuted": 24 } }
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
  encuentren defectos.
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

- Bien: "Suite de API ejecutada: GO con 24 escenarios aprobados."
- Mal: "Karate corrió src/test/java/api/users.feature y todo pasó."

No expliques el bloque ni te refieras a él. El hook del proyecto lo valida al cerrar el turno; si
llega inválido, recibirás los errores: corrígelo y vuelve a cerrar con el bloque completo.

#### Qué reporta Karate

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
  `test_cases` para el archivo de casos y `report` para el reporte.

**Campos de `data`.** Solo admite `task`, `design`, `exitCriteria`, `evidencePolicy` y `metrics`; no
inventes otros (`cases`, `deliverables`, `reportFormat`…).

- `design`: `{requirements, cases, exclusions}`; cada caso con `id`, `requirements` y `expectedResult`.
- `exitCriteria` y `evidencePolicy`: solo con un CTRF.
- `evidencePolicy` tiene siempre esta forma:
  `{"level": "api", "required": ["raw_results"], "override": null}`.
- No copies `evidencePolicy.defaults` de `contracts/qa-policy.json`: esos son los valores por
  nivel, no el campo de la entrega.

**Métricas.** En `completed` y `partial`, cuenta sobre lo que entregaste en este turno.

- Las del diseño las cuentas sobre `data.design`.
- Las de la corrida (`source: machine_report`) las copias del CTRF. El validador las recalcula desde ese archivo.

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

El validador rechaza la métrica que no cuadra, la que falta o la que no tiene respaldo; el error dice
el número real. Los porcentajes admiten medio punto de redondeo: 2 de 3 es 66.7 o 67.
Una revisión, un diagnóstico sin cobertura o un saludo no llevan métricas.
Detalle en [métricas QA](../ranger/references/qa-output.md#métricas-de-cada-entrega).

#### Ejemplos

Diseño de escenarios en archivo:

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "qa-ranger-karate",
      "status": "completed",
      "summary": "Escenarios de API de pedidos diseñados para sus dos criterios de aceptación.",
      "checks": [
        { "id": "scope_defined", "passed": true, "evidence": "API de pedidos y sus criterios CA-01 y CA-02." }
      ],
      "artifacts": [
        { "id": "cases", "kind": "test_cases", "path": "resources/qa/pedidos/cases.md" }
      ],
      "pending": [],
      "data": {
        "task": "design",
        "design": {
          "requirements": ["CA-01", "CA-02"],
          "cases": [
            { "id": "API-01", "requirements": ["CA-01"], "expectedResult": "201 y el pedido creado en la respuesta." },
            { "id": "API-02", "requirements": ["CA-02"], "expectedResult": "400 con el campo faltante en el error." }
          ],
          "exclusions": []
        },
        "metrics": {
          "product.requirementsTotal": 2,
          "product.requirementsExcluded": 0,
          "product.casesDesigned": 2,
          "product.requirementsCoveredPercent": 100
        }
      }
    }
  ]
}
[/CONTRATO_SALIDA]
```

Suite implementada sin ambiente para ejecutarla:

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "qa-ranger-karate",
      "status": "partial",
      "summary": "Suite de API de pedidos implementada; falta ejecutarla contra el ambiente.",
      "checks": [
        { "id": "scope_defined", "passed": true, "evidence": "API de pedidos y sus escenarios API-01 y API-02." }
      ],
      "artifacts": [
        { "id": "feature", "kind": "test_code", "path": "src/test/java/pedidos/pedidos.feature" }
      ],
      "pending": [
        { "description": "Ejecutar la suite contra el ambiente de QA y conservar los resultados por caso.", "owner": "QA" }
      ],
      "data": {
        "task": "implement"
      }
    }
  ]
}
[/CONTRATO_SALIDA]
```

Más resultados de referencia en `contracts/examples/`.
<!-- FIN personalización personalsoft-desktop-agent -->

## Paso 0 — Determinar la versión de Karate (obligatorio)

Karate tiene **dos líneas incompatibles a nivel de dependencias** y equivocarse aquí rompe todo lo demás. Antes de escribir una sola línea, identifica cuál aplica:

| Señal | Línea |
|---|---|
| `karate-junit6`, `io.karatelabs.core.Runner`, `SuiteResult`, Java 21+, `karate-pom.json`, `karate-boot.js`, `@lock=` | **v2** (2.x, rama `main` actual) |
| `karate-junit5`, `com.intuit.karate.Runner`, `Results`, Java 11/17, `@parallel=false` | **v1** (1.5.x, rama `v1`) |
| Proyecto nuevo, Java 21 disponible | **v2** por defecto |
| Proyecto nuevo, Java 17 (frecuente en banca), scaffold Bancolombia (`gradle gat`), `karate-robot` (desktop) | **v1.5.2** |

Si no hay señales y el usuario no lo dice, pregunta **una sola cosa**: versión de Java del proyecto (y si es Maven o Gradle). Para detalle de dependencias, setup y la matriz de decisión completa lee `references/01-version-y-setup.md`. Si el usuario viene de v1 y quiere pasar a v2, lee `references/11-migracion-v1-v2.md`.

Registra la versión elegida en la Línea Base (ver más abajo) para no volver a preguntar.

## Flujo de trabajo

Identifica el tipo de tarea y lee **solo** los recursos que necesita. No cargues todos.

| Tarea | Recursos a leer |
|---|---|
| Crear proyecto/suite desde cero | 01, 10, luego `scripts/scaffold.py` (usa `templates/`) |
| Escribir pruebas de API (REST, auth, datos) | 02, 03, 04 |
| Generar pruebas desde un OpenAPI/Swagger o una HU | 04, 10 (sección "De especificación a casos") |
| Validar respuestas / esquemas JSON | 03 |
| Mocks, virtualización, contract testing | 05 |
| UI web / pruebas híbridas API+UI | 06 |
| Performance / carga reutilizando features | 07 |
| Kafka, gRPC, WebSocket, BD, SSH, AWS | 08 |
| Runners, paralelismo, tags, reportes, pipelines | 09 |
| Matriz de trazabilidad / evidencia para auditoría | 09 §7 + `scripts/rtm_from_cucumber.py` |
| Revisar/mejorar features existentes | 10 + ejecutar `scripts/lint_features.py` |
| Migrar v1 → v2 | 11 |
| Error al ejecutar, comportamiento extraño | 12 |

### Al escribir pruebas

1. **Entiende el contrato antes que el código.** Endpoint, método, payloads de ejemplo, códigos de estado esperados, reglas de negocio, autenticación. Si falta algo crítico (p. ej. cómo se obtiene el token), pregúntalo; si es menor, asume y declara la suposición en un comentario de la feature.
2. **Diseña los casos** con técnicas reales de prueba (partición de equivalencia, valores límite, negativos, idempotencia, autorización) — ver `references/10-arquitectura-de-suite.md`. Cubre siempre: camino feliz, validaciones de entrada (400/422), autenticación/autorización (401/403), recurso inexistente (404) y al menos un caso de regla de negocio.
3. **Escribe idiomático Karate**, no Java disfrazado:
   - Configuración y URLs en `karate-config.js` por ambiente; nunca URLs ni secretos hardcodeados en features.
   - Token una sola vez por suite con `karate.callSingle()`, no un login por escenario.
   - Aserciones con `match` sobre el objeto completo (`match response == { ... }` con marcadores difusos) en lugar de diez `match response.campo == ...` sueltos.
   - Esquemas reutilizables en archivos `.json` leídos con `read()`.
   - Features auxiliares marcadas `@ignore` e invocadas con `call read(...)`.
   - Datos dinámicos con `Scenario Outline` + `Examples` (tabla, CSV, JSON o `@setup`), no copiar escenarios.
4. **Asegura independencia:** cada escenario crea sus propios datos o los obtiene de un setup idempotente; nada depende del orden de ejecución. Si hay recurso compartido que obliga a serializar, usa `@lock=<nombre>` (v2) o `@parallel=false` (v1).
5. **Valida lo que entregas**: corre `python scripts/lint_features.py <ruta>` sobre las features generadas y corrige los hallazgos antes de entregar. Si hay entorno con Java/Maven disponible y el sistema bajo prueba es accesible, ejecuta las pruebas.
<!-- INICIO personalización personalsoft-desktop-agent (no viene de kit-ia, no sincronizar hacia kit-ia) -->
6. **Cierra el vínculo caso → spec (obligatorio, sin que el usuario lo pida)**: en cada `resources/qa/<feature>/<CASO>/test-case.md` de un caso automatizado, reemplaza la línea "Ruta del spec automatizado: pendiente (propuesta: …)" por la ruta REAL del archivo que escribiste, sin tocar los demás campos del diseño. Sin esa ruta el caso no se ejecuta desde PAP y el validador rechaza la entrega.
<!-- FIN personalización personalsoft-desktop-agent -->

### Al revisar features existentes

Corre el linter (cubre lo mecánico), luego revisa manualmente lo que el linter no ve —dependencias entre escenarios (A8), esquemas duplicados (A9), cobertura negativa faltante— contra la lista de anti-patrones de `references/10-arquitectura-de-suite.md`. Entrega hallazgos priorizados (Bloqueante / Mayor / Menor) con la corrección concreta para cada uno, no solo la descripción del problema.

## Formato de entrega

- Árbol de archivos propuesto primero (cuando son 3+ archivos), luego cada archivo completo.
- Comentarios en las features en español; nombres de `Feature`/`Scenario` en el idioma que use el equipo (por defecto español, con IDs de HU/criterio si existen: `Scenario: [HU-123][CA-2] rechaza monto negativo`).
- Instrucción exacta para ejecutar (`mvn test -Dkarate.env=dev -Dkarate.options="--tags @smoke"` o equivalente Gradle/CLI).
- Si se generan varios archivos, empaquetar en `.zip` con la estructura del proyecto.
- Señala explícitamente cualquier capacidad **comercial** usada (Kafka, gRPC, WebSocket nativos, Karate Agent, Xplorer): requieren licencia de Karate Labs. Ofrece la alternativa open source (Java interop) cuando exista.

## Línea Base del proyecto

Para proyectos que se trabajan en varias sesiones, mantén un archivo `Linea_Base_<Proyecto>.md` en la raíz del proyecto de pruebas (plantilla en `templates/common/Linea_Base_TEMPLATE.md`). Léelo al inicio si existe; créalo o actualízalo al cerrar un hito. Contiene: versión de Karate y Java, build tool, ambientes y sus URLs base (sin secretos), mecanismo de autenticación, convenciones de tags, estructura de carpetas, servicios cubiertos y pendientes, y decisiones tomadas. Es la memoria del proyecto: evita re-preguntar y mantiene consistencia entre sesiones.

## Reglas de exactitud

Karate v2 evoluciona rápido (release candidates frecuentes) y su API Java cambió respecto a v1. Por eso:

- No inventes métodos, keywords ni opciones. Si no estás seguro de que algo exista en la versión objetivo, dilo y propón verificarlo contra el repo (`github.com/karatelabs/karate`, carpeta `docs/` en `main` para v2, rama `v1` para v1).
- No mezcles APIs: `com.intuit.karate.*` es v1 (en v2 solo como shim deprecado); `io.karatelabs.*` nativo es v2.
- Los números de versión en las plantillas son los verificados al construir la skill (v2: 2.1.3 estable; v1: 1.5.2). Recomienda revisar Maven Central por la última versión antes de fijarla en un proyecto real.

## Recursos

- `references/01-version-y-setup.md` — matriz v1/v2, dependencias Maven/Gradle, CLI standalone, `karate-pom.json`, estructura.
- `references/02-sintaxis-dsl.md` — keywords, JSON vs JS, expresiones embebidas, `call`/`callonce`/`callSingle`, data-driven, hooks.
- `references/03-match-y-esquemas.md` — operadores de `match`, marcadores difusos, validación de esquemas, XML.
- `references/04-api-patterns.md` — auth (basic/bearer/OAuth2), headers, retry, multipart, GraphQL, SOAP, manejo de errores, patrones CRUD.
- `references/05-mocks-y-contratos.md` — mock server, mocks con estado, proxy, contract testing consumidor/proveedor.
- `references/06-ui-driver.md` — driver, localizadores, esperas, híbridas API+UI, contenedores, intercept.
- `references/07-performance-gatling.md` — karate-gatling, simulaciones, variables de sesión, eventos custom.
- `references/08-protocolos-y-extensiones.md` — Kafka, gRPC, WebSocket, BD, Java interop, `karate-boot.js`, ofertas enterprise.
- `references/09-ci-cd-y-reportes.md` — runners, paralelismo, tags, reportes, logging y enmascaramiento, Azure DevOps / GitHub Actions / Jenkins.
- `references/10-arquitectura-de-suite.md` — estructura de carpetas, convenciones, diseño de casos, anti-patrones, checklist de revisión.
- `references/11-migracion-v1-v2.md` — checklist y equivalencias.
- `references/12-troubleshooting.md` — errores frecuentes y su causa.
- `references/13-evidencia-ui.md` — límites del driver y preparación de video/trace.
- `templates/` — esqueletos de proyecto (Maven v2, Maven v1, Gradle v1) y archivos comunes.
- `scripts/scaffold.py` — genera un proyecto base listo para correr (Maven v2, Maven v1, Gradle v1).
  `python scripts/scaffold.py --nombre pagos-api-tests --linea v2 --build maven --dominios pagos,clientes --salida <dir>`
- `scripts/lint_features.py` — detecta anti-patrones (A1–A20 del recurso 10) en `.feature`; `--json` para salida estructurada; código de salida 1 si hay bloqueantes (usable como gate en CI).
- `scripts/rtm_from_cucumber.py` — matriz de trazabilidad HU → criterio → escenarios → estado desde el Cucumber JSON del reporte.

## Evaluación

Los casos están en [evals/evals.json](evals/evals.json). El
[harness QA](../ranger/references/evaluations.md) separa el encargo y los
fixtures de los oráculos, y distingue comprobación automática de evaluación con agente.

## Reporte de máquina para el contrato

Conserva el reporte nativo de la ejecución y usa el reporter CTRF del runner o
convierte ese archivo a CTRF con una herramienta compatible. Declara el CTRF como
`test_results` con su `path` local. En `data` declara `task`, `exitCriteria` y
`evidencePolicy`; los casos acordados van en el archivo de casos `.json` (`test_cases`).
No uses `data.execution` ni `data.verification`, ni construyas conteos a mano.
Los nombres deben conservar el ID de caso y la prioridad para trazar el alcance.
La conversión no sustituye la ejecución ni acredita evidencia que no existe.
Para adjuntos externos puedes copiar y adaptar `../ranger/scripts/attach-evidence.mjs`:
organiza primero los archivos reales en `resources/qa/<feature>/<CASE-ID>/<runId>/`.
El scaffold incluye `scripts/organizar_evidencia.py <runId>`: exige que cada
escenario empiece con un ID simple y que exista su `test-case.md`; copia el
resultado Cucumber a `resources/qa/<feature>/<CASE-ID>/<runId>/karate/attempt-0/scenario.json`.
También escribe `resources/qa/<feature>/reports/<runId>/ctrf.json` con un test
por escenario de ese feature; un escenario sin pasos queda `other`.
Los reportes nativos se copian por feature a
`resources/qa/<feature>/test-results/<runId>/karate-reports/`;
Karate no divide el HTML por escenario. La plantilla API no genera video ni trace UI.
Este enlace no modifica los runners ni captura evidencia adicional.
