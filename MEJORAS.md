# Mejoras del pipeline-de-desarrollo

Estado actual: M1 + M2 funcionando (hook, servidor, dashboard, orquestador, config, gates) y `pdd verificar`
(el pipeline compila y prueba cuando el agente no tiene shell en Windows). Validado en iconologia con agentes PAP.

## 0. Reajuste: pipeline solo de desarrollo y dashboard de monitoreo
Motivo: manejar terminal y dashboard a la vez era incómodo y el dashboard no explicaba con claridad qué pasaba.
- **Fuera del pipeline:** refinamiento (Epicureo) y arquitectura (Archi). La historia llega ya refinada; el usuario decide cuándo llamar al orquestador.
- **Fases a pedido:** plan, seguridad del plan, implementación, pruebas, SAST y code review. Si el usuario nombra fases, se corren solo esas (`pdd iniciar --fases pruebas,revision`); si no, el orquestador las deduce y las anuncia en una línea, sin preguntar.
- **Aprobaciones:** el plan se aprueba en el chat (ask_user) solo si `autonomia: supervisado`. En el dashboard solo se aprueba el **PR**, con evidencia.
- **Dashboard = monitoreo, métricas y evidencia del uso de IA:** consumo de créditos, historial, qué cambió y por qué, cobertura, seguridad. Único control: «⏹ Detener» y el sonido.
- Las claves `refinar`, `arquitectura`, `umbral-ambiguedad` y `aprobar-en` ya no se usan (se avisa y se ignoran). Las corridas viejas con F1/F2 se siguen viendo.

| Paso | Qué | Estado |
|---|---|---|
| r1 | Quitar F1/F2, fases a pedido, aprobación del plan en el chat | ✅ |
| r2 | Dashboard: solo fases pedidas con su nombre, solo «Detener», avisos con sonido de lo que espera la terminal (y qué es) | ✅ tonos distintos (atención, ok, fallo, fin), aviso visible con el texto, notificación del sistema si la pestaña está oculta, contador en el título y banner para activar el audio. Lo que necesita al usuario (atención, fallo) suena en bucle 10 s, hasta que hagas clic, pulses una tecla o «🔕 Silenciar» |
| r3 | «🔐 La terminal pide permiso: …» en el dashboard con sonido | ✅ El servidor lee en vivo `~/.copilot/session-state/*/events.jsonl` (`permission.requested` sin `completed`, `ask_user` sin respuesta). Banner fijo con proyecto, rama, para qué y el comando/archivo. La alarma de 10 s la reproduce **el propio servidor** (Windows: `Alarm01.wav` con PowerShell; macOS/Linux: afplay/paplay), porque Chrome/Edge no dejan sonar una pestaña sin clic previo y congelan las de segundo plano; se corta al responder en la terminal, al hacer clic en el dashboard o con 🔕 (preferencia en `~/.pipeline-de-desarrollo/preferencias.json`, `PDD_SONIDO=0` la apaga). Se quita solo al responder en la terminal o al cerrar la sesión. Cubre Copilot CLI (también dentro de la terminal de IntelliJ/VS Code). **Pendiente:** el chat de IntelliJ y de VS Code no escribe ese registro, así que sus permisos aún no se detectan |
| r4 | Plan en lenguaje natural: explicación, riesgos con porqué/impacto/mitigación, pestaña «Resumen», diagrama de flujo por capas | |
| r5 | Aprobación del PR en el dashboard con evidencia (code review, pruebas, cobertura, seguridad, archivos) y justificación obligatoria | 🟡 pestaña «Aceptación y PR»: antes del PR pruebas tú la funcionalidad criterio por criterio (✔ funciona / ✗ no funciona → para revisión y solución / ⏭ después, con nota obligatoria si no es ✔). Se ve junto al resultado de las pruebas automáticas de cada criterio. Queda en `runs/<runId>/aceptacion.json` y `.md` y como tabla en la descripción del PR. Sin aceptación o con algún ✗ el PR queda bloqueado (también por `pdd pr`) |
| r6 | Revisor configurable por proyecto (criterios fáciles de cambiar para otros proyectos) | |
| r7 | Dashboard con menos información y más claro | ✅ sin los cuadros de fases de arriba; pestañas en orden de trabajo (Plan de implementación, **Implementación**, Conversación, Línea de tiempo, Archivos tocados, Pruebas y cobertura, Seguridad, Code review, Aceptación y PR, Consumo, Respuesta final) con ✓ ✗ ⏳ ⚠ en la etiqueta; las de fases no pedidas no aparecen. Cada pestaña de fase empieza con una cabecera (estado en palabras, agente, intentos, duración, créditos) y el detalle técnico (contrato, checks, intentos, respuesta) va plegado al final. Cinco chips en el encabezado. Abre en la pestaña de lo que está pasando |
| r8 | Dashboard más gráfico y profesional | ✅ **Pruebas y cobertura:** anillos de pruebas que pasan, cobertura de lo cambiado (con marca del mínimo) y total; plan frente a resultado en barras; sello «verificado por el pipeline»; criterios en tarjetas con barra de reparto; cobertura por clase en barras. **Code review:** veredicto grande, cifras (para corregir, sugerencias, falsos positivos, archivos), checks en rojo explicados, hallazgos por archivo con «cómo corregirlo» y «qué revisó». **Aceptación y PR:** pasos (fases → prueba funcional → aceptada → PR), progreso, criterio en Gherkin con Dado/Cuando/Entonces y valores (placas) resaltados, botones segmentados y tarjeta de PR con ramas origen → destino y vista previa de la descripción. **Respuesta final:** fichas de resumen y Markdown con formato. También la respuesta de cada agente |

