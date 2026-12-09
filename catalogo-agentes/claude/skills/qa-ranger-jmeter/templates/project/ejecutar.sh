#!/usr/bin/env bash
# Uso: ./ejecutar.sh <ambiente> [propiedades -J extra...]   p. ej.: ./ejecutar.sh qa -Jusuarios=50
# Requiere: JMETER_HOME (o jmeter en el PATH) y la variable de entorno CLAVE_PRUEBAS.
set -euo pipefail
AMB="${1:?ambiente: local|qa|stg}"; shift || true
JM="${JMETER_HOME:+$JMETER_HOME/bin/}jmeter"
: "${CLAVE_PRUEBAS:?definir CLAVE_PRUEBAS}"
CASO="${QA_CASE_ID:?definir QA_CASE_ID (PERF-numero)}"
[[ "$CASO" =~ ^PERF-[0-9]+$ ]] || { echo "QA_CASE_ID inválido: $CASO" >&2; exit 2; }
shopt -s nullglob
DISENOS=(resources/qa/*/"$CASO"/test-case.md)
[[ ${#DISENOS[@]} -eq 1 ]] || { echo "$CASO: se requiere un único resources/qa/<feature>/$CASO/test-case.md; encontrados: ${#DISENOS[@]}" >&2; exit 2; }
FEATURE="$(basename "$(dirname "$(dirname "${DISENOS[0]}")")")"
RUN_ID="${QA_RUN_ID:-$(date -u +%Y%m%dT%H%M%SZ)-$$}"
[[ "$RUN_ID" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ && "$RUN_ID" != *. ]] || { echo "QA_RUN_ID inválido" >&2; exit 2; }
SAL="resources/qa/$FEATURE/$CASO/$RUN_ID/jmeter/$AMB"
[[ ! -e "$SAL" ]] || { echo "La ejecución ya existe: $SAL" >&2; exit 2; }
python3 scripts/analizar_jtl.py --check-destination "$SAL"
python3 scripts/lint_jmx.py plan.jmx
mkdir -p "$SAL"
echo "Caso: ${DISENOS[0]} | Evidencia: $SAL"
"$JM" -n -t plan.jmx -q "env/$AMB.properties" -Jclave="$CLAVE_PRUEBAS" "$@" \
  -l "$SAL/resultados.jtl" -j "$SAL/jmeter.log" -e -o "$SAL/reporte"
ARGS=(--sla sla.json --excluir-inicio "$(grep -E '^rampa=' "env/$AMB.properties" | cut -d= -f2)" --solo-transacciones --md "$SAL/resumen.md" --junit "$SAL/junit-sla.xml")
[ -f "base/$AMB.jtl" ] && ARGS+=(--base "base/$AMB.jtl")
[[ "${QA_PRIORITY:-high}" =~ ^(critical|high|medium|low)$ ]] || { echo "QA_PRIORITY inválida" >&2; exit 2; }
ARGS+=(--ctrf "resources/qa/$FEATURE/reports/$RUN_ID/ctrf.json" --case-id "$CASO" --priority "${QA_PRIORITY:-high}")
python3 scripts/analizar_jtl.py "$SAL/resultados.jtl" "${ARGS[@]}"
