import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { metodoPermitido, parsearDatos, redactar, secretosDe, urlPermitida, validarSql } from '../mcp/pdd-pruebas/reglas.mjs';
import { validar, evaluar } from '../lib/contrato.mjs';
import { permisoComando } from '../lib/estado.mjs';
import { criteriosParaAceptar } from '../lib/aceptacion.mjs';
import { PLANTILLA_DATOS, PLANTILLA_DATOS_PRUEBA, PLANTILLA_ENV, fijarDatosPrueba, fijarEnv, fijarTablas, partirLista } from '../lib/pruebas-manuales.mjs';

const datos = parsearDatos('maximo-filas: 20\ntablas:\n  public.vehiculos: placa, estado\n  propietarios: *\nenmascarar: documento\n');

test('datos.yml: tablas, columnas y límites', () => {
  assert.deepEqual(datos.tablas, { vehiculos: ['placa', 'estado'], propietarios: '*' });
  assert.equal(datos.maximoFilas, 20);
  assert.deepEqual(datos.enmascarar, ['documento']);
});

test('validarSql solo deja un SELECT sobre tablas permitidas', () => {
  assert.ok(validarSql("SELECT placa FROM vehiculos WHERE estado = 'ACTIVO'", datos).ok);
  assert.ok(validarSql('SELECT p.* FROM propietarios p JOIN vehiculos v ON v.placa = p.id', datos).ok === false, '* sobre una tabla con columnas restringidas');
  assert.ok(validarSql('WITH x AS (SELECT placa FROM vehiculos) SELECT placa FROM x', datos).ok);
  for (const malo of [
    'DELETE FROM vehiculos',
    'SELECT placa FROM vehiculos; DROP TABLE vehiculos',
    'WITH d AS (DELETE FROM vehiculos RETURNING placa) SELECT placa FROM d',
    'SELECT placa INTO copia FROM vehiculos',
    'SELECT placa FROM vehiculos FOR UPDATE',
    'SELECT placa FROM usuarios',
    'SELECT pg_read_file(placa) FROM vehiculos',
    'SELECT placa FROM vehiculos -- x',
    'SELECT * FROM vehiculos',
    'SELECT usename FROM pg_catalog.pg_user',
  ]) assert.equal(validarSql(malo, datos).ok, false, malo);
  assert.ok(validarSql("SELECT placa FROM vehiculos WHERE estado = 'delete; drop'", datos).ok, 'palabras dentro de literales no cuentan');
});

test('api: hosts, métodos y secretos', () => {
  const env = { API_URL: 'https://api.qa.local/v1', FRONT_URL: 'https://app.qa.local', API_AUTH_VALOR: 'Bearer abc.def.ghi' };
  assert.ok(urlPermitida('https://api.qa.local/v1/vehiculos', env).ok);
  assert.equal(urlPermitida('https://evil.com/x', env).ok, false);
  assert.equal(urlPermitida('file:///c:/x', env).ok, false);
  assert.equal(metodoPermitido('DELETE').ok, false);
  assert.equal(metodoPermitido('POST', { 'X-HTTP-Method-Override': 'DELETE' }).ok, false);
  assert.ok(metodoPermitido('patch').ok);
  const t = redactar('token Bearer abc.def.ghi y authorization: xyz', secretosDe(env));
  assert.ok(!t.includes('abc.def.ghi') && !t.includes('xyz'));
});

test('el contrato de pruebas manuales exige evidencia real y decide el gate', () => {
  const caso = (v, ev) => ({ criterio: 'CA-01', veredicto: v, obtenido: 'HTTP 200 con la placa', porque: 'x', evidencias: ev });
  const c = (casos) => ({ status: 'completed', summary: 's', data: { casos } });
  const registro = [{ n: 1, tipo: 'api', criterio: 'CA-01' }, { n: 2, tipo: 'navegador', criterio: 'CA-01' }];
  assert.deepEqual(validar('F9', c([caso('cumple', [1, 2])]), { registro }), []);
  assert.ok(validar('F9', c([caso('cumple', [7])]), { registro }).some((x) => x.includes('7')), 'evidencia inventada');
  assert.ok(validar('F9', c([{ ...caso('cumple', []), criterio: 'CA-02' }]), { registro }).some((x) => x.includes('CA-02')), 'sin evidencia');
  assert.deepEqual(validar('F9', c([{ criterio: 'CA-03', veredicto: 'bloqueado', porque: 'sesión expirada' }]), { registro }), []);
  assert.ok(validar('F9', c([{ criterio: 'CA-01', veredicto: 'quizas' }])).length);
  assert.equal(evaluar('F9', c([caso('cumple', [1])]), {}).resultado, 'ok');
  assert.equal(evaluar('F9', c([caso('cumple', [1]), { ...caso('no-cumple', [2]), criterio: 'CA-02' }]), {}).resultado, 'fallo');
  assert.equal(evaluar('F9', c([{ criterio: 'CA-03', veredicto: 'bloqueado', porque: 'sesión' }]), {}).resultado, 'requiere_input');
});

