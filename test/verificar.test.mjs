import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comandoDe, entornoJava, javaRequerida, leerJacoco, leerJUnit, leerLcov, modulosAfectados, resumenConsola } from '../lib/verificar.mjs';
import { proyectoTemporal } from './util.mjs';

test('lee JUnit (fallidas con detalle) y JaCoCo (cobertura de los archivos cambiados, sin contar los de test)', () => {
  const junit = leerJUnit([
    '<testsuite tests="3" failures="1" errors="0" skipped="1"><testcase classname="a.BTest" name="ok"/><testcase classname="a.BTest" name="vacio"><failure message="esperaba &quot;400&quot;"/></testcase></testsuite>',
    '<testsuite tests="2" failures="0" errors="1" skipped="0"><testcase classname="a.CTest" name="x"><error/></testcase></testsuite>',
  ]);
  assert.deepEqual({ total: junit.total, fallidas: junit.fallidas, omitidas: junit.omitidas }, { total: 5, fallidas: 2, omitidas: 1 });
  assert.deepEqual(junit.detalle, ['a.BTest.vacio: esperaba "400"', 'a.CTest.x: error']);

  const xml = '<report><package name="sura/x"><sourcefile name="Validador.java"><counter type="LINE" missed="1" covered="9"/></sourcefile><sourcefile name="Otro.java"><counter type="LINE" missed="30" covered="10"/></sourcefile></package></report>';
  const c = leerJacoco([xml], ['domain/src/main/java/sura/x/Validador.java', 'domain/src/test/java/sura/x/ValidadorTest.java']);
  assert.equal(c.cobertura, 90);
  assert.equal(c.coberturaTotal, 38);
  assert.equal(c.alcance, 'archivos cambiados');
  assert.deepEqual(c.coberturaPorClase, [{ clase: 'Validador', cobertura: 90, lineas: 10 }]);
  assert.equal(leerJacoco([xml], []).alcance, 'proyecto');
  assert.equal(leerJacoco(['<report/>']), null);
});

test('front: cobertura lcov de los archivos cambiados (rutas absolutas o relativas, sin specs) y resumen de consola de Karma/Jest/Vitest', () => {
  const repo = path.resolve('/ws/front');
  const lcov = [
    `SF:${path.join(repo, 'src', 'app', 'a.component.ts')}\nLF:10\nLH:9\nend_of_record`,
    'SF:src\\app\\a.component.spec.ts\nLF:20\nLH:20\nend_of_record',
    'SF:src/app/otro.ts\nLF:10\nLH:1\nend_of_record',
  ].join('\n');
  const c = leerLcov([lcov], ['../front/src/app/a.component.ts', 'front/src/app/a.component.spec.ts'], repo);
  assert.deepEqual(c, { cobertura: 90, coberturaTotal: 75, alcance: 'archivos cambiados', coberturaPorClase: [{ clase: 'a.component', cobertura: 90, lineas: 10 }] });
  assert.equal(leerLcov(['TN:\nend_of_record'], [], repo), null);

  assert.deepEqual(resumenConsola(['\x1b[32mTOTAL: 3 FAILED, 97 SUCCESS\x1b[39m', 'Lines        : 95.33% ( 13428/14085 )']), { pruebas: { total: 100, fallidas: 3 }, coberturaTotal: 95.33 });
  assert.deepEqual(resumenConsola(['Tests:       1 failed, 11 passed, 12 total', 'All files |   81.2 |  70 |  90 |   83.5 |']), { pruebas: { total: 12, fallidas: 1 }, coberturaTotal: 83.5 });
  assert.deepEqual(resumenConsola(['      Tests  8 passed (8)']), { pruebas: { total: 8, fallidas: 0 }, coberturaTotal: null });
  assert.deepEqual(resumenConsola(['nada']), { pruebas: null, coberturaTotal: null });
});

