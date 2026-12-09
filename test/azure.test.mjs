import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ErrorAzure, crearPr, htmlATexto, leerItem, markdownItem, parsearRemoto, probar, ramas } from '../lib/azure.mjs';
import { commitYPush, diff } from '../lib/git.mjs';
import { bloqueoPr, crearPrCorrida, entregarCorrida, entregarTodo, prepararPr } from '../lib/pr.mjs';
import { diffRepos, esMultiRepo, nombreRepo, sumarRepos } from '../lib/repos.mjs';
import { planVerificacion } from '../lib/verificar.mjs';
import { crearCorrida, guardar } from '../lib/estado.mjs';
import { evaluar, validar } from '../lib/contrato.mjs';
import { registrarAceptacion } from '../lib/aceptacion.mjs';

const PAT = 'pat-bueno';
const REPO = { org: 'miorg', proyecto: 'Mi Proyecto', repo: 'mi-repo' };

function mock(t) {
  const pedidos = [];
  const srv = http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', (c) => { cuerpo += c; });
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      pedidos.push({ metodo: req.method, ruta: u.pathname, query: u.searchParams, cuerpo: cuerpo ? JSON.parse(cuerpo) : null });
      const enviar = (codigo, datos) => { res.writeHead(codigo, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(datos)); };
      if (req.headers.authorization !== `Basic ${Buffer.from(`:${PAT}`).toString('base64')}`) {
        res.writeHead(203, { 'content-type': 'text/html' });
        return res.end('<html>Sign in</html>');
      }
      const r = decodeURIComponent(u.pathname);
      if (r === '/miorg/_apis/connectionData') return enviar(200, { authenticatedUser: { providerDisplayName: 'Ana Dev' } });
      if (r === '/miorg/_apis/wit/workitems/77') {
        return enviar(200, {
          id: 77,
          fields: { 'System.WorkItemType': 'Task', 'System.Title': 'Agregar URL del PDF', 'System.State': 'Active', 'System.TeamProject': 'Mi Proyecto', 'System.Description': '<div>Exponer la <b>URL</b> del PDF&nbsp;firmado</div><ul><li>uno</li><li>dos</li></ul>', 'System.AssignedTo': { displayName: 'Ana Dev' }, 'System.Tags': 'api; pdf' },
          relations: [{ rel: 'System.LinkTypes.Hierarchy-Reverse', url: 'https://x/_apis/wit/workItems/70' }, { rel: 'System.LinkTypes.Hierarchy-Forward', url: 'https://x/_apis/wit/workItems/78' }, { rel: 'ArtifactLink', url: 'vstfs:///Git/Commit/1' }],
          _links: { html: { href: 'https://dev.azure.com/miorg/web/77' } },
        });
      }
      if (r === '/miorg/_apis/wit/workitems/404') return enviar(404, { message: 'TF401232: Work item 404 does not exist' });
      if (r === '/miorg/_apis/wit/workitems') {
        return enviar(200, { value: [
          { id: 70, fields: { 'System.WorkItemType': 'User Story', 'System.Title': 'Inspecciones con PDF', 'System.State': 'Active', 'System.Description': 'Como inspector quiero el PDF', 'Microsoft.VSTS.Common.AcceptanceCriteria': '<p>Dado X cuando Y entonces Z</p>' } },
          { id: 78, fields: { 'System.WorkItemType': 'Task', 'System.Title': 'Pruebas', 'System.State': 'New' } },
        ] });
      }
      if (r === '/miorg/Mi Proyecto/_apis/git/repositories/mi-repo') return enviar(200, { id: 'r1', defaultBranch: 'refs/heads/develop' });
      if (r === '/miorg/Mi Proyecto/_apis/git/repositories/r1/refs') return enviar(200, { value: [{ name: 'refs/heads/main' }, { name: 'refs/heads/develop' }] });
      if (r === '/miorg/Mi Proyecto/_apis/git/repositories/r1/pullrequests' && req.method === 'POST') {
        if (JSON.parse(cuerpo).sourceRefName === 'refs/heads/feature/ya-existe') return enviar(409, { message: 'TF401179: An active pull request for the source and target branch already exists.', typeKey: 'GitPullRequestExistsException' });
        return enviar(201, { pullRequestId: 5 });
      }
      if (r === '/miorg/Mi Proyecto/_apis/git/repositories/r1/pullrequests') return enviar(200, { value: [{ pullRequestId: 4 }] });
      return enviar(404, { message: `ruta ${r}` });
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => {
    const anteriores = { url: process.env.PDD_AZURE_URL, pat: process.env.PDD_AZURE_PAT, home: process.env.PDD_HOME };
    process.env.PDD_AZURE_URL = `http://127.0.0.1:${srv.address().port}`;
    process.env.PDD_AZURE_PAT = PAT;
    t.after(() => {
      srv.close();
      for (const [k, v] of [['PDD_AZURE_URL', anteriores.url], ['PDD_AZURE_PAT', anteriores.pat], ['PDD_HOME', anteriores.home]]) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    });
    ok(pedidos);
  }));
}

