import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { proyectoTemporal, bloque } from './util.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = 'autonomia: supervisado\ncobertura-minima: 80\nplan: builder\nimplementar: builder\npruebas: ranger\n';

function pedir(puerto, ruta, body) {
  return new Promise((ok, mal) => {
    const req = http.request({ host: '127.0.0.1', port: puerto, path: ruta, method: 'POST', headers: { 'x-pdd': '1', 'content-type': 'application/json' } }, (res) => {
      let datos = '';
      res.on('data', (c) => { datos += c; });
      res.on('end', () => ok({ codigo: res.statusCode, datos: JSON.parse(datos || '{}') }));
    });
    req.on('error', mal);
    req.end(JSON.stringify(body ?? {}));
  });
}

const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const negado = (o) => o.permissionDecision === 'deny';
const tarea = (runId, fase, agente) => ({ toolName: 'task', toolArgs: { agent_type: agente, mode: 'sync', model: 'claude-sonnet-5.5', reasoning_effort: 'medium', prompt: `[pipeline-de-desarrollo corrida=${runId} fase=${fase}] Requerimiento X` } });

function preparar(t) {
  const p = proyectoTemporal({ claude: ['builder', 'ranger'], config: CONFIG });
  const puerto = 20000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, PDD_HOME: p.datos, COPILOT_HOME: p.home, PDD_PUERTO: String(puerto), PDD_SIN_SERVIDOR: '1', COPILOT_AGENT_SESSION_ID: 's1', PDD_SONDEO_MS: '50' };
  const ini = spawnSync(process.execPath, [path.join(RAIZ, 'bin', 'pdd.mjs'), 'iniciar', '--titulo', 'HU-7', '--proyecto', p.proyecto, '--sin-navegador'], { env, encoding: 'utf8' });
  const runId = ini.stdout.match(/Corrida (\S+) iniciada/)[1];
  const entrada = (payload) => JSON.stringify({ sessionId: 's1', cwd: p.proyecto, timestamp: Date.now(), ...payload });
  const hook = (evento, payload) => {
    const r = spawnSync(process.execPath, [path.join(RAIZ, 'hooks', 'observer-hook.mjs'), evento], { env, encoding: 'utf8', input: entrada(payload) });
    return JSON.parse(r.stdout);
  };
  // El hook retenido corre en paralelo mientras el "usuario" actúa en el dashboard.
  const hookAsync = (evento, payload, esperaMs) => new Promise((ok) => {
    const h = spawn(process.execPath, [path.join(RAIZ, 'hooks', 'observer-hook.mjs'), evento], { env: { ...env, PDD_ESPERA_MS: String(esperaMs) } });
    let salida = '';
    h.stdout.on('data', (c) => { salida += c; });
    h.on('close', () => ok(JSON.parse(salida)));
    h.stdin.end(entrada(payload));
  });
  const estado = () => JSON.parse(fs.readFileSync(path.join(p.proyecto, '.pipeline-de-desarrollo', 'runs', runId, 'estado.json'), 'utf8'));
  const orden = (accion, texto) => pedir(puerto, `/api/corridas/${runId}/${accion}`, { texto });
  const hastaPlan = () => {
    hook('preToolUse', tarea(runId, 'F3', 'builder'));
    hook('subagentStop', { agentName: 'builder', response: bloque({ fase: 'F3', status: 'completed', summary: 'plan', data: { cambios: [{ archivo: 'src/A.java', accion: 'modificar', porque: 'x' }], flujo: ['A'], coberturaEstimada: 85 } }) });
  };
  const srv = spawn(process.execPath, [path.join(RAIZ, 'server', 'server.mjs')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { srv.kill(); p.limpiar(); });
  hook('preToolUse', tarea(runId, 'F2', 'archi'));
  hook('subagentStop', { agentName: 'archi', response: bloque({ fase: 'F2', status: 'completed', summary: 'ok', data: { decisiones: ['x'] } }) });
  return { p, runId, hook, hookAsync, estado, orden, hastaPlan, listo: new Promise((ok) => srv.stdout.once('data', ok)) };
}

