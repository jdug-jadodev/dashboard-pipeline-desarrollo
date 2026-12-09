---
name: qa-ranger-plan-pruebas
metadata:
  display-name: "Planificador de pruebas"
  capability: "Plan de pruebas"
  capability-summary: "Crea el plan de pruebas a partir de requisitos."
description: 'Crea un plan de pruebas a partir de requisitos, alcance y riesgos: objetivo, estrategia, evidencia, criterios de salida y entregables. Ranger la usa para el plan dentro de un trabajo QA más amplio. Invócala directamente cuando el pedido sea el plan.'
---

# Crear el Plan de Pruebas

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
la [output-contract.json del plan](contracts/output-contract.json): define condiciones de aceptación.
Los campos del resultado los define el [esquema](../../contracts/output/schema/result.schema.json).

Comprueba si las fuentes permiten definir resultados esperados verificables.
Si faltan requisitos o criterios de aceptación, detén el diseño: entrega
`status: "input_required"`, `data: null` y `artifacts: []`. Registra las preguntas
y su responsable en `pending`, siguiendo el
[ejemplo sin requisitos](contracts/examples/qa-ranger-plan-pruebas-sin-requisitos.json).
En ese estado no cargues las plantillas ni crees un plan con supuestos.
Responde con las preguntas, cierra con el bloque del contrato
y termina. Las preguntas no necesitan un documento de análisis adicional.

Con requisitos disponibles, consulta la
[guía de análisis](../ranger/references/requirements_analysis_guide.md).
Una pregunta o un ejemplo de las guías no es un requisito del proyecto:
no asignes resultados esperados a reglas de negocio sin confirmar.

## Procedimiento

1. Define qué features, páginas y flujos críticos quedan dentro y fuera del alcance.
   El plan identifica requisitos (ID, definición, exclusiones), no casos: no asignes
   IDs de caso a los requisitos ni cuentes casos; eso corresponde al diseño de casos.
   Si ya existen pruebas, cítalas solo como fuente o insumo.
2. Define tipos y prioridades de prueba (smoke, regresión, exploratoria).
3. Define los riesgos y su prioridad para ordenar la ejecución.
4. Define estrategia de datos (usuarios de prueba por rol, fixtures,
   entornos, estrategia de reseteo) — las credenciales siempre vía
   variables de entorno, nunca en texto plano.
5. Define criterios de entrada y salida (cobertura, tasa de aprobación, política de bloqueantes).
   Respeta las metas del encargo. No introduzcas umbrales alternativos sin acuerdo.
6. Define requisitos de evidencia (screenshots, trace, video, logs) — ver
   su [política QA](contracts/qa-policy.json): evidencia
   completa por caso de navegador, resultados del runner para API y unitarias.
   Documenta las excepciones explícitas del encargo y pásalas a quien ejecute.
7. Produce el plan como un archivo Markdown real en
   `resources/qa/<feature>/test-plan.md` (creando la carpeta si no
   existe) usando `templates/test_plan_template.md`, no solo como un
   resumen en el chat.

Adapta las plantillas al nivel de pruebas solicitado. Para unitarias, usa datos
en memoria, assertions y reportes del runner. Navegador, cuentas y video solo
aplican si el encargo los requiere. Comprueba qué comandos y dependencias
existen, y distingue la preparación pendiente de una configuración disponible.
Identifica al autor con el nombre del agente que atiende el encargo.

Referencia: `../ranger/references/testing_strategies.md`, `templates/test_plan_template.md`

## Flujo de Plantilla

Usar `templates/test_plan_template.md` directamente — ya cubre objetivo,
riesgos, estrategia de datos/entorno (variables de
entorno, nunca secretos literales), estrategia de ejecución, requisitos de
evidencia y criterios de entrada/salida.

Salida dentro de `resources/qa/`, creando las carpetas que falten:
- `resources/qa/<feature>/test-plan.md` — documento de plan de pruebas del feature (Markdown, a partir de la plantilla).

## Contrato de Salida

Usa el [ejemplo de plan](contracts/examples/qa-ranger-plan-pruebas-completo.json) como
referencia de estructura, reemplazando sus datos por los del encargo.
`deliverables` declara `["test_plan"]`.
`requirements` contiene IDs y `exclusions` las exclusiones justificadas.

