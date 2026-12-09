# Validador QA de Ranger

Reglas con que el consumidor acepta las entregas de Ranger, el coordinador. Leen resultados que ya
existen; no ejecutan pruebas. Cada especialista (`qa-ranger-*`) tiene su propio validador, su política y
sus lectores en su carpeta `contracts/`: no comparten código con este.

| Archivo | Para qué sirve | Quién lo ejecuta |
|---|---|---|
| [qa-validator.mjs](qa-validator.mjs) | Reglas de aceptación de Ranger: datos por tarea, cierre, alcance, evidencia, veredicto y que las métricas de `data.metrics` cuadren con lo entregado. Expone `validateInvocation`. | `validate.mjs`, porque el output-contract.json de Ranger lo declara en `validator`; también los scripts de Ranger (reporte, evals) |
| [read-test-results.mjs](read-test-results.mjs) | Lee un CTRF y lo convierte en la corrida que evalúan las reglas: casos, estados, reintentos y adjuntos. | `qa-validator.mjs` y el generador del reporte de ejecución |
| [read-coverage.mjs](read-coverage.mjs) | Lee cobertura unitaria nativa (LCOV, Istanbul, Cobertura, JaCoCo) y calcula conteos. | `qa-validator.mjs` |
| [qa-policy.json](qa-policy.json) | Política QA de Ranger: tipos de artefacto, evidencia predeterminada y meta de cobertura. | `qa-validator.mjs`, al cargar el output-contract.json |

Los datos que entrega cada skill y sus reglas de cierre están documentados en
[datos y cierre QA](../../references/qa-output.md).