test('parsearRemoto reconoce las formas de URL de Azure DevOps', () => {
  const esperado = { org: 'SuraColombia', proyecto: 'Gerencia Tecnologia', repo: '963-iconologia-ms' };
  assert.deepEqual(parsearRemoto('https://dev.azure.com/SuraColombia/Gerencia%20Tecnologia/_git/963-iconologia-ms'), esperado);
  assert.deepEqual(parsearRemoto('https://SuraColombia@dev.azure.com/SuraColombia/Gerencia%20Tecnologia/_git/963-iconologia-ms'), esperado);
  assert.deepEqual(parsearRemoto('https://SuraColombia.visualstudio.com/Gerencia%20Tecnologia/_git/963-iconologia-ms'), esperado);
  assert.deepEqual(parsearRemoto('git@ssh.dev.azure.com:v3/SuraColombia/Gerencia%20Tecnologia/963-iconologia-ms'), esperado);
  assert.equal(parsearRemoto('https://github.com/a/b.git'), null);
});

test('htmlATexto convierte la descripción HTML de un work item', () => {
  assert.equal(htmlATexto('<div>Hola&nbsp;<b>mundo</b></div><ul><li>a</li><li>b &amp; c</li></ul>'), 'Hola mundo\n\n- a\n- b & c');
});

