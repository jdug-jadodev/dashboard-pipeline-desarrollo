// Verificación determinista de F5 (compila) y F6 (pruebas + cobertura) hecha por el pipeline,
// para agentes que no tienen terminal (p. ej. tools: [Bash] en Windows) o cuando no se confía en su reporte.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { RAIZ } from './rutas.mjs';
import { criteriosDe, cruzarCriterios } from './criterios.mjs';
import { cambios } from './git.mjs';
import { nombreRepo, repoDe, reposDe } from './repos.mjs';

const WINDOWS = process.platform === 'win32';
const OMITIR = new Set(['node_modules', '.git', '.gradle', '.idea', '.vscode', 'classes', 'libs', 'tmp', 'kotlin', 'generated', '.pipeline-de-desarrollo']);

function dentro(proyecto, ruta) {
  const abs = path.resolve(proyecto, String(ruta));
  const rel = path.relative(proyecto, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel.split(path.sep)[0] === '.git') return null;
  return abs;
}

// Archivo de otro repo del mismo workspace (p. ej. ../front/src/x.ts cuando la corrida está en el back).
function enRepoHermano(proyecto, ruta) {
  const abs = path.resolve(proyecto, String(ruta));
  const repo = repoDe(abs);
  if (!repo || path.dirname(repo) !== path.dirname(path.resolve(proyecto))) return null;
  return dentro(repo, path.relative(repo, abs));
}

// Crea las carpetas de los archivos que el plan (F3) marca como "crear"; un agente sin terminal no puede hacerlo.
export function prepararCarpetas(estado) {
  const creadas = [];
  for (const c of estado.contratos?.F3?.data?.cambios ?? []) {
    if (!/^crear$/i.test(c?.accion ?? '') || typeof c.archivo !== 'string') continue;
    const abs = dentro(estado.proyecto, c.archivo) ?? enRepoHermano(estado.proyecto, c.archivo);
    if (!abs) continue;
    const dir = path.dirname(abs);
    if (fs.existsSync(dir)) continue;
    fs.mkdirSync(dir, { recursive: true });
    creadas.push(path.relative(estado.proyecto, dir).replace(/\\/g, '/'));
  }
  return creadas;
}

// JVM de prueba por módulo: un cuarto de los núcleos, máximo 4 (los módulos también corren en paralelo).
const forks = () => Math.max(1, Math.min(4, Math.floor(os.cpus().length / 4)));

// modulos: carpetas de módulos Gradle a probar (rondas de ajuste); sin ellos, todos (Gradle omite los que no cambiaron).
export function comandoDe(proyecto, faseId, comandos = {}, { modulos } = {}) {
  const propio = faseId === 'F5' ? comandos.compilar : comandos.probar;
  if (propio) return { cmd: propio, tipo: 'config' };
  const existe = (f) => fs.existsSync(path.join(proyecto, f));
  if (['gradlew', 'gradlew.bat', 'build.gradle', 'build.gradle.kts'].some(existe)) {
    const g = envoltorio(proyecto, WINDOWS ? 'gradlew.bat' : 'gradlew') ?? 'gradle';
    const init = path.join(RAIZ, 'analisis', 'jacoco.init.gradle');
    const paralelo = comandos.paralelo !== false;
    if (faseId === 'F5') return { cmd: `${g} classes testClasses --console=plain${paralelo ? ' --parallel' : ''}`, tipo: 'gradle' };
    const extra = [paralelo && `--parallel -PpddForks=${forks()}`, modulos?.length && `"-PpddModulos=${modulos.join(';')}"`].filter(Boolean).join(' ');
    return { cmd: `${g} test jacocoTestReport --continue --console=plain --init-script "${init}"${extra ? ` ${extra}` : ''}`, tipo: 'gradle', ...(modulos?.length ? { modulos } : {}) };
  }
  if (existe('pom.xml')) {
    const m = envoltorio(proyecto, WINDOWS ? 'mvnw.cmd' : 'mvnw') ?? 'mvn';
    return { cmd: faseId === 'F5' ? `${m} -q test-compile` : `${m} test`, tipo: 'maven' };
  }
  if (existe('package.json')) {
    const pm = existe('pnpm-lock.yaml') ? 'pnpm' : 'npm';
    return { cmd: faseId === 'F5' ? `${pm} run build --if-present` : `${pm} test`, tipo: pm };
  }
  return null;
}

