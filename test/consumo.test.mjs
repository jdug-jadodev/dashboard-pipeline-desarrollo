import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { calcularConsumo } from '../lib/consumo.mjs';
import { proyectoTemporal } from './util.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const T0 = Date.parse('2026-11-27T00:00:00Z');
const t = (s) => new Date(T0 + s * 1000).toISOString();
const uso = (s, origen, inputTokens, nano, extra = {}) => ({ type: 'session.usage_record', timestamp: t(s), data: { usage: { model: 'm1', inputTokens, outputTokens: 10, cacheReadTokens: inputTokens / 2, duration: 100, accounting: { sourceSessionId: origen }, copilotUsage: { totalNanoAiu: nano }, ...extra } } });
const sub = (s, tipo, id, agente) => ({ type: `subagent.${tipo}`, timestamp: t(s), agentId: `ag-${id}`, data: { toolCallId: `tc-${id}`, agentName: agente } });

function registro() {
  return [
    uso(-60, 's1', 999, 9e9),
    uso(5, 's1', 100, 1e9),
    sub(10, 'started', 'a', 'archi'), uso(20, 'x-archi', 400, 4e9), uso(30, 'x-archi', 400, 4e9), sub(40, 'completed', 'a', 'archi'),
    uso(45, 's1', 100, 1e9),
    sub(50, 'started', 'b', 'builder'), uso(60, 'x-b1', 300, 3e9), sub(70, 'completed', 'b', 'builder'),
    sub(80, 'started', 'c', 'builder'), uso(90, 'x-b2', 200, 2e9), sub(100, 'completed', 'c', 'builder'),
    sub(105, 'started', 'd', 'explore'), uso(106, 'x-exp', 50, 0.5e9), sub(107, 'completed', 'd', 'explore'),
    uso(500, 's1', 999, 9e9),
  ].map((e) => JSON.stringify(e)).join('\n');
}

const fase = (historial) => ({ estado: 'ok', intentos: historial.length, historial: historial.map(([i, a, b]) => ({ intento: i, inicio: t(a), fin: t(b) })) });

test('reparte el consumo de Copilot CLI entre orquestador, fases e intentos, solo dentro de la corrida', () => {
  const estado = {
    runId: 'r1', sessionId: 's1', estado: 'cerrada', creada: t(0), cerrada: t(110), actualizada: t(110),
    fases: { F2: { agente: 'archi', ...fase([[1, 9, 41]]) }, F5: { agente: 'claude:builder', ...fase([[1, 49, 71], [2, 79, 101]]) } },
  };
  const c = calcularConsumo(estado, registro());
  assert.equal(c.total.llamadas, 7, 'deja fuera lo de antes y después de la corrida');
  assert.equal(c.total.creditos, 15.5);
  assert.deepEqual([c.orquestador.llamadas, c.orquestador.creditos], [2, 2]);
  assert.deepEqual([c.fases.F2.agente, c.fases.F2.entrada, c.fases.F2.creditos], ['archi', 800, 8]);
  assert.deepEqual(c.fases.F5.intentos.map((i) => [i.intento, i.creditos, i.duracionMs]), [[1, 3, 20000], [2, 2, 20000]]);
  assert.equal(c.otros.creditos, 0.5, 'subagentes que no son de una fase');
  assert.deepEqual(c.modelos, ['m1']);
});

test('creditos-maximos detiene la corrida al iniciar una fase y pdd consumo lo reporta', (tt) => {
  const p = proyectoTemporal({ claude: ['archi', 'builder', 'ranger'], config: 'autonomia: autonomo\ncreditos-maximos: 10\nrefinar: no\narquitectura: archi\nplan: builder\nimplementar: builder\npruebas: ranger\n' });
  tt.after(p.limpiar);
  const env = { ...process.env, PDD_HOME: p.datos, COPILOT_HOME: p.home, PDD_SIN_SERVIDOR: '1', COPILOT_AGENT_SESSION_ID: 's1' };
  const correr = (args, input) => spawnSync(process.execPath, args, { env, encoding: 'utf8', input });
  const ini = correr([path.join(RAIZ, 'bin', 'pdd.mjs'), 'iniciar', '--titulo', 'HU', '--proyecto', p.proyecto, '--sin-navegador']);
  const runId = ini.stdout.match(/Corrida (\S+) iniciada/)[1];
  const dirSesion = path.join(p.home, 'session-state', 's1');
  fs.mkdirSync(dirSesion, { recursive: true });
  const ahora = Date.now();
  fs.writeFileSync(path.join(dirSesion, 'events.jsonl'), `${JSON.stringify({ type: 'session.usage_record', timestamp: new Date(ahora).toISOString(), data: { usage: { model: 'm1', inputTokens: 5000, outputTokens: 50, accounting: { sourceSessionId: 's1' }, copilotUsage: { totalNanoAiu: 12e9 } } } })}\n`);
  const r = correr([path.join(RAIZ, 'hooks', 'observer-hook.mjs'), 'preToolUse'], JSON.stringify({
    sessionId: 's1', cwd: p.proyecto, toolName: 'task', toolArgs: { agent_type: 'archi', mode: 'sync', prompt: `[pipeline-de-desarrollo corrida=${runId} fase=F2] HU` },
  }));
  const salida = JSON.parse(r.stdout);
  assert.equal(salida.permissionDecision, 'deny');
  assert.match(salida.permissionDecisionReason, /12 créditos IA.*creditos-maximos 10/);
  const e = JSON.parse(fs.readFileSync(path.join(p.proyecto, '.pipeline-de-desarrollo', 'runs', runId, 'estado.json'), 'utf8'));
  assert.equal(e.estado, 'detenida');
  const cons = correr([path.join(RAIZ, 'bin', 'pdd.mjs'), 'consumo', '--proyecto', p.proyecto]);
  assert.match(cons.stdout, /orquestador\s+1\s+5 mil\s+50\s+12\.00\s+100%/);
  assert.ok(fs.existsSync(path.join(p.proyecto, '.pipeline-de-desarrollo', 'runs', runId, 'consumo.json')));
});
