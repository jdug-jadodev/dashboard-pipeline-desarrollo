import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUERTO = Number(process.env.PDD_PUERTO) || 4319;

export function dirDatos() {
  return process.env.PDD_HOME || path.join(os.homedir(), '.pipeline-de-desarrollo');
}

export function dirEventos() {
  return path.join(dirDatos(), 'eventos');
}

export function archivoCorridas() {
  return path.join(dirDatos(), 'corridas.json');
}

export function dirProyecto(proyecto) {
  return path.join(proyecto, '.pipeline-de-desarrollo');
}

export function dirCorrida(proyecto, runId) {
  return path.join(dirProyecto(proyecto), 'runs', runId);
}

export function archivoActual(proyecto) {
  return path.join(dirProyecto(proyecto), 'actual.json');
}

export function archivoEstado(proyecto, runId) {
  return path.join(dirCorrida(proyecto, runId), 'estado.json');
}

export function leerJson(archivo, porDefecto = null) {
  try {
    return JSON.parse(fs.readFileSync(archivo, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return porDefecto;
  }
}

export function escribirJson(archivo, datos) {
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const tmp = `${archivo}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(datos, null, 2));
  try {
    fs.renameSync(tmp, archivo);
  } catch {
    fs.writeFileSync(archivo, JSON.stringify(datos, null, 2));
    fs.rmSync(tmp, { force: true });
  }
}

export function normalizar(ruta) {
  return path.resolve(ruta).replace(/[\\/]+$/, '').toLowerCase();
}

// Busca la raíz del repositorio subiendo desde `desde` hasta encontrar .git.
export function raizProyecto(desde) {
  let dir = path.resolve(desde || process.cwd());
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const padre = path.dirname(dir);
    if (padre === dir) return path.resolve(desde || process.cwd());
    dir = padre;
  }
}