// Ruta absoluta: Copilot define NoDefaultCurrentDirectoryInExePath y cmd no busca en el directorio actual.
function envoltorio(proyecto, nombre) {
  const abs = path.join(proyecto, nombre);
  return fs.existsSync(abs) ? `"${abs}"` : null;
}

// ---- JDK: el que pide el proyecto, aunque JAVA_HOME apunte a otro ----

export function javaRequerida(proyecto) {
  const versiones = [];
  for (const archivo of ['build.gradle', 'build.gradle.kts', 'main.gradle', 'gradle.properties', 'pom.xml']) {
    let txt = '';
    try { txt = fs.readFileSync(path.join(proyecto, archivo), 'utf8'); } catch { continue; }
    const patrones = [
      /JavaVersion\.VERSION_(?:1_)?(\d+)/g,
      /JavaLanguageVersion\.of\(\s*(\d+)\s*\)/g,
      /(?:source|target)Compatibility\s*=\s*['"]?(?:1\.)?(\d+)/g,
      /<(?:java\.version|maven\.compiler\.(?:release|source)|release)>\s*(?:1\.)?(\d+)\s*</g,
    ];
    for (const re of patrones) for (const m of txt.matchAll(re)) versiones.push(Number(m[1]));
  }
  return versiones.length ? Math.max(...versiones) : null;
}

export function versionJdk(home) {
  try {
    const m = fs.readFileSync(path.join(home, 'release'), 'utf8').match(/JAVA_VERSION="(?:1\.)?(\d+)/);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

function jdksInstalados() {
  const raices = [path.join(os.homedir(), '.jdks'), path.join(os.homedir(), '.sdkman', 'candidates', 'java'), '/usr/lib/jvm', '/Library/Java/JavaVirtualMachines'];
  for (const pf of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
    for (const v of ['Java', 'Eclipse Adoptium', 'Microsoft', 'Amazon Corretto', 'Zulu', 'BellSoft', 'OpenJDK']) raices.push(path.join(pf, v));
  }
  const homes = Object.entries(process.env).filter(([k]) => /^(JAVA_HOME|JDK_HOME|JAVA_HOME_\d+.*)$/i.test(k)).map(([, v]) => v);
  for (const r of raices) {
    let dirs = [];
    try { dirs = fs.readdirSync(r, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { continue; }
    for (const d of dirs) homes.push(path.join(r, d.name), path.join(r, d.name, 'Contents', 'Home'));
  }
  return [...new Set(homes)].map((home) => ({ home, version: versionJdk(home) })).filter((j) => j.version);
}

// Devuelve { env, nota } para ejecutar con el JDK correcto, o {} si no hay que cambiar nada.
export function entornoJava(proyecto, javaHome) {
  const conHome = (home, nota) => ({ env: { JAVA_HOME: home, PATH: `${path.join(home, 'bin')}${path.delimiter}${process.env.PATH ?? ''}` }, nota });
  if (javaHome) return conHome(javaHome, `JAVA_HOME=${javaHome} (configurado)`);
  const requerida = javaRequerida(proyecto);
  if (!requerida) return {};
  const actual = process.env.JAVA_HOME ? versionJdk(process.env.JAVA_HOME) : null;
  if (actual === requerida) return {};
  const jdks = jdksInstalados();
  const elegido = jdks.find((j) => j.version === requerida) ?? jdks.filter((j) => j.version > requerida).sort((a, b) => a.version - b.version)[0];
  if (!elegido) return { nota: `el proyecto pide Java ${requerida} y no encontré ese JDK instalado (JAVA_HOME: ${process.env.JAVA_HOME || 'sin definir'})` };
  return conHome(elegido.home, `Java ${requerida} del proyecto: JAVA_HOME=${elegido.home}`);
}

// Fallos del entorno (no del código): no cuentan como intento del agente.
const ENTORNO = /no se reconoce como un comando|is not recognized as an internal or external command|command not found|JAVA_HOME is not set|JAVA_HOME is set to an invalid directory|invalid (?:source|target) release|release version \d+ not supported|Unsupported class file major version|requires? (?:at least )?Java \d+|Could not resolve (?:plugin|all files for configuration ':classpath')|Could not GET 'https?:|UnknownHostException|Connection (?:refused|timed out)/i;

export function fallaDeEntorno(r) {
  if (r.codigo === 9009 || r.codigo === 127) return true;
  return r.codigo !== 0 && r.cola.some((l) => ENTORNO.test(l));
}

export function ejecutar(cmd, cwd, log, { timeoutMs = Number(process.env.PDD_TIMEOUT_VERIFICAR) || 30 * 60 * 1000, env = {} } = {}) {
  return new Promise((resolve) => {
    const inicio = Date.now();
    const salida = fs.createWriteStream(log);
    salida.write(`$ ${cmd}\n`);
    const lineas = [];
    const guardar = (b) => {
      salida.write(b);
      lineas.push(...b.toString().split(/\r?\n/));
      if (lineas.length > 400) lineas.splice(0, lineas.length - 400);
    };
    const hijo = spawn(cmd, { cwd, shell: true, windowsHide: true, env: { ...process.env, CI: process.env.CI ?? 'true', ...env } });
    const reloj = setTimeout(() => {
      guardar(Buffer.from(`\n[pipeline-de-desarrollo] se agotó el tiempo (${Math.round(timeoutMs / 60000)} min)\n`));
      hijo.kill();
    }, timeoutMs);
    hijo.stdout.on('data', guardar);
    hijo.stderr.on('data', guardar);
    const fin = (codigo) => {
      clearTimeout(reloj);
      salida.end();
      resolve({ codigo: codigo ?? 1, duracionMs: Date.now() - inicio, cola: lineas.filter((l) => l.trim()) });
    };
    hijo.on('error', (e) => { guardar(Buffer.from(String(e.message))); fin(127); });
    hijo.on('close', fin);
  });
}

function buscar(dir, esObjetivo, profundidad = 0, hallados = []) {
  let entradas = [];
  try {
    entradas = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return hallados;
  }
  for (const e of entradas) {
    if (!e.isDirectory() || OMITIR.has(e.name)) continue;
    const ruta = path.join(dir, e.name);
    if (esObjetivo(e.name, ruta)) hallados.push(ruta);
    else if (profundidad < 8) buscar(ruta, esObjetivo, profundidad + 1, hallados);
  }
  return hallados;
}

function xmlRecientes(dirs, desde) {
  const archivos = [];
  const recorrer = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = path.join(d, e.name);
      if (e.isDirectory()) recorrer(r);
      else if (e.name.endsWith('.xml') && fs.statSync(r).mtimeMs >= desde) archivos.push(r);
    }
  };
  dirs.forEach((d) => { try { recorrer(d); } catch { /* sin acceso */ } });
  return archivos;
}

// Archivos generados desde que empezó la verificación (reportes de Karma, Jest, Vitest…), sin entrar a node_modules ni .git.
function archivosRecientes(dir, esObjetivo, desde, profundidad = 0, hallados = []) {
  let entradas = [];
  try {
    entradas = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return hallados;
  }
  for (const e of entradas) {
    const ruta = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!OMITIR.has(e.name) && profundidad < 8) archivosRecientes(ruta, esObjetivo, desde, profundidad + 1, hallados);
    } else if (esObjetivo(e.name)) {
      try { if (fs.statSync(ruta).mtimeMs >= desde) hallados.push(ruta); } catch { /* borrado */ }
    }
  }
  return hallados;
}

const attr = (tag, nombre) => Number(tag.match(new RegExp(`\\b${nombre}="(\\d+)"`))?.[1] ?? 0);
const desescapar = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function leerJUnit(textos) {
  const r = { total: 0, fallidas: 0, omitidas: 0, detalle: [], casos: [] };
  for (const t of textos) {
    for (const [tag] of t.matchAll(/<testsuite\b[^>]*>/g)) {
      r.total += attr(tag, 'tests');
      r.fallidas += attr(tag, 'failures') + attr(tag, 'errors');
      r.omitidas += attr(tag, 'skipped');
    }
    for (const m of t.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
      const f = (m[2] ?? '').match(/<(failure|error)\b(?:[^>]*\bmessage="([^"]*)")?/);
      const nombre = m[1].match(/\bname="([^"]*)"/)?.[1] ?? '?';
      const clase = m[1].match(/\bclassname="([^"]*)"/)?.[1] ?? '';
      r.casos.push({ clase, nombre: desescapar(nombre), estado: f ? 'fallo' : /<skipped\b/.test(m[2] ?? '') ? 'omitida' : 'ok' });
      if (!f) continue;
      r.detalle.push(`${clase ? `${clase}.` : ''}${desescapar(nombre)}: ${desescapar(f[2] ?? f[1]).slice(0, 200)}`);
    }
  }
  return r;
}

