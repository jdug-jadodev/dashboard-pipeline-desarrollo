import test from 'node:test';
import assert from 'node:assert/strict';
import { cruzarCriterios, parsearCriterios } from '../lib/criterios.mjs';
import { leerJUnit } from '../lib/verificar.mjs';
import { evidenciaVerificada } from '../lib/instrucciones.mjs';

const TEXTO = `CA-01 — Consulta con informe disponible
Dado que la placa "ABC123" tuvo una inspección

Entonces la respuesta tendrá código HTTP 200

**CA-2:** Placa inexistente
Cuando se consulta una placa que no existe
- AC 3. Entrada inválida`;

test('parsea criterios en formatos CA-01 —, **CA-2:** y AC 3.', () => {
  const ca = parsearCriterios(TEXTO);
  assert.deepEqual(ca.map((c) => [c.id, c.titulo]), [
    ['CA-01', 'Consulta con informe disponible'],
    ['CA-02', 'Placa inexistente'],
    ['CA-03', 'Entrada inválida'],
  ]);
  assert.match(ca[0].texto, /HTTP 200/);
});

test('cruza el mapeo del agente con el resultado real de JUnit', () => {
  const { casos } = leerJUnit([`<testsuite>
    <testcase name="consultaConInforme" classname="co.ps.UseCaseTest" time="0.1"/>
    <testcase name="placaInexistente()" classname="co.ps.UseCaseTest$Errores" time="0.1"><failure message="x"/></testcase>
    <testcase name="otra" classname="co.ps.HandlerTest" time="0.1"/>
  </testsuite>`]);
  assert.equal(casos.length, 3);
  const criterios = parsearCriterios(TEXTO).concat({ id: 'CA-04', titulo: 'Visual', texto: '' }, { id: 'CA-05', titulo: 'Sin mapeo', texto: '' });
  const r = cruzarCriterios(criterios, [
    { id: 'CA-1', pruebas: ['co.ps.UseCaseTest#consultaConInforme()', 'HandlerTest'] },
    { id: 'CA-02', pruebas: ['UseCaseTest.placaInexistente'] },
    { id: 'CA-03', pruebas: ['UseCaseTest#noExiste'] },
    { id: 'CA-04', manual: true, como: 'abrir el PDF y revisar el logo' },
  ], casos);
  assert.deepEqual(r.map((c) => c.estado), ['verificado', 'falla', 'sin-evidencia', 'manual', 'sin-prueba']);
  assert.deepEqual(r[0].pruebas.map((p) => p.estado), ['ok', 'ok']);
  assert.equal(r[2].pruebas[0].estado, 'no-encontrada');
  assert.equal(r[3].como, 'abrir el PDF y revisar el logo');
});

test('sin criterios en el work item usa los que dedujo el agente; re-cruzar un resultado conserva las refs', () => {
  const casos = [{ clase: 'a.ATest', nombre: 'm', estado: 'ok' }];
  const primero = cruzarCriterios([], [{ id: 'CA-01', titulo: 'Deducido', pruebas: ['ATest#m'] }], casos);
  assert.equal(primero[0].titulo, 'Deducido');
  assert.equal(primero[0].estado, 'verificado');
  assert.equal(cruzarCriterios([], primero, casos)[0].estado, 'verificado');
});

test('el revisor recibe la evidencia verificada por el pipeline como un hecho', () => {
  const texto = evidenciaVerificada({
    fases: { F6: { verificacion: { comando: 'gradlew test', codigo: 0 } } },
    contratos: { F6: { data: { pruebas: { total: 684, fallidas: 0 }, cobertura: 100, criteriosAceptacion: [{ id: 'CA-01', titulo: 'Consulta', estado: 'verificado', pruebas: [{ ref: 'UseCaseTest#a', estado: 'ok' }] }] } } },
  });
  assert.match(texto, /684 pruebas, 0 fallidas; cobertura 100%/);
  assert.match(texto, /CA-01 Consulta: verificado · UseCaseTest#a \(ok\)/);
  assert.match(texto, /no la pongas en duda/);
});
