---
name: qa-ranger-jmeter
metadata:
  display-name: "Especialista en rendimiento"
  capability: "Pruebas de rendimiento"
  capability-summary: "Diseña y ejecuta pruebas de carga con JMeter y entrega un análisis de rendimiento."
description: Experto en pruebas de rendimiento con Apache JMeter (5.6.x) y JMeter DSL (Java) — diseño de carga (modelo de trabajo, Ley de Little, SLA), planes .jmx correctos, correlación y datos (CSV, extractores, Groovy/JSR223), Open Model Thread Group, ejecución CLI y distribuida, análisis de resultados (JTL, percentiles, dashboard HTML, Grafana) y quality gates en CI/CD (GitHub Actions, Azure DevOps, Jenkins). Usa esta skill SIEMPRE que el usuario mencione JMeter, .jmx, .jtl, jmeter -n, Thread Group, JMeter DSL, Taurus/bzt, BlazeMeter, o pida pruebas de carga, estrés, picos, resistencia o capacidad, aunque no nombre la herramienta (p. ej. "cuántos usuarios aguanta este servicio", "prueba de carga para la API de pagos", "analiza estos resultados de rendimiento", "mete performance en el pipeline", "por qué JMeter se queda sin memoria"). También aplica a revisar planes .jmx existentes y a interpretar resultados.
---

# QA Ranger — JMeter

Skill para diseñar, construir, ejecutar, analizar y automatizar pruebas de rendimiento con **Apache JMeter** y **JMeter DSL**. Produce planes ejecutables, comandos exactos y conclusiones respaldadas por datos.

## Paso 0 — Contexto

Antes de construir nada, establece el **objetivo de la prueba**. Una prueba de carga sin objetivo produce números que nadie sabe interpretar.

| Pregunta | Por qué importa |
|---|---|
| ¿Qué se quiere saber? (¿aguanta la carga esperada?, ¿dónde se rompe?, ¿se degrada con el tiempo?, ¿empeoró tras un cambio?) | Define el tipo de prueba (`resources/02`) |
| ¿Carga objetivo? (usuarios concurrentes, transacciones/s, horario pico real) | Define el modelo de trabajo |
| ¿Criterios de aceptación? (p95 < X ms, errores < Y %, throughput ≥ Z) | Sin SLA no hay veredicto |
| ¿Ambiente? (¿réplica de producción?, ¿compartido?, ¿datos realistas?, ¿autorización para cargar?) | Validez de los resultados y seguridad |
| ¿Formato? `.jmx` (equipo QA, GUI) o **JMeter DSL** (Java en el repo, CI) | Modo de trabajo |

Si el usuario no tiene SLA ni carga objetivo, **no los inventes como si fueran requisitos**: propón valores de partida explícitamente marcados como supuestos y explica cómo obtener los reales (logs de producción, APM, negocio).

**Versión**: JMeter **5.6.3** es la versión estable vigente (requiere Java 8+, recomendado 17). La rama principal prepara la **6.0.0** (Java 17 obligatorio, elimina MongoDB, Groovy 5). Revisa `resources/01` antes de usar elementos nuevos.

## Principio central: un `.jmx` correcto se verifica, no se supone

Un `.jmx` es XML que JMeter carga **sin validar los nombres de propiedad**: una propiedad mal escrita se ignora en silencio y el elemento hace otra cosa (por ejemplo, una aserción vacía que nunca falla). Por eso:
1. Genera los `.jmx` a partir de las plantillas de `templates/` o con nombres de propiedad del catálogo verificado (`scripts/data/jmx_catalogo.json`, extraído del código fuente de JMeter 5.6.3).
2. Ejecuta **siempre** `python scripts/lint_jmx.py <plan.jmx>` antes de entregar: valida la estructura, las propiedades contra el catálogo y los antipatrones de rendimiento.
3. Conserva las erratas históricas de JMeter: la propiedad de la aserción de respuesta es **`Asserion.test_strings`** (sin la segunda "s" en Assertion). "Corregirla" rompe la aserción en silencio.
4. Antes de la prueba real, valida con **1 usuario y 1 iteración** (`-Jusuarios=1 -Jiteraciones=1`): 0 % de errores y las respuestas esperadas.

## Flujo por tarea

Lee **solo** los recursos que la tarea necesita.

| Tarea | Recursos |
|---|---|
| Definir qué prueba hacer y con qué carga | 02 |
| Crear plan .jmx desde cero | 03, 04, 05, luego `scripts/scaffold.py` |
| Correlación (tokens, IDs), datos de prueba, scripting | 04 |
| Aserciones y criterios de aceptación | 05 |
| Ejecutar (CLI, distribuido, Docker, Taurus) | 06 |
| Analizar resultados (.jtl, dashboard) | 07 + `scripts/analizar_jtl.py` |
| Integrar en CI/CD con quality gate | 08 |
| Pruebas de rendimiento como código Java (JMeter DSL) | 09 |
| Revisar un .jmx existente | 10 + `scripts/lint_jmx.py` |
| JDBC, Kafka, gRPC, WebSocket, SOAP, autenticación OAuth2 | 11 |
| JMeter se queda sin memoria, resultados raros, cuello de botella del generador | 12 |