// Cobertura de líneas (JaCoCo XML): total y de los archivos cambiados en la corrida.
export function leerJacoco(textos, cambiados = []) {
  const sufijos = cambiados.map((a) => String(a).replace(/\\/g, '/')).filter((a) => !/(^|\/)src\/test\//.test(a));
  const total = { cubiertas: 0, perdidas: 0 };
  const propios = { cubiertas: 0, perdidas: 0 };
  const porClase = [];
  for (const t of textos) {
    for (const p of t.matchAll(/<package name="([^"]*)">([\s\S]*?)<\/package>/g)) {
      for (const s of p[2].matchAll(/<sourcefile name="([^"]*)">([\s\S]*?)<\/sourcefile>/g)) {
        const c = s[2].match(/<counter type="LINE" missed="(\d+)" covered="(\d+)"\s*\/>/);
        if (!c) continue;
        const [perdidas, cubiertas] = [Number(c[1]), Number(c[2])];
        total.cubiertas += cubiertas;
        total.perdidas += perdidas;
        const ruta = `${p[1]}/${s[1]}`;
        if (sufijos.some((a) => a.endsWith(`/${ruta}`) || a === ruta)) {
          propios.cubiertas += cubiertas;
          propios.perdidas += perdidas;
          porClase.push({ clase: s[1].replace(/\.\w+$/, ''), cobertura: pct(cubiertas, perdidas), lineas: cubiertas + perdidas });
        }
      }
    }
  }
  const medidas = total.cubiertas + total.perdidas;
  if (!medidas) return null;
  const hayPropios = propios.cubiertas + propios.perdidas > 0;
  return {
    cobertura: hayPropios ? pct(propios.cubiertas, propios.perdidas) : pct(total.cubiertas, total.perdidas),
    coberturaTotal: pct(total.cubiertas, total.perdidas),
    alcance: hayPropios ? 'archivos cambiados' : 'proyecto',
    coberturaPorClase: porClase,
  };
}