test('los agentes no leen las credenciales de pruebas ni usan clientes de BD', () => {
  for (const cmd of ['type .pipeline-de-desarrollo\\.env', 'cat .pipeline-de-desarrollo/.env', 'psql -h db -c "delete from x"', 'mysql -u root']) {
    assert.equal(permisoComando({}, cmd).ok, false, cmd);
  }
  assert.notEqual(permisoComando({}, 'git status').ok, false);
});

test('la aceptación muestra lo que obtuvo el probador como sugerencia', () => {
  const e = { contratos: { F9: { data: { casos: [{ criterio: 'CA-01', titulo: 'Consulta', veredicto: 'no-cumple', obtenido: 'HTTP 500', evidencias: [1] }] } } } };
  const [c] = criteriosParaAceptar(e);
  assert.equal(c.id, 'CA-01');
  assert.equal(c.manual.veredicto, 'no-cumple');
  assert.equal(c.manual.obtenido, 'HTTP 500');
});

test('el MCP pdd-pruebas responde por stdio y lista sus herramientas', async () => {
  const servidor = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mcp', 'pdd-pruebas', 'server.mjs');
  const p = spawn(process.execPath, [servidor], { stdio: ['pipe', 'pipe', 'ignore'] });
  const respuestas = [];
  let buf = '';
  const listo = new Promise((ok) => {
    p.stdout.on('data', (d) => {
      buf += d;
      const lineas = buf.split('\n');
      buf = lineas.pop();
      for (const l of lineas.filter(Boolean)) respuestas.push(JSON.parse(l));
      if (respuestas.length >= 2) ok();
    });
  });
  p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } })}\n`);
  p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
  await Promise.race([listo, new Promise((_, mal) => setTimeout(() => mal(new Error('sin respuesta')), 10000))]);
  p.kill();
  assert.equal(respuestas[0].result.serverInfo.name, 'pdd-pruebas');
  assert.deepEqual(respuestas[1].result.tools.map((t) => t.name).sort(), ['api', 'consulta_bd', 'contexto', 'navegador']);
});

test('configurar en lenguaje natural: fija el .env, reemplaza los ejemplos y arma listas y tablas válidas', () => {
  const env = fijarEnv(PLANTILLA_ENV, { API_URL: 'http://localhost:8083/csmovilidad', NUEVA: 'x' });
  assert.match(env, /^API_URL=http:\/\/localhost:8083\/csmovilidad$/m);
  assert.match(env, /^FRONT_URL=$/m);
  assert.match(env, /^NUEVA=x$/m);
  assert.throws(() => fijarEnv(env, { API_URL: 'a\nB=1' }));
  assert.deepEqual(partirLista('LRV469 (vigente, con póliza), ANA101'), [{ valor: 'LRV469', nota: 'vigente, con póliza' }, { valor: 'ANA101' }]);
  const dp = fijarDatosPrueba(PLANTILLA_DATOS_PRUEBA, { placas: partirLista('LRV469 (vigente), ANA101') });
  assert.doesNotMatch(dp, /ABC123|operador/);
  assert.match(dp, /placas:\n {2}- LRV469 {3}# vigente\n {2}- ANA101\n/);
  assert.match(fijarDatosPrueba(dp, { placas: partirLista('ISA123') }), /placas:\n {2}- ISA123\n$/);
  const datos = parsearDatos(fijarTablas(PLANTILLA_DATOS, 'public.vehiculos: placa, estado; propietarios: *', 'documento'));
  assert.deepEqual(Object.keys(datos.tablas).sort(), ['propietarios', 'vehiculos']);
  assert.equal(datos.tablas.propietarios, '*');
  assert.deepEqual(datos.enmascarar, ['documento']);
  assert.throws(() => fijarTablas(PLANTILLA_DATOS, 'x; drop table: *'));
});