test('el plan se aprueba en el chat; el dashboard solo detiene (pausa heredada sigue funcionando)', async (t) => {
  const c = preparar(t);
  await c.listo;
  c.hastaPlan();
  assert.equal(c.estado().estado, 'esperando_aprobacion');
  const sin = c.hook('preToolUse', tarea(c.runId, 'F5', 'builder'));
  assert.ok(negado(sin), 'sin aprobación no se implementa y no queda retenido');
  assert.match(sin.permissionDecisionReason, /apruebe el plan en el chat/);

  c.hook('postToolUse', { toolName: 'ask_user', toolArgs: { message: '¿Apruebas el plan?' }, toolResult: { resultType: 'success', textResultForLlm: 'User responded: {"aprobar_plan": true}' } });
  assert.deepEqual(c.hook('preToolUse', tarea(c.runId, 'F5', 'builder')), {});
  assert.equal(c.estado().fases.F5.estado, 'en_curso');

  await c.orden('pausar', 'reviso algo');
  let retenido = c.hookAsync('preToolUse', { toolName: 'edit', toolArgs: { path: 'src/A.java' } }, 15000);
  await esperar(400);
  await c.orden('reanudar');
  assert.deepEqual(await retenido, {}, 'reanudar suelta la herramienta retenida');

  await c.orden('pausar');
  const vencida = await c.hookAsync('preToolUse', { toolName: 'edit', toolArgs: { path: 'src/A.java' } }, 300);
  assert.ok(negado(vencida));
  assert.match(vencida.permissionDecisionReason, /en pausa[\s\S]*Termina tu turno/);

  assert.equal((await c.orden('detener', 'cambió el alcance')).codigo, 200);
  const tras = c.hook('preToolUse', { toolName: 'edit', toolArgs: { path: 'src/A.java' } });
  assert.ok(negado(tras), 'detenida por el usuario no deja editar (y la pausa ya no retiene)');
  assert.match(tras.permissionDecisionReason, /detenida por el usuario[\s\S]*cambió el alcance/);
});

test('dashboard: permitir escribir documentos entre fases solo lo da el usuario; el código sigue bloqueado', async (t) => {
  const c = preparar(t);
  await c.listo;
  const md = { toolName: 'create', toolArgs: { path: 'docs/HU-7-refinada.md', file_text: 'x' } };
  const negadoMd = c.hook('preToolUse', md);
  assert.ok(negado(negadoMd));
  assert.match(negadoMd.permissionDecisionReason, /Permitir escribir documentos|pdd escritura docs/);
  assert.ok(negado(c.hook('preToolUse', { toolName: 'powershell', toolArgs: { command: `node "${RAIZ}\\bin\\pdd.mjs" escritura docs` } })), 'el agente no se da el permiso');
  assert.ok(negado(c.hook('preToolUse', { toolName: 'powershell', toolArgs: { command: `curl -X POST http://127.0.0.1/api/corridas/${c.runId}/escritura` } })), 'ni por la API');

  assert.equal((await c.orden('escritura')).codigo, 200);
  assert.deepEqual(c.hook('preToolUse', md), {});
  assert.ok(negado(c.hook('preToolUse', { toolName: 'edit', toolArgs: { path: 'src/A.java' } })), 'el código sigue gobernado por las fases');
  assert.match(c.hook('postToolUse', { toolName: 'create', toolArgs: md.toolArgs, toolResult: { resultType: 'success' } }).additionalContext, /habilitó la escritura de documentos/);
  assert.equal(c.estado().autonomia, 'supervisado', 'no cambia la autonomía');

  assert.equal((await c.orden('solo-lectura')).codigo, 200);
  assert.ok(negado(c.hook('preToolUse', md)));
});