// Cobertura de líneas en formato lcov (Karma/Istanbul, Jest, Vitest): total y de los archivos cambiados.
export function leerLcov(textos, cambiados = [], repo = '') {
  const norm = (a) => String(a).replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const propiosRel = cambiados.map(norm).filter((a) => !/\.(spec|test)\.[jt]sx?$/.test(a));
  const total = { cubiertas: 0, perdidas: 0 };
  const propios = { cubiertas: 0, perdidas: 0 };
  const porClase = [];
  for (const t of textos) {
    for (const reg of t.split(/^end_of_record\s*$/m)) {
      const sf = reg.match(/^SF:(.+)$/m)?.[1]?.trim();
      const lf = Number(reg.match(/^LF:(\d+)/m)?.[1] ?? 0);
      const lh = Number(reg.match(/^LH:(\d+)/m)?.[1] ?? 0);
      if (!sf || !lf) continue;
      total.cubiertas += lh;
      total.perdidas += lf - lh;
      const rel = norm(repo && path.isAbsolute(sf) ? path.relative(repo, sf) : sf);
      if (propiosRel.some((a) => a === rel || a.endsWith(`/${rel}`))) {
        propios.cubiertas += lh;
        propios.perdidas += lf - lh;
        porClase.push({ clase: path.basename(sf.replace(/\\/g, '/')).replace(/\.\w+$/, ''), cobertura: pct(lh, lf - lh), lineas: lf });
      }
    }
  }
  if (!(total.cubiertas + total.perdidas)) return null;
  const hayPropios = propios.cubiertas + propios.perdidas > 0;
  return {
    cobertura: hayPropios ? pct(propios.cubiertas, propios.perdidas) : pct(total.cubiertas, total.perdidas),
    coberturaTotal: pct(total.cubiertas, total.perdidas),
    alcance: hayPropios ? 'archivos cambiados' : 'proyecto',
    coberturaPorClase: porClase,
  };
}

