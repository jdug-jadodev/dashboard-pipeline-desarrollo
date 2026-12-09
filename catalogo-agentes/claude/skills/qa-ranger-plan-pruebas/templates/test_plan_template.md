# Plantilla de Plan de Pruebas

Plantilla concreta de Markdown, para completar, que hay que producir cuando
un usuario pide un plan de pruebas. Usá `../../ranger/references/testing_strategies.md` para el
razonamiento detrás de la distribución de la pirámide y los umbrales;
usá este archivo para la forma real del documento a entregar.

Instanciá siempre esta plantilla como un archivo real en
`resources/qa/<feature>/test-plan.md` (creando la carpeta si no
existe) en vez de solo describirla en el chat, salvo que el usuario pida
explícitamente un resumen verbal.

## Encabezado Obligatorio

```markdown
# Plan de Pruebas: <Nombre de la Feature / Release>

- Autor: <nombre del agente o responsable de la entrega>
- Fecha: <YYYY-MM-DD>
- Entorno(s): <staging | preprod | prod-like>
- Historias relacionadas: <ids de Jira (ej. PROJ-123) o ids locales (ej. HU-01)>
- Estado en Jira al momento de planear: <ej. "Ready for QA", "In Review" — "N/A" si no aplica. Si no es un estado listo para QA, registrar la preparación pendiente y su efecto en los criterios de entrada>
```

Si el plan nace de historias técnicas (ver `../../ranger/SKILL.md` Paso 0),
registrar la preparación pendiente y los supuestos que afecten la estrategia.

## 1. Objetivo

Un párrafo: qué se está validando y por qué (feature nueva, guarda de
regresión, gate de release, seguimiento de un incidente).

## 2. Alcance

**Dentro del alcance**
- Feature/página/flujo 1
- Feature/página/flujo 2

**Fuera del alcance**
- Áreas explícitamente excluidas y por qué (dueño de otro equipo, código
  sin cambios, ya cubierto por una suite existente, etc.)

## 3. Evaluación de Riesgo

| Área | Impacto de negocio si falla | Probabilidad | Prioridad |
|---|---|---|---|
| Login / auth | Alto | Bajo | Critical |
| Checkout | Alto | Medio | Critical |
| Configuración de perfil | Bajo | Bajo | Medium |

La prioridad define el orden de ejecución (crítico/alto primero) y no reduce la
evidencia exigida por la política del encargo — ver `../../ranger/references/evidence_guide.md`.

## 4. Estrategia de Datos y Entorno

- Cuentas de prueba necesarias (roles, no credenciales).
- Fixtures/datos semilla y cómo se resetean entre ejecuciones.
- **Política de credenciales: nunca escribir usuarios/passwords reales en
  este documento.** Referenciar variables de entorno en
  su lugar (ver `../../ranger/templates/env.example`), ej. "Datos de prueba: `${QA_USER_EMAIL}` /
  `${QA_USER_PASSWORD}`".
- Dependencias/integraciones externas que necesitan mockearse (handlers de
  MSW, APIs de sandbox, feature flags).

## 5. Estrategia de Ejecución

1. Suite smoke (solo flujos críticos) en el entorno objetivo.
2. Suite completa/de regresión en orden de prioridad (crítico → alto → medio → bajo).
3. Reintento dirigido de los casos impactados solamente, después de que los fixes estén desplegados.

## 6. Requisitos de Evidencia

- Navegador: video, trace y screenshot por caso/proyecto/intento, incluidos los exitosos; captura con la herramienta seleccionada.
- API y unitarias: resultados reales del runner (`raw_results`); video no aplica sin UI.
- Excepciones: únicamente las explícitas del encargo, con motivo. Consultar
  `../../ranger/references/evidence_guide.md` para la política de retención y organización.
- Reporte de ejecución generado con
  `.claude/skills/ranger/scripts/generate-execution-report.mjs` después de cada corrida.

## 7. Criterios de Entrada

- Entorno objetivo desplegado y estable.
- Datos de prueba/fixtures sembrados.
- Suite smoke automatizada en verde sobre el build bajo prueba.

## 8. Criterios de Salida

- Sin defectos abiertos de prioridad crítica.
- Umbral de tasa de aprobación acordado alcanzado (indicar el número, ej.
  ≥95% de los casos de prioridad alta+ pasaron).
- Todos los riesgos conocidos documentados con dueño y mitigación/aceptación.

## 9. Entregables

Todos dentro de `resources/qa/` (creando las carpetas que falten):

- Este plan de pruebas (`resources/qa/<feature>/test-plan.md`).
- Reporte de ejecución por corrida (`resources/qa/<feature>/reports/<runId>/execution-report.md`), calculado desde el CTRF del runner (`resources/qa/<feature>/reports/<runId>/ctrf.json`).
- Evidencia por caso, proyecto e intento (Playwright: `resources/qa/<feature>/<CASE-ID>/<runId>/<proyecto>/attempt-<n>/`; otros runners: `resources/qa/<feature>/test-results/<runId>/`), con historial entre corridas.
- Veredicto final: `GO` / `GO with known risks` / `NO-GO`.