## 0b. 🚨 URGENTE: agente de pruebas manuales con evidencia (backend + frontend) ✅ hecho (fase F9, agente `probador`, MCP `pdd-pruebas`)
**Uso:**
1. Una vez: `cd mcp\pdd-pruebas; pnpm install` y `pdd instalar` (registra el MCP en Copilot CLI y VS Code).
2. En el proyecto: `pdd pruebas init` y llenar `.pipeline-de-desarrollo/.env`, `datos.yml` (tablas/columnas que puede leer) y `datos-prueba.yml` (placas, usuarios…).
3. `pdd navegador` abre Edge/Chrome/Brave con perfil propio: inicias sesión tú; el agente nunca ve credenciales.
4. Pedirle al orquestador «pruebas manuales» (o se agrega sola tras implementar si existe el `.env`). Para sumarlas a una corrida que ya pasó todo: «súmale las pruebas manuales a la corrida» → `pdd agregar --fases pruebas-manuales` (conserva lo hecho y la aceptación; el PR espera a F9).
5. Ajustes antes del PR (p. ej. un cambio que pidieron antes de probar): «ajusta X en esta misma corrida» → `pdd ajustar --pedido "..."` (`--replanear` si cambia el diseño). Repite implementación y lo que sigue en la MISMA corrida; el dashboard conserva todo (pestaña Implementación y línea de tiempo muestran cada ajuste) y la aceptación se registra de nuevo. `pdd iniciar` ya no abre otra corrida si hay una sin PR, salvo con `--nueva`. Si el ajuste se pide en otro chat, la corrida suma esa sesión y el dashboard junta los eventos de ambas.
6. Unir corridas del mismo requerimiento: «une las corridas de la HT 123» → `pdd unir --item 123` (o `--corridas a,b`). Queda una sola con historial, conversación y resultados previos; las demás se ocultan de la lista. Si el formulario de aprobación del plan devuelve solo `true`, ya se registra; respaldo: botón «✓ Aprobar plan» en el dashboard.
7. Entrega sin PR: en `.pipeline-de-desarrollo.yml` `entrega: pr | push | commit` (por defecto `pr`); por corrida, en el chat: «esta vez sin PR, solo commit y push» → `pdd entrega push`. En el dashboard, «Aceptación y entrega» deja elegir 🔀 PR, ⬆ commit y push o 💾 solo commit. Mismos bloqueos que el PR (aceptación, code review); nunca sube directo a main/master/develop; solo commitea los archivos elegidos y deja `runs/<id>/entrega.json`. Por terminal (solo el usuario): `pdd entregar [--modo push|commit]`. Después de un push o un commit se puede crear el PR desde la misma corrida.
8. Varios repositorios en una corrida (back + front en el mismo workspace, de punta a punta en una sola sesión): cada repo git que se edita se suma solo a la corrida (`estado.repos`). F5/F6 se verifican en cada repo con cambios con su herramienta (gradle, maven, pnpm si hay `pnpm-lock.yaml`, npm); la fase pasa solo si pasa en todos y la cobertura es la del repo más bajo. F8 recibe el diff de todos con el nombre del repo en cada archivo. En «Aceptación y entrega» se elige el repo (rama, archivos y estado de cada uno) o «📦 Entregar todo» con la misma rama y modo: primero valida todos los repos y, si uno no se puede, no toca ninguno. Por terminal: `pdd entregar --repo <nombre>|todos`. Resultado por repo en `estado.porRepo` y `runs/<id>/entrega.<repo>.json`.
5. Evidencia en la pestaña «Pruebas manuales» (capturas, peticiones, consultas, veredicto por criterio) y como sugerencia en «Aceptación y PR». El PR no sale si F9 no pasó.

