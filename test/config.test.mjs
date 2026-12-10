import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsear, resolver, detectarAgentes, serializar, proponer, seleccionarFases, modeloDeFase, fijarClaves, modeloOrquestador, fijarModeloOrquestador, conModeloOrquestador } from '../lib/config.mjs';
import os from 'node:os';
import { proyectoTemporal } from './util.mjs';
import { estadoEn, instalarAgentes, leerCatalogo } from '../lib/catalogo.mjs';

test('parsear acepta comentarios, reporta claves desconocidas y tolera las obsoletas', () => {
  const { valores, errores, obsoletas } = parsear('autonomia: autonomo  # comentario\nplan: "builder"\nfoo: bar\nlinea mala\nrefinar: epicureo\naprobar-en: dashboard');
  assert.equal(valores.autonomia, 'autonomo');
  assert.equal(valores.plan, 'builder');
  assert.equal(errores.length, 2);
  assert.deepEqual(obsoletas, ['refinar', 'aprobar-en']);
});

test('--fases deja solo las pedidas, acepta nombres y valida dependencias', () => {
  const fases = ['F3', 'F4', 'F5', 'F6', 'F7', 'F8'].map((id) => ({ id, nombre: id, agente: 'a', omitida: id === 'F7', motivo: id === 'F7' ? 'argos todavía no está instalado' : '' }));
  const r = seleccionarFases(fases, 'Pruebas, code review');
  assert.deepEqual(r.errores, []);
  assert.deepEqual(r.fases.filter((f) => !f.omitida).map((f) => f.id), ['F6', 'F8']);
  assert.ok(r.fases.find((f) => f.id === 'F3').noPedida);
  assert.match(seleccionarFases(fases, 'seguridad-plan').errores[0], /plan/);
  assert.match(seleccionarFases(fases, 'refinar').errores[0], /no conozco/);
  assert.match(seleccionarFases(fases, 'sast').avisos[0], /argos/);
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
  assert.equal(r.propuesta.refinar, undefined);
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
  assert.deepEqual([r.plan, r.implementar, r.pruebas], ['planificador', 'dev', 'probador']);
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
  assert.ok(r.avisos.some((a) => /"arquitectura".*ya no se usa/.test(a)));
  assert.ok(f.F7.omitida, 'argos no instalado: se omite con aviso');
});

test('modelo y esfuerzo por fase: fase > modelo-escritura > general > recomendado; "sesion" hereda; valida effort', () => {
  const v = parsear('modelo: gpt-6-luna\neffort: low\nmodelo-escritura: claude-sonnet-5.5\nmodelo-revision: claude-opus-5.5\neffort-revision: high\neffort-pruebas: sesion\n').valores;
  assert.deepEqual(modeloDeFase(v, 'revision'), { modelo: 'claude-opus-5.5', effort: 'high', fuenteModelo: 'fase', fuenteEffort: 'fase' });
  assert.equal(modeloDeFase(v, 'implementar').modelo, 'claude-sonnet-5.5');
  assert.equal(modeloDeFase(v, 'plan').modelo, 'gpt-6-luna');
  assert.equal(modeloDeFase(v, 'pruebas').effort, '');
  assert.deepEqual(modeloDeFase({}, 'plan'), { modelo: 'claude-sonnet-5.5', effort: 'medium', fuenteModelo: 'recomendado', fuenteEffort: 'recomendado' });
  assert.deepEqual(parsear('effort-plan: medio\n').errores, []);
});

