// Instrucciones que el hook antepone al prompt del agente de cada fase (evento subagentStart).
// Así no se modifica ningún agente: las reglas de la fase viajan con la delegación.

import { IDS, fase as defFase } from './fases.mjs';

const BASE = {
  F3: {
    tarea: 'MODO PLAN. Lee el código y entrega el plan de implementación: cada archivo y clase a crear o modificar, qué método cambia y por qué, el flujo de la implementación en orden (de la entrada a la salida), librerías nuevas, riesgos técnicos y la cobertura de pruebas estimada.',
    reglas: 'NO edites ni crees archivos: el hook del pipeline bloquea cualquier edición en esta fase. Solo lee y analiza.',
    data: '{"cambios": [{"archivo": "ruta/relativa/Clase.java", "clase": "Clase", "capa": "domain/usecase", "accion": "crear|modificar|eliminar", "metodos": ["..."], "porque": "..."}], "flujo": ["Router", "Handler", "UseCase"], "librerias": [], "riesgos": ["..."], "coberturaEstimada": 80}',
  },
  F4: {
    tarea: 'Revisa la SEGURIDAD DEL PLAN antes de escribir código: bloqueo de hilos o del event loop (WebFlux/reactor: .block(), IO o JDBC sin boundedElastic), manejo de excepciones (errores tragados, catch genéricos), recursos sin límite (listas, tamaños, timeouts), datos sensibles en logs, OWASP/CWE. Para cada riesgo propone la corrección concreta.',
    reglas: 'No edites archivos. Veredicto NO-GO si hay riesgos críticos o altos que el plan no corrige.',
    data: '{"riesgos": [{"riesgo": "...", "donde": "Clase", "severidad": "critica|alta|media|baja", "cwe": "CWE-400", "correccion": "..."}]}',
    veredicto: true,
  },
  F5: {
    tarea: 'Implementa SOLO lo del plan aprobado (abajo), incluidas las correcciones de seguridad. Si necesitas desviarte, hazlo explícito en data.desviaciones. Compila al final.',
    reglas: 'Puedes editar el código. No hagas commit ni push.',
    data: '{"archivos": [{"archivo": "ruta", "accion": "crear|modificar"}], "desviaciones": [], "compila": true, "comando": "gradlew build -x test"}',
  },
  F6: {
    tarea: 'Genera o ajusta las pruebas unitarias de lo implementado, ejecútalas y mide la cobertura de líneas con la herramienta del stack del proyecto (JaCoCo en Java/Gradle, la cobertura de node --test o c8 en Node, coverage.py en Python, etc.). Para CADA criterio de aceptación indica en data.criteriosAceptacion las pruebas que lo verifican (ClaseTest#metodo); si un criterio no tiene prueba, créala. Si un criterio no se puede probar con pruebas unitarias, márcalo "manual": true y explica en "como" cómo probarlo a mano. Si el requerimiento no trae criterios, dedúcelos (CA-01, CA-02…) y mapéalos igual.',
    reglas: 'Puedes crear y editar pruebas. Si una prueba revela un error del código, repórtalo en pending. El pipeline cruza tu mapeo con el resultado real de JUnit: un criterio sin prueba o con una prueba que no existe queda sin evidencia.',
    data: '{"pruebas": {"total": 14, "fallidas": 0}, "cobertura": 84, "coberturaPorClase": [{"clase": "...", "cobertura": 91, "pruebas": 6}], "criteriosAceptacion": [{"id": "CA-01", "pruebas": ["ClaseTest#metodo"], "como": "qué verifica la prueba"}], "comando": "gradlew test jacocoTestReport"}',
  },
  F7: {
    tarea: 'Haz un análisis SAST tipo Checkmarx del código cambiado: para cada hallazgo indica CWE, severidad, archivo y línea, flujo fuente → sumidero y cómo corregirlo.',
    reglas: 'No edites archivos. Veredicto NO-GO si hay hallazgos críticos o altos.',
    data: '{"hallazgos": [{"cwe": "CWE-89", "severidad": "alta", "archivo": "...", "linea": 10, "fuente": "...", "sumidero": "...", "descripcion": "...", "correccion": "..."}]}',
    veredicto: true,
  },
  F8: {
    tarea: 'Haz code review como en un PR y como lo haría Sonar: bugs, vulnerabilidades, code smells, código bloqueante en WebFlux/Reactor, manejo de errores, estándar y arquitectura DEL PROYECTO (no reglas genéricas que el proyecto no sigue), nombres, duplicación, complejidad, pruebas débiles. Revisa SOLO lo que cambió (el diff) y lee los archivos completos cuando necesites contexto.',
    reglas: 'No edites archivos. "corregir" bloquea el PR (bug, vulnerabilidad, bloqueante, violación clara del estándar del proyecto); "sugerencia" no bloquea; "falso-positivo" documenta algo que parece problema y no lo es. Cada hallazgo dice dónde (archivo y línea del código nuevo), por qué es un problema y cómo corregirlo.',
    data: '{"hallazgos": [{"tipo": "corregir|sugerencia|falso-positivo", "regla": "webflux-block", "categoria": "bug|vulnerabilidad|code-smell|bloqueante|estandar|pruebas|rendimiento", "severidad": "bloqueante|critica|mayor|menor|info", "archivo": "ruta/relativa/Clase.java", "linea": 57, "porque": "...", "comoCorregir": "..."}], "resumen": {"archivos": 6, "bloqueantes": 0}, "criterios": ["fuentes del estándar que usaste"]}',
  },
  F9: {
    tarea: 'PRUEBA MANUAL de la funcionalidad, como lo haría una persona de QA: para CADA criterio de aceptación prueba el flujo real en el backend (herramienta api) y/o en el frontend (herramienta navegador), con datos reales de prueba. Empieza con la herramienta contexto (URLs, datos de prueba que dejó el usuario, tablas consultables). Si te faltan datos (p. ej. una placa en cierto estado), búscalos con consulta_bd. Verifica lo que ves: compara la respuesta o la pantalla con lo que exige el criterio.',
    reglas: 'Usa SOLO las herramientas del MCP pdd-pruebas (contexto, api, navegador, consulta_bd) y pasa siempre "criterio" y "paso". No leas .pipeline-de-desarrollo/.env ni pidas credenciales; no inicies sesión: si la sesión expiró o el navegador no está abierto, marca el caso "bloqueado" y di por qué. No edites archivos ni ejecutes comandos. No uses DELETE ni intentes escribir en la base de datos. Cada caso cita en "evidencias" los números "n" que devolvieron las herramientas; el pipeline verifica que existan.',
    data: '{"casos": [{"criterio": "CA-01", "titulo": "...", "tipo": "backend|frontend|ambos", "datos": "placa ABC123", "pasos": ["Consulté GET /vehiculos/ABC123", "Abrí la pantalla de consulta y busqué la placa"], "esperado": "...", "obtenido": "...", "veredicto": "cumple|no-cumple|bloqueado", "porque": "...", "evidencias": [1, 2, 3]}]}',
  },
};