Objetivo: que un agente pruebe cada criterio de aceptación **como lo haría una persona** (llamando al backend y usando
el frontend), con datos reales de prueba (p. ej. placas en GR), y deje evidencia: qué probó, con qué dato, qué respondió y
si el criterio se cumple. Base para la aceptación manual (r5), que sigue siendo del usuario.

**Fase nueva «Pruebas manuales»** (`pruebas-manuales: probador` en la config, agente cambiable)
- Va después de Pruebas (unitarias) y antes de «Aceptación y PR». Solo corre si se pide o si el orquestador la deduce.
- Por cada criterio: arma el caso (dato, pasos, resultado esperado), lo ejecuta en backend y/o frontend y lo marca
  **cumple / no cumple / bloqueado** con el motivo.

**Configuración** (en el proyecto, `.pipeline-de-desarrollo/`, excluida de git automáticamente)
- `.env`: URL del backend y del frontend, conexión a PostgreSQL, `NAVEGADOR`, `NAVEGADOR_RUTA` y la lista de hosts permitidos.
- `datos.yml`: tablas y columnas que el agente puede leer, columnas a enmascarar y máximo de filas.
- `datos-prueba.yml`: datos que deja el usuario por caso (p. ej. `ABC123: vigente`, `XYZ987: vencida`).

**Secretos**
- El `.env` solo lo leen las herramientas del servidor MCP, nunca el modelo. Un hook le bloquea al agente leer `.env` y usar
  `psql` o clientes de base de datos por terminal.
- La evidencia se guarda con los secretos enmascarados (`***`).
- Solo se llaman los hosts de la lista del `.env` (DEV/QA), así que producción queda bloqueada.

**Herramientas: servidor MCP local `pdd-pruebas`** (dependencias aisladas ahí; el resto del pipeline sigue sin dependencias)
- `api`: GET, POST, PUT y PATCH. **DELETE bloqueado en la herramienta.** Guarda la petición y la respuesta como evidencia.
- `navegador`: Chrome, Edge o Brave, o cualquier navegador basado en Chromium con `NAVEGADOR_RUTA`. Firefox no.
  - `pdd navegador` abre el navegador elegido con un **perfil dedicado** del pipeline y `--remote-debugging-port`, solo local.
    Si no se indica uno, usa el primero instalado.
  - El usuario hace login y deja la pantalla lista. La sesión queda guardada en el perfil y el agente se conecta a esa ventana.
    No maneja contraseñas ni MFA.
  - El perfil dedicado se debe a que Chrome y Edge recientes no permiten el control remoto del perfil personal, y además
    así el agente no ve pestañas, contraseñas ni cookies personales.
  - Navega, llena formularios y toma una captura por paso. Si la sesión expira, el caso queda «bloqueado: sesión vencida»
    y suena la alarma.
  - Librería: `playwright-core` (no descarga navegadores). Plan B si no se puede instalar: CDP directo, sin dependencias.
- `consulta_bd`: PostgreSQL de **solo lectura**, en 4 capas:
  1. un usuario de base de datos con permisos solo de SELECT, que crea el usuario (esta es la garantía real);
  2. cada consulta corre en `BEGIN READ ONLY`, con `statement_timeout` y límite de filas;
  3. solo pasan las tablas y columnas de `datos.yml`, y las sensibles se enmascaran;
  4. un validador acepta una sola sentencia SELECT.
  - Sirve para buscar placas o datos que falten y para ajustar las pruebas. Cada consulta queda en la evidencia.
  - Driver: `pg`.

**Evidencia y dashboard**
- Queda en `runs/<runId>/pruebas-manuales/`: un `.md` por criterio con pasos, petición y respuesta, capturas `.png`, consultas
  usadas y veredicto.
- Nueva pestaña «Pruebas manuales» con una tarjeta por criterio.
- En «Aceptación y PR» deja sugerida la respuesta de cada criterio, pero **firma el usuario**.
- El resumen va en la descripción del PR.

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
## 1b. Modelo y esfuerzo de razonamiento por fase ✅ hecho

