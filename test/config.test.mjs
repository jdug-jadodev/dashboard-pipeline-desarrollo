import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsear, resolver, detectarAgentes, serializar, proponer } from '../lib/config.mjs';
import { proyectoTemporal } from './util.mjs';

test('parsear acepta comentarios y reporta claves desconocidas', () => {
  const { valores, errores } = parsear('autonomia: autonomo  # comentario\nplan: "builder"\nfoo: bar\nlinea mala');
  assert.equal(valores.autonomia, 'autonomo');
  assert.equal(valores.plan, 'builder');
  assert.equal(errores.length, 2);
});

test('detecta agentes por frontmatter o nombre de archivo y sin duplicados', (t) => {
  const p = proyectoTemporal({ claude: ['archi', ['archi.md', 'archi'], 'builder'], github: [['agent-po.agent.md', null]] });
  t.after(p.limpiar);
  process.env.COPILOT_HOME = p.home;
  const agentes = detectarAgentes(p.proyecto);
  const nombres = agentes.map((a) => `${a.origen}:${a.nombre}`);
  assert.deepEqual(nombres.sort(), ['claude:archi', 'claude:builder', 'github:agent-po']);
});

test('sin archivo propone agentes PAP y omite los del pipeline no instalados', (t) => {
  const p = proyectoTemporal({ claude: ['epicureo', 'archi', 'builder', 'ranger'], github: [['agent-developer.agent.md', null]] });
  t.after(p.limpiar);
  process.env.COPILOT_HOME = p.home;
  const r = resolver(p.proyecto);
  assert.equal(r.existeArchivo, false);
  assert.equal(r.propuesta.refinar, 'epicureo');
  assert.equal(r.propuesta.plan, 'builder');
  assert.equal(r.propuesta.pruebas, 'ranger');
  assert.equal(r.propuesta['seguridad-plan'], 'argos-pre');
  assert.match(r.fases.find((f) => f.id === 'F4').motivo, /argos-pre todavía no está instalado/);
  assert.match(serializar(r.propuesta), /pruebas:\s+ranger/);
});

test('avisa cuando el YAML del agente es inválido y Copilot no lo cargaría', (t) => {
  const p = proyectoTemporal({ config: 'plan: planificador\n' });
  t.after(p.limpiar);
  process.env.COPILOT_HOME = p.home;
  const dir = path.join(p.proyecto, '.github', 'agents');
  fs.writeFileSync(path.join(dir, 'planificador.agent.md'), '---\nname: planificador\ndescription: Planifica: archivos y por qué\n---\nx\n');
  fs.writeFileSync(path.join(dir, 'bien.agent.md'), '---\nname: bien\ndescription: "Planifica: archivos"\n---\nx\n');
  const r = resolver(p.proyecto);
  assert.ok(r.avisos.some((a) => /planificador[\s\S]*YAML|YAML[\s\S]*planificador/.test(a)));
  assert.equal(r.agentes.find((a) => a.nombre === 'bien').yamlInvalido, false);
});

test('propone por nombre en español o por descripción, prefiere el proyecto y nunca un orquestador', () => {
  const ag = (nombre, origen, descripcion = '') => ({ nombre, origen, descripcion });
  const r = proponer([
    ag('analista', 'github', 'Arquitecto de software del proyecto'),
    ag('planificador', 'github'),
    ag('dev', 'github'),
    ag('probador', 'github'),
    ag('pap-builder', 'usuario'),
    ag('agent-orchestrator', 'github', 'Orquesta developer y tester'),
  ]);
  assert.deepEqual([r.arquitectura, r.plan, r.implementar, r.pruebas, r.refinar], ['analista', 'planificador', 'dev', 'probador', 'no']);
});

test('en Windows un agente con tools [Bash] queda sin terminal y el pipeline lo avisa', (t) => {
  const p = proyectoTemporal({
    claude: [['builder.md', 'builder', '[Read, Edit, Bash]'], ['ranger.md', 'ranger', '[Read, powershell]'], 'archi'],
    github: [['lista.agent.md', 'lista', '\n  - read\n  - Bash']],
    config: 'arquitectura: archi\nplan: builder\nimplementar: builder\npruebas: ranger\nrefinar: no\n',
  });
  t.after(() => { delete process.env.PDD_PLATAFORMA; p.limpiar(); });
  process.env.COPILOT_HOME = p.home;
  process.env.PDD_PLATAFORMA = 'win32';
  const r = resolver(p.proyecto);
  const sinShell = Object.fromEntries(r.agentes.map((a) => [a.nombre, a.sinShell]));
  assert.deepEqual(sinShell, { builder: true, ranger: false, archi: false, lista: true });
  const f = Object.fromEntries(r.fases.map((x) => [x.id, x]));
  assert.equal(f.F5.sinShell, true);
  assert.equal(f.F6.sinShell, false);
  assert.ok(r.avisos.some((a) => /builder/.test(a) && /terminal/i.test(a)));
});

test('con archivo: prefijos de origen, colisiones y agentes faltantes', (t) => {
  const p = proyectoTemporal({
    claude: ['builder', 'archi'],
    github: [['agent-developer.agent.md', null], 'builder'],
    config: 'autonomia: autonomo\narquitectura: archi\nplan: github:builder\nimplementar: builder\npruebas: noexiste\nrefinar: no\n',
  });
  t.after(p.limpiar);
  process.env.COPILOT_HOME = p.home;
  const r = resolver(p.proyecto);
  const f = Object.fromEntries(r.fases.map((x) => [x.id, x]));
  assert.equal(r.general.autonomia, 'autonomo');
  assert.equal(f.F3.origen, 'github');
  assert.equal(f.F5.origen, 'claude');
  assert.ok(r.avisos.some((a) => a.includes('claude:builder')));
  assert.ok(r.errores.some((e) => e.includes('noexiste')));
  assert.ok(f.F1.omitida);
  assert.ok(f.F7.omitida, 'argos no instalado: se omite con aviso');
});
