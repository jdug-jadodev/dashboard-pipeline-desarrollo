import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crearVigia } from '../lib/esperas.mjs';
import { crearAlarma, guardarPreferencias, preferencias } from '../lib/alarma.mjs';

test('el vigía detecta permisos y preguntas pendientes de la terminal y los quita al responder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdd-esperas-'));
  const ses = path.join(dir, 'abc');
  fs.mkdirSync(ses);
  fs.writeFileSync(path.join(ses, 'workspace.yaml'), 'cwd: C:\\repos\\963-csmovilidad\nbranch: feature/x\n');
  fs.writeFileSync(path.join(ses, 'inuse.42.lock'), '');
  const log = path.join(ses, 'events.jsonl');
  const escribir = (...os_) => fs.appendFileSync(log, os_.map((o) => `${JSON.stringify(o)}\n`).join(''));
  fs.writeFileSync(log, '');

  const cambios = [];
  const v = crearVigia({ dir, intervalo: 60000, alCambiar: (l) => cambios.push(l) });
  try {
    escribir({ type: 'permission.requested', timestamp: '2026-01-01T10:00:00Z', agentId: 'builder', data: { requestId: 'p1', permissionRequest: { kind: 'shell', fullCommandText: 'gradlew test', intention: 'Correr las pruebas' } } });
    v.revisar();
    let [p] = v.esperas();
    assert.equal(v.esperas().length, 1);
    assert.match(p.titulo, /ejecutar un comando/);
    assert.equal(p.detalle, 'gradlew test');
    assert.equal(p.porque, 'Correr las pruebas');
    assert.equal(p.subagente, true);
    assert.equal(p.rama, 'feature/x');

    escribir(
      { type: 'permission.completed', data: { requestId: 'p1', result: { kind: 'approved' } } },
      { type: 'tool.execution_start', timestamp: '2026-01-01T10:01:00Z', data: { toolName: 'ask_user', toolCallId: 't1', arguments: { message: '¿Qué base de datos?' } } },
    );
    v.revisar();
    [p] = v.esperas();
    assert.equal(v.esperas().length, 1);
    assert.equal(p.tipo, 'pregunta');
    assert.equal(p.detalle, '¿Qué base de datos?');

    escribir({ type: 'tool.execution_complete', data: { toolCallId: 't1' } });
    v.revisar();
    assert.equal(v.esperas().length, 0);

    escribir({ type: 'permission.requested', data: { requestId: 'p2', permissionRequest: { kind: 'write', fileName: 'A.java' } } });
    v.revisar();
    assert.equal(v.esperas().length, 1);
    fs.rmSync(path.join(ses, 'inuse.42.lock'));
    v.revisar();
    assert.equal(v.esperas().length, 0, 'sesión cerrada: no queda nada pendiente');
    assert.deepEqual(cambios.map((l) => l.length), [1, 1, 0, 1, 0]);
  } finally {
    v.detener();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('la alarma del servidor suena en bucle, se corta al responder y respeta la preferencia', () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'pdd-alarma-'));
  const previo = process.env.PDD_HOME;
  process.env.PDD_HOME = datos;
  const lanzados = [];
  const lanzar = (cmd, args) => {
    const p = { cmd, args, muerto: false, kill() { this.muerto = true; }, on() {} };
    lanzados.push(p);
    return p;
  };
  try {
    const a = crearAlarma({ lanzar, duracionMs: 30000 });
    assert.equal(a.sonar(), true);
    assert.equal(a.sonando(), true);
    assert.match(lanzados[0].args.join(' '), /\b30\b/);
    a.callar();
    assert.equal(lanzados[0].muerto, true);
    assert.equal(a.sonando(), false);

    guardarPreferencias({ sonidoServidor: false });
    assert.equal(a.sonar(), false);
    assert.equal(lanzados.length, 1);
    assert.equal(preferencias().sonidoServidor, false);
  } finally {
    if (previo === undefined) delete process.env.PDD_HOME;
    else process.env.PDD_HOME = previo;
    fs.rmSync(datos, { recursive: true, force: true });
  }
});