function resumenPlan(estado) {
  const plan = estado.contratos?.F3?.data;
  if (!plan?.cambios?.length) return '';
  const filas = plan.cambios.map((c, i) => `${i + 1}. ${c.accion} ${c.archivo}${c.clase ? ` (${c.clase})` : ''}: ${c.porque}`);
  const riesgos = (estado.contratos?.F4?.data?.riesgos ?? []).map((r) => `- [${r.severidad}] ${r.riesgo} en ${r.donde}: ${r.correccion}`);
  return `\nPlan aprobado (F3):\n${filas.join('\n')}${plan.flujo?.length ? `\nFlujo: ${plan.flujo.join(' → ')}` : ''}${riesgos.length ? `\nCorrecciones de seguridad (F4):\n${riesgos.join('\n')}` : ''}\n`;
}

// Ajustes que el usuario pidió sobre lo ya hecho en esta corrida (el último es el que se está aplicando).
function contextoAjustes(faseId, estado) {
  const a = estado.ajustes ?? [];
  if (!a.length) return '';
  const ultimo = a.at(-1);
  if (!ultimo.fases?.includes(faseId)) return '';
  const que = {
    F3: 'Replanea solo lo necesario para este ajuste, partiendo de lo ya implementado.',
    F5: 'Aplica el ajuste sobre lo ya implementado: cambia solo lo necesario y no rompas lo que ya pasó.',
    F6: 'Ajusta las pruebas al cambio y verifica también el ajuste. Si ejecutas pruebas, solo las de los módulos que tocaste (p. ej. gradlew :modulo:test), no la suite completa: ya pasó antes del ajuste.',
    F9: 'Prueba de nuevo los criterios y, además, que el ajuste funcione.',
  }[faseId] ?? 'Revisa lo ya hecho junto con el ajuste.';
  return [
    `\nAjuste ${ultimo.n} que pidió el usuario sobre lo ya hecho en esta corrida (prioridad):\n${ultimo.texto}`,
    a.length > 1 ? `Ajustes anteriores (ya aplicados):\n${a.slice(0, -1).map((x) => `- ${x.n}: ${x.texto.slice(0, 300)}`).join('\n')}` : '',
    que,
  ].filter(Boolean).join('\n');
}

