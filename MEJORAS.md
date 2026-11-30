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
## 2. Avisos con sonido 🟡 parcial
- ✅ El dashboard suena (Web Audio, sin archivos) cuando la corrida necesita tu decisión, retiene al agente, se detiene o se cierra. Se apaga o enciende con 🔔/🔕 y la preferencia queda en el navegador.
- Pendiente: un sonido distinto por transición (siguiente agente / éxito / fallo), notificación del sistema con el dashboard cerrado y la clave `sonido: si | no` en la config.

## 2b. Dashboard como panel de control ✅ hecho
- **Aprobar o rechazar el plan desde el dashboard** con comentario. Es el modo por defecto (`aprobar-en: dashboard`; `chat` deja el flujo anterior con ask_user).
  - El pipeline retiene la delegación de F5 hasta que decides, sin gastar tokens mientras espera.
  - El rechazo devuelve el plan a F3 con tu comentario y no consume los reintentos automáticos.
  - El comentario de aprobación le llega al agente de F5 como indicación.
  - Si nadie decide a tiempo (25 min en CLI, 20 s en VS Code), la aprobación pasa al chat.
  - En este modo, escribir "continúa" en el chat no aprueba el plan; para aprobar en el chat hay que escribir "apruebo".
- **Instrucciones en vivo** al agente que esté trabajando. Le llegan en su siguiente edición, comando, pregunta o delegación, o al iniciar la siguiente fase. El dashboard muestra a quién se entregó, en qué fase y a qué hora.
- **Pausar / reanudar:** retiene la siguiente herramienta del agente. Si la pausa supera la espera, el agente termina su turno y retoma cuando escribes "continúa".
- **Detener:** bloquea editar, ejecutar y delegar en esa corrida.
- Todo queda en la línea de tiempo (💬, ⏸, ✋, ⏹) como auditoría.
- Limitaciones:
  - Una instrucción no interrumpe a un agente que solo esté leyendo o pensando: espera a su siguiente herramienta gobernada.
  - En VS Code la espera del hook es corta.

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

## 4. Agente de code review con criterios propios (F8) ✅ hecho
- Agente `revisor` (se instala en `~/.copilot/agents`; reemplazable con `revision:` en la config).
- Revisa el diff real de la corrida (`runs/<id>/F8.diff`, que el hook genera al delegar F8: cambios + archivos nuevos completos, sin lo del pipeline).
- Aprende el estándar del proyecto: `.pipeline-de-desarrollo/criterios-pr.md` (editable por el equipo), `copilot-instructions`, `.claude`, `.github` y clases hermanas.
- Busca como Sonar: WebFlux bloqueante (`.block()`, `Thread.sleep`, JPA/IO sin `boundedElastic`, `subscribe()` anidado), errores tragados, bugs, seguridad, code smells, pruebas faltantes.
- Cada hallazgo: **corregir / sugerencia / falso positivo**, con archivo:línea, regla, severidad, por qué y cómo corregir.
- Gate: si hay algo en "corregir", vuelve a F5 con la lista exacta (máx. 2). El dashboard (pestaña Code review) lo muestra agrupado por archivo.

### Pendiente
- Plantilla inicial de `criterios-pr.md` para iconologia (WebFlux + estándar del cliente).

## 5. Azure DevOps: work item y pull request ✅ hecho (API REST directa, sin az ni MCP)
- `pdd azure conectar`: guarda un PAT cifrado con DPAPI de Windows (`~/.pipeline-de-desarrollo/azure.json`). Permisos: Work Items (Read) y Code (Read & Write).
- Iniciar por número: "@pipeline-de-desarrollo 1317075" → `pdd iniciar --item 1317075` lee HT/HU/tarea con padre, hijas y criterios de aceptación; se los pasa a refinamiento, arquitectura, plan, implementación, pruebas y revisión. `pdd item N` para solo verlo.
- PR desde el dashboard (pestaña Code review, solo si F8 pasó): rama destino con la lista de ramas de Azure, rama origen (`feature/<id>-<slug>` si estás en una protegida), título, archivos del commit (marcados los que tocó la corrida) y vista previa de la descripción.
- Al crear: commit solo de los archivos elegidos con mensaje `<id> resumen`, push con tus credenciales de git, PR con el reporte como descripción y el work item enlazado. Si ya existe un PR activo, lo reutiliza. También por terminal: `pdd pr --destino develop`.
- Los agentes no pueden hacer commit/push durante la corrida (lo bloquea el hook).

### Pendiente
- Crear HU/HT/subtareas desde F1 (necesita permiso Work Items Read & Write).
- Comentario en el work item con el resumen y cambio de estado (decidido no hacerlo por ahora).
- GitHub como alternativa a Azure DevOps.
- Probar con el PAT real en iconologia (las pruebas usan un Azure simulado).

## 6. Criterios de aceptación validados con evidencia (F6)
- Además de la cobertura, cada criterio de aceptación (de F1 o de la HU) queda como **cumple / no cumple** con su evidencia.
- **Back:** se levanta el servicio o se usa la prueba de integración y se llama al endpoint. Se guarda la petición, la respuesta, el código HTTP y una captura.
- **Front:** navegador headless (Edge/Playwright) recorre el flujo del criterio y guarda capturas de cada paso.
- Las evidencias se muestran en el dashboard y en el reporte final.

## Orden propuesto
1. ~~Terminar `pdd verificar` y rehacer la prueba en iconologia~~, ~~consumo de tokens (1)~~ y ~~panel de control (2b)~~ ✅
2. ~~Revisor con criterios propios (4) + PR a Azure DevOps desde el dashboard (5)~~ ✅
3. Prueba real con el PAT en iconologia (work item → PR) ← siguiente.
4. Reducir el contexto del orquestador (34 % del costo).
5. Respuesta final visual (3) y resto del sonido (2).
6. Criterios de aceptación con evidencia (6).
7. Crear work items desde F1 y RAG (M5).