- Problema: los subagentes heredaban el modelo del chat (Opus · high, ≈15 créditos por llamada). La corrida `20261203-132115-104c` gastó 1456 créditos: el orquestador 331, F5 466 y F6 306.
- Recomendado por defecto (`RECOMENDADO` en `lib/config.mjs`):

| Fase | Modelo | Esfuerzo |
|---|---|---|
| plan | claude-sonnet-5.5 | medium |
| seguridad-plan | claude-sonnet-5.5 | low |
| implementar | claude-sonnet-5.5 | medium |
| pruebas | claude-sonnet-5.5 | low |
| sast | claude-sonnet-5.5 | medium |
| revision | claude-sonnet-5.5 | medium |
| pruebas-manuales | claude-haiku-5.5 | low |

- En el `.yml`: `modelo-<fase>` y `effort-<fase>`, o `modelo` y `effort` para todas. `sesion` hereda el del chat. `modelo-escritura` sigue valiendo para implementar y pruebas.
- Desde el chat: el orquestador ejecuta `pdd modelo <fase|todas> <modelo|sesion|recomendado> [--effort nivel]`. Actualiza el `.yml` y la corrida activa. Sin argumentos, muestra la tabla.
- Pruebas más rápidas en Gradle (`pdd verificar`):
  - `--parallel` en compilación y pruebas, y cada módulo reparte sus pruebas en hasta 4 JVM (`maxParallelForks`, por el init script). Se desactiva con `paralelo: no` en el `.yml` si hay pruebas que no toleran correr en paralelo.
  - En rondas de ajuste solo se ejecutan las pruebas de los módulos con archivos cambiados (`-PpddModulos`, filtrado en el init script por carpeta del módulo; sirve aunque el `settings.gradle` arme los nombres dinámicamente). Si cambia la raíz del build (`build.gradle`, `settings.gradle`, `main.gradle`, `gradle/`, `buildSrc/`) o un archivo fuera de un módulo, corre todo. `pruebas-ajuste: completas` en el `.yml` o `pdd verificar --fase F6 --completo` fuerzan la suite completa.
  - Medido en csmovilidad-ms: una ronda de ajuste pasaba de 15 min (17 tareas de prueba en serie) a unos 2 min de pruebas de domain/usecase con 4 JVM (más el arranque de Gradle).
- Orquestador con modelo propio: por defecto `claude-sonnet-5.5` · `medium`, fijado en el frontmatter del agente instalado (`model` / `reasoning-effort`). Se cambia con `pdd modelo orquestador <modelo|sesion|recomendado> [--effort nivel]` (nivel usuario, `~/.pipeline-de-desarrollo/orquestador.json`). Motivo: en una corrida de 2.918 créditos, el orquestador en Opus/high gastó 2.056, sobre todo en reescritura de caché del contexto tras cada espera larga.
- "Siguiente" le pide al orquestador pasar `model` y `reasoning_effort`. En Copilot CLI (`task`), el hook niega hasta 2 veces una delegación sin ellos.
- Pestaña Consumo: columna con el modelo · esfuerzo real de cada fase (`usage_record`) y lo configurado, si difiere.
- Fases en `claude-sonnet-5.5` en lugar de `claude-sonnet-5`: rinde igual o mejor y cuesta un 30 % menos por token (140/700 contra 200/1000 créditos por millón de entrada/salida). Los modelos GPT siguen sin herramientas de edición en subagentes, así que las fases que escriben quedan en Claude.
- Cierre sin contrato en F5/F6: el bloqueo del hook repite el contexto (qué archivos editó el agente y la plantilla exacta del bloque) y aclara que no es un encargo nuevo. Si aun así el agente que ya editó responde `input_required` ("no recibí encargo"), la fase no se reabre: se cierra con los archivos editados y el pipeline compila o prueba (`pdd verificar`). En la corrida `20261207-092901-3225` ese malentendido hizo repetir rondas enteras de F5.
- Aviso de chat cargado: `pdd iniciar` avisa si el chat ya supera los 80 mil tokens de contexto y recomienda un chat nuevo (/clear o /new); el orquestador relee y reescribe ese contexto en cada paso.
- Permisos sin espera: durante una corrida, el hook aprueba solo (`permissionDecision: allow`) los comandos de `pdd` (también con `$env:JAVA_HOME=...` delante), los de lectura (git status/diff/log/show, Get-Content, Select-String, rg…) y `gradlew` (salvo publish/deploy/release). Todo lo que escribe, cambia git o ejecuta otra cosa sigue pidiendo permiso. Se apaga con `permisos-auto: no` en el `.yml`. En la corrida `20261207-092901-3225` hubo 165 solicitudes de permiso y 105 min de espera, sobre todo en `pdd verificar` y en comandos de lectura.
- Hooks más baratos: en Windows cada hook cuesta ~2 s por el arranque de PowerShell (Node solo es ~0,8 s). `postToolUse` ya no se dispara en comandos de shell (los fallos siguen llegando por `postToolUseFailure`): cada comando cuesta un hook en lugar de dos. `pdd instalar --completo` vuelve a observar todo.