function pendientesDeReintento(faseId, estado) {
  const fallas = Object.entries(estado.fases ?? {})
    .filter(([id, f]) => f.ultimoFallo && defFase(id)?.reintentaEn === faseId)
    .map(([id, f]) => `- ${id}: ${f.ultimoFallo}`);
  return fallas.length ? `\nEste es un reintento. Corrige lo que falló:\n${fallas.join('\n')}\n` : '';
}

const SIN_SHELL = {
  F5: {
    nota: 'No tienes terminal en este sistema: no intentes compilar, ejecutar comandos ni crear carpetas. El pipeline ya creó las carpetas de los archivos nuevos del plan y compila el proyecto cuando cierres la fase; si no compila, te devuelve los errores.',
    data: '{"archivos": [{"archivo": "ruta", "accion": "crear|modificar"}], "desviaciones": []}',
  },
  F6: {
    nota: 'No tienes terminal en este sistema: escribe las pruebas, pero no intentes ejecutarlas ni medir cobertura. El pipeline las ejecuta con la cobertura (JaCoCo en Java) cuando cierres la fase y decide el gate; si algo falla, te devuelve el detalle.',
    data: '{"pruebasCreadas": [{"archivo": "ruta/ClaseTest.java", "casos": 5}], "coberturaEsperada": 85, "criteriosAceptacion": [{"id": "CA-01", "pruebas": ["ClaseTest#metodo"], "como": "qué verifica la prueba"}]}',
  },
};

function contextoItem(faseId, estado) {
  const it = estado.item;
  if (!it?.id) return '';
  if (faseId === 'F3' || (faseId === 'F5' && !estado.contratos?.F3)) return `\nWork item de Azure DevOps (fuente del requerimiento):\n${it.markdown}\n`;
  return it.criterios && ['F5', 'F6', 'F8', 'F9'].includes(faseId) ? `\nCriterios de aceptación de ${it.tipo} ${it.id} (verifica que se cumplan):\n${it.criterios}\n` : '';
}

