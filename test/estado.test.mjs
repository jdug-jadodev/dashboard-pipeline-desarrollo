import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agregarFases, ajustar, sesionesDe, sumarSesion, unirCorridas, crearCorrida, puedeIniciar, iniciarFase, cerrarFase, aprobar, rechazarPlan, detenerPorUsuario, siguiente, permisoEdicion, permisoComando, esAfirmativo, esNegativo, comentarioDe } from '../lib/estado.mjs';
import { FASES } from '../lib/fases.mjs';
import { instrucciones } from '../lib/instrucciones.mjs';

const proyecto = path.resolve('/tmp/proy');

function corrida(autonomia = 'supervisado', omitidas = ['F4', 'F7', 'F8', 'F9']) {
  const config = {
    general: { autonomia, coberturaMinima: 80, reintentosMaximos: 2 },
    fases: FASES.map((f) => ({ id: f.id, agente: omitidas.includes(f.id) ? null : `ag-${f.id}`, omitida: omitidas.includes(f.id), motivo: '' })),
  };
  return crearCorrida({ proyecto, runId: 'r1', sessionId: 's1', requerimiento: 'HU', config });
}

const ok = { resultado: 'ok', motivo: '' };

test('las fases van en orden y la implementación exige aprobar el plan en el chat (supervisado)', () => {
  const e = corrida();
  assert.equal(puedeIniciar(e, 'F5', 'ag-F5').ok, false);
  assert.match(puedeIniciar(e, 'F3', 'otro').motivo, /configurada con "ag-F3"/);
  iniciarFase(e, 'F3', 'ag-F3');
  assert.match(puedeIniciar(e, 'F5', 'ag-F5').motivo, /F3 sigue en curso/);
  const sig = cerrarFase(e, 'F3', {}, ok);
  assert.equal(e.estado, 'esperando_aprobacion');
  assert.match(sig, /ask_user[\s\S]*aprobar_plan[\s\S]*comentario/);
  assert.doesNotMatch(sig, /apruébalo en el dashboard|retiene/);
  assert.match(puedeIniciar(e, 'F5', 'ag-F5').motivo, /apruebe el plan en el chat/);
  aprobar(e, 'chat', 'sí');
  assert.equal(e.estado, 'en_curso');
  assert.ok(puedeIniciar(e, 'F5', 'ag-F5').ok);
});

test('solo las fases pedidas: sin plan no hay aprobación y sin código no se habla de PR', () => {
  const e = corrida('supervisado', ['F3', 'F4', 'F5', 'F7', 'F8', 'F9']);
  assert.ok(puedeIniciar(e, 'F6', 'ag-F6').ok);
  iniciarFase(e, 'F6', 'ag-F6');
  const sig = cerrarFase(e, 'F6', {}, ok);
  assert.equal(e.estado, 'lista_para_cierre');
  assert.match(sig, /la entrega \(commit, push y pull request\) la hace el usuario desde el dashboard/);
  e.modoEntrega = 'push';
  assert.match(siguiente(e), /commit y push a la rama, sin PR/);
  const solo = corrida('supervisado', ['F4', 'F5', 'F6', 'F7', 'F8', 'F9']);
  iniciarFase(solo, 'F3', 'ag-F3');
  assert.doesNotMatch(cerrarFase(solo, 'F3', {}, ok), /pull request|aprobar_plan/);
  assert.equal(solo.estado, 'lista_para_cierre');
});

test('rechazar el plan lo devuelve a F3 con el comentario sin gastar reintentos automáticos', () => {
  const e = corrida();
  iniciarFase(e, 'F3', 'ag-F3');
  cerrarFase(e, 'F3', {}, ok);
  for (let i = 1; i <= 4; i++) {
    rechazarPlan(e, 'ask_user', `falta validar el id ${i}`);
    assert.equal(e.estado, 'en_curso');
    assert.equal(e.fases.F3.estado, 'fallo');
    assert.match(siguiente(e), /delega F3/);
    assert.match(e.fases.F3.ultimoFallo, new RegExp(`rechazó el plan: falta validar el id ${i}`));
    assert.ok(puedeIniciar(e, 'F3', 'ag-F3').ok, `rechazo ${i} no consume los reintentos automáticos`);
    iniciarFase(e, 'F3', 'ag-F3');
    cerrarFase(e, 'F3', {}, ok);
    assert.equal(e.estado, 'esperando_aprobacion');
  }
  assert.equal(e.aprobaciones.rechazos.length, 4);
  detenerPorUsuario(e, 'cambió el alcance');
  assert.equal(e.estado, 'detenida');
  assert.match(e.motivo, /usuario[\s\S]*cambió el alcance/);
});

