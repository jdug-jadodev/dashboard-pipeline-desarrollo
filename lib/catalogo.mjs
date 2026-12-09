// Catálogo de agentes del equipo (catalogo-agentes/): los instala con sus skills en un proyecto, sin pisar lo que ya tenga.

import fs from 'node:fs';
import path from 'node:path';
import { RAIZ } from './rutas.mjs';

export const DIR_CATALOGO = path.join(RAIZ, 'catalogo-agentes');

export function leerCatalogo(dir = DIR_CATALOGO) {
  const c = JSON.parse(fs.readFileSync(path.join(dir, 'catalogo.json'), 'utf8'));
  return { ...c, dir };
}

// Archivos y carpetas que necesita un agente: [origen en el catálogo, destino relativo al proyecto].
export function piezas(cat, nombre) {
  const a = cat.agentes[nombre];
  const comunes = cat.comunes?.[a.origen] ?? {};
  const base = `.${a.origen}`;
  const lista = a.archivos.map((x) => [path.join(a.origen, 'agents', x), path.join(base, 'agents', x)]);
  for (const s of [...new Set([...a.skills, ...(comunes.skills ?? [])])]) lista.push([path.join(a.origen, 'skills', s), path.join(base, 'skills', s)]);
  if (a.contracts ?? comunes.contracts) lista.push([path.join(a.origen, 'contracts'), path.join(base, 'contracts')]);
  return lista;
}

export function estadoEn(cat, proyecto) {
  return Object.entries(cat.agentes).map(([nombre, a]) => {
    const ps = piezas(cat, nombre);
    const faltan = ps.filter(([, d]) => !fs.existsSync(path.join(proyecto, d))).map(([, d]) => d);
    return { nombre, origen: a.origen, descripcion: a.descripcion, instalado: !faltan.length, faltan };
  });
}

// Copia lo que falte; lo existente solo se reemplaza con forzar (y entonces se reemplaza completo).
export function instalarAgentes(cat, proyecto, nombres, { forzar = false } = {}) {
  const desconocidos = nombres.filter((n) => !cat.agentes[n]);
  if (desconocidos.length) throw new Error(`no están en el catálogo: ${desconocidos.join(', ')} (hay: ${Object.keys(cat.agentes).join(', ')})`);
  const copiados = [];
  const omitidos = [];
  const vistos = new Set();
  for (const n of nombres) {
    for (const [o, d] of piezas(cat, n)) {
      if (vistos.has(d)) continue;
      vistos.add(d);
      const destino = path.join(proyecto, d);
      if (fs.existsSync(destino) && !forzar) { omitidos.push(d); continue; }
      fs.rmSync(destino, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.cpSync(path.join(cat.dir, o), destino, { recursive: true });
      copiados.push(d);
    }
  }
  return { copiados, omitidos };
}
