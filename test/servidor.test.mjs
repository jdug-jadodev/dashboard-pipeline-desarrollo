import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { proyectoTemporal } from './util.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function pedir(puerto, ruta, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((ok, mal) => {
    const req = http.request({ host: '127.0.0.1', port: puerto, path: ruta, method, headers }, (res) => {
      let datos = '';
      res.on('data', (c) => { datos += c; });
      res.on('end', () => ok({ codigo: res.statusCode, datos, tipo: res.headers['content-type'] }));
    });
    req.on('error', mal);
    req.end(body);
  });
}

test('servidor: salud, corridas, aprobación protegida, eventos, dashboard y borrado de corridas', async (t) => {
  const p = proyectoTemporal({ claude: ['builder', 'ranger'], config: 'plan: builder\nimplementar: builder\npruebas: ranger\n' });
  const puerto = 20000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, PDD_HOME: p.datos, COPILOT_HOME: p.home, PDD_PUERTO: String(puerto), PDD_SIN_SERVIDOR: '1', COPILOT_AGENT_SESSION_ID: 's1' };
  const ini = spawnSync(process.execPath, [path.join(RAIZ, 'bin', 'pdd.mjs'), 'iniciar', '--titulo', 'HU-9', '--proyecto', p.proyecto, '--sin-navegador'], { env, encoding: 'utf8' });
  const runId = ini.stdout.match(/Corrida (\S+) iniciada/)[1];
  const srv = spawn(process.execPath, [path.join(RAIZ, 'server', 'server.mjs')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { srv.kill(); p.limpiar(); });
  await new Promise((ok) => srv.stdout.once('data', ok));

  assert.equal(JSON.parse((await pedir(puerto, '/api/salud')).datos).ok, true);
  assert.equal((await pedir(puerto, '/api/salud', { headers: { host: 'malo.com' } })).codigo, 403);
  const lista = JSON.parse((await pedir(puerto, '/api/corridas')).datos);
  assert.equal(lista[0].runId, runId);
  assert.equal(lista[0].fases.F1, undefined);
  const detalle = JSON.parse((await pedir(puerto, `/api/corridas/${runId}`)).datos);
  assert.match(detalle.siguiente, /delega F3/);
  assert.equal((await pedir(puerto, `/api/corridas/${runId}/aprobar`, { method: 'POST' })).codigo, 403);
  assert.equal((await pedir(puerto, `/api/corridas/${runId}/aprobar`, { method: 'POST', headers: { 'x-pdd': '1' } })).codigo, 409);
  assert.equal((await pedir(puerto, '/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"evento":"x"}' })).codigo, 200);
  assert.equal((await pedir(puerto, '/v1/traces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"resourceSpans":[]}' })).codigo, 200);
  const html = await pedir(puerto, '/');
  assert.match(html.tipo, /text\/html/);
  assert.equal((await pedir(puerto, '/..%2f..%2fpackage.json')).codigo, 403);

  const dir = path.join(p.proyecto, '.pipeline-de-desarrollo', 'runs', runId);
  const borrar = () => pedir(puerto, `/api/corridas/${runId}`, { method: 'DELETE', headers: { 'x-pdd': '1' } });
  assert.equal((await pedir(puerto, `/api/corridas/${runId}`, { method: 'DELETE' })).codigo, 403);
  assert.equal((await borrar()).codigo, 409, 'una corrida en curso no se borra');
  const estado = JSON.parse(fs.readFileSync(path.join(dir, 'estado.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'estado.json'), JSON.stringify({ ...estado, estado: 'cerrada' }));
  assert.equal((await borrar()).codigo, 200);
  assert.equal(fs.existsSync(dir), false);
  assert.equal(fs.existsSync(path.join(p.proyecto, '.pipeline-de-desarrollo', 'actual.json')), false);
  assert.deepEqual(JSON.parse((await pedir(puerto, '/api/corridas')).datos), []);
  assert.equal((await borrar()).codigo, 404);
});