test('usa el JDK que pide el proyecto aunque JAVA_HOME apunte a otro, y el wrapper con ruta absoluta', (t) => {
  const p = proyectoTemporal();
  const previo = { JAVA_HOME: process.env.JAVA_HOME, USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, ProgramFiles: process.env.ProgramFiles };
  t.after(() => { for (const [k, v] of Object.entries(previo)) (v === undefined ? delete process.env[k] : (process.env[k] = v)); p.limpiar(); });
  const jdk = (dir, version) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'release'), `JAVA_VERSION="${version}"\n`); return dir; };
  process.env.USERPROFILE = process.env.HOME = p.raiz;
  process.env.ProgramFiles = path.join(p.raiz, 'pf');
  process.env.JAVA_HOME = jdk(path.join(p.raiz, 'pf', 'Java', 'jdk-17'), '17.0.2');
  const jdk21 = jdk(path.join(p.raiz, '.jdks', 'ms-21.0.10'), '21.0.10');
  jdk(path.join(p.raiz, '.jdks', 'jdk-24'), '24');

  assert.deepEqual(entornoJava(p.proyecto), {}, 'sin versión declarada no cambia nada');
  fs.writeFileSync(path.join(p.proyecto, 'main.gradle'), 'java {\n  sourceCompatibility = JavaVersion.VERSION_21\n}\n');
  assert.equal(javaRequerida(p.proyecto), 21);
  const r = entornoJava(p.proyecto);
  assert.equal(r.env.JAVA_HOME, jdk21);
  assert.ok(r.env.PATH.startsWith(path.join(jdk21, 'bin')));
  assert.equal(entornoJava(p.proyecto, 'C:\\jdk-propio').env.JAVA_HOME, 'C:\\jdk-propio', 'java-home de la config manda');

  fs.writeFileSync(path.join(p.proyecto, 'gradlew.bat'), '');
  fs.writeFileSync(path.join(p.proyecto, 'gradlew'), '');
  assert.ok(comandoDe(p.proyecto, 'F5').cmd.startsWith(`"${p.proyecto}`), 'Copilot define NoDefaultCurrentDirectoryInExePath');
});

test('ronda de ajuste: solo los módulos Gradle tocados; la raíz del build o archivos fuera de módulos exigen la suite completa', () => {
  const p = proyectoTemporal();
  const r = p.proyecto;
  for (const [dir, archivo] of [['.', 'build.gradle'], ['domain/usecase', 'build.gradle'], ['infra/web', 'web.gradle']]) {
    fs.mkdirSync(path.join(r, dir, 'src/main/java/x'), { recursive: true });
    fs.writeFileSync(path.join(r, dir, archivo), '');
  }
  fs.writeFileSync(path.join(r, 'gradlew.bat'), '');
  fs.writeFileSync(path.join(r, 'gradlew'), '');
  assert.deepEqual(modulosAfectados(r, ['infra/web/src/main/java/x/A.java', 'domain/usecase/src/test/java/x/BTest.java', 'domain\\usecase\\src\\main\\java\\x\\B.java', 'NOTAS.md', '.pipeline-de-desarrollo/runs/x.json']), ['domain/usecase', 'infra/web']);
  assert.equal(modulosAfectados(r, ['domain/usecase/src/main/java/x/B.java', 'settings.gradle']), null);
  assert.equal(modulosAfectados(r, ['lombok.config']), null);
  assert.equal(modulosAfectados(r, ['README.md']), null);
  const c = comandoDe(r, 'F6', {}, { modulos: ['domain/usecase', 'infra/web'] });
  assert.match(c.cmd, / --parallel -PpddForks=\d+ "-PpddModulos=domain\/usecase;infra\/web"$/);
  assert.deepEqual(c.modulos, ['domain/usecase', 'infra/web']);
  assert.doesNotMatch(comandoDe(r, 'F6', { paralelo: false }).cmd, /parallel|pddModulos/);
});
