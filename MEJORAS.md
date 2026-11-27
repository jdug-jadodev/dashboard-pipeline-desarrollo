# Mejoras del pipeline-de-desarrollo

Estado actual: M1 + M2 funcionando (hook, servidor, dashboard, orquestador, config, gates) y `pdd verificar`
(el pipeline compila y prueba cuando el agente no tiene shell en Windows). Validado en iconologia con agentes PAP.

## 1. Consumo de tokens y créditos por fase ✅ hecho

- `lib/consumo.mjs` lee `~/.copilot/session-state/<sesión>/events.jsonl` (`session.usage_record`) y reparte cada llamada al modelo entre orquestador, fase e intento (ventana `subagent.started`→`completed` + historial de la fase + nombre del agente).
- Dashboard: chip con total de la corrida, créditos y tokens en cada tarjeta de fase, pestaña **Consumo** (orquestador vs agentes, tabla por fase/intento, costo de reintentos) y créditos por intento en el detalle de la fase.
- `pdd consumo [--json]` en la terminal; `consumo.json` en la carpeta de la corrida al cerrarla.
- Tope opcional en la config: `creditos-maximos: 150` → al iniciar una fase, si se superó, la corrida se detiene.

### Medición real: corrida `20261126-194555-5a71` en iconologia (terminó bien: compila, 1419 pruebas verdes, 100 % de cobertura en lo cambiado)

| Quién | Llamadas | Entrada | Salida | Créditos | % |
|---|---|---|---|---|---|
| Orquestador | 20 | 1,14 M | 7 mil | 27,16 | 34 % |
| F2 archi | 8 | 403 mil | 8 mil | 19,29 | 24 % |
| F3 builder | 4 | 127 mil | 6 mil | 11,16 | 14 % |
| F5 builder (intento 1) | 5 | 172 mil | 8 mil | 13,03 | 16 % |
| F5 builder (intento 2) | 3 | 85 mil | 784 | 5,37 | 7 % |
| F6 ranger | 2 | 31 mil | 2 mil | 4,15 | 5 % |
| **Total** | 42 | 1,95 M | 31 mil | **80,16** | 100 % |

- El 86 % de la entrada vino de caché (más barata).
- El orquestador es el 34 % del costo: hay que reducirle contexto (instrucciones más cortas, no releer contratos completos).

### Pendiente
- VS Code / IntelliJ: el registro anterior solo existe en Copilot CLI. En VS Code leer tokens de OTel (`gen_ai.usage.*` en `POST /v1/traces`); IntelliJ por confirmar.
- Comparativo de valor: corrida con pipeline vs. el mismo requerimiento a mano en un solo chat (tokens, tiempo, reintentos, defectos detectados antes del PR).
## 2. Avisos con sonido
- Un sonido al pasar de un agente al siguiente, otro al terminar bien y otro al fallar o detenerse en un gate.
- Se reproduce desde el dashboard (Web Audio, sin archivos) y también como notificación del sistema si el dashboard está cerrado.
- Se configura con `sonido: si | no` en `.pipeline-de-desarrollo.yml`.

## 3. Respuesta final visual
Reemplazar el texto plano por un resumen tipo reporte, con colores:
- Qué se pidió y qué se entregó.
- Estado de cada fase (verde, amarillo o rojo), reintentos y por qué.
- Archivos tocados con diff resumido: plan vs. implementado y desviaciones.
- Pruebas: cuántas y cuáles, cobertura real vs. estimada.
- Seguridad y code review: hallazgos por severidad, qué se corrigió y qué queda.
- Consumo: tokens, créditos y tiempo.
- Siguientes pasos o lo que necesita decisión humana.
- Se exporta a HTML/PDF con captura.

## 4. Agente de code review con criterios propios (F8)
- Agente `revisor` incluido en el pipeline.
- Lee los criterios de un archivo editable por el usuario o el equipo, por ejemplo `.pipeline-de-desarrollo/criterios-pr.md`: estándar del proyecto, nombres, capas, WebFlux sin bloqueos, manejo de errores, logs, code smells, pruebas obligatorias.
- Clasifica cada hallazgo como **corregir**, **sugerencia** o **falso positivo**, con archivo y línea.
- Gate: si hay algo en "corregir", vuelve a F5 (máx. 2 veces).

## 5. Commit y PR automáticos (F9)
- Commit con mensaje estándar (HU/HT + resumen) en una rama `feature/<id>-<slug>`.
- PR en Azure DevOps o GitHub, con el reporte final como descripción y los work items enlazados.
- En modo `supervisado`, pide confirmación antes de hacer push y crear el PR.

## 6. Criterios de aceptación validados con evidencia (F6)
- Además de la cobertura, cada criterio de aceptación (de F1 o de la HU) queda como **cumple / no cumple** con su evidencia.
- **Back:** se levanta el servicio o se usa la prueba de integración y se llama al endpoint. Se guarda la petición, la respuesta, el código HTTP y una captura.
- **Front:** navegador headless (Edge/Playwright) recorre el flujo del criterio y guarda capturas de cada paso.
- Las evidencias se muestran en el dashboard y en el reporte final.

## Orden propuesto
1. ~~Terminar `pdd verificar` y rehacer la prueba en iconologia~~ y ~~consumo de tokens (1)~~ ✅
2. Reducir el contexto del orquestador (34 % del costo).
3. Respuesta final visual (3) y sonido (2).
4. Revisor con criterios propios (4).
5. Criterios de aceptación con evidencia (6).
6. Commit y PR (5), junto con Azure DevOps (M5).