### Al construir un plan

1. **Modelo de trabajo** (02): flujos de negocio, mezcla porcentual, tiempo de reflexión, ritmo objetivo. Calcula usuarios con la Ley de Little y muestra el cálculo.
2. **Parametriza todo con propiedades** `${__P(nombre,valor_defecto)}`: host, protocolo, puerto, usuarios, rampa, duración, ritmo. El mismo `.jmx` sirve para todos los ambientes y tipos de prueba.
3. **Estructura**: HTTP Request Defaults, Header/Cookie/Cache Manager, CSV Data Set, Transaction Controllers por paso de negocio, extractores para correlación, aserciones ligeras, timers de reflexión.
4. **Sin listeners de visualización** (View Results Tree, gráficas) en el plan de carga: los resultados van al `.jtl` vía CLI (`-l`).
5. **Groovy en JSR223** con caché de compilación (sin `${}` dentro del script); nunca BeanShell.
6. **Valida**: `lint_jmx.py`, luego 1 usuario/1 iteración, luego humo de pocos usuarios, y entonces la prueba real.

### Al analizar resultados

`python scripts/analizar_jtl.py resultados.jtl --sla sla.json [--base anterior.jtl]`: estadísticas por transacción (p50/p90/p95/p99, errores, throughput), veredicto contra el SLA y comparación con una ejecución base. Interpreta, no solo reportes números: relaciona la degradación con la carga (¿en qué punto empezó?), separa errores funcionales de saturación, y verifica que el **generador** no fue el cuello de botella (12).

## Formato de entrega

- Plan de prueba: objetivo, tipo, modelo de trabajo con cálculos, SLA, supuestos, riesgos.
- Archivos completos (`.jmx`, CSV de datos, `user.properties` por ambiente, scripts de ejecución, pipeline); empaqueta en `.zip` si son 3 o más.
- Comando exacto: `jmeter -n -t plan.jmx -q env/qa.properties -l resultados.jtl -e -o reporte/`.
- Resultados: tabla por transacción, veredicto por criterio (✅/❌), observaciones e hipótesis de causa, y siguiente paso.
- Declara qué se ejecutó y qué no: «validado con lint», «ejecutado 1 usuario», «prueba completa ejecutada», «sin acceso al ambiente».

## Línea Base del proyecto

Como en las demás skills QA Ranger: `Linea_Base_<Proyecto>.md` en la raíz (plantilla en `templates/common/`). Registra: versión de JMeter/Java/plugins, ambientes y hosts (sin secretos), modelo de trabajo y SLA acordados, **resultados de referencia por versión del sistema** (para detectar regresiones), capacidad del generador, decisiones y deuda.

## Seguridad y límites

- **Solo ambientes propios o con autorización explícita y por escrito.** Una prueba de carga contra un sistema sin autorización es indistinguible de un ataque de denegación de servicio. No ayudes a cargar sistemas de terceros, evadir rate limits o protecciones anti-DDoS/WAF.
- Coordina ventana, volumen y responsables con operación/infraestructura antes de cargar ambientes compartidos; define criterio de aborto.
- Nunca contra producción sin aprobación formal, plan de reversión y monitoreo activo.
- Credenciales por propiedades/variables de entorno, nunca dentro del `.jmx`. Los `.jtl` y reportes pueden contener datos de respuestas: trátalos como confidenciales.

## Reglas de exactitud

- No inventes elementos, propiedades ni opciones de línea de comandos. Verifica contra el catálogo, `jmeter --help`, o el código fuente (`apache/jmeter`, `xdocs/usermanual/component_reference.xml`).
- Distingue elementos del núcleo de los de **plugins** (Concurrency/Ultimate Thread Group, Throughput Shaping Timer, etc.): exigen el Plugins Manager y deben declararse en la Línea Base.
- Un percentil no es un promedio: reporta p90/p95/p99 y nunca concluyas solo con el promedio.

## Recursos