test('un fallo en F6 indica reintentar F5 y se detiene al agotar reintentos', () => {
  const e = corrida('autonomo');
  iniciarFase(e, 'F3', 'ag-F3');
  cerrarFase(e, 'F3', {}, ok);
  for (let i = 1; i <= 3; i++) {
    iniciarFase(e, 'F5', 'ag-F5');
    cerrarFase(e, 'F5', {}, ok);
    iniciarFase(e, 'F6', 'ag-F6');
    const sig = cerrarFase(e, 'F6', {}, { resultado: 'fallo', motivo: 'cobertura 50%' });
    if (i < 3) assert.match(sig, /delega F5 · Implementación .*intento \d de 3/);
  }
  assert.equal(e.estado, 'detenida');
  assert.equal(puedeIniciar(e, 'F5', 'ag-F5').ok, false);
});

test('al terminar todas las fases queda lista para cierre', () => {
  const e = corrida('autonomo');
  for (const id of ['F3', 'F5', 'F6']) { iniciarFase(e, id, `ag-${id}`); cerrarFase(e, id, {}, ok); }
  assert.equal(e.estado, 'lista_para_cierre');
});

test('ediciones: plan bloquea todo, implementación todo y el estado nunca', () => {
  const e = corrida();
  assert.equal(permisoEdicion(e, ['src/A.java']).ok, false, 'entre fases no se edita');
  assert.ok(permisoEdicion(e, ['.pipeline-de-desarrollo/runs/r1/resumen.md']).ok);
  assert.equal(permisoEdicion(e, ['.pipeline-de-desarrollo/runs/r1/estado.json']).ok, false);
  e.faseActiva = 'F3';
  assert.equal(permisoEdicion(e, ['docs/adr.md']).ok, false);
  assert.match(permisoEdicion(e, ['docs/adr.md']).motivo, /pdd escritura docs/);
  assert.ok(permisoEdicion(e, ['docs/adr.md'], { nivel: 'docs' }).ok);
  e.faseActiva = 'F5';
  assert.ok(permisoEdicion(e, ['src/A.java']).ok);
  assert.equal(permisoEdicion(e, [path.join(proyecto, '.pipeline-de-desarrollo', 'actual.json')]).ok, false);
});

test('comandos de shell que escriben se bloquean fuera de implementación', () => {
  const e = corrida();
  e.faseActiva = 'F3';
  for (const c of ['Set-Content a.txt x', 'echo hola > a.txt', 'git commit -m x', 'rm -rf build', '[IO.File]::WriteAllText("a","b")']) {
    assert.equal(permisoComando(e, c).ok, false, c);
  }
  for (const c of ['./gradlew compileJava 2>&1', 'git status', 'Get-Content a.txt | Select-String x', 'rg foo > $null', 'node pdd.mjs iniciar --titulo "A -> B"']) {
    assert.ok(permisoComando(e, c).ok, c);
  }
  e.faseActiva = 'F5';
  assert.ok(permisoComando(e, 'Set-Content a.txt x').ok);
  assert.equal(permisoComando(e, 'node "C:/x/bin/pdd.mjs" aprobar').ok, false);
});

test('reconoce aprobaciones y negaciones', () => {
  for (const t of ['sí', 'Si, dale', 'ok', 'aprobado', 'adelante', '{"aprobar_plan": true}', 'User responded: aprobar_plan: true']) assert.ok(esAfirmativo(t), t);
  for (const t of ['no', 'todavía no', 'aprobar_plan: false', 'cambia el plan', 'espera']) assert.equal(esAfirmativo(t), false, t);
  for (const t of ['no', 'User responded: {"aprobar_plan": false, "comentario": "falta el log"}', 'cambia el plan']) assert.ok(esNegativo(t), t);
  assert.equal(esNegativo('sí'), false);
  assert.equal(comentarioDe('User responded: {"aprobar_plan": false, "comentario": "falta el log"}'), 'falta el log');
});