test('effort inválido es error y fijarClaves cambia, agrega y borra sin tocar el resto', (t) => {
  const p = proyectoTemporal({ claude: ['builder', 'ranger'], config: 'plan: builder # el plan\nimplementar: builder\neffort-plan: medio\n' });
  t.after(p.limpiar);
  process.env.COPILOT_HOME = p.home;
  assert.ok(resolver(p.proyecto).errores.some((e) => /effort-plan/.test(e)));
  const archivo = path.join(p.proyecto, '.pipeline-de-desarrollo.yml');
  fijarClaves(archivo, { 'effort-plan': 'high', 'modelo-implementar': 'claude-opus-5.5', modelo: null });
  const texto = fs.readFileSync(archivo, 'utf8');
  assert.match(texto, /^plan: builder # el plan$/m);
  assert.match(texto, /^effort-plan:\s+high$/m);
  assert.match(texto, /^modelo-implementar:\s+claude-opus-5\.5$/m);
  const f = Object.fromEntries(resolver(p.proyecto).fases.map((x) => [x.id, x]));
  assert.equal(f.F3.effort, 'high');
  assert.equal(f.F5.modelo, 'claude-opus-5.5');
  fijarClaves(archivo, { 'effort-plan': null });
  assert.doesNotMatch(fs.readFileSync(archivo, 'utf8'), /effort-plan/);
});

test('catálogo: instala agente con sus skills y las comunes, no pisa lo existente salvo --forzar', (t) => {
  const p = proyectoTemporal({});
  t.after(p.limpiar);
  const dir = path.join(p.proyecto, '..', `cat-${path.basename(p.proyecto)}`);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const escribir = (rel, txt = 'x') => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), txt); };
  escribir('catalogo.json', JSON.stringify({ comunes: { claude: { skills: ['pdf'], contracts: true } }, agentes: { builder: { origen: 'claude', archivos: ['builder.md'], skills: ['builder'] }, sec: { origen: 'github', archivos: ['sec.agent.md'], skills: ['devops/cx'] } } }));
  for (const r of ['claude/agents/builder.md', 'claude/skills/builder/SKILL.md', 'claude/skills/pdf/SKILL.md', 'claude/contracts/a.json', 'github/agents/sec.agent.md', 'github/skills/devops/cx/SKILL.md']) escribir(r, 'nuevo');
  const cat = leerCatalogo(dir);
  fs.mkdirSync(path.join(p.proyecto, '.claude', 'skills', 'pdf'), { recursive: true });
  fs.writeFileSync(path.join(p.proyecto, '.claude', 'skills', 'pdf', 'SKILL.md'), 'propio');
  const r = instalarAgentes(cat, p.proyecto, ['builder', 'sec']);
  assert.deepEqual(r.omitidos, [path.join('.claude', 'skills', 'pdf')]);
  assert.ok(fs.existsSync(path.join(p.proyecto, '.github', 'skills', 'devops', 'cx', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(p.proyecto, '.claude', 'contracts', 'a.json')));
  assert.equal(fs.readFileSync(path.join(p.proyecto, '.claude', 'skills', 'pdf', 'SKILL.md'), 'utf8'), 'propio');
  assert.ok(estadoEn(cat, p.proyecto).every((a) => a.instalado));
  instalarAgentes(cat, p.proyecto, ['builder'], { forzar: true });
  assert.equal(fs.readFileSync(path.join(p.proyecto, '.claude', 'skills', 'pdf', 'SKILL.md'), 'utf8'), 'nuevo');
  assert.throws(() => instalarAgentes(cat, p.proyecto, ['otro']), /no están en el catálogo: otro/);
});

test('el orquestador usa sonnet-5.5/medium por defecto, se puede cambiar o heredar y se escribe en el frontmatter', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdd-orq-'));
  assert.deepEqual(modeloOrquestador(dir), { modelo: 'claude-sonnet-5.5', effort: 'medium', fuente: 'recomendado' });
  const md = '---\nname: x\ndescription: y\n---\ncuerpo';
  assert.equal(conModeloOrquestador(md, modeloOrquestador(dir)), '---\nname: x\ndescription: y\nmodel: [\'claude-sonnet-5.5\', \'Claude Sonnet 5.5 (copilot)\']\nreasoning-effort: medium\n---\ncuerpo');
  const m = fijarModeloOrquestador(dir, { modelo: 'sesion', effort: 'LOW' });
  assert.deepEqual(m, { modelo: '', effort: 'low', fuente: 'usuario' });
  assert.equal(conModeloOrquestador(md, m), '---\nname: x\ndescription: y\nreasoning-effort: low\n---\ncuerpo');
  assert.throws(() => fijarModeloOrquestador(dir, { effort: 'raro' }), /effort debe ser/);
  assert.equal(fijarModeloOrquestador(dir, { modelo: null, effort: null }).fuente, 'recomendado');
});