## 2. Avisos con sonido 🟡 parcial
- ✅ El dashboard suena (Web Audio, sin archivos) cuando la corrida necesita tu decisión, retiene al agente, se detiene o se cierra. Se apaga o enciende con 🔔/🔕 y la preferencia queda en el navegador.
- Pendiente: un sonido distinto por transición (siguiente agente / éxito / fallo), notificación del sistema con el dashboard cerrado y la clave `sonido: si | no` en la config.

## 2b. Dashboard como panel de control ⛔ reemplazado por el reajuste (0)
Se retiró: el plan se aprueba en el chat y el dashboard solo detiene. Lo que se había hecho:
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
- Estilos más amables para leer lo que pediste (hoy es texto plano, difícil de leer):
  - Markdown renderizado: títulos, tablas, listas y bloques de código con resaltado.
  - Tarjetas por sección con íconos y colores suaves, tipografía legible e interlineado amplio.
  - Secciones plegables (resumen arriba, detalle abajo) y botón de copiar.
  - Tema claro opcional, además del oscuro.
- Aplica también a la respuesta de cada fase (contrato) y a `pdd item N` (la historia explicada).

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
- PR desde el dashboard (pestaña Aceptación y PR, solo si F8 pasó y aceptaste la funcionalidad): rama destino con la lista de ramas de Azure, rama origen (`feature/<id>-<slug>` si estás en una protegida), título, archivos del commit (marcados los que tocó la corrida) y vista previa de la descripción.
- Al crear: commit solo de los archivos elegidos con mensaje `<id> resumen`, push con tus credenciales de git, PR con el reporte como descripción y el work item enlazado. Si ya existe un PR activo, lo reutiliza. También por terminal: `pdd pr --destino develop`.
- Los agentes no pueden hacer commit/push durante la corrida (lo bloquea el hook).

### Pendiente
- Crear HU/HT/subtareas desde F1 (necesita permiso Work Items Read & Write).
- Comentario en el work item con el resumen y cambio de estado (decidido no hacerlo por ahora).
- GitHub como alternativa a Azure DevOps.
- Probar con el PAT real en iconologia (las pruebas usan un Azure simulado).

## 6. Criterios de aceptación validados con evidencia (F6) 🟡 parcial
- ✅ El agente de Pruebas entrega `data.criteriosAceptacion` (qué prueba verifica cada criterio). El pipeline lo cruza con el resultado real de JUnit: cada criterio queda **verificado / falla / sin evidencia / sin prueba / manual**. Se ve en la pestaña «Pruebas y cobertura», en la traza `.md` de F6 («Verificación del pipeline») y el revisor (F8) la recibe como hecho verificado.
- ✅ Aceptación funcional manual antes del PR (ver r5).
- Las corridas anteriores a este cambio no tienen el mapeo; aparece desde la siguiente corrida.
- **Pendiente back:** se levanta el servicio o se usa la prueba de integración y se llama al endpoint. Se guarda la petición, la respuesta, el código HTTP y una captura.
- **Pendiente front:** navegador headless (Edge/Playwright) recorre el flujo del criterio y guarda capturas de cada paso.

## 7. Todo desde el dashboard (sin ir y volver a la terminal) ⛔ descartado por el reajuste (0)
Se conserva solo la alarma (sonido + qué espera la terminal); responder se hace en la terminal o el chat.
Idea original:
- **Alarma** (sonido + aviso visual parpadeante + notificación del sistema) cada vez que la terminal o el chat espera algo del usuario, no solo en la aprobación del plan:
  - pregunta de ask_user del orquestador o de un subagente;
  - propuesta de `.pipeline-de-desarrollo.yml` en la primera corrida;
  - preguntas de refinamiento de F1;
  - corrida en pausa que espera "continúa";
  - corrida detenida o fallida.