test('agregar fases a una corrida lista para cierre conserva lo hecho y bloquea fases anteriores', () => {
  const e = corrida();
  for (const id of ['F3', 'F5', 'F6']) e.fases[id].estado = 'ok';
  e.estado = 'lista_para_cierre';
  delete e.fases.F9;
  const f9 = { id: 'F9', nombre: 'Pruebas manuales', agente: 'probador', origen: 'usuario', omitida: false, motivo: '' };
  assert.match(agregarFases(e, [{ ...f9, omitida: true, motivo: 'falta .env' }]).errores[0], /falta \.env/);
  assert.match(agregarFases(e, [{ id: 'F4', nombre: 'Seguridad del plan', agente: 'x', omitida: false }]).errores[0], /va antes de F6/);
  const r = agregarFases(e, [f9]);
  assert.deepEqual(r, { errores: [], agregadas: ['F9'] });
  assert.equal(e.estado, 'en_curso');
  assert.equal(e.fases.F5.estado, 'ok');
  assert.equal(puedeIniciar(e, 'F9', 'probador').ok, true);
  assert.match(siguiente(e), /F9 · Pruebas manuales a probador/);
  assert.match(agregarFases(e, [f9]).errores[0], /ya está en la corrida/);
  e.fases.F9.estado = 'omitida';
  e.pr = { url: 'https://dev.azure.com/pr/1' };
  assert.match(agregarFases(e, [f9]).errores[0], /PR/);
});
test('un ajuste sigue en la misma corrida: repite implementación y lo que sigue con reintentos completos', () => {
  const e = corrida('autonomo');
  for (const id of ['F3', 'F5', 'F6']) { iniciarFase(e, id, `ag-${id}`); cerrarFase(e, id, {}, ok); }
  e.aceptacion = { aceptada: true, fecha: 'x' };
  e.estado = 'cerrada';
  assert.match(ajustar(e, '  ').errores[0], /falta el ajuste/);
  const r = ajustar(e, 'valida también la placa vencida');
  assert.deepEqual(r.errores, []);
  assert.deepEqual(r.ajuste.fases, ['F5', 'F6']);
  assert.equal(r.ajuste.aceptacionAnterior.aceptada, true);
  assert.equal(e.aceptacion, undefined);
  assert.equal(e.estado, 'en_curso');
  assert.equal(e.fases.F3.estado, 'ok');
  assert.equal(e.fases.F5.estado, 'pendiente');
  assert.equal(e.fases.F5.extra, 1);
  assert.ok(puedeIniciar(e, 'F5', 'ag-F5').ok);
  assert.match(siguiente(e), /F5/);
  assert.match(instrucciones('F5', e), /valida también la placa vencida/);
  assert.equal(ajustar(e, 'otro', { replanear: true }).ajuste.desde, 'F3');
  assert.equal(e.fases.F3.estado, 'pendiente');
  e.pr = { url: 'https://dev.azure.com/pr/1' };
  assert.match(ajustar(e, 'más').errores[0], /PR/);
});

test('una corrida conserva todas las sesiones de chat en las que siguió', () => {
  const e = corrida();
  assert.equal(sumarSesion(e, 's1'), false);
  assert.equal(sumarSesion(e, 's2'), true);
  assert.equal(sumarSesion(e, 's2'), false);
  assert.deepEqual(sesionesDe(e), ['s1', 's2']);
});

test('el formulario de ask_user con solo el booleano aprueba o rechaza el plan', () => {
  assert.equal(esAfirmativo('User responded: true'), true);
  assert.equal(esNegativo('User responded: true'), false);
  assert.equal(esAfirmativo('User responded: false'), false);
  assert.equal(esNegativo('User responded: false'), true);
});

test('unir corridas del mismo requerimiento: la destino sigue y conserva lo anterior', () => {
  const vieja = corrida('autonomo');
  vieja.runId = 'r0'; vieja.creada = '2026-01-01T00:00:00Z'; vieja.item = { id: 99 };
  for (const id of ['F3', 'F5', 'F6']) { iniciarFase(vieja, id, `ag-${id}`); cerrarFase(vieja, id, { data: { de: 'vieja' } }, ok); }
  vieja.estado = 'cerrada';
  const nueva = corrida('autonomo', ['F1', 'F2', 'F4', 'F7', 'F8', 'F9']);
  nueva.runId = 'r1'; nueva.sessionId = 's2'; nueva.requerimiento = 'HT 99 ajuste: agrega el asesor';
  iniciarFase(nueva, 'F3', 'ag-F3'); cerrarFase(nueva, 'F3', { data: { de: 'nueva' } }, ok);
  const r = unirCorridas(nueva, [vieja]);
  assert.deepEqual(r.errores, []);
  assert.equal(vieja.unidaEn, 'r1');
  assert.equal(nueva.requerimiento, 'HU');
  assert.equal(nueva.item.id, 99);
  assert.equal(nueva.creada, '2026-01-01T00:00:00Z');
  assert.deepEqual(sesionesDe(nueva), ['s2', 's1']);
  assert.equal(nueva.ajustes[0].texto, 'HT 99 ajuste: agrega el asesor');
  assert.equal(nueva.contratos.F3.data.de, 'nueva');
  assert.equal(nueva.contratos.F5, undefined);
  assert.equal(nueva.contratosPrevios.F5.data.de, 'vieja');
  assert.equal(nueva.fases.F5.historial[0].corrida, 'r0');
  assert.equal(nueva.fases.F5.estado, 'pendiente');
  assert.ok(puedeIniciar(nueva, 'F5', 'ag-F5').ok);
  assert.match(unirCorridas(nueva, []).errores[0], /no hay corridas/);
});