- `resources/01-setup-y-versiones.md` — instalación, Java, heap, propiedades, plugins, versiones 5.6.x y 6.0.
- `resources/02-diseno-de-pruebas.md` — tipos de prueba, modelo de trabajo, Ley de Little, think time, pacing, SLA.
- `resources/03-estructura-jmx.md` — elementos, alcance y orden de ejecución, thread groups (incl. Open Model), propiedades vs variables.
- `resources/04-correlacion-y-datos.md` — extractores, CSV Data Set, funciones, JSR223/Groovy.
- `resources/05-aserciones-y-sla.md` — aserciones ligeras, criterios de aceptación, gates.
- `resources/06-ejecucion.md` — CLI, distribuida, Docker, Taurus.
- `resources/07-resultados-y-reportes.md` — JTL, dashboard HTML, métricas, interpretación, Grafana.
- `resources/08-ci-cd.md` — GitHub Actions, Azure DevOps, Jenkins, gate y comparación con base.
- `resources/09-jmeter-dsl.md` — pruebas de rendimiento como código Java (Abstracta JMeter DSL).
- `resources/10-revision-y-antipatrones.md` — reglas J1–J25, checklist, formato de revisión.
- `resources/11-protocolos-y-autenticacion.md` — JDBC, Kafka, gRPC, WebSocket, SOAP, OAuth2.
- `resources/12-troubleshooting-y-tuning.md` — memoria, generador saturado, errores de red, lectura de anomalías.
- `scripts/scaffold.py` — proyecto parametrizado listo para correr: `plan.jmx`, ambientes, datos sin secretos, `sla.json`, `ejecutar.sh` (lint → JMeter → dashboard → gate SLA/regresión; si el lint falla, no se genera carga), pipelines y Línea Base.
- `scripts/lint_jmx.py` — valida estructura, propiedades (contra el catálogo) y antipatrones de un `.jmx`.
- `scripts/analizar_jtl.py` — estadísticas, veredicto SLA y comparación con base desde un `.jtl`; `--junit` para CI y `--ctrf` con `--case-id` para el contrato QA; código de salida 1 si falla (gate).
- `scripts/data/jmx_catalogo.json` — propiedades válidas por elemento, extraídas del código fuente de JMeter 5.6.3.

<!-- INICIO personalización personalsoft-desktop-agent (no viene de kit-ia, no sincronizar hacia kit-ia) -->
## Cierre con el contrato de salida

Lee [las reglas comunes de resultado](../ranger/references/qa-output.md) y
[el output-contract.json de esta capacidad](contracts/output-contract.json) antes de cerrar.
Tu `capabilityId` es `"qa-ranger-jmeter"` (no `ranger`).

Cierra **siempre** tu respuesta con el bloque `[CONTRATO_SALIDA]`, también en saludos, preguntas y
fallos. Va al final de la respuesta y fuera de bloques de código Markdown: aquí se muestra dentro de
uno solo para que se lea.

### Forma del bloque

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "qa-ranger-jmeter",
      "status": "completed",
      "verdict": "GO",
      "summary": "Qué recibió el usuario, en una frase.",
      "checks": [{ "id": "scope_defined", "passed": true, "evidence": "..." }],
      "artifacts": [{ "id": "...", "kind": "test_results", "path": "resources/qa/..." }],
      "pending": [{ "description": "...", "owner": "..." }],
      "data": { "task": "execute", "metrics": { "product.casesExecuted": 3 } }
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

### Cuándo usar cada `status`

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

### El `summary`

Una frase corta con lo que recibió el usuario (el contenido o el resultado), no cómo trabajaste ni a
quién derivaste. Sin rutas, nombres de skills ni prefijos como "Resumen:".

- Bien: "Prueba de carga ejecutada: GO con 500 usuarios y p95 de 800 ms."
- Mal: "Ejecución de JMeter terminada; reporte en resources/qa/rendimiento/reports/ctrf.json."

No expliques el bloque ni te refieras a él. El hook del proyecto lo valida al cerrar el turno; si
llega inválido, recibirás los errores: corrígelo y vuelve a cerrar con el bloque completo.

### Qué reporta JMeter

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

### Ejemplos

