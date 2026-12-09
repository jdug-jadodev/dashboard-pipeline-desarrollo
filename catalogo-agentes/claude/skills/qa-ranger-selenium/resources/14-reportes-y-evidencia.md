# Reportes y evidencia de Selenium

Las plantillas Java/JUnit 5 y Python/pytest capturan **en cada caso ejecutado**:

- `screenshot.png`: captura WebDriver antes de cerrar la sesión.
- `trace.jsonl`: eventos reales del registro de rendimiento de ChromeDriver, con categorías de trace `browser,devtools.timeline,devtools`. Es un trace de ChromeDriver, no un `trace.zip` de Playwright ni una grabación de todas las acciones WebDriver. Los eventos pueden perderse si se llena el buffer; para pruebas largas, agrega lecturas intermedias y conserva los lotes.
- `video.mp4`: video del display producido por el contenedor `selenium/video`; se copia al caso por el ID de sesión después de `quit()`.

La ruta es `resources/qa/<feature>/<CASE-ID>/<runId>/selenium-{java,python}/attempt-0/`. El archivo `case.json` enlaza el nombre JUnit XML con el caso y su prioridad. La conversión `scripts/junit_to_ctrf.py` exige XML, manifiesto y los tres archivos no vacíos; genera `resources/qa/<feature>/reports/<runId>/ctrf.json`. Declara este CTRF como `test_results` en el resultado contractual. El lector compartido `ctrf.mjs` valida los adjuntos.

Ejecuta el `docker-compose.video.yml` generado (imágenes oficiales `selenium/standalone-chrome:4.48.0-20260905` y `selenium/video:ffmpeg-8.1-20260905`). Usa Chrome **con display**, un browser por caso y un slot por nodo. Define `QA_VIDEO_DIR` como la ruta absoluta a `recordings/` del proyecto y `QA_RUN_ID` único. La plantilla no entrega CTRF si falta una evidencia; revisa el error y la infraestructura. Para otros navegadores o un proveedor sin grabador/trace compatible, solicita una instrucción explícita de `evidencePolicy.override` con motivo antes de reducir los requisitos; no alteres `qa-policy.json`.

La conversión necesita `reports/junit.xml` en pytest o `target/surefire-reports/TEST-*.xml` en Java. Los casos omitidos no tienen sesión browser completa y se rechazan en esta plantilla. Los reintentos requieren carpetas `attempt-<n>` y una conversión que elija el intento final; no actives plugins de retries sin extenderla.

Fuentes oficiales: [ChromeDriver performance log y trace](https://developer.chrome.com/docs/chromedriver/logging/performance-log), [ejemplo Java de Selenium](https://www.selenium.dev/documentation/webdriver/browsers/chrome/), [docker-selenium: grabación de video](https://github.com/SeleniumHQ/docker-selenium#video-recording) y [versiones de imágenes](https://github.com/SeleniumHQ/docker-selenium/releases/tag/4.48.0-20260905).
