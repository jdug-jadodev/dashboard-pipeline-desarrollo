---
name: qa-ranger-casos-prueba
metadata:
  display-name: "Diseñador de casos de prueba"
  capability: "Casos de prueba"
  capability-summary: "Diseña los casos de prueba y la guía de ejecución a partir de requisitos."
description: 'Diseña casos de prueba y su runbook a partir de requisitos: precondiciones, datos, pasos, resultados esperados y trazabilidad. Ranger la usa para el diseño de casos dentro de un trabajo QA más amplio. Invócala directamente cuando el pedido sea el runbook.'
---

# Diseñar Casos de Prueba

Usa el contexto y la estrategia que la sesión coordinadora ya identificó. En uso
directo, lee las fuentes y el alcance del encargo.

Consulta los [términos QA](../ranger/references/qa-output.md#términos-qa) para interpretar runbook, runner, fixture, trace y otros términos de estas instrucciones.

## Dependencia compartida

Distribuye esta skill junto con `ranger`: allí viven las herramientas QA compartidas.
Esta skill mantiene su propio `contracts/output-contract.json`, sus recursos
específicos y sus escenarios en `evals/`. Su política QA (`contracts/qa-policy.json`) y su validador (`contracts/output-validator.mjs`)
son propios; el validador común vive en `.claude/contracts/output/`.

## Antes de diseñar

Lee las [reglas de salida QA](../ranger/references/qa-output.md) y
la [output-contract.json de casos](contracts/output-contract.json): define condiciones de aceptación.
Los campos del resultado los define el [esquema](../../contracts/output/schema/result.schema.json).

Comprueba si las fuentes permiten definir resultados esperados verificables.
Si faltan requisitos o criterios de aceptación, detén el diseño: entrega
`status: "input_required"`, `data: null` y `artifacts: []`. Registra las preguntas
y su responsable en `pending`, siguiendo el
[ejemplo sin requisitos](contracts/examples/qa-ranger-casos-prueba-sin-requisitos.json).
En ese estado no cargues las plantillas ni crees un runbook con supuestos.
Responde con las preguntas, cierra con el bloque del contrato y termina. Las preguntas no necesitan un documento de análisis adicional.

Con requisitos disponibles, consulta la
[guía de análisis](../ranger/references/requirements_analysis_guide.md).
Una pregunta o un ejemplo de las guías no es un requisito del proyecto:
no asignes resultados esperados a reglas de negocio sin confirmar.
Una pregunta abierta del plan tampoco se resuelve en el diseño, aunque una prueba
existente ya afirme un resultado: ese comportamiento queda en `pending`, sin caso.
Si el diseño revela un error en el plan, regístralo en `pending`; no edites el plan.

## Procedimiento

1. Define escenarios con precondiciones, pasos, resultados esperados y etiquetas de riesgo.
   Incluye límites y combinaciones que cambien el comportamiento. Conserva los IDs
   de casos y requisitos de la matriz del feature cuando exista.
   Todo caso lleva siempre un ID único en el diseño. El ID contiene solo uno de
   los prefijos `TC-`, `SEC-`, `FRAUD-`, `API-`, `A11Y-`, `PERF-`, `UT-` y un número;
   no añadas otros caracteres ni reutilices un ID.
2. Define datos de prueba (usuarios por rol, fixtures, entornos y reseteo) — las
   credenciales siempre vía variables de entorno, nunca en texto plano.
3. Define requisitos de evidencia (screenshots, trace, video, logs) — ver
   su [política QA](contracts/qa-policy.json): evidencia
   completa por caso de navegador, resultados del runner para API y unitarias.
   Documenta las excepciones explícitas del encargo y pásalas a quien ejecute.
4. Produce la matriz de cada feature en `resources/qa/<feature>/cases.md`
   y cada caso en `resources/qa/<feature>/<CASE-ID>/test-case.md`, usando
   [el formato de runbook](references/markdown_test_runbook.md). La matriz
   enlaza a `./<CASE-ID>/test-case.md`. Los casos unitarios (`UT-`, nivel `unit`)
   quedan solo como filas de la matriz, sin `test-case.md`: el runner reporta por
   corrida en `resources/qa/unit-tests/<runId>/`, no por caso.

Adapta el formato al nivel de pruebas solicitado. Para unitarias, usa datos
en memoria, assertions y reportes del runner. Navegador, cuentas y video solo
aplican si el encargo los requiere. Comprueba qué comandos y dependencias
existen, y distingue la preparación pendiente de una configuración disponible.
Identifica al autor con el nombre del agente que atiende el encargo.

## Flujo de Plantilla

Usa [la matriz funcional](templates/functional_matrix_template.md),
[el formato de runbook](references/markdown_test_runbook.md) y la
[plantilla de caso](templates/qa_runbook_template.md).

Si el encargo nombra un cliente con carpeta en `templates/clientes/<cliente>/`,
usa esa plantilla en vez de la matriz y la plantilla de caso genéricas; lo que
no defina se toma de las genéricas. Hoy existe
[Sura](templates/clientes/sura/caso-gherkin.md).

Salida dentro de `resources/qa/`, creando las carpetas que falten:
- `resources/qa/<feature>/cases.md` — matriz de casos del feature.
- `resources/qa/<feature>/<CASE-ID>/test-case.md` — caso individual para ejecución.
- Registro de defectos con severidad y reproducibilidad (dentro del caso o del reporte de ejecución).

## Contrato de Salida

Usa el [ejemplo de casos](contracts/examples/qa-ranger-casos-prueba-completo.json) como
referencia de estructura, reemplazando sus datos por los del encargo.
`deliverables` declara `["test_runbook"]`. `requirements` contiene IDs.
Cada caso contiene únicamente `id`, `requirements`, `expectedResult` y `level`.
`level` indica dónde se prueba el caso: `browser`, `api` o `unit`.
Los detalles de ejecución van en el runbook.

Antes de entregar, compara el bloque con los archivos que referencia: mismos
casos, resultados esperados y rutas existentes. Al corregir un documento,
comprueba el archivo completo para retirar contenido que ya no corresponde.
El resultado describe diseño de pruebas. No acredita ejecución ni cobertura de código.

<!-- INICIO personalización personalsoft-desktop-agent (no viene de kit-ia, no sincronizar hacia kit-ia) -->
### Cierre con el contrato de salida

El resultado lo entrega esta skill: `capabilityId: "qa-ranger-casos-prueba"`.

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
      "capabilityId": "qa-ranger-casos-prueba",
      "status": "completed",
      "summary": "Qué recibió el usuario, en una frase.",
      "checks": [
        { "id": "scope_defined", "passed": true, "evidence": "..." },
        { "id": "requirements_available", "passed": true, "evidence": "..." }
      ],
      "artifacts": [{ "id": "...", "kind": "test_runbook", "path": "resources/qa/..." }],
      "pending": [{ "description": "...", "owner": "..." }],
      "data": { "deliverables": ["test_runbook"], "requirements": [...], "cases": [...], "exclusions": [...], "metrics": { "product.casesDesigned": 15 } }
    }
  ]
}
[/CONTRATO_SALIDA]
```

- `results` lleva un resultado por cada skill con contrato que aplicaste en el turno, en orden. Si
  Ranger te coordina, agrega `"parentCapabilityId": "ranger"`. `contractVersion` va solo en el
  bloque, nunca dentro de un resultado.
- `summary`: máximo 160 caracteres.
- `artifacts`: `path` relativo al proyecto y separado por `/`; nunca el contenido del archivo.
- **Tus números van en `data.metrics`.** No escribas un campo `metrics`: lo llena el validador a
  partir de tu `contracts/output-contract.json`.

#### Cuándo usar cada `status`

- `completed`: cada requisito tiene caso o exclusión justificada
  y existe el runbook (`test_runbook`).
- `partial`: entregaste, pero falta una parte del encargo; queda en `pending`.
- `input_required`: necesitas una respuesta del usuario (un saludo, faltan la historia o los
  criterios). Si `requirements_available` no tiene `passed: true`, `data` va en `null` y
  `artifacts` vacío; las preguntas van en `pending`.
- `failed`: no pudiste entregar.

Salvo en `completed`, `pending` dice qué falta y quién lo resuelve. Cada pendiente lleva solo
`description` y `owner`.

Esta skill entrega diseño y nunca lleva `verdict`.

Turno sin entrega nueva (un agradecimiento, detener algo): `completed` con
`artifacts: []` y `data: null`. No repitas una entrega de un turno anterior, porque se contaría dos
veces. Si en este turno creaste o modificaste archivos, sí es una entrega: decláralos con sus datos
aunque ya los hayas entregado antes.

Un saludo o un pedido que todavía no dice qué hacer no es un turno sin entrega: cierra en
`input_required`, porque esperas la respuesta del usuario.

#### El `summary`

Una frase corta con lo que recibió el usuario (el contenido o el resultado), no cómo trabajaste ni a
quién derivaste. Sin rutas, nombres de skills ni prefijos como "Resumen:".

- Bien: "Casos de prueba diseñados para 12 criterios de aceptación."
- Mal: "Runbook de casos escrito en resources/qa/restablecer/casos.md."

No expliques el bloque ni te refieras a él. El hook del proyecto lo valida al cerrar el turno; si
llega inválido, recibirás los errores: corrígelo y vuelve a cerrar con el bloque completo.

#### Qué reporta Casos de prueba

**Archivos.** Declara en `artifacts`, con `kind` `test_runbook`, la matriz
`resources/qa/<feature>/cases.md` y cada `resources/qa/<feature>/<CASE-ID>/test-case.md` que escribiste o
modificaste en este turno.

**Campos de `data`.** Lleva exactamente `requirements`, `cases`, `exclusions`,
`deliverables: ["test_runbook"]` y `metrics`; no añadas `evidencePolicy`, `reportFormat` ni otros
campos.

**Métricas.** En `completed` y `partial`, cuenta sobre `data`:

| Métrica | Qué cuenta | Cuándo va en 0 |
|---|---|---|
| `product.requirementsTotal` | IDs de `requirements`. | Nunca; sin requisitos `data` va en `null`. |
| `product.requirementsExcluded` | Exclusiones de `exclusions`. | No excluiste requisitos. |
| `product.casesDesigned` | Casos de `cases`. | No diseñaste casos (todos los requisitos excluidos). |
| `product.casesDesigned.<nivel>` | Casos de cada nivel (`browser`, `api`, `unit`) según su `level`. | Nunca; solo se declaran los niveles que usaste. |
| `product.requirementsCoveredPercent` | Requisitos con caso ÷ (total − excluidos) × 100. | Ningún requisito tiene caso. Se omite si todos están excluidos. |

El validador comprueba que cada número cuadre con `data` y rechaza la entrega si no; el error dice el
número real. Cómo se cuentan, en [métricas QA](../ranger/references/qa-output.md#métricas-de-cada-entrega).

#### Ejemplos

Casos en archivos:

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "qa-ranger-casos-prueba",
      "status": "completed",
      "summary": "Casos de login diseñados: AC-01 con un caso de navegador y AC-02 excluido con justificación.",
      "checks": [
        { "id": "scope_defined", "passed": true, "evidence": "Casos funcionales del login." },
        { "id": "requirements_available", "passed": true, "evidence": "AC-01 acceder con datos válidos y AC-02 recuperar contraseña." }
      ],
      "artifacts": [
        { "id": "matriz-login", "kind": "test_runbook", "path": "resources/qa/login/cases.md" },
        { "id": "TC-01", "kind": "test_runbook", "path": "resources/qa/login/TC-01/test-case.md" }
      ],
      "pending": [
        { "description": "Diseñar los casos de recuperación de contraseña en otra entrega.", "owner": "QA" }
      ],
      "data": {
        "deliverables": ["test_runbook"],
        "requirements": ["AC-01", "AC-02"],
        "cases": [
          { "id": "TC-01", "requirements": ["AC-01"], "expectedResult": "Sesión iniciada y dashboard accesible.", "level": "browser" }
        ],
        "exclusions": [
          { "requirement": "AC-02", "reason": "Fuera del alcance de esta entrega." }
        ],
        "metrics": {
          "product.requirementsTotal": 2,
          "product.requirementsExcluded": 1,
          "product.casesDesigned": 1,
          "product.requirementsCoveredPercent": 100,
          "product.casesDesigned.browser": 1
        }
      }
    }
  ]
}
[/CONTRATO_SALIDA]
```

Saludo, sin requisitos:

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "qa-ranger-casos-prueba",
      "status": "input_required",
      "summary": "Saludo respondido; falta la historia o el flujo a verificar.",
      "checks": [
        { "id": "scope_defined", "passed": true, "evidence": "El usuario saludó; aún no pidió un trabajo QA concreto." },
        { "id": "requirements_available", "passed": false, "evidence": "No hay historia ni criterios de aceptación." }
      ],
      "artifacts": [],
      "pending": [
        { "description": "Indicar la historia o el flujo a verificar.", "owner": "Usuario" }
      ],
      "data": null
    }
  ]
}
[/CONTRATO_SALIDA]
```
<!-- FIN personalización personalsoft-desktop-agent -->

## Evaluación

[evals/evals.json](evals/evals.json) cubre requisitos faltantes y trazabilidad.
Usa el [harness QA](../ranger/references/evaluations.md) para
contrastar entregables reales con el encargo y sus fuentes.
