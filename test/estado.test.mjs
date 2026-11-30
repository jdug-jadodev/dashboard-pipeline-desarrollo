import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { crearCorrida, puedeIniciar, iniciarFase, cerrarFase, aprobar, rechazarPlan, detenerPorUsuario, siguiente, permisoEdicion, permisoComando, esAfirmativo } from '../lib/estado.mjs';
import { FASES } from '../lib/fases.mjs';

const proyecto = path.resolve('/tmp/proy');

function corrida(autonomia = 'supervisado', omitidas = ['F4', 'F7', 'F8'], aprobarEn = 'chat') {
  const config = {
    general: { autonomia, coberturaMinima: 80, reintentosMaximos: 2, umbralAmbiguedad: 0.3, aprobarEn },
    fases: FASES.map((f) => ({ id: f.id, agente: omitidas.includes(f.id) ? null : `ag-${f.id}`, omitida: omitidas.includes(f.id), motivo: '' })),
  };
  return crearCorrida({ proyecto, runId: 'r1', sessionId: 's1', requerimiento: 'HU', config });
}

const ok = { resultado: 'ok', motivo: '' };

test('las fases van en orden, F1 se puede saltar y F5 exige aprobación en supervisado', () => {
  const e = corrida();
  assert.equal(puedeIniciar(e, 'F3', 'ag-F3').ok, false);
  assert.match(puedeIniciar(e, 'F2', 'otro').motivo, /configurada con "ag-F2"/);
  assert.ok(puedeIniciar(e, 'F2', 'ag-F2').ok);
  iniciarFase(e, 'F2', 'ag-F2');
  assert.equal(e.fases.F1.estado, 'omitida');
  assert.match(puedeIniciar(e, 'F3', 'ag-F3').motivo, /F2 sigue en curso/);
  cerrarFase(e, 'F2', {}, ok);
  iniciarFase(e, 'F3', 'ag-F3');
  const sig = cerrarFase(e, 'F3', {}, ok);
  assert.equal(e.estado, 'esperando_aprobacion');
  assert.match(sig, /aprobar_plan/);
  assert.match(puedeIniciar(e, 'F5', 'ag-F5').motivo, /aprobación/);
  aprobar(e, 'chat', 'sí');
  assert.equal(e.estado, 'en_curso');
  assert.ok(puedeIniciar(e, 'F5', 'ag-F5').ok);
});

test('aprobación en el dashboard: el rechazo devuelve a F3 con el comentario sin gastar reintentos automáticos', () => {
  const e = corrida('supervisado', ['F4', 'F7', 'F8'], 'dashboard');
  iniciarFase(e, 'F2', 'ag-F2');
  cerrarFase(e, 'F2', {}, ok);
  iniciarFase(e, 'F3', 'ag-F3');
  const sig = cerrarFase(e, 'F3', {}, ok);
  assert.match(sig, /dashboard[\s\S]*No le preguntes con ask_user[\s\S]*delega F5/);
  for (let i = 1; i <= 4; i++) {
    rechazarPlan(e, 'dashboard', `falta validar el id ${i}`);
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
  for (const id of ['F2', 'F3']) { iniciarFase(e, id, `ag-${id}`); cerrarFase(e, id, {}, ok); }
  for (let i = 1; i <= 3; i++) {
    iniciarFase(e, 'F5', 'ag-F5');
    cerrarFase(e, 'F5', {}, ok);
    iniciarFase(e, 'F6', 'ag-F6');
    const sig = cerrarFase(e, 'F6', {}, { resultado: 'fallo', motivo: 'cobertura 50%' });
    if (i < 3) assert.match(sig, /delega F5 .*intento \d de 3/);
  }
  assert.equal(e.estado, 'detenida');
  assert.equal(puedeIniciar(e, 'F5', 'ag-F5').ok, false);
});

test('al terminar todas las fases queda lista para cierre', () => {
  const e = corrida('autonomo');
  for (const id of ['F2', 'F3', 'F5', 'F6']) { iniciarFase(e, id, `ag-${id}`); cerrarFase(e, id, {}, ok); }
  assert.equal(e.estado, 'lista_para_cierre');
});

test('ediciones: plan bloquea todo, arquitectura solo docs, implementación todo y el estado nunca', () => {
  const e = corrida();
  assert.equal(permisoEdicion(e, ['src/A.java']).ok, false, 'entre fases no se edita');
  assert.ok(permisoEdicion(e, ['.pipeline-de-desarrollo/runs/r1/resumen.md']).ok);
  assert.equal(permisoEdicion(e, ['.pipeline-de-desarrollo/runs/r1/estado.json']).ok, false);
  e.faseActiva = 'F2';
  assert.ok(permisoEdicion(e, ['docs/adr.md']).ok);
  assert.equal(permisoEdicion(e, ['src/A.java']).ok, false);
  e.faseActiva = 'F3';
  assert.equal(permisoEdicion(e, ['docs/adr.md']).ok, false);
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
});