// Pruebas manuales: dónde está el proyecto (para el MCP) y qué dejó la fase de pruebas para probar a mano.
function contextoManual(faseId, estado) {
  if (faseId !== 'F9') return '';
  const cas = estado.contratos?.F6?.data?.criteriosAceptacion ?? [];
  const lineas = cas.map((c) => `- ${c.id}${c.titulo ? ` ${c.titulo}` : ''}${c.manual ? ` · MANUAL${c.como ? `: ${c.como}` : ''}` : c.estado ? ` · pruebas unitarias: ${TEXTO_CA[c.estado] ?? c.estado}` : ''}`);
  return [
    `\nProyecto (pásalo como "proyecto" en las herramientas pdd-pruebas): ${estado.proyecto}`,
    `La evidencia (capturas, peticiones, consultas) queda en .pipeline-de-desarrollo/runs/${estado.runId}/pruebas-manuales/.`,
    lineas.length ? `Criterios que mapeó la fase de pruebas (prueba TODOS; los MANUAL son prioridad):\n${lineas.join('\n')}` : (estado.item?.criterios ? '' : 'El requerimiento no trae criterios: dedúcelos del requerimiento (CA-01, CA-02…) y pruébalos.'),
  ].filter(Boolean).join('\n');
}

function contextoRevision(faseId, estado) {
  if (faseId !== 'F8') return '';
  const dir = `.pipeline-de-desarrollo/runs/${estado.runId}`;
  const n = estado.fases?.F8?.diff?.archivos;
  return [
    `\nCambios a revisar: ${dir}/F8.diff${n !== undefined ? ` (${n} archivo(s); lo generó el pipeline con git diff contra HEAD, incluye los archivos nuevos)` : ''}.`,
    `Criterios: si existe .pipeline-de-desarrollo/criterios-pr.md en la raíz del repo, sus reglas mandan. Además usa las convenciones del proyecto (README, .github/copilot-instructions.md, .github/instructions, .claude, y los patrones del código existente).`,
    evidenciaVerificada(estado),
  ].filter(Boolean).join('\n');
}

const TEXTO_CA = { verificado: 'verificado', falla: 'FALLA', 'sin-evidencia': 'sin evidencia', 'sin-prueba': 'sin prueba', manual: 'manual' };

// Lo que el pipeline ejecutó él mismo (compilación, pruebas, cobertura, criterios): el revisor lo toma como hecho.
export function evidenciaVerificada(estado) {
  const lineas = [];
  const v5 = estado.fases?.F5?.verificacion;
  if (v5) lineas.push(`- F5: ${v5.codigo === 0 ? 'compila' : `NO compila (código ${v5.codigo})`} con \`${v5.comando}\`.`);
  const v6 = estado.fases?.F6?.verificacion;
  const d6 = estado.contratos?.F6?.data ?? {};
  if (v6) {
    const p = d6.pruebas;
    lineas.push(`- F6: \`${v6.comando}\` terminó con código ${v6.codigo}${p ? `; ${p.total} pruebas, ${p.fallidas} fallidas` : ''}${d6.cobertura != null ? `; cobertura ${d6.cobertura}%` : ''}.`);
  }
  for (const c of d6.criteriosAceptacion ?? []) {
    const pruebas = (c.pruebas ?? []).map((p) => `${p.ref} (${p.estado})`).join(', ');
    lineas.push(`  - ${c.id}${c.titulo ? ` ${c.titulo}` : ''}: ${TEXTO_CA[c.estado] ?? c.estado}${pruebas ? ` · ${pruebas}` : ''}${c.manual && c.como ? ` · manual: ${c.como}` : ''}`);
  }
  if (!lineas.length) return '';
  return `\nEvidencia verificada por el pipeline (la ejecutó el pipeline, no un agente; es un hecho: no la pongas en duda aunque una traza anterior diga lo contrario):\n${lineas.join('\n')}\nIncluye en data.aceptacion tu opinión por criterio: [{"id": "CA-01", "cumple": true, "porque": "..."}].\n`;
}