Antes de entregar, compara el bloque con los archivos que referencia y sus rutas existentes. Al corregir un documento,
comprueba el archivo completo para retirar contenido que ya no corresponde.
El resultado describe diseño de pruebas. No acredita ejecución ni cobertura de código.

<!-- INICIO personalización personalsoft-desktop-agent (no viene de kit-ia, no sincronizar hacia kit-ia) -->
### Cierre con el contrato de salida

El resultado lo entrega esta skill: `capabilityId: "qa-ranger-plan-pruebas"`.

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
      "capabilityId": "qa-ranger-plan-pruebas",
      "status": "completed",
      "summary": "Qué recibió el usuario, en una frase.",
      "checks": [
        { "id": "scope_defined", "passed": true, "evidence": "..." },
        { "id": "requirements_available", "passed": true, "evidence": "..." }
      ],
      "artifacts": [{ "id": "...", "kind": "test_plan", "path": "resources/qa/..." }],
      "pending": [{ "description": "...", "owner": "..." }],
      "data": { "deliverables": ["test_plan"], "requirements": [...], "exclusions": [...], "metrics": { "product.requirementsInScope": 11 } }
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

- `completed`: cada requisito tiene lugar en el alcance o exclusión justificada
  y existe el plan (`test_plan`).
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

- Bien: "Plan de pruebas actualizado con el criterio de un solo uso."
- Mal: "qa-ranger-plan-pruebas actualizó resources/qa/restablecer/test-plan.md."

No expliques el bloque ni te refieras a él. El hook del proyecto lo valida al cerrar el turno; si
llega inválido, recibirás los errores: corrígelo y vuelve a cerrar con el bloque completo.

#### Qué reporta Plan de pruebas

**Archivos.** Declara en `artifacts`, con `kind` `test_plan`, el plan que escribiste o modificaste en
este turno.

**Campos de `data`.** Lleva `deliverables: ["test_plan"]`, `requirements` (IDs), `exclusions`
(`{requirement, reason}`) y `metrics`.

**Avance en vivo.** Al incluir cada requisito en el alcance del plan, anúncialo en el chat en su
propia línea con el mismo id que pones en `requirements`: `Requisito en alcance: HU-07-CA1`. PAP
cuenta esas líneas para mostrar el avance en vivo. Los excluidos no se anuncian así.

**Métricas.** En `completed` y `partial`, cuenta sobre `data`:

| Métrica | Qué cuenta | Cuándo va en 0 |
|---|---|---|
| `product.requirementsInScope` | IDs de `requirements` menos los excluidos. | Todos los requisitos quedaron excluidos. |
| `product.requirementsExcluded` | Exclusiones de `exclusions`. | No excluiste requisitos. |

El validador comprueba que cada número cuadre con `data` y rechaza la entrega si no; el error dice el
número real. Cómo se cuentan, en [métricas QA](../ranger/references/qa-output.md#métricas-de-cada-entrega).

#### Ejemplos

Plan en archivo:

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "qa-ranger-plan-pruebas",
      "status": "completed",
      "summary": "Plan de pruebas del login con AC-01 en alcance y AC-02 excluido con justificación.",
      "checks": [
        { "id": "scope_defined", "passed": true, "evidence": "Plan funcional del login." },
        { "id": "requirements_available", "passed": true, "evidence": "AC-01 acceder con datos válidos y AC-02 recuperar contraseña." }
      ],
      "artifacts": [
        { "id": "plan", "kind": "test_plan", "path": "resources/qa/login/completo/plan.md" }
      ],
      "pending": [
        { "description": "Planificar la recuperación de contraseña en otra entrega.", "owner": "QA" }
      ],
      "data": {
        "deliverables": ["test_plan"],
        "requirements": ["AC-01", "AC-02"],
        "exclusions": [
          { "requirement": "AC-02", "reason": "Fuera del alcance de esta entrega." }
        ],
        "metrics": {
          "product.requirementsInScope": 1,
          "product.requirementsExcluded": 1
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
      "capabilityId": "qa-ranger-plan-pruebas",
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

[evals/evals.json](evals/evals.json) cubre alcance, requisitos faltantes y
trazabilidad. Usa el [harness QA](../ranger/references/evaluations.md) para
contrastar entregables reales con el encargo y sus fuentes.
