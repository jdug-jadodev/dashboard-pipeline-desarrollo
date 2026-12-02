import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criteriosParaAceptar, registrarAceptacion } from '../lib/aceptacion.mjs';
import { bloqueoPr, descripcionPr } from '../lib/pr.mjs';
import { archivoEstado, dirCorrida, leerJson } from '../lib/rutas.mjs';

function corrida(extra = {}) {
  const proyecto = fs.mkdtempSync(path.join(os.tmpdir(), 'pdd-acep-'));
  return {
    runId: 'r1', proyecto, estado: 'lista_para_cierre', coberturaMinima: 80,
    item: { tipo: 'HU', id: '77', titulo: 'Consulta', criterios: 'CA-01 — responde 200\nCA-02 — valida el id' },
    fases: { F8: { estado: 'ok' } },
    contratos: { F6: { data: { criteriosAceptacion: [{ id: 'CA-01', estado: 'verificado', pruebas: [] }] } } },
    ...extra,
  };
}

test('aceptación por criterio: "no" bloquea el PR, "después" con nota lo deja pasar y queda como evidencia', () => {
  const e = corrida();
  assert.deepEqual(criteriosParaAceptar(e).map((c) => [c.id, c.pruebas]), [['CA-01', 'verificado'], ['CA-02', null]]);
  assert.match(bloqueoPr(e), /falta la aceptación funcional/);

  assert.match(registrarAceptacion(e, { criterios: { 'CA-01': { estado: 'ok' } } }).error, /CA-02/);
  assert.match(registrarAceptacion(e, { criterios: { 'CA-01': { estado: 'ok' }, 'CA-02': { estado: 'despues' } } }).error, /CA-02: explica/);

  registrarAceptacion(e, { criterios: { 'CA-01': { estado: 'ok' }, 'CA-02': { estado: 'no', nota: 'acepta ids negativos' } } });
  assert.equal(e.aceptacion.aceptada, false);
  assert.match(bloqueoPr(e), /no funcionan/);

  const r = registrarAceptacion(e, { criterios: { 'CA-01': { estado: 'ok' }, 'CA-02': { estado: 'despues', nota: 'se cubre en la HU 78' } }, por: 'ana' });
  assert.equal(r.aceptacion.aceptada, true);
  assert.equal(r.aceptacion.pendientes, 1);
  assert.equal(bloqueoPr(e), null);
  assert.equal(leerJson(archivoEstado(e.proyecto, 'r1')).aceptacion.por, 'ana');
  assert.match(fs.readFileSync(path.join(dirCorrida(e.proyecto, 'r1'), 'aceptacion.md'), 'utf8'), /CA-02 — valida el id \| ⏭ se revisa después \| — \| se cubre en la HU 78/);
  assert.match(descripcionPr(e), /### Aceptación funcional[\s\S]*\| CA-01 \| ✅ funciona \| verificado/);
});

test('sin criterios se acepta la funcionalidad completa; antes de terminar las fases no se puede aceptar', () => {
  const e = corrida({ item: null, contratos: {} });
  assert.deepEqual(criteriosParaAceptar(e).map((c) => c.id), ['GLOBAL']);
  assert.equal(registrarAceptacion(e, { criterios: { GLOBAL: { estado: 'ok' } } }).aceptacion.aceptada, true);
  assert.match(registrarAceptacion({ ...corrida(), estado: 'en_curso' }, {}).error, /cuando pasan todas las fases/);
});