- **Responder desde el dashboard** lo mismo que hoy se responde en la terminal:
  - aceptar o ajustar la configuración propuesta (agente por fase con listas desplegables);
  - contestar las preguntas de F1 o de un subagente con un formulario;
  - "continúa", reintentar una fase o saltarla;
  - el pipeline retiene al agente mientras espera (como ya hace con la aprobación del plan) y le entrega la respuesta.
- **Iniciar una corrida desde el dashboard:** número de work item o requerimiento, modo (completo / solo análisis) y autonomía.
- **Modo solo análisis** (`--solo-analisis`): corre F1–F4 y cierra con el reporte (historia explicada, arquitectura, plan, riesgos de seguridad y cobertura estimada) sin pasar a implementación.
- Limitación a validar: los permisos de herramientas que pide Copilot CLI (aprobar un comando) los muestra la propia terminal y el hook no los ve; habría que evitarlos con permisos previos o avisar que hay algo pendiente en la terminal.

## 7b. La conversación con el orquestador no se ve en el dashboard ✅ hecho (falta responder desde el dashboard)
- Caso: en una corrida real se le respondieron cosas al orquestador (preguntas, aclaraciones) y en el dashboard no apareció nada.
- Causas confirmadas con los eventos de la corrida `20261130-114849-f497` (963-csmovilidad). Los datos **sí llegan** (52 eventos, con preguntas y respuestas), pero el dashboard no los muestra:
  1. **La conversación quedó fuera de F1.** El orquestador delegó F1 una sola vez con `task` (16:49–16:53) y la fase se cerró. Después siguió hablando con el mismo Epicureo durante ~1,5 h retomando el subagente (8 rondas más) sin delegar de nuevo con el marcador. El pipeline lo trató como "entre fases" (`fase=null`), así que nada de eso aparece en la tarjeta de F1, que quedó con 1 intento y un contrato desactualizado.
  2. **Las preguntas y respuestas de ask_user se ven como "🔧 ask_user"** con el JSON recortado a 300 caracteres. La respuesta del usuario (`resultado`) no se muestra en eventos genéricos.
  3. **Lo previo a `pdd iniciar`** (pregunta del `.yml`, 16:41–16:48) no tiene corrida y solo aparece en la vista de sesión.
- Mejora (requisito del usuario: **no mostrar prompts, sino las preguntas que hacen los agentes y lo que contesta el usuario, todo conectado y sin desfases**):
  - Pestaña **Conversación** por corrida, en orden cronológico:
    - ❓ cada pregunta de un agente (orquestador o subagente, vía ask_user o como pregunta en su respuesta), renderizada completa con sus opciones;
    - 👤 la respuesta del usuario pegada a su pregunta (campo por campo si es un formulario, más las notas libres);
    - quién preguntó, en qué fase e intento, y cuánto tardó el usuario en contestar.
  - Los prompts internos (orquestador → subagente) no se muestran ahí; quedan solo en la línea de tiempo técnica.
  - **Todo conectado a la fase correcta:**
    - las rondas en que el orquestador retoma al mismo subagente (mismo `agentId`) cuentan como nuevos intentos de esa fase, no como "entre fases";
    - el contrato y el resultado de la fase se actualizan con la última ronda, no con la primera;
    - la tarjeta de la fase muestra cuántas preguntas hubo y si hay una sin responder.
  - Lo previo a `pdd iniciar` (pregunta del `.yml`, lectura del work item) entra en una "pre-corrida" que se une a la corrida al crearla.
  - Las decisiones del usuario (respuestas, aprobación, rechazos, instrucciones) quedan también en la traza `.md` de la fase (7c), para que el siguiente agente las lea.
  - Indicador "esperando tu respuesta en el chat/terminal" (junto con la alarma de la sección 7) y, más adelante, contestar desde el dashboard.
  - Prueba con la corrida real de 963-csmovilidad: cada pregunta y respuesta debe aparecer en su fase, sin huecos.

## 7c. Traza en .md por fase (handoff entre agentes) 🐞 detectado en prueba real
- Caso: F1 (Epicureo) terminó bien, pero el orquestador no pudo guardar `HU-1340486-refinada.md`. El hook lo bloqueó por dos razones:
  - la corrida estaba en pausa y la pausa retiene cualquier herramienta;
  - además, entre fases nadie puede escribir fuera de `.pipeline-de-desarrollo/`, y el archivo iba a la raíz del repo.
