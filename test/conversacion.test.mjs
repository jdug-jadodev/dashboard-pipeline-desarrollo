import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conversacion, conversacionMarkdown, preguntaDe, respuestaDe } from '../lib/conversacion.mjs';

const ESTADO = {
  runId: 'r1',
  creada: '2026-01-01T10:00:00.000Z',
  fases: {
    F1: { estado: 'ok', historial: [{ inicio: '2026-01-01T10:05:00.000Z', fin: '2026-01-01T10:30:00.000Z' }] },
    F2: { estado: 'en_curso', inicio: '2026-01-01T11:00:00.000Z', historial: [] },
  },
};
const FORM = {
  message: '¿Cómo seguimos?',
  requestedSchema: { properties: { alcance: { type: 'string', title: 'Alcance', oneOf: [{ const: 'todo', title: 'Todo el módulo' }] }, notas: { type: 'string', title: 'Notas' } } },
};
const preg = (t, args, extra = {}) => ({ t, evento: 'preToolUse', sesion: 's1', herramienta: 'ask_user', args: JSON.stringify(args), ...extra });
const resp = (t, resultado, extra = {}) => ({ t, evento: 'postToolUse', sesion: 's1', herramienta: 'ask_user', resultado, ...extra });
const usuario = (t, prompt) => ({ t, evento: 'userPromptSubmitted', sesion: 's1', prompt });

test('respuesta: separa por ids del formulario aunque los valores tengan comas y traduce opciones', () => {
  const { campos } = preguntaDe(FORM);
  const r = respuestaDe('User responded: alcance=todo, notas=a, b y c', campos);
  assert.deepEqual(r.campos.map((c) => [c.titulo, c.valor]), [['Alcance', 'Todo el módulo'], ['Notas', 'a, b y c']]);
});

test('pregunta recortada (JSON inválido): rescata el mensaje y los campos', () => {
  const p = preguntaDe(JSON.stringify(FORM).slice(0, 150));
  assert.equal(p.recortada, true);
  assert.equal(p.texto, '¿Cómo seguimos?');
  assert.equal(p.campos[0].titulo, 'Alcance');
});

test('conversación: cada intercambio en su fase, sin notificaciones del sistema ni duplicados', () => {
  const c = conversacion(ESTADO, [
    usuario('2026-01-01T09:50:00.000Z', 'analiza la HU'),
    usuario('2026-01-01T09:50:30.000Z', 'analiza la HU'),
    preg('2026-01-01T10:10:00.000Z', FORM),
    resp('2026-01-01T10:12:00.000Z', 'User responded: alcance=todo'),
    usuario('2026-01-01T10:40:00.000Z', '<system_notification>agente terminó</system_notification>'),
    usuario('2026-01-01T10:45:00.000Z', 'sigue con F2'),
    preg('2026-01-01T11:10:00.000Z', FORM),
    { t: '2026-01-01T11:10:00.000Z', evento: 'preToolUse', sesion: 'otra-corrida', corrida: 'r2', herramienta: 'ask_user', args: '{}' },
  ]);
  assert.deepEqual(c.items.map((x) => [x.tipo, x.fase, Boolean(x.entreFases)]), [
    ['usuario', 'pre', false], ['pregunta', 'F1', false], ['usuario', 'F1', true], ['pregunta', 'F2', false],
  ]);
  assert.equal(c.items[1].esperaMs, 120000);
  assert.deepEqual(c.porFase, { F1: { preguntas: 1, sinResponder: 0 }, F2: { preguntas: 1, sinResponder: 1 } });
  assert.equal(c.esperando.fase, 'F2');
  assert.match(conversacionMarkdown(c.items.filter((x) => x.fase === 'F1')), /Alcance:\*\* Todo el módulo/);
});

test('pregunta sin respuesta cuyo agente siguió trabajando no queda esperando; la de otro agente no la afecta', () => {
  const c = conversacion(ESTADO, [
    preg('2026-01-01T11:10:00.000Z', FORM),
    { t: '2026-01-01T11:11:00.000Z', evento: 'postToolUse', sesion: 's1', agentId: 'sub', padre: 's1', herramienta: 'view' },
    preg('2026-01-01T11:12:00.000Z', FORM, { agentId: 'sub2', padre: 's1', agente: 'archi' }),
    { t: '2026-01-01T11:13:00.000Z', evento: 'postToolUse', sesion: 's1', agentId: 'sub2', padre: 's1', herramienta: 'view' },
  ]);
  assert.equal(c.items[0].abandonada, undefined);
  assert.equal(c.items[1].abandonada, true);
  assert.equal(c.esperando.quien, 'orquestador');
});

test('preguntas que el agente dejó en su contrato', () => {
  const c = conversacion(ESTADO, [{ t: '2026-01-01T10:29:00.000Z', evento: 'subagentStop', sesion: 's1', agente: 'epicureo', fase: 'F1', preguntas: ['¿Incluye motos?', { pregunta: '¿Qué fecha?' }] }]);
  assert.deepEqual(c.items[0].preguntas, ['¿Incluye motos?', '¿Qué fecha?']);
  assert.equal(c.porFase.F1.preguntas, 2);
});
