# __NOMBRE__ — pruebas de rendimiento (JMeter 5.6.3)

```bash
export CLAVE_PRUEBAS=...                      # nunca en el repositorio
export QA_CASE_ID=PERF-01                   # debe existir resources/qa/<feature>/PERF-01/test-case.md
./ejecutar.sh local -Jusuarios=1 -Jduracion=60   # 1) validar el script: 0 % de errores
./ejecutar.sh qa                              # 2) carga definida en env/qa.properties
./ejecutar.sh qa -Jusuarios=100 -Jrampa=600   # sobrescribir parámetros
```
Cada ejecución deja en `resources/qa/<feature>/<PERF-ID>/<runId>/jmeter/<ambiente>/`: `resultados.jtl`, `reporte/index.html` (dashboard), `resumen.md` (veredicto SLA) y `junit-sla.xml` (CI). Además, `analizar_jtl.py` genera `resources/qa/<feature>/reports/<runId>/ctrf.json`: un test por caso PERF con el veredicto agregado y adjuntos al JTL y al análisis. `QA_RUN_ID` es opcional; usa uno nuevo por corrida. `QA_PRIORITY` admite `critical`, `high`, `medium` o `low` (predeterminado `high`) y debe coincidir con la prioridad del caso en el plan. El ID apunta al `test-case.md` existente. Si un plan cubre varios casos, ejecútalo por caso o separa sus resultados por transacción; un JTL compartido no demuestra por sí solo la ejecución individual de cada caso.
Para comparar contra una referencia aprobada: copiar un `resultados.jtl` revisado a `base/<ambiente>.jtl`.

| Archivo | Para |
|---|---|
| `plan.jmx` | Flujo: 01_Login → 02_ConsultarSaldo → 03_Transferir → 04_ConsultarTransferencia (adaptar a tu sistema) |
| `env/*.properties` | Host, carga, think time y timeouts por ambiente |
| `datos/usuarios.csv` | Datos de prueba (sin contraseñas) |
| `sla.json` | Criterios de aceptación por transacción y tolerancia de regresión |
| `Linea_Base___NOMBRE__.md` | Memoria del proyecto: modelo de carga, SLA, resultados de referencia |