- Hoy solo se guarda el contrato JSON de cada fase en `estado.json`. El texto completo del resultado se pierde y la siguiente fase solo recibe lo que el orquestador decida resumirle.
- Mejora:
  - Al cerrar cada fase, **el propio pipeline** (el hook en `postToolUse`) escribe `runs/<runId>/F<n>-<clave>.md` con el resultado completo del agente, el contrato, el intento y la hora. No depende del agente ni de la pausa.
  - Cada fase siguiente recibe en su prompt las rutas de las trazas anteriores que necesita (por ejemplo, F3 lee F1 y F2; F5 lee F3 y F4) y las lee él mismo, en vez de que el orquestador las copie (esto también reduce el contexto del orquestador, punto 4 del orden).
  - El dashboard muestra y descarga la traza de cada fase.
  - Opción en la config para copiar también los entregables al repo (por ejemplo `docs/HU-1340486-refinada.md`) cuando el equipo quiera versionarlos.

## 7d. El agente de Implementación quedó sin herramientas de escritura ✅ mitigado
- Caso real (csmovilidad, corrida `20261201-132347-fe94`): builder terminó F5 dos veces con «esta sesión no dispone de herramientas de escritura» y la fase contó como fallo del código.
- Causa: builder declara `tools: [Read, Grep, Glob, Bash, Write, Edit]` (formato Claude). En modo auto Copilot le asignó un modelo GPT (`firstDispatchedModel: gpt-6-luna`), que edita con `apply_patch`; `Write/Edit` no existen ahí y `Bash` no existe en Windows, así que quedó con `view` y `rg`. Cuando le tocó Claude sí tuvo `edit`.
- Hecho:
  - `pdd iniciar` avisa si el agente de Implementación o Pruebas tiene ese riesgo, y el «Siguiente» le pide al orquestador pasar un modelo Claude en la herramienta de subagentes.
  - Nueva clave opcional `modelo-escritura` en `.pipeline-de-desarrollo.yml` para fijar el modelo exacto de F5 y F6.
  - El hook detecta el «sin herramientas de escritura» (si el agente no editó nada) y lo trata como problema de entorno: no consume reintentos, la fase queda pendiente, el orquestador la repite con otro modelo y, si pasa dos veces, la corrida se detiene con la explicación.
  - En el dashboard: aviso con sonido «el agente no pudo escribir» y la fase lo muestra.
- Alternativa del usuario: fijar el modelo con `/model` o, solo para builder, en `/subagents`.

## 8. Chat de IntelliJ
- Copilot para JetBrains lee hooks solo de `.github/hooks/` del repo (en preview) y agentes de `.github/agents/`; `pdd instalar` hoy solo escribe en `~/.copilot` (CLI y VS Code).
- Agregar `pdd instalar --repo`: copia hooks y agentes al `.github/` del repo, excluidos de git en `.git/info/exclude`.
- Validar qué eventos llegan en JetBrains (sin eventos de subagentes) y si alcanzan para los gates. Mientras tanto, en IntelliJ usar Copilot CLI en la terminal.

## 9. Interfaz gráfica más profesional
- Sistema de diseño consistente: paleta corporativa sobria, tipografía (Inter/Segoe UI), espaciado y radios uniformes, íconos SVG en vez de emojis.
- Encabezado con proyecto, rama, work item y estado de la corrida; navegación lateral clara (corridas, sesiones, configuración).
- Línea de fases tipo *stepper* (F0–F9) con estados, duración y reintentos; tarjetas con jerarquía visual (lo importante arriba, detalle plegable).
- Tablas y diffs legibles (resaltado de sintaxis, números de línea), estados vacíos y de carga, mensajes de error amables.
- Tema claro y oscuro, diseño adaptable a pantallas pequeñas y accesibilidad (contraste, teclado).
- Pantallazos de antes y después para validar con el equipo.

