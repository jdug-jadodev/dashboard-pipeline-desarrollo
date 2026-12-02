// Corridas de varios repositorios (p. ej. back y front en un mismo workspace): qué repos toca la corrida.
// Un repo se suma solo cuando la corrida edita un archivo dentro de él (detección automática).

import fs from 'node:fs';
import path from 'node:path';
import { diff } from './git.mjs';
import { normalizar } from './rutas.mjs';

const esRepo = (dir) => fs.existsSync(path.join(dir, '.git'));

// Raíz git del archivo (subiendo carpetas), o null si no está en un repositorio.
export function repoDe(ruta, base) {
  let dir = path.dirname(path.resolve(base ?? process.cwd(), String(ruta)));
  for (;;) {
    if (esRepo(dir)) return dir;
    const padre = path.dirname(dir);
    if (padre === dir) return null;
    dir = padre;
  }
}

// Repos de la corrida: el del proyecto (si es git) y los que se sumaron al editar, sin duplicados.
export function reposDe(e) {
  const vistos = new Map();
  const lista = [...(esRepo(e.proyecto) ? [e.proyecto] : []), ...(e.repos ?? [])];
  for (const r of lista) if (!vistos.has(normalizar(r))) vistos.set(normalizar(r), path.resolve(r));
  return [...vistos.values()];
}

export const esMultiRepo = (e) => reposDe(e).length > 1;

// Nombre corto y único del repo (nombre de su carpeta).
export const nombreRepo = (repo) => path.basename(path.resolve(repo));

export function buscarRepo(e, nombre) {
  const repos = reposDe(e);
  if (!nombre) return repos[0] ?? e.proyecto;
  return repos.find((r) => nombreRepo(r).toLowerCase() === String(nombre).toLowerCase() || normalizar(r) === normalizar(nombre)) ?? null;
}

// Suma a la corrida los repos de las rutas editadas. Devuelve los nuevos.
export function sumarRepos(e, rutas) {
  const previos = reposDe(e);
  const conocidos = new Set(previos.map(normalizar));
  const nuevos = [];
  for (const ruta of rutas ?? []) {
    if (!ruta) continue;
    const repo = repoDe(ruta, e.proyecto);
    if (!repo || conocidos.has(normalizar(repo))) continue;
    conocidos.add(normalizar(repo));
    nuevos.push(repo);
  }
  // e.repos queda con la lista completa (incluido el repo del proyecto) para mostrarla tal cual.
  if (nuevos.length) e.repos = [...previos, ...nuevos];
  return nuevos;
}

// Ruta de un archivo del repo vista desde el proyecto de la corrida (para cruzar con plan y eventos).
export const desdeProyecto = (e, repo, ruta) => path.relative(e.proyecto, path.join(repo, ruta)).replace(/\\/g, '/');

// Diff de todos los repos para el revisor; con varios repos cada archivo lleva el nombre de su repo.
export function diffRepos(e) {
  const repos = reposDe(e);
  if (repos.length <= 1) return diff(repos[0] ?? e.proyecto);
  const archivos = [];
  let texto = '';
  for (const repo of repos) {
    const d = diff(repo);
    const n = nombreRepo(repo);
    archivos.push(...d.archivos.map((a) => ({ ...a, repo: n })));
    if (!d.texto) continue;
    const conRepo = d.texto
      .replace(/^diff --git a\/(.*) b\/(.*)$/gm, `diff --git a/${n}/$1 b/${n}/$2`)
      .replace(/^--- a\//gm, `--- a/${n}/`)
      .replace(/^\+\+\+ b\//gm, `+++ b/${n}/`);
    texto += `\n# ===== repositorio ${n} (${repo}) =====\n${conRepo}\n`;
  }
  return { archivos, texto };
}
