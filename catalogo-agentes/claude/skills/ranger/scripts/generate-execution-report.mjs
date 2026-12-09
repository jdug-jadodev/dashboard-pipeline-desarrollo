#!/usr/bin/env node
// Genera el reporte de ejecución QA con las mismas reglas que valida el contrato.
// Uso: --ctrf <ctrf.json> --out <reporte.md> [--project-root <proyecto>] [--expected <casos.json>]
//      [--evidence-policy <politica.json>] [--exit-criteria <criterios.json>] [--fail-on-no-go]
// Alternativa: --result <resultado.json> (un resultado del bloque) en lugar de --ctrf.
import { main } from "./render-report.mjs";
process.exitCode = await main(process.argv.slice(2));