## 10. Borrar conversaciones y corridas del dashboard 🟡 parcial
- ✅ Las sesiones de Copilot sin corrida van plegadas en la barra lateral; cada una tiene 🗑 (al pasar el mouse) con confirmación. Borra `eventos/<sesión>.jsonl`. Las sesiones que pertenecen a una corrida no se borran (son su evidencia).
- Pendiente: 🗑 en corridas, selección múltiple y "borrar todas las cerradas".
- Borra: entrada en `~/.pipeline-de-desarrollo/corridas.json`, eventos de la sesión (`eventos/<sesión>.jsonl`) y, opcionalmente, la carpeta `runs/<runId>/` del repo.
- No permite borrar una corrida en curso (primero se detiene).
- Opción de archivar en vez de borrar y limpieza automática de corridas de más de N días (`retencion-dias` en la config).

## Prioridades (de la más crítica a la más básica)

### ✅ Hecho
- `pdd verificar`, consumo de tokens (1), panel de control (2b), revisor F8 (4), work item y PR a Azure DevOps (5).

### 🔴 Crítico: bloquea el uso real o deja resultados incorrectos
0. ✅ **Agente de pruebas manuales con evidencia (0b):** backend y frontend con Chrome, Edge o Brave, PostgreSQL de solo lectura acotado por `datos.yml`, datos de prueba del usuario y evidencia por criterio. Falta probarlo en una corrida real de GR.
1. ✅ **Publicar los arreglos pendientes** (API `7.1-preview`, validación del PAT, organización por defecto, entrada oculta del PAT).
2. ✅ **Fases sin desfases (7b, parte "todo conectado"):**
   - si Copilot pasa la fase a segundo plano, el aviso ya no la cierra: la cierra el `subagentStop` real y el pipeline le avisa al orquestador;
   - si el orquestador retoma al mismo subagente, es una ronda nueva de la misma fase (`rondas`) y el contrato queda con la última ronda.
3. ✅ **Traza `.md` por fase (7c):** el pipeline escribe `runs/<runId>/F<n>-<clave>.md` (encabezado, resumen, pendientes, respuesta completa e historial) y la siguiente fase recibe las rutas. Pendiente: verla y descargarla desde el dashboard.
4. ✅ **Permiso de escritura de documentos controlado por el usuario:** botón «✍ Permitir escribir documentos» / «🔒 Volver a solo lectura» en el dashboard, o `pdd escritura docs|no`. Los agentes pueden escribir .md y diagramas entre fases sin pasar a autónomo; el código sigue gobernado por las fases y ningún agente puede darse el permiso. El orquestador ya no inventa una "pausa" como causa del bloqueo.

### 🟠 Alto: fricción en el uso diario del equipo
4. ✅ **Conversación en el dashboard (7b):** pestaña «Conversación» con las preguntas de los agentes (formulario, opciones) y tus respuestas por fase, tus mensajes en el chat y lo que te dijo el orquestador (este último solo en Copilot CLI). Las fases muestran 💬 con el conteo de preguntas y ⏳ si alguna espera respuesta; también hay aviso con sonido. La traza `.md` de cada fase trae la sección «Conversación con el usuario». Pendiente: responder desde el dashboard (ver 7).
5. ~~Todo desde el dashboard (7)~~ → reajuste (0): r2–r6.
6. **Chat de IntelliJ (8):** buena parte del equipo trabaja ahí.
7. **Prueba real end to end** con Azure real: work item → PR en 963-csmovilidad o iconologia.
8. **Reducir el contexto del orquestador** (34 % del costo).

### 🟡 Medio: calidad y presentación
9. **Interfaz más profesional (9)** — 🟡 r7 (pestañas claras) y r8 (gráficos en Pruebas, Code review, Aceptación y PR y Respuesta final) hechos; faltan Plan, Implementación y Seguridad.
10. ✅ **Respuesta final visual con estilos amables (3)**: fichas de resumen y Markdown con formato (títulos, tablas, listas, código).
11. **Plantilla de `criterios-pr.md`** por proyecto (4, pendiente).

### 🟢 Básico: comodidad
12. **Borrar conversaciones y corridas (10)** — 🟡 sesiones hechas, faltan corridas.
13. **Resto del sonido (2):** sonido por transición, notificación del sistema, `sonido:` en la config.
14. **Alias o instalador de `pdd`** en el PATH y mover el repo a un hosting de la empresa.

### 🔵 Futuro
15. Criterios de aceptación con evidencia (6) — 🟡 cruce con JUnit y aceptación manual hechos; faltan llamadas reales al endpoint y capturas.
16. Crear HU/HT/subtareas desde F1, comentario en el work item, GitHub como alternativa (5, pendientes).
17. Tokens en VS Code/IntelliJ vía OTel y comparativo pipeline vs. manual (1, pendientes).
18. RAG (M5).