test('leerItem trae el work item con su padre y sus hijas; PAT inválido y 404 dan errores claros', async (t) => {
  await mock(t);
  const w = await leerItem('miorg', '#77');
  assert.equal(w.tipo, 'Task');
  assert.equal(w.asignado, 'Ana Dev');
  assert.deepEqual(w.etiquetas, ['api', 'pdf']);
  assert.equal(w.padre.titulo, 'Inspecciones con PDF');
  assert.equal(w.padre.criterios, 'Dado X cuando Y entonces Z');
  assert.deepEqual(w.hijas.map((h) => h.id), [78]);
  const md = markdownItem(w);
  assert.match(md, /^# Task 77 · Agregar URL del PDF/);
  assert.match(md, /Exponer la URL del PDF firmado/);
  assert.match(md, /Pertenece a: User Story 70/);
  assert.match(md, /- Task 78 · Pruebas \(New\)/);

  await assert.rejects(() => leerItem('miorg', 404), /no existe/);
  await assert.rejects(() => leerItem('miorg', 'abc'), /no es un número/);
  await assert.rejects(() => probar('miorg', 'pat-vencido'), (e) => e instanceof ErrorAzure && e.codigo === 'pat' && /pdd azure conectar/.test(e.message));
  assert.equal((await probar('miorg')).usuario, 'Ana Dev');
});

test('crearPr enlaza el work item y, si el PR ya existe, devuelve el activo', async (t) => {
  const pedidos = await mock(t);
  assert.deepEqual(await ramas(REPO), { porDefecto: 'develop', ramas: ['develop', 'main'] });
  const pr = await crearPr(REPO, { origen: 'feature/77-x', destino: 'develop', titulo: '77 X', descripcion: 'd'.repeat(5000), items: [77] });
  assert.equal(pr.id, 5);
  assert.match(pr.url, /\/miorg\/Mi%20Proyecto\/_git\/mi-repo\/pullrequest\/5$/);
  const post = pedidos.find((p) => p.metodo === 'POST').cuerpo;
  assert.deepEqual(post.workItemRefs, [{ id: '77' }]);
  assert.equal(post.targetRefName, 'refs/heads/develop');
  assert.ok(post.description.length <= 4000);
  const existente = await crearPr(REPO, { origen: 'feature/ya-existe', destino: 'develop', titulo: 'X', descripcion: '' });
  assert.deepEqual([existente.id, existente.existente], [4, true]);
});

// Repositorio real con un remoto bare; la URL de origin apunta a Azure y el push va al bare.
function repo(t, nombre = 'proyecto', raizDada = null) {
  const raiz = raizDada ?? fs.mkdtempSync(path.join(os.tmpdir(), 'pdd-git-'));
  const proyecto = path.join(raiz, nombre);
  const bare = path.join(raiz, `${nombre === 'proyecto' ? 'remoto' : nombre}.git`);
  const g = (cwd, ...args) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  fs.mkdirSync(proyecto);
  g(raiz, 'init', '-q', '--bare', bare);
  g(proyecto, 'init', '-q', '-b', 'develop');
  g(proyecto, 'config', 'user.name', 'Prueba');
  g(proyecto, 'config', 'user.email', 'prueba@example.com');
  g(proyecto, 'config', 'core.autocrlf', 'false');
  fs.mkdirSync(path.join(proyecto, 'src'));
  fs.writeFileSync(path.join(proyecto, 'src', 'A.java'), 'class A {}\n');
  fs.writeFileSync(path.join(proyecto, 'README.md'), 'hola\n');
  g(proyecto, 'add', '.');
  g(proyecto, 'commit', '-q', '-m', 'inicio');
  g(proyecto, 'remote', 'add', 'origin', 'https://dev.azure.com/miorg/Mi%20Proyecto/_git/mi-repo');
  g(proyecto, 'remote', 'set-url', '--push', 'origin', bare);
  g(proyecto, 'push', '-q', 'origin', 'develop');
  if (!raizDada) t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  return { raiz, proyecto, bare, g };
}

function corridaLista(proyecto, f8 = 'ok') {
  const fases = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8'].map((id) => ({ id, agente: 'a', origen: 'usuario', omitida: ['F1', 'F4', 'F7'].includes(id), motivo: '' }));
  const e = crearCorrida({ proyecto, runId: '20260101-000000-aaaa', requerimiento: 'Agregar URL del PDF', rama: 'develop', config: { fases, general: { autonomia: 'supervisado', coberturaMinima: 80, reintentosMaximos: 2, umbralAmbiguedad: 0.3 } } });
  for (const id of ['F2', 'F3', 'F5', 'F6']) e.fases[id].estado = 'ok';
  e.fases.F8.estado = f8;
  e.estado = f8 === 'ok' ? 'lista_para_cierre' : 'detenida';
  e.item = { id: 77, tipo: 'Task', titulo: 'Agregar URL del PDF', url: 'u' };
  e.contratos = {
    F3: { data: { cambios: [{ archivo: 'src/A.java', accion: 'modificar', porque: 'exponer la URL' }], coberturaEstimada: 85 } },
    F5: { data: { archivos: [{ archivo: 'src/A.java', accion: 'modificar' }, { archivo: 'src/B.java', accion: 'crear' }] } },
    F6: { data: { pruebas: { total: 4, fallidas: 0 }, cobertura: 90 } },
    F8: { data: { hallazgos: [{ tipo: 'sugerencia', archivo: 'src/B.java', linea: 1, porque: 'nombre poco claro' }] } },
  };
  guardar(e);
  return e;
}

test('diff para el revisor incluye archivos nuevos completos y excluye los del pipeline', (t) => {
  const r = repo(t);
  fs.writeFileSync(path.join(r.proyecto, 'src', 'A.java'), 'class A { int x; }\n');
  fs.writeFileSync(path.join(r.proyecto, 'src', 'B.java'), 'class B {}\n');
  fs.mkdirSync(path.join(r.proyecto, '.pipeline-de-desarrollo'));
  fs.writeFileSync(path.join(r.proyecto, '.pipeline-de-desarrollo', 'x.json'), '{}');
  const d = diff(r.proyecto);
  assert.deepEqual(d.archivos.map((a) => `${a.estado} ${a.ruta}`).sort(), ['modificado src/A.java', 'nuevo src/B.java']);
  assert.match(d.texto, /\+class A \{ int x; \}/);
  assert.match(d.texto, /\+\+\+ b\/src\/B\.java\n@@ -0,0 \+1,2 @@\n\+class B \{\}/);
  assert.doesNotMatch(d.texto, /pipeline-de-desarrollo/);
});

test('PR de la corrida: rama de feature desde develop, commit solo de lo elegido, push y PR enlazado', async (t) => {
  const pedidos = await mock(t);
  const r = repo(t);
  process.env.PDD_HOME = path.join(r.raiz, 'datos');
  fs.writeFileSync(path.join(r.proyecto, 'src', 'A.java'), 'class A { String url; }\n');
  fs.writeFileSync(path.join(r.proyecto, 'src', 'B.java'), 'class B {}\n');
  fs.writeFileSync(path.join(r.proyecto, 'README.md'), 'cambio ajeno\n');
  const e = corridaLista(r.proyecto);
  assert.match(bloqueoPr(e), /falta la aceptación funcional/);
  registrarAceptacion(e, { criterios: { GLOBAL: { estado: 'ok' } }, por: 'ana' });

  const p = await prepararPr(e);
  assert.equal(p.error, null);
  assert.equal(p.origen, 'feature/77-agregar-url-del-pdf', 'develop es protegida: propone rama de feature');
  assert.equal(p.porDefecto, 'develop');
  assert.deepEqual(p.archivos.filter((a) => a.delRun).map((a) => a.ruta).sort(), ['src/A.java', 'src/B.java']);
  assert.equal(p.archivos.find((a) => a.ruta === 'README.md').delRun, false);
  assert.match(p.descripcion, /Cobertura: 90%/);
  assert.match(p.descripcion, /nombre poco claro/);

  await assert.rejects(() => crearPrCorrida(e, { destino: 'develop', origen: 'develop', archivos: ['src/A.java'] }), /misma/);
  await assert.rejects(() => crearPrCorrida(e, { destino: 'main', origen: 'develop', archivos: ['src/A.java'] }), /no subo cambios directo/);

  const pr = await crearPrCorrida(e, { destino: 'develop', origen: p.origen, titulo: p.titulo, archivos: ['src/A.java', 'src/B.java'] });
  assert.equal(pr.id, 5);
  assert.equal(r.g(r.proyecto, 'log', '-1', '--format=%s'), '77 Agregar URL del PDF');
  assert.deepEqual(r.g(r.proyecto, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort(), ['src/A.java', 'src/B.java']);
  assert.match(r.g(r.proyecto, 'status', '--porcelain'), /M README\.md/, 'el archivo no elegido queda sin commit');
  assert.ok(r.g(r.raiz, `--git-dir=${r.bare}`, 'branch', '--list', 'feature/77-agregar-url-del-pdf'), 'la rama quedó en el remoto');
  const post = pedidos.find((x) => x.metodo === 'POST').cuerpo;
  assert.deepEqual(post.workItemRefs, [{ id: '77' }]);
  assert.equal(post.sourceRefName, 'refs/heads/feature/77-agregar-url-del-pdf');
  const guardado = JSON.parse(fs.readFileSync(path.join(r.proyecto, '.pipeline-de-desarrollo', 'runs', e.runId, 'estado.json'), 'utf8'));
  assert.equal(guardado.pr.id, 5);
});

test('entrega sin PR: solo commit local, luego push; nunca a una rama protegida; el PR posterior sube la rama', async (t) => {
  await mock(t);
  const r = repo(t);
  process.env.PDD_HOME = path.join(r.raiz, 'datos');
  fs.writeFileSync(path.join(r.proyecto, 'src', 'A.java'), 'class A { String url; }\n');
  fs.writeFileSync(path.join(r.proyecto, 'README.md'), 'cambio ajeno\n');
  const e = corridaLista(r.proyecto);
  await assert.rejects(() => entregarCorrida(e, { modo: 'push', archivos: ['src/A.java'] }), /aceptación/);
  registrarAceptacion(e, { criterios: { GLOBAL: { estado: 'ok' } }, por: 'ana' });
  await assert.rejects(() => entregarCorrida(e, { modo: 'push', origen: 'develop', archivos: ['src/A.java'] }), /no subo cambios directo/);
  const rama = 'feature/77-agregar-url-del-pdf';
  const remota = () => r.g(r.raiz, `--git-dir=${r.bare}`, 'branch', '--list', rama);

  const c = await entregarCorrida(e, { modo: 'commit', archivos: ['src/A.java'] });
  assert.equal(c.rama, rama);
  assert.equal(r.g(r.proyecto, 'log', '-1', '--format=%s'), '77 Agregar URL del PDF');
  assert.match(r.g(r.proyecto, 'status', '--porcelain'), /M README\.md/);
  assert.equal(remota(), '', 'solo commit: la rama no se sube');

  const guardado = () => JSON.parse(fs.readFileSync(path.join(r.proyecto, '.pipeline-de-desarrollo', 'runs', e.runId, 'estado.json'), 'utf8'));
  const pr = await crearPrCorrida(guardado(), { destino: 'develop', archivos: [] });
  assert.equal(pr.id, 5);
  assert.ok(remota(), 'el PR después de un commit local sube la rama');
});

test('entrega con push: commit de lo elegido y push a la rama, sin PR', async (t) => {
  const pedidos = await mock(t);
  const r = repo(t);
  process.env.PDD_HOME = path.join(r.raiz, 'datos');
  fs.writeFileSync(path.join(r.proyecto, 'src', 'A.java'), 'class A { String url; }\n');
  const e = corridaLista(r.proyecto);
  registrarAceptacion(e, { criterios: { GLOBAL: { estado: 'ok' } }, por: 'ana' });
  const en = await entregarCorrida(e, { modo: 'push', origen: 'feature/solo-push', archivos: ['src/A.java'] });
  assert.equal(en.modo, 'push');
  assert.ok(r.g(r.raiz, `--git-dir=${r.bare}`, 'branch', '--list', 'feature/solo-push'));
  assert.equal(pedidos.filter((x) => x.metodo === 'POST').length, 0, 'no crea PR');
  assert.ok(fs.existsSync(path.join(r.proyecto, '.pipeline-de-desarrollo', 'runs', e.runId, 'entrega.json')));
});

test('corrida de varios repos: suma los editados, diff y verificación por repo, "Entregar todo" con la misma rama y sin tocar nada si uno no se puede', async (t) => {
  await mock(t);
  const back = repo(t, 'back');
  const front = repo(t, 'front', back.raiz);
  const ws = back.raiz;
  process.env.PDD_HOME = path.join(ws, 'datos');
  fs.writeFileSync(path.join(back.proyecto, 'src', 'A.java'), 'class A { String url; }\n');
  fs.writeFileSync(path.join(back.proyecto, 'build.gradle'), 'plugins {}\n');
  fs.writeFileSync(path.join(front.proyecto, 'package.json'), '{"scripts":{"test":"echo ok"}}\n');
  fs.writeFileSync(path.join(front.proyecto, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
  const e = corridaLista(ws);
  assert.equal(esMultiRepo(e), false);
  const nuevos = sumarRepos(e, [path.join(back.proyecto, 'src', 'A.java'), path.join(front.proyecto, 'package.json'), path.join(ws, 'notas.md'), path.join(back.proyecto, 'README.md')]);
  assert.deepEqual(nuevos.map(nombreRepo), ['back', 'front'], 'solo repos git, sin duplicar');
  guardar(e);
  assert.ok(esMultiRepo(e));

  const d = diffRepos(e);
  assert.match(d.texto, /\+\+\+ b\/back\/src\/A\.java/);
  assert.match(d.texto, /\+\+\+ b\/front\/package\.json/);
  assert.deepEqual([...new Set(d.archivos.map((a) => a.repo))], ['back', 'front']);
  assert.deepEqual(planVerificacion(e, 'F6').map((x) => `${x.nombre}:${x.comando.tipo}`), ['back:gradle', 'front:pnpm']);
  assert.match(planVerificacion(e, 'F5')[1].comando.cmd, /^pnpm run build --if-present$/);

  registrarAceptacion(e, { criterios: { GLOBAL: { estado: 'ok' } }, por: 'ana' });
  await assert.rejects(() => entregarTodo(e, { modo: 'push', origen: 'develop' }), /no subo cambios directo/);
  front.g(front.proyecto, 'remote', 'set-url', 'origin', 'https://github.com/x/front.git');
  await assert.rejects(() => entregarTodo(e, { modo: 'pr', destino: 'develop' }), /front: el remoto origin no es de Azure DevOps/);
  assert.equal(back.g(back.proyecto, 'rev-parse', '--abbrev-ref', 'HEAD'), 'develop', 'si un repo no se puede, no toca ninguno');
  assert.match(back.g(back.proyecto, 'status', '--porcelain'), /M src\/A\.java/);

  const r = await entregarTodo(e, { modo: 'push' });
  const rama = 'feature/77-agregar-url-del-pdf';
  assert.deepEqual(r.resultados.map((x) => `${x.repo}:${x.rama}`), [`back:${rama}`, `front:${rama}`]);
  for (const x of [back, front]) {
    assert.ok(x.g(x.raiz, `--git-dir=${x.bare}`, 'branch', '--list', rama), `la rama quedó en el remoto de ${path.basename(x.proyecto)}`);
    assert.equal(x.g(x.proyecto, 'log', '-1', '--format=%s'), '77 Agregar URL del PDF');
  }
  const g = JSON.parse(fs.readFileSync(path.join(ws, '.pipeline-de-desarrollo', 'runs', e.runId, 'estado.json'), 'utf8'));
  assert.equal(g.porRepo.back.entrega.modo, 'push');
  assert.equal(g.porRepo.front.entrega.rama, rama);
  assert.equal(g.entrega.repo, 'front');
  assert.equal(g.pr, undefined);
  const p = await prepararPr(g, [], { repo: 'back' });
  assert.equal(p.repo, 'back');
  assert.equal(p.entrega.rama, rama);
  assert.deepEqual(p.repos.map((x) => `${x.nombre}:${Boolean(x.entrega)}`), ['back:true', 'front:true']);
  await assert.rejects(() => prepararPr(g, [], { repo: 'otro' }), /no es parte de esta corrida/);
});

test('sin code review aprobado no hay PR', async (t) => {
  await mock(t);
  const r = repo(t);
  process.env.PDD_HOME = path.join(r.raiz, 'datos');
  const e = corridaLista(r.proyecto, 'fallo');
  assert.match((await prepararPr(e)).bloqueo, /detenida/);
  await assert.rejects(() => crearPrCorrida(e, { destino: 'develop', archivos: [] }), /detenida/);
});

test('F8: hallazgos tipo Sonar; el motivo del fallo dice dónde, por qué y cómo corregir', () => {
  const c = (data) => ({ fase: 'F8', status: 'completed', summary: 'review', data });
  assert.deepEqual(validar('F8', c({ hallazgos: [] })), []);
  assert.ok(validar('F8', c({ hallazgos: [{ tipo: 'corregir', linea: 3 }] })).length, 'corregir exige archivo y porqué');
  const r = evaluar('F8', c({ hallazgos: [
    { tipo: 'corregir', regla: 'webflux-block', archivo: 'src/H.java', linea: 42, porque: '.block() en el handler', comoCorregir: 'encadenar con flatMap' },
    { tipo: 'sugerencia', archivo: 'src/H.java', linea: 5, porque: 'nombre' },
  ] }), { coberturaMinima: 80 });
  assert.equal(r.resultado, 'fallo');
  assert.match(r.motivo, /1 hallazgo\(s\) para corregir/);
  assert.match(r.motivo, /src\/H\.java:42 \[webflux-block\] \.block\(\) en el handler → encadenar con flatMap/);
});

test('commit con un borrado que ya estaba en stage: no aborta el add y entra en el commit', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pdd-git-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const g = (...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8' });
  g('init', '-q', '-b', 'feature/x');
  g('config', 'user.email', 'a@b.c');
  g('config', 'user.name', 't');
  for (const n of ['a.md', 'b.csv', 'c.java']) fs.writeFileSync(path.join(d, n), n);
  g('add', '-A');
  g('commit', '-qm', 'base');
  g('rm', '-q', 'a.md');
  fs.rmSync(path.join(d, 'b.csv'));
  fs.writeFileSync(path.join(d, 'c.java'), 'cambio');
  fs.writeFileSync(path.join(d, 'd.java'), 'nuevo');
  await commitYPush(d, { rama: 'feature/x', archivos: ['a.md', 'b.csv', 'c.java', 'd.java'], mensaje: 'm', subir: false });
  assert.equal(g('show', '--name-status', '--format=', 'HEAD').stdout.trim().split(/\r?\n/).join(' '), 'D\ta.md D\tb.csv M\tc.java A\td.java');
  assert.equal(g('status', '--porcelain').stdout, '');
});
