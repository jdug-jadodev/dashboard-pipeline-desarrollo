import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extraer, validar, evaluar, minimo } from '../lib/contrato.mjs';

const general = { coberturaMinima: 80, umbralAmbiguedad: 0.3 };

test('extrae el último bloque pipeline-de-desarrollo y acepta json con fase y status', () => {
  const t = '```pipeline-de-desarrollo\n{"a":1}\n```\ntexto\n```pipeline-de-desarrollo\n{"fase":"F3","status":"completed"}\n```';
  assert.equal(extraer(t).contrato.fase, 'F3');
  assert.equal(extraer('```json\n{"fase":"F2","status":"partial"}\n```').contrato.status, 'partial');
  assert.match(extraer('sin bloque').error, /no encontré/);
  assert.match(extraer('```pipeline-de-desarrollo\n{malo\n```').error, /JSON válido/);
});

test('valida los datos obligatorios de cada fase', () => {
  const c = (data, extra = {}) => ({ status: 'completed', summary: 's', data, ...extra });
  assert.deepEqual(validar('F3', c({ cambios: [{ archivo: 'A.java', accion: 'crear', porque: 'x' }], flujo: [], coberturaEstimada: 80 })), []);
  assert.equal(validar('F3', c({ cambios: [{ archivo: 'A.java' }], flujo: [], coberturaEstimada: 80 })).length, 1);
  assert.ok(validar('F4', c({ riesgos: [] })).some((x) => x.includes('veredicto')));
  assert.ok(validar('F6', c({ pruebas: { total: 1 }, cobertura: 90 })).length);
  assert.ok(validar('F8', c({ comentarios: [{ tipo: 'opinion' }] })).length);
  assert.deepEqual(validar('F6', { status: 'failed', summary: 'x', data: {} }), []);
});

test('gates: ambigüedad, NO-GO, cobertura, críticos y comentarios por corregir', () => {
  const c = (data, extra = {}) => ({ status: 'completed', summary: 's', data, ...extra });
  assert.equal(evaluar('F1', c({ ambiguedad: 0.5 }), general).resultado, 'requiere_input');
  assert.equal(evaluar('F4', c({ riesgos: [] }, { veredicto: 'NO-GO' }), general).resultado, 'fallo');
  assert.equal(evaluar('F4', c({ riesgos: [{ severidad: 'alta' }] }, { veredicto: 'GO' }), general).resultado, 'fallo');
  assert.equal(evaluar('F4', c({ riesgos: [{ severidad: 'alta', correccion: 'x' }] }, { veredicto: 'GO' }), general).resultado, 'ok');
  assert.equal(evaluar('F6', c({ pruebas: { total: 5, fallidas: 0 }, cobertura: 79 }), general).resultado, 'fallo');
  assert.equal(evaluar('F6', c({ pruebas: { total: 5, fallidas: 0 }, cobertura: 85 }), general).resultado, 'ok');
  assert.equal(evaluar('F7', c({ hallazgos: [{ severidad: 'critical' }] }, { veredicto: 'GO' }), general).resultado, 'fallo');
  assert.equal(evaluar('F8', c({ comentarios: [{ tipo: 'corregir' }, { tipo: 'sugerencia' }] }), general).resultado, 'fallo');
  assert.equal(evaluar('F8', c({ comentarios: [{ tipo: 'sugerencia' }] }), general).resultado, 'ok');
});

test('contrato mínimo pasa solo en fases que no deciden con datos', () => {
  assert.equal(evaluar('F2', minimo('F2', 'respuesta'), general).resultado, 'ok');
  assert.equal(evaluar('F6', minimo('F6', 'respuesta'), general).resultado, 'fallo');
});