Corrida con CTRF:

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "qa-ranger-jmeter",
      "status": "completed",
      "verdict": "GO",
      "summary": "Prueba de carga ejecutada: GO con p95 de 180 ms frente a un SLA de 250 ms.",
      "checks": [
        { "id": "scope_defined", "passed": true, "evidence": "PERF-01 con el SLA p95 de 250 ms en el ambiente de QA." }
      ],
      "artifacts": [
        { "id": "ctrf", "kind": "test_results", "path": "resources/qa/rendimiento/reports/run-jmeter/ctrf.json", "mediaType": "application/json" },
        { "id": "report", "kind": "report", "path": "resources/qa/rendimiento/ejecucion/report.md" },
        { "id": "casos", "kind": "test_cases", "path": "resources/qa/rendimiento/ejecucion/expected-cases.json", "mediaType": "application/json" }
      ],
      "pending": [],
      "data": {
        "task": "execute",
        "exitCriteria": [
          { "id": "sla-p95", "status": "met", "evidence": "p95 180 ms < SLA 250 ms; 0 errores." }
        ],
        "evidencePolicy": { "level": "api", "required": ["raw_results"], "override": null },
        "metrics": {
          "product.casesPlanned": 1,
          "product.casesExecuted": 1,
          "product.casesExecutedPercent": 100,
          "product.casesPassedPercent": 100,
          "product.casesExecuted.passed": 1,
          "product.casesExecuted.failed": 0,
          "product.casesExecuted.blocked": 0,
          "product.casesPlanned.notRun": 0
        }
      }
    }
  ]
}
[/CONTRATO_SALIDA]
```

Sin acceso al ambiente:

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "qa-ranger-jmeter",
      "status": "failed",
      "summary": "No hubo acceso al ambiente; la prueba de carga quedó sin ejecutar.",
      "checks": [
        { "id": "scope_defined", "passed": false, "evidence": "Falta acceso al ambiente del encargo." }
      ],
      "artifacts": [],
      "pending": [
        { "description": "Dar acceso a un ambiente autorizado para la prueba de carga.", "owner": "Host" }
      ],
      "data": null
    }
  ]
}
[/CONTRATO_SALIDA]
```

Más resultados de referencia en `contracts/examples/`.

### Tarea, ubicación y evidencia
<!-- FIN personalización personalsoft-desktop-agent -->

Guarda planes, reportes y evidencias locales bajo `resources/qa/`; `test_code`
conserva la estructura del proyecto. Declara exactamente una ubicación por artefacto:
`path` o `uri`.

Declara `data.task`: `design`, `implement`, `review`, `diagnose`, `execute` o
`report`. Diseño incluye requisitos, casos y exclusiones; no acredita ejecución.
Implementación requiere código, verificación satisfactoria y ejecución con
evidencia por caso para `completed`. Sin entorno entrega `partial` o `failed`,
con pendientes y responsable. Usa `input_required` cuando falten datos.
Una ejecución completa puede tener pruebas fallidas y recomendar `NO-GO`.
El reporte y el contrato usan el mismo motor de veredicto de Ranger.

La política de evidencia recibida del host prevalece. Reducir los tipos
predeterminados requiere una excepción explícita del encargo en `override.reason`.
Conserva el alcance previsto, errores globales, criterios de salida y evidencia
real de cada caso. No presentes compilar o pasar un linter como suite ejecutada.

Ejemplos ficticios: [ejecución](contracts/examples/qa-ranger-jmeter-ejecucion.json) y
[sin entorno](contracts/examples/qa-ranger-jmeter-sin-entorno.json).

Para carga sobre API usa el nivel existente `api` con `raw_results` por caso;
no inventes un nivel `performance`. Los casos representan escenarios/transacciones
acordados; conserva JTL y análisis SLA como artefactos. Expresa cada SLA acordado
en `exitCriteria`: el motor común deriva GO/NO-GO sin sustituir el análisis JTL.

La integración contractual conserva los scripts Python, las plantillas y el flujo
JMeter/JMeter DSL de esta skill. El validador común en Node comprueba el
resultado JSON; no sustituye el lint ni el análisis JTL en Python.

## Reporte de máquina para el contrato

Conserva el JTL, el dashboard y el análisis SLA como evidencia nativa de JMeter.
`ejecutar.sh` genera `resources/qa/<feature>/reports/<runId>/ctrf.json` desde el mismo análisis SLA que alimenta el gate y JUnit. Decláralo como `test_results` solo cuando exista. En `data` declara `task`, `exitCriteria` y
`evidencePolicy`; los casos acordados van en el archivo de casos `.json` (`test_cases`).
No uses `data.execution` ni `data.verification`, ni construyas conteos a mano.
El `QA_CASE_ID` identifica el diseño real; el análisis SLA conserva las etiquetas
de las transacciones. El CTRF contiene un test por caso `PERF-<numero>`, con los checks, medidas, umbrales, unidades y muestras en `extra`, y enlaces al JTL y `resumen.md`.
Si el mismo `runId` ejecuta varios casos, el analizador acumula los tests en un
CTRF por feature y rechaza un ID repetido.
La plantilla
`ejecutar.sh` exige `QA_CASE_ID=PERF-<numero>` y el archivo
`resources/qa/<feature>/<CASE-ID>/test-case.md`; escribe en
`resources/qa/<feature>/<CASE-ID>/<runId>/jmeter/<ambiente>/`. No atribuyas un JTL
compartido a varios casos sin separar y verificar las transacciones.
Para adjuntos externos puedes copiar y adaptar `../ranger/scripts/attach-evidence.mjs`:
organiza primero los archivos reales en `resources/qa/<feature>/<CASE-ID>/<runId>/`.
Este enlace no modifica los runners ni captura evidencia adicional.