function contextoTrazas(faseId, estado) {
  const previas = IDS.slice(0, Math.max(0, IDS.indexOf(faseId)))
    .filter((id) => estado.fases?.[id]?.estado === 'ok' && estado.fases[id].traza)
    .map((id) => `- ${id} · ${defFase(id).nombre}: ${estado.fases[id].traza}`);
  return previas.length ? `\nTrazas de las fases anteriores (léelas si necesitas el detalle completo de lo que se decidió):\n${previas.join('\n')}\n` : '';
}

// Plantilla del bloque de cierre de la fase (también se repite al bloquear un cierre sin contrato).
export function bloqueContrato(faseId, estado) {
  const b = BASE[faseId];
  if (!b) return '';
  const sinShell = estado.fases?.[faseId]?.sinShell ? SIN_SHELL[faseId] : null;
  const veredicto = b.veredicto ? ', "veredicto": "GO|NO-GO"' : '';
  return ['```pipeline-de-desarrollo', `{"fase": "${faseId}", "status": "completed|partial|input_required|failed"${veredicto}, "summary": "una o dos frases", "checks": [{"id": "...", "passed": true, "evidence": "..."}], "pending": [], "data": ${sinShell?.data ?? b.data}}`, '```'].join('\n');
}

export function instrucciones(faseId, estado, indicaciones = []) {
  const b = BASE[faseId];
  const f = defFase(faseId);
  if (!b || !f) return '';
  const sinShell = estado.fases?.[faseId]?.sinShell ? SIN_SHELL[faseId] : null;
  const contexto = ['F4', 'F5', 'F6', 'F7', 'F8', 'F9'].includes(faseId) ? resumenPlan(estado) : '';
  const usuario = indicaciones.length ? `\nIndicaciones del usuario durante la corrida (respétalas; mandan sobre el plan):\n${indicaciones.map((i) => `- ${i.texto}`).join('\n')}\n` : '';
  return [
    `[pipeline-de-desarrollo] Corrida ${estado.runId} · fase ${faseId} · ${f.nombre}.`,
    `Tarea de la fase: ${b.tarea}`,
    `Reglas: ${b.reglas}`,
    AHORRO,
    sinShell?.nota,
    contextoItem(faseId, estado),
    contexto,
    contextoRevision(faseId, estado),
    contextoManual(faseId, estado),
    contextoTrazas(faseId, estado),
    contextoAjustes(faseId, estado),
    usuario,
    pendientesDeReintento(faseId, estado),
    'Al terminar, cierra tu respuesta con EXACTAMENTE un bloque como este (JSON válido, sin comentarios):',
    bloqueContrato(faseId, estado),
    'Sin ese bloque la fase no pasa el punto de control.',
  ].filter(Boolean).join('\n');
}

export const AHORRO = 'Ahorro de tokens (obligatorio): entrega una respuesta directa, de alta densidad informativa y sin rodeos. Evita introducciones, saludos, conclusiones o explicaciones obvias. Si necesitas explicar conceptos complejos, usa viñetas de una sola frase corta. Maximiza el valor de cada palabra. El bloque pipeline-de-desarrollo va completo.';

// Ronda nueva de una fase ya delegada (el orquestador retomó al mismo agente con más información del usuario).
export function recordatorioRonda(faseId, estado) {
  const b = BASE[faseId];
  const f = defFase(faseId);
  const veredicto = b?.veredicto ? ', "veredicto": "GO|NO-GO"' : '';
  return [
    `[pipeline-de-desarrollo] Corrida ${estado.runId} · ${faseId} · ${f?.nombre ?? ''} · ronda ${estado.fases[faseId].rondas}: sigues en la misma fase.`,
    b ? `Reglas: ${b.reglas}` : null,
    AHORRO,
    'Incorpora la nueva información y cierra tu respuesta con el bloque ```pipeline-de-desarrollo``` COMPLETO y actualizado (no solo lo que cambió):',
    `{"fase": "${faseId}", "status": "completed|partial|input_required|failed"${veredicto}, "summary": "...", "checks": [], "pending": [], "data": ${b?.data ?? '{}'}}`,
  ].filter(Boolean).join('\n');
}
