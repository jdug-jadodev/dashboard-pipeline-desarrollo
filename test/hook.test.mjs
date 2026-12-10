import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { proyectoTemporal, bloque } from './util.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = 'autonomia: supervisado\ncobertura-minima: 80\nplan: builder\nimplementar: builder\npruebas: ranger\n';

function entorno(p, extra = {}) {
  return { ...process.env, PDD_HOME: p.datos, COPILOT_HOME: p.home, PDD_SIN_SERVIDOR: '1', COPILOT_AGENT_SESSION_ID: 's1', ...p.env, ...extra };
}

function pdd(p, ...args) {
  const r = spawnSync(process.execPath, [path.join(RAIZ, 'bin', 'pdd.mjs'), ...args, '--proyecto', p.proyecto, '--sin-navegador'], { env: entorno(p), encoding: 'utf8' });
  return { salida: r.stdout + r.stderr, codigo: r.status };
}

function hook(p, evento, payload) {
  const r = spawnSync(process.execPath, [path.join(RAIZ, 'hooks', 'observer-hook.mjs'), evento], {
    env: entorno(p), encoding: 'utf8', input: JSON.stringify({ sessionId: 's1', cwd: p.proyecto, timestamp: Date.now(), ...payload }),
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const estado = (p, runId) => JSON.parse(fs.readFileSync(path.join(p.proyecto, '.pipeline-de-desarrollo', 'runs', runId, 'estado.json'), 'utf8'));
const tarea = (runId, fase, agente, extra = {}) => ({ toolName: 'task', toolArgs: { agent_type: agente, mode: 'sync', model: 'claude-sonnet-5.5', reasoning_effort: 'medium', prompt: `[pipeline-de-desarrollo corrida=${runId} fase=${fase}] Requerimiento X`, ...extra } });
const negado = (o) => o.permissionDecision === 'deny';

test('sin configuración propone y no crea corrida; con --guardar-config la crea y la excluye de git', (t) => {
  const p = proyectoTemporal({ claude: ['epicureo', 'archi', 'builder', 'ranger'] });
  t.after(p.limpiar);
  const r1 = pdd(p, 'iniciar', '--titulo', 'HU-1');
  assert.equal(r1.codigo, 2);
  assert.match(r1.salida, /plan:\s+builder/);
  assert.doesNotMatch(r1.salida, /refinar:/);
  const r2 = pdd(p, 'iniciar', '--titulo', 'HU-1', '--guardar-config');
  assert.equal(r2.codigo, 0, r2.salida);
  assert.match(r2.salida, /Siguiente: delega F3/);
  assert.ok(fs.existsSync(path.join(p.proyecto, '.pipeline-de-desarrollo.yml')));
  assert.match(fs.readFileSync(path.join(p.proyecto, '.git', 'info', 'exclude'), 'utf8'), /\/\.pipeline-de-desarrollo\//);
});

test('en un worktree (.git es archivo) inicia y excluye en el directorio git común', (t) => {
  const p = proyectoTemporal({ claude: ['epicureo', 'archi', 'builder', 'ranger'], config: CONFIG });
  t.after(p.limpiar);
  const comun = path.join(p.datos, 'principal.git');
  const gitdir = path.join(comun, 'worktrees', 'wt');
  fs.mkdirSync(gitdir, { recursive: true });
  fs.writeFileSync(path.join(gitdir, 'commondir'), '../..\n');
  fs.rmSync(path.join(p.proyecto, '.git'), { recursive: true, force: true });
  fs.writeFileSync(path.join(p.proyecto, '.git'), `gitdir: ${gitdir}\n`);
  const r = pdd(p, 'iniciar', '--titulo', 'HU-1');
  assert.equal(r.codigo, 0, r.salida);
  assert.match(fs.readFileSync(path.join(comun, 'info', 'exclude'), 'utf8'), /\/\.pipeline-de-desarrollo\.yml/);
});

test('flujo completo con hooks: gates, contrato, aprobación, reintento y cierre', (t) => {
  const p = proyectoTemporal({ claude: ['epicureo', 'archi', 'builder', 'ranger'], config: CONFIG });
  t.after(p.limpiar);
  const ini = pdd(p, 'iniciar', '--titulo', 'HU-1 detalle en PDF');
  assert.equal(ini.codigo, 0, ini.salida);
  const runId = ini.salida.match(/Corrida (\S+) iniciada/)[1];

  assert.ok(negado(hook(p, 'preToolUse', tarea(runId, 'F5', 'builder'))), 'F5 antes de F3');
  assert.ok(negado(hook(p, 'preToolUse', tarea(runId, 'F3', 'ranger'))), 'agente equivocado');
  assert.ok(negado(hook(p, 'preToolUse', tarea(runId, 'F3', 'builder', { mode: 'background' }))), 'background');
  assert.ok(negado(hook(p, 'preToolUse', { toolName: 'edit', toolArgs: { path: 'src/A.java' } })), 'orquestador no edita');

  assert.deepEqual(hook(p, 'preToolUse', tarea(runId, 'F3', 'builder')), {});
  const inicio = hook(p, 'subagentStart', { agentName: 'builder', agentId: 'a3', parentAgentId: 's1' });
  assert.match(inicio.additionalContext, /fase F3/);
  assert.ok(negado(hook(p, 'preToolUse', { toolName: 'create', toolArgs: { path: 'src/B.java', file_text: 'x' } })));
  const sinContrato = hook(p, 'subagentStop', { agentName: 'builder', response: 'hice cosas' });
  assert.equal(sinContrato.decision, 'block');
  const enSub = { sessionId: 'a3', parentAgentId: 's1', agentId: 'a3' };
  assert.ok(negado(hook(p, 'preToolUse', { ...enSub, toolName: 'powershell', toolArgs: JSON.stringify({ command: 'Set-Content src/A.java x' }) })), 'shell que escribe en plan, dentro del subagente');
  assert.ok(negado(hook(p, 'preToolUse', { ...enSub, toolName: 'edit', toolArgs: { path: 'src/A.java' } })), 'edit dentro del subagente');
  assert.equal(hook(p, 'preToolUse', { ...enSub, toolName: 'powershell', toolArgs: { command: 'Get-Content src/A.java' } }).permissionDecision, 'allow', 'lectura aprobada por el pipeline');
  const plan = { fase: 'F3', status: 'completed', summary: 'plan', data: { cambios: [{ archivo: 'src/A.java', accion: 'modificar', porque: 'x' }], flujo: ['Router', 'UseCase'], coberturaEstimada: 85 } };
  const f3 = hook(p, 'subagentStop', { agentName: 'builder', response: bloque(plan) });
  assert.match(f3.modifiedResponse, /aprobar_plan/);
  assert.equal(estado(p, runId).estado, 'esperando_aprobacion');

  assert.ok(negado(hook(p, 'preToolUse', tarea(runId, 'F5', 'builder'))), 'sin aprobación');
  assert.ok(negado(hook(p, 'preToolUse', { toolName: 'powershell', toolArgs: { command: `node "${RAIZ}\\bin\\pdd.mjs" aprobar` } })), 'el agente no se aprueba solo');
  hook(p, 'postToolUse', { toolName: 'ask_user', toolArgs: {}, toolResult: { resultType: 'success', textResultForLlm: 'User responded: {"aprobar_plan": true}' } });
  assert.equal(estado(p, runId).aprobaciones.plan.por, 'ask_user');

  assert.deepEqual(hook(p, 'preToolUse', tarea(runId, 'F5', 'builder')), {});
  assert.deepEqual(hook(p, 'preToolUse', { toolName: 'edit', toolArgs: { path: 'src/A.java' } }), {});
  hook(p, 'postToolUse', { toolName: 'edit', toolArgs: { path: 'src/A.java' }, toolResult: { resultType: 'success', textResultForLlm: 'ok' } });
  assert.equal(estado(p, runId).repos, undefined, 'editar en el propio repo no suma repos');
  const front = path.join(p.raiz, 'front');
  fs.mkdirSync(path.join(front, '.git'), { recursive: true });
  assert.deepEqual(hook(p, 'preToolUse', { toolName: 'create', toolArgs: { path: path.join(front, 'src', 'app.ts'), file_text: 'x' } }), {});
  assert.deepEqual(estado(p, runId).repos, [p.proyecto, front], 'el repo hermano del workspace se suma a la corrida al editarlo');
  hook(p, 'subagentStop', { agentName: 'builder', response: bloque({ fase: 'F5', status: 'completed', summary: 'hecho', data: { archivos: ['src/A.java'], compila: true } }) });

  hook(p, 'preToolUse', tarea(runId, 'F6', 'ranger'));
  const malo = hook(p, 'subagentStop', { agentName: 'ranger', response: bloque({ fase: 'F6', status: 'completed', summary: 'x', data: { pruebas: { total: 4, fallidas: 0 }, cobertura: 60 } }) });
  assert.match(malo.modifiedResponse, /Resultado F6 · Pruebas: fallo.*Reintenta: delega F5/s);

  const reintento = tarea(runId, 'F5', 'builder');
  hook(p, 'preToolUse', reintento);
  assert.match(hook(p, 'subagentStart', { agentName: 'builder' }).additionalContext, /reintento[\s\S]*cobertura 60%/);
  hook(p, 'subagentStop', { agentName: 'builder', response: bloque({ fase: 'F5', status: 'completed', summary: 'hecho', data: { archivos: ['src/A.java', 'src/ATest.java'], compila: true } }) });
  hook(p, 'preToolUse', tarea(runId, 'F6', 'ranger'));
  const bueno = hook(p, 'subagentStop', { agentName: 'ranger', response: bloque({ fase: 'F6', status: 'completed', summary: 'x', data: { pruebas: { total: 6, fallidas: 0 }, cobertura: 88 } }) });
  assert.match(bueno.modifiedResponse, /resumen\.md/);
  assert.equal(estado(p, runId).estado, 'lista_para_cierre');

  const resumen = `.pipeline-de-desarrollo/runs/${runId}/resumen.md`;
  assert.deepEqual(hook(p, 'preToolUse', { toolName: 'create', toolArgs: { path: resumen } }), {});
  hook(p, 'postToolUse', { toolName: 'create', toolArgs: { path: resumen }, toolResult: { resultType: 'success' } });
  assert.equal(estado(p, runId).estado, 'cerrada');
  assert.deepEqual(hook(p, 'preToolUse', { toolName: 'edit', toolArgs: { path: 'src/A.java' } }), {}, 'corrida cerrada ya no bloquea');

  const eventos = fs.readFileSync(path.join(p.datos, 'eventos', 's1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(eventos.some((e) => e.decision === 'deny' && e.corrida === runId));
  assert.ok(eventos.some((e) => e.sesion === 'a3' && e.fase === 'F3' && e.decision === 'deny'), 'eventos del subagente quedan en la sesión raíz');
  assert.ok(eventos.some((e) => e.evento === 'postToolUse' && e.fase === 'F5' && e.archivos?.includes('src/A.java')));
  assert.match(pdd(p, 'estado').salida, /F6 Pruebas\s+ok/);
});

test('agentes sin terminal: el pipeline crea carpetas, compila y corre pruebas con cobertura', (t) => {
  const sinShell = (n) => [`${n}.md`, n, '[Read, Edit, Bash]'];
  const p = proyectoTemporal({
    claude: [sinShell('builder'), sinShell('ranger')],
    config: 'autonomia: autonomo\ncobertura-minima: 80\nplan: builder\nimplementar: builder\npruebas: ranger\ncompilar: node compilar.mjs\nprobar: node probar.mjs\n',
  });
  t.after(p.limpiar);
  p.env = { PDD_PLATAFORMA: 'win32' };
  const modo = (m) => fs.writeFileSync(path.join(p.proyecto, 'modo.txt'), m);
  fs.writeFileSync(path.join(p.proyecto, 'compilar.mjs'), "import fs from 'node:fs';\nconst m = fs.readFileSync('modo.txt', 'utf8');\nif (m === 'no-existe') { console.log('\"gradlew.bat\" no se reconoce como un comando interno o externo,'); process.exit(1); }\nif (m === 'no-compila') { console.log('Nuevo.java:3: error: falta ;'); process.exit(1); }\n");
  fs.writeFileSync(path.join(p.proyecto, 'probar.mjs'), [
    "import fs from 'node:fs';",
    "const falla = fs.readFileSync('modo.txt', 'utf8') === 'rojo';",
    "fs.mkdirSync('build/test-results/test', { recursive: true });",
    "fs.mkdirSync('build/reports/jacoco/test', { recursive: true });",
    "fs.writeFileSync('build/test-results/test/TEST-NuevoTest.xml', `<testsuite name=\"com.x.NuevoTest\" tests=\"3\" failures=\"${falla ? 1 : 0}\" errors=\"0\" skipped=\"0\"><testcase name=\"ok\" classname=\"com.x.NuevoTest\"/>${falla ? '<testcase name=\"rechazaVacio\" classname=\"com.x.NuevoTest\"><failure message=\"esperaba 400\">x</failure></testcase>' : ''}</testsuite>`);",
    "fs.writeFileSync('build/reports/jacoco/test/jacocoTestReport.xml', '<report name=\"p\"><package name=\"com/x\"><sourcefile name=\"Nuevo.java\"><counter type=\"LINE\" missed=\"1\" covered=\"9\"/></sourcefile></package><package name=\"com/otro\"><sourcefile name=\"Viejo.java\"><counter type=\"LINE\" missed=\"50\" covered=\"0\"/></sourcefile></package></report>');",
    'process.exit(falla ? 1 : 0);',
  ].join('\n'));
  const nuevo = 'src/main/java/com/x/Nuevo.java';
  const ini = pdd(p, 'iniciar', '--titulo', 'HU-2');
  assert.equal(ini.codigo, 0, ini.salida);
  const runId = ini.salida.match(/Corrida (\S+) iniciada/)[1];
  const fase = (id) => estado(p, runId).fases[id];

  hook(p, 'preToolUse', tarea(runId, 'F3', 'builder'));
  hook(p, 'subagentStop', { agentName: 'builder', response: bloque({ fase: 'F3', status: 'completed', summary: 'plan', data: { cambios: [{ archivo: nuevo, accion: 'crear', porque: 'x' }], flujo: ['A'], coberturaEstimada: 90 } }) });

  assert.deepEqual(hook(p, 'preToolUse', tarea(runId, 'F5', 'builder')), {});
  assert.ok(fs.existsSync(path.join(p.proyecto, 'src', 'main', 'java', 'com', 'x')), 'carpeta del archivo nuevo creada antes del agente');
  assert.match(hook(p, 'subagentStart', { agentName: 'builder' }).additionalContext, /No tienes terminal/);
  const cierreF5 = { agentName: 'builder', response: bloque({ fase: 'F5', status: 'completed', summary: 'hecho', data: { archivos: [{ archivo: nuevo, accion: 'crear' }] } }) };
  assert.match(hook(p, 'subagentStop', cierreF5).modifiedResponse, /pdd\.mjs" verificar/);
  assert.equal(fase('F5').estado, 'por_verificar');

  modo('no-existe');
  const ve = pdd(p, 'verificar');
  assert.equal(ve.codigo, 3, ve.salida);
  assert.match(ve.salida, /falla del entorno[\s\S]*no delegues F5/);
  assert.equal(fase('F5').estado, 'por_verificar', 'un fallo del entorno no cuenta como intento del agente');
  assert.equal(fase('F5').intentos, 1);

  modo('no-compila');
  const v1 = pdd(p, 'verificar');
  assert.match(v1.salida, /no compila[\s\S]*falta ;/);
  assert.equal(fase('F5').estado, 'fallo');
  assert.match(fase('F5').ultimoFallo, /falta ;/, 'el reintento recibe los errores del compilador');

  hook(p, 'preToolUse', tarea(runId, 'F5', 'builder'));
  assert.match(hook(p, 'subagentStart', { agentName: 'builder' }).additionalContext, /falta ;/);
  hook(p, 'subagentStop', cierreF5);
  modo('rojo');
  assert.match(pdd(p, 'verificar').salida, /compila/);
  assert.equal(fase('F5').estado, 'ok');

  hook(p, 'preToolUse', tarea(runId, 'F6', 'ranger'));
  const cierreF6 = { agentName: 'ranger', response: bloque({ fase: 'F6', status: 'completed', summary: 'pruebas', data: { pruebasCreadas: [{ archivo: 'src/test/java/com/x/NuevoTest.java', casos: 3 }] } }) };
  hook(p, 'subagentStop', cierreF6);
  assert.equal(fase('F6').estado, 'por_verificar');
  const v3 = pdd(p, 'verificar');
  assert.match(v3.salida, /1 de 3 pruebas fallan[\s\S]*rechazaVacio[\s\S]*delega F5/);

  hook(p, 'preToolUse', tarea(runId, 'F5', 'builder'));
  assert.match(hook(p, 'subagentStart', { agentName: 'builder' }).additionalContext, /rechazaVacio/);
  hook(p, 'subagentStop', cierreF5);
  modo('verde');
  pdd(p, 'verificar');
  hook(p, 'preToolUse', tarea(runId, 'F6', 'ranger'));
  hook(p, 'subagentStop', cierreF6);
  const v5 = pdd(p, 'verificar');
  assert.match(v5.salida, /3 pruebas verdes, cobertura 90% \(archivos cambiados\)/);
  const e = estado(p, runId);
  assert.equal(e.estado, 'lista_para_cierre');
  assert.equal(e.contratos.F6.data.coberturaTotal, 15);
  assert.ok(e.contratos.F6.checks.some((c) => c.id === 'verificacion-pipeline'));
  const eventos = fs.readFileSync(path.join(p.datos, 'eventos', 's1.jsonl'), 'utf8');
  assert.match(eventos, /"evento":"verificacion".*"fase":"F6".*"decision":"ok"/);
});

test('otra sesión no queda gobernada por la corrida y el hook nunca falla con entrada inválida', (t) => {
  const p = proyectoTemporal({ claude: ['builder', 'ranger'], config: CONFIG });
  t.after(p.limpiar);
  pdd(p, 'iniciar', '--titulo', 'HU-2');
  assert.deepEqual(hook(p, 'preToolUse', { sessionId: 'otra', toolName: 'edit', toolArgs: { path: 'src/A.java' } }), {});
  assert.deepEqual(hook(p, 'preToolUse', { sessionId: 'sub-otra', parentAgentId: 'otra', toolName: 'edit', toolArgs: { path: 'src/A.java' } }), {});
  assert.ok(negado(hook(p, 'preToolUse', { toolName: 'edit', toolArgs: { path: 'src/A.java' } })));
  const r = spawnSync(process.execPath, [path.join(RAIZ, 'hooks', 'observer-hook.mjs'), 'preToolUse'], { env: entorno(p), input: '{no es json', encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), {});
});

test('fase en segundo plano: el aviso no la cierra, subagentStop sí, avisa al orquestador y una ronda retomada la reabre', (t) => {
  const p = proyectoTemporal({ claude: ['builder', 'ranger'], config: CONFIG.replace('supervisado', 'autonomo') });
  t.after(p.limpiar);
  const ini = pdd(p, 'iniciar', '--titulo', 'HU-9');
  const runId = ini.salida.match(/Corrida (\S+) iniciada/)[1];
  const dir = path.join(p.proyecto, '.pipeline-de-desarrollo', 'runs', runId);

  hook(p, 'preToolUse', tarea(runId, 'F3', 'builder'));
  hook(p, 'subagentStart', { agentName: 'builder', agentId: 'e1', parentAgentId: 's1' });
  const fondo = hook(p, 'postToolUse', { ...tarea(runId, 'F3', 'builder'), toolResult: { resultType: 'success', textResultForLlm: 'Agent moved to background (agent_id: e1). You will be notified when it completes.' } });
  assert.match(fondo.additionalContext, /segundo plano/);
  assert.equal(estado(p, runId).fases.F3.estado, 'en_curso');
  assert.equal(estado(p, runId).faseActiva, 'F3');

  const plan = (summary) => bloque({ fase: 'F3', status: 'completed', summary, data: { cambios: [{ archivo: 'src/A.java', accion: 'modificar', porque: 'x' }], flujo: ['A'], coberturaEstimada: 85 } });
  assert.match(hook(p, 'subagentStop', { agentName: 'builder', response: plan('plan v1') }).modifiedResponse, /Resultado F3 · Plan: ok[\s\S]*Traza completa de F3: .*F3-plan\.md/);
  assert.match(fs.readFileSync(path.join(dir, 'F3-plan.md'), 'utf8'), /# F3 · Plan[\s\S]*plan v1[\s\S]*Respuesta completa del agente/);
  assert.match(hook(p, 'userPromptSubmitted', { prompt: '<system_notification> Agent "builder" is now idle.' }).additionalContext, /F3 · Plan[^\n]* terminó[\s\S]*Siguiente: delega F5/);
  assert.equal(hook(p, 'userPromptSubmitted', { prompt: 'hola' }).additionalContext, undefined, 'el aviso se entrega una sola vez');

  const ronda = hook(p, 'userPromptSubmitted', { sessionId: 'e1', parentAgentId: 's1', agentId: 'e1', agentName: 'builder', prompt: 'El usuario responde: sí aplica a todos' });
  assert.match(ronda.additionalContext, /F3 · Plan[^\n]* · ronda 2[\s\S]*```pipeline-de-desarrollo/);
  assert.equal(estado(p, runId).faseActiva, 'F3');
  hook(p, 'subagentStop', { agentName: 'builder', response: plan('plan v2') });
  const e = estado(p, runId);
  assert.equal(e.fases.F3.estado, 'ok');
  assert.equal(e.fases.F3.rondas, 2);
  assert.equal(e.contratos.F3.summary, 'plan v2');
  assert.ok(fs.existsSync(path.join(dir, 'F3.intento1.ronda2.respuesta.md')));
  assert.match(fs.readFileSync(path.join(dir, 'F3-plan.md'), 'utf8'), /plan v2[\s\S]*ronda 1: ok[\s\S]*ronda 2: ok/);

  hook(p, 'preToolUse', tarea(runId, 'F5', 'builder'));
  assert.match(hook(p, 'subagentStart', { agentName: 'builder' }).additionalContext, /Trazas de las fases anteriores[\s\S]*F3-plan\.md/);
});

test('el usuario rechaza el plan en ask_user: vuelve a F3 con su comentario', (t) => {
  const p = proyectoTemporal({ claude: ['builder', 'ranger'], config: CONFIG });
  t.after(p.limpiar);
  const runId = pdd(p, 'iniciar', '--titulo', 'HU-3').salida.match(/Corrida (\S+) iniciada/)[1];
  hook(p, 'preToolUse', tarea(runId, 'F3', 'builder'));
  hook(p, 'subagentStop', { agentName: 'builder', response: bloque({ fase: 'F3', status: 'completed', summary: 'plan', data: { cambios: [{ archivo: 'src/A.java', accion: 'modificar', porque: 'x' }], flujo: ['A'], coberturaEstimada: 85 } }) });
  assert.equal(estado(p, runId).estado, 'esperando_aprobacion');
  const r = hook(p, 'postToolUse', { toolName: 'ask_user', toolArgs: { message: '¿Apruebas el plan?' }, toolResult: { resultType: 'success', textResultForLlm: 'User responded: {"aprobar_plan": false, "comentario": "usa WebClient"}' } });
  assert.match(r.additionalContext, /delegar F3/);
  const e = estado(p, runId);
  assert.notEqual(e.estado, 'esperando_aprobacion');
  assert.ok(!e.aprobaciones?.plan);
  assert.match(JSON.stringify(e), /usa WebClient/);
});

test('iniciar --fases pruebas: solo corre lo pedido y valida dependencias', (t) => {
  const p = proyectoTemporal({ claude: ['builder', 'ranger'], config: CONFIG });
  t.after(p.limpiar);
  const r = pdd(p, 'iniciar', '--titulo', 'HU-4', '--fases', 'pruebas');
  assert.equal(r.codigo, 0, r.salida);
  assert.match(r.salida, /Siguiente: delega F6/);
  assert.doesNotMatch(r.salida, /F3/);
  const e = estado(p, r.salida.match(/Corrida (\S+) iniciada/)[1]);
  assert.equal(e.fases.F3.noPedida, true);
  assert.equal(e.fases.F6.estado, 'pendiente');
  assert.equal(pdd(p, 'iniciar', '--titulo', 'HU-5', '--fases', 'magia').codigo, 1);
});

test('agente sin herramientas de escritura (Write/Edit con modelo GPT): no es fallo del código, pide un modelo Claude y no gasta reintentos', (t) => {
  const p = proyectoTemporal({ claude: [['builder.md', 'builder', '[Read, Grep, Write, Edit]'], 'ranger'], config: 'autonomia: autonomo\nimplementar: builder\npruebas: ranger\nmodelo-implementar: sesion\n' });
  t.after(p.limpiar);
  const ini = pdd(p, 'iniciar', '--titulo', 'HU-6', '--fases', 'implementar');
  assert.equal(ini.codigo, 0, ini.salida);
  assert.match(ini.salida, /declara tools Write\/Edit/);
  assert.match(ini.salida, /Siguiente: delega F5[\s\S]*modelo Claude/);
  const runId = ini.salida.match(/Corrida (\S+) iniciada/)[1];
  const sinEscritura = { agentName: 'builder', response: `No tengo herramientas \`create\`/\`edit\` en esta sesión.\n\n${bloque({ fase: 'F5', status: 'failed', summary: 'esta sesión no dispone de herramientas de escritura', data: { archivos: [] } })}` };

  hook(p, 'preToolUse', tarea(runId, 'F5', 'builder'));
  const r1 = hook(p, 'subagentStop', sinEscritura);
  assert.match(r1.modifiedResponse, /sin herramientas de escritura[\s\S]*no consume reintentos[\s\S]*Vuelve a delegar F5/);
  let e = estado(p, runId);
  assert.equal(e.fases.F5.estado, 'pendiente');
  assert.equal(e.fases.F5.historial.at(-1).resultado, 'sin_escritura');

  // Si sí editó, el texto no basta para tratarlo como problema de entorno.
  assert.deepEqual(hook(p, 'preToolUse', tarea(runId, 'F5', 'builder')), {});
  hook(p, 'preToolUse', { toolName: 'edit', toolArgs: { path: 'src/A.java' }, agentId: 'b1', parentAgentId: 's1' });
  hook(p, 'subagentStop', sinEscritura);
  assert.equal(estado(p, runId).fases.F5.estado, 'fallo');

  assert.deepEqual(hook(p, 'preToolUse', tarea(runId, 'F5', 'builder')), {});
  hook(p, 'subagentStop', sinEscritura);
  e = estado(p, runId);
  assert.equal(e.estado, 'detenida');
  assert.match(e.motivo, /no recibió herramientas de escritura/);
});

test('modelo por fase: Siguiente pide model y reasoning_effort, el hook los exige en task (máx. 2) y pdd modelo cambia la corrida', (t) => {
  const p = proyectoTemporal({ claude: ['builder', 'ranger'], config: 'autonomia: autonomo\nplan: builder\nimplementar: builder\npruebas: ranger\neffort-plan: high\n' });
  t.after(p.limpiar);
  const ini = pdd(p, 'iniciar', '--titulo', 'HU-M', '--fases', 'plan,implementar');
  assert.equal(ini.codigo, 0, ini.salida);
  assert.match(ini.salida, /Siguiente: delega F3[\s\S]*model "claude-sonnet-5\.5" y reasoning_effort "high"/);
  const runId = ini.salida.match(/Corrida (\S+) iniciada/)[1];
  const sinModelo = tarea(runId, 'F3', 'builder', { model: undefined, reasoning_effort: undefined });
  const r1 = hook(p, 'preToolUse', sinModelo);
  assert.ok(negado(r1));
  assert.match(JSON.stringify(r1), /model \\"claude-sonnet-5\.5\\" y reasoning_effort \\"high\\"/);
  assert.equal(estado(p, runId).fases.F3.estado, 'pendiente');
  assert.ok(negado(hook(p, 'preToolUse', sinModelo)));
  assert.deepEqual(hook(p, 'preToolUse', sinModelo), {}, 'al tercer intento no traba al orquestador');

  const m = pdd(p, 'modelo', 'implementar', 'claude-opus-5.5', '--effort', 'low');
  assert.equal(m.codigo, 0, m.salida);
  assert.match(m.salida, /F5 Implementación\s+builder\s+claude-opus-5\.5 · low/);
  let e = estado(p, runId);
  assert.equal(e.fases.F5.modelo, 'claude-opus-5.5');
  assert.equal(e.fases.F5.effort, 'low');
  assert.equal(pdd(p, 'modelo', 'todas', 'recomendado', '--effort', 'recomendado').codigo, 0);
  e = estado(p, runId);
  assert.deepEqual([e.fases.F3.effort, e.fases.F5.modelo, e.fases.F5.effort], ['medium', 'claude-sonnet-5.5', 'medium']);
  assert.equal(pdd(p, 'modelo', 'plan', '--effort', 'altisimo').codigo, 1);
});

test('F5: si tras el bloqueo por contrato el agente que ya editó responde input_required, cierra con lo editado y lo verifica el pipeline', (t) => {
  const p = proyectoTemporal({ claude: ['epicureo', 'archi', 'builder', 'ranger'], config: CONFIG });
  t.after(p.limpiar);
  const runId = pdd(p, 'iniciar', '--titulo', 'HU-2').salida.match(/Corrida (\S+) iniciada/)[1];
  hook(p, 'preToolUse', tarea(runId, 'F3', 'builder'));
  hook(p, 'subagentStop', { agentName: 'builder', response: bloque({ fase: 'F3', status: 'completed', summary: 'plan', data: { cambios: [{ archivo: 'src/A.java', accion: 'modificar', porque: 'x' }], flujo: ['A'], coberturaEstimada: 85 } }) });
  hook(p, 'postToolUse', { toolName: 'ask_user', toolArgs: {}, toolResult: { resultType: 'success', textResultForLlm: 'User responded: {"aprobar_plan": true}' } });
  hook(p, 'preToolUse', tarea(runId, 'F5', 'builder'));
  hook(p, 'preToolUse', { toolName: 'edit', toolArgs: { path: 'src/A.java' } });

  const bloqueo = hook(p, 'subagentStop', { agentName: 'builder', response: 'listo, cambié A' });
  assert.equal(bloqueo.decision, 'block');
  assert.match(bloqueo.reason, /no es un encargo nuevo[\s\S]*src\/A\.java[\s\S]*"fase": "F5"/);

  const perdido = hook(p, 'subagentStop', { agentName: 'builder', response: bloque({ fase: 'F5', status: 'input_required', summary: 'No se recibió encargo' }) });
  assert.match(perdido.modifiedResponse, /verificar/);
  const f5 = estado(p, runId).fases.F5;
  assert.equal(f5.estado, 'por_verificar');
  assert.deepEqual(f5.archivosEditados, ['src/A.java']);
});

test('iniciar avisa cuando el chat ya carga mucho contexto', (t) => {
  const p = proyectoTemporal({ claude: ['epicureo', 'archi', 'builder', 'ranger'], config: CONFIG });
  t.after(p.limpiar);
  const dir = path.join(p.home, 'session-state', 's1');
  fs.mkdirSync(dir, { recursive: true });
  const uso = (sourceSessionId, cacheReadTokens) => JSON.stringify({ type: 'session.usage_record', data: { usage: { model: 'claude-opus-5.5', inputTokens: 10, cacheReadTokens, cacheWriteTokens: 2000, accounting: { sourceSessionId } } } });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), [uso('s1', 150000), uso('sub-1', 1000)].join('\n') + '\n');
  assert.match(pdd(p, 'iniciar', '--titulo', 'HU-3').salida, /152 mil tokens de contexto[\s\S]*\/clear/);
  fs.writeFileSync(path.join(dir, 'events.jsonl'), uso('s1', 30000) + '\n');
  assert.doesNotMatch(pdd(p, 'iniciar', '--titulo', 'HU-4').salida, /tokens de contexto/);
});