// Sin reportes: lo que imprimen Karma, Jest o Vitest al terminar.
export function resumenConsola(cola) {
  const texto = cola.join('\n').replace(/\x1b\[[\d;]*m/g, '');
  const ultimo = (re) => [...texto.matchAll(re)].pop();
  let pruebas = null;
  const karma = ultimo(/TOTAL:\s*(?:(\d+)\s+FAILED,\s*)?(\d+)\s+SUCCESS/g);
  const jest = ultimo(/^Tests:\s+(.*?(\d+) total)/gm);
  const vitest = ultimo(/^\s*Tests\s+(.*?)\((\d+)\)/gm);
  if (karma) pruebas = { total: Number(karma[1] ?? 0) + Number(karma[2]), fallidas: Number(karma[1] ?? 0) };
  else if (jest) pruebas = { total: Number(jest[2]), fallidas: Number(jest[1].match(/(\d+) failed/)?.[1] ?? 0) };
  else if (vitest) pruebas = { total: Number(vitest[2]), fallidas: Number(vitest[1].match(/(\d+) failed/)?.[1] ?? 0) };
  const lineas = ultimo(/^\s*Lines\s*:\s*([\d.]+)%/gm) ?? ultimo(/^All files\s*\|[^|]*\|[^|]*\|[^|]*\|\s*([\d.]+)/gm);
  return { pruebas, coberturaTotal: lineas ? Number(lineas[1]) : null };
}

function pct(cubiertas, perdidas) {
  const n = cubiertas + perdidas;
  return n ? Math.round((cubiertas / n) * 1000) / 10 : 0;
}

function errores(cola) {
  const utiles = cola.filter((l) => /error|FAILED|What went wrong|\.(java|kt|ts|js|py):\d+|Exception|BUILD FAILED/i.test(l));
  return (utiles.length ? utiles : cola).slice(-40).join('\n').slice(-4000);
}

function archivosCambiados(estado) {
  const de = (lista) => (Array.isArray(lista) ? lista : []).map((x) => (typeof x === 'string' ? x : x?.archivo)).filter(Boolean);
  return [...new Set([...de(estado.contratos?.F5?.data?.archivos), ...de(estado.contratos?.F3?.data?.cambios)])];
}

// Cada criterio de aceptación con las pruebas que lo verifican y su resultado real en JUnit.
export function criteriosVerificados(estado, casos) {
  const criterios = criteriosDe(estado);
  const mapeo = estado.contratos?.F6?.data?.criteriosAceptacion;
  if (!criterios.length && !mapeo?.length) return {};
  return { criteriosAceptacion: cruzarCriterios(criterios, mapeo, casos) };
}

// Para cuando el agente ejecutó las pruebas él mismo: se leen los reportes JUnit que dejó desde que empezó la fase.
export function evidenciaCriterios(estado, desde) {
  const dirs = [estado.proyecto, ...reposDe(estado)].filter((d, i, l) => l.indexOf(d) === i).flatMap((d) => buscar(d, (n) => n === 'test-results' || n === 'surefire-reports'));
  const textos = [...new Set(xmlRecientes(dirs, desde))].map((a) => fs.readFileSync(a, 'utf8'));
  return criteriosVerificados(estado, leerJUnit(textos).casos);
}

// Cambios en la raíz del build: afectan a todos los módulos.
const BUILD_RAIZ = /^(build|settings|main)\.gradle(\.kts)?$|^gradle\.properties$|^(gradle|buildSrc)\//;
const esGradle = (n) => /\.gradle(\.kts)?$/.test(n);

// Carpetas de los módulos Gradle que contienen los archivos cambiados; null = hay que probar todo.
export function modulosAfectados(repo, archivos) {
  const modulos = new Set();
  for (const a of archivos) {
    const rel = String(a).replace(/\\/g, '/').replace(/^\.\//, '');
    if (/^\.pipeline-de-desarrollo\//.test(rel) || /\.(md|txt|csv|png|jpe?g)$/i.test(rel)) continue;
    if (BUILD_RAIZ.test(rel)) return null;
    let dir = path.posix.dirname(rel);
    const tieneBuild = (d) => { try { return fs.readdirSync(path.join(repo, d)).some(esGradle); } catch { return false; } };
    while (dir !== '.' && !tieneBuild(dir)) dir = path.posix.dirname(dir);
    if (dir === '.') return null;
    modulos.add(dir);
  }
  return modulos.size ? [...modulos].sort() : null;
}

// En una ronda de ajuste la suite completa ya pasó: basta con las pruebas de los módulos que se tocaron.
function modulosDeAjuste(estado, repo, faseId, completo) {
  if (faseId !== 'F6' || completo || !estado.ajustes?.length || estado.comandos?.pruebasAjuste === 'completas') return null;
  return modulosAfectados(repo, cambios(repo).map((c) => c.ruta));
}

// Qué verificar: un solo comando en el proyecto o, si la corrida tocó varios repos, uno por repo con cambios.
export function planVerificacion(estado, faseId, { completo = false } = {}) {
  const repos = reposDe(estado);
  const propio = faseId === 'F5' ? estado.comandos?.compilar : estado.comandos?.probar;
  const comandoEn = (repo, comandos) => {
    const base = comandoDe(repo, faseId, comandos);
    const modulos = base?.tipo === 'gradle' ? modulosDeAjuste(estado, repo, faseId, completo) : null;
    return modulos ? comandoDe(repo, faseId, comandos, { modulos }) : base;
  };
  if (repos.length <= 1 || (propio && !repos.some((r) => path.resolve(r) === path.resolve(estado.proyecto)))) {
    const comando = comandoEn(estado.proyecto, estado.comandos);
    return comando ? [{ repo: estado.proyecto, comando }] : [];
  }
  const conCambios = repos.filter((r) => cambios(r).length);
  return (conCambios.length ? conCambios : repos).map((repo) => {
    const comando = comandoEn(repo, path.resolve(repo) === path.resolve(estado.proyecto) ? estado.comandos : { paralelo: estado.comandos?.paralelo });
    return { repo, nombre: nombreRepo(repo), comando };
  }).filter((p) => p.comando);
}

async function medir(estado, faseId, comando, log, repo) {
  const inicio = Date.now() - 2000;
  const java = ['npm', 'pnpm'].includes(comando.tipo) ? {} : entornoJava(repo, estado.comandos?.javaHome);
  const r = await ejecutar(comando.cmd, repo, log, { env: java.env ?? {} });
  const base = { comando: comando.cmd, codigo: r.codigo, duracionMs: r.duracionMs, log, fecha: new Date().toISOString(), ...(java.nota ? { java: java.nota } : {}), ...(comando.modulos ? { modulos: comando.modulos } : {}) };
  if (fallaDeEntorno(r) || faseId === 'F5') return { r, base, java };
  const dirsPruebas = buscar(repo, (n) => n === 'test-results' || n === 'surefire-reports');
  const dirsCobertura = buscar(repo, (n, ruta) => n === 'jacoco' && /[\\/](reports|site)$/.test(path.dirname(ruta)));
  const leer = (archivos) => [...new Set(archivos)].map((a) => fs.readFileSync(a, 'utf8'));
  const js = ['npm', 'pnpm'].includes(comando.tipo) || fs.existsSync(path.join(repo, 'package.json'));
  // JS: el reporte JUnit puede quedar en cualquier carpeta (karma-junit-reporter, jest-junit…).
  const xmls = [...xmlRecientes(dirsPruebas, inicio), ...(js ? archivosRecientes(repo, (n) => n.endsWith('.xml'), inicio) : [])];
  let pruebas = leerJUnit(leer(xmls));
  let cobertura = leerJacoco(leer(xmlRecientes(dirsCobertura, inicio)), archivosCambiados(estado));
  if (!cobertura && js) cobertura = leerLcov(leer(archivosRecientes(repo, (n) => n === 'lcov.info', inicio)), archivosCambiados(estado), repo);
  const consola = (!pruebas.total || !cobertura) ? resumenConsola(r.cola) : null;
  if (!pruebas.total && consola?.pruebas) pruebas = { ...pruebas, ...consola.pruebas, omitidas: 0, fuente: 'consola' };
  if (!cobertura && consola?.coberturaTotal != null) cobertura = { cobertura: consola.coberturaTotal, coberturaTotal: consola.coberturaTotal, alcance: 'proyecto', coberturaPorClase: [] };
  return { r, base, java, pruebas, cobertura };
}

export async function verificarFase(estado, faseId, comando, log) {
  return verificarRepos(estado, faseId, [{ repo: estado.proyecto, comando }], log);
}

// Ejecuta la verificación en cada repo (en orden) y la consolida: la fase pasa solo si pasa en todos.
export async function verificarRepos(estado, faseId, lista, log) {
  const varios = lista.length > 1;
  const medidas = [];
  for (const item of lista) {
    const archivoLog = varios ? log.replace(/(\.log)?$/, `.${item.nombre ?? nombreRepo(item.repo)}.log`) : log;
    const m = await medir(estado, faseId, item.comando, archivoLog, item.repo);
    medidas.push({ ...m, nombre: item.nombre ?? nombreRepo(item.repo) });
    if (fallaDeEntorno(m.r)) {
      const donde = varios ? ` en ${m.nombre ?? item.nombre}` : '';
      return { entorno: true, motivo: `falla del entorno${donde}, no del código`, detalle: [m.java.nota, errores(m.r.cola)].filter(Boolean).join('\n'), verificacion: m.base };
    }
  }
  const etiqueta = (m, texto) => (varios ? `[${m.nombre}] ${texto}` : texto);
  const comandoTxt = medidas.map((m) => etiqueta(m, m.base.comando)).join(' ; ');
  const base = varios
    ? {
      comando: comandoTxt, codigo: medidas.find((m) => m.r.codigo !== 0)?.r.codigo ?? 0, duracionMs: medidas.reduce((s, m) => s + m.r.duracionMs, 0),
      log: (medidas.find((m) => m.r.codigo !== 0) ?? medidas[0]).base.log, fecha: new Date().toISOString(),
      repos: medidas.map((m) => ({ repo: m.nombre, comando: m.base.comando, codigo: m.r.codigo, log: m.base.log, duracionMs: m.r.duracionMs })),
    }
    : medidas[0].base;
  const reposData = (extra) => (varios ? { repos: medidas.map((m) => ({ repo: m.nombre, comando: m.base.comando, ...extra(m) })) } : {});
  if (faseId === 'F5') {
    const malos = medidas.filter((m) => m.r.codigo !== 0);
    const ok = !malos.length;
    return {
      ev: ok
        ? { resultado: 'ok', motivo: varios ? `compila en ${medidas.map((m) => m.nombre).join(', ')} (verificado por el pipeline)` : 'compila (verificado por el pipeline)' }
        : { resultado: 'fallo', motivo: varios ? `no compila en ${malos.map((m) => m.nombre).join(', ')} (verificado por el pipeline)` : 'no compila (verificado por el pipeline)', detalle: malos.map((m) => etiqueta(m, errores(m.r.cola))).join('\n\n') },
      verificacion: { ...base, data: { compila: ok, comando: comandoTxt, verificadoPor: 'pipeline-de-desarrollo', ...reposData((m) => ({ compila: m.r.codigo === 0 })) } },
    };
  }
  const pruebas = { total: 0, fallidas: 0, omitidas: 0, detalle: [], casos: [] };
  for (const m of medidas) {
    pruebas.total += m.pruebas.total;
    pruebas.fallidas += m.pruebas.fallidas;
    pruebas.omitidas += m.pruebas.omitidas;
    pruebas.detalle.push(...m.pruebas.detalle.map((d) => etiqueta(m, d)));
    pruebas.casos.push(...m.pruebas.casos);
  }
  const soloModulos = medidas.flatMap((m) => (m.base.modulos ?? []).map((x) => etiqueta(m, x)));
  const medidasCob = medidas.filter((m) => m.cobertura);
  // Con varios repos la cobertura de la corrida es la del repo más bajo: cada repo debe cumplir la mínima.
  const peor = medidasCob.reduce((a, m) => (!a || m.cobertura.cobertura < a.cobertura.cobertura ? m : a), null);
  const cobertura = peor && {
    cobertura: peor.cobertura.cobertura,
    coberturaTotal: varios ? Math.min(...medidasCob.map((m) => m.cobertura.coberturaTotal)) : peor.cobertura.coberturaTotal,
    alcance: varios ? `${peor.cobertura.alcance}, repo ${peor.nombre}` : peor.cobertura.alcance,
    coberturaPorClase: medidasCob.flatMap((m) => m.cobertura.coberturaPorClase.map((c) => (varios ? { ...c, repo: m.nombre } : c))),
  };
  const data = {
    pruebas: { total: pruebas.total, fallidas: pruebas.fallidas, omitidas: pruebas.omitidas },
    cobertura: cobertura?.cobertura ?? null,
    ...(cobertura ? { coberturaTotal: cobertura.coberturaTotal, alcanceCobertura: cobertura.alcance, coberturaPorClase: cobertura.coberturaPorClase } : {}),
    ...(pruebas.detalle.length ? { fallidasDetalle: pruebas.detalle.slice(0, 30) } : {}),
    ...criteriosVerificados(estado, pruebas.casos),
    comando: comandoTxt,
    verificadoPor: 'pipeline-de-desarrollo',
    ...(soloModulos.length ? { alcancePruebas: `módulos afectados por el ajuste: ${soloModulos.join(', ')}` } : {}),
    ...reposData((m) => ({
      pruebas: { total: m.pruebas.total, fallidas: m.pruebas.fallidas, omitidas: m.pruebas.omitidas ?? 0 },
      cobertura: m.cobertura?.cobertura ?? null, coberturaTotal: m.cobertura?.coberturaTotal ?? null, alcanceCobertura: m.cobertura?.alcance ?? null,
      codigo: m.r.codigo, log: path.basename(m.base.log), duracionMs: m.r.duracionMs,
    })),
  };
  const minima = estado.coberturaMinima ?? 0;
  const conCodigo = medidas.find((m) => m.r.codigo !== 0);
  let ev;
  if (pruebas.fallidas > 0) ev = { resultado: 'fallo', motivo: `${pruebas.fallidas} de ${pruebas.total} pruebas fallan`, detalle: pruebas.detalle.slice(0, 15).join('\n') };
  else if (conCodigo) ev = { resultado: 'fallo', motivo: `${pruebas.total ? `el comando de pruebas terminó con código ${conCodigo.r.codigo}` : 'las pruebas no se ejecutaron'}${varios ? ` (repo ${conCodigo.nombre})` : ''}`, detalle: errores(conCodigo.r.cola) };
  else if (cobertura && cobertura.cobertura < minima) ev = { resultado: 'fallo', motivo: `cobertura ${cobertura.cobertura}% (${cobertura.alcance}) < mínima ${minima}%`, detalle: cobertura.coberturaPorClase.map((c) => `${c.repo ? `[${c.repo}] ` : ''}${c.clase}: ${c.cobertura}%`).join('\n') };
  else {
    const notas = [pruebas.total ? `${pruebas.total} pruebas verdes` : 'pruebas en verde (sin reporte JUnit)', cobertura ? `cobertura ${cobertura.cobertura}% (${cobertura.alcance})` : 'cobertura no medida (sin reporte JaCoCo)'];
    if (varios) notas.push(`repos: ${medidas.map((m) => m.nombre).join(', ')}`);
    if (soloModulos.length) notas.push(`solo módulos afectados por el ajuste (${soloModulos.join(', ')}); suite completa: pdd verificar --fase F6 --completo`);
    const ca = data.criteriosAceptacion;
    if (ca?.length) notas.push(`${ca.filter((c) => c.estado === 'verificado').length} de ${ca.length} criterios verificados con pruebas`);
    ev = { resultado: 'ok', motivo: `${notas.join(', ')} · verificado por el pipeline` };
  }
  return { ev, verificacion: { ...base, data } };
}
