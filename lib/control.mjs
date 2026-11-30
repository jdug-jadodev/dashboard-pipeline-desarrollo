// Órdenes del usuario desde el dashboard. El servidor escribe control.json y el hook escribe entregas.json:
// así nunca hay dos procesos escribiendo el mismo archivo.

import crypto from 'node:crypto';
import path from 'node:path';
import { dirCorrida, escribirJson, leerJson } from './rutas.mjs';

const MAX_TEXTO = 2000;
const archivo = (e, nombre) => path.join(dirCorrida(e.proyecto, e.runId), nombre);
const vacio = () => ({ instrucciones: [], pausa: null, escritura: null });

export function leerControl(e) {
  return { ...vacio(), ...leerJson(archivo(e, 'control.json'), {}) };
}

export function leerEntregas(e) {
  return leerJson(archivo(e, 'entregas.json'), {});
}

function modificar(e, fn) {
  const c = leerControl(e);
  fn(c);
  escribirJson(archivo(e, 'control.json'), c);
  return c;
}

export function agregarInstruccion(e, texto, por = 'dashboard') {
  const limpio = String(texto ?? '').trim().slice(0, MAX_TEXTO);
  if (!limpio) throw new Error('la instrucción está vacía');
  const nueva = { id: crypto.randomBytes(4).toString('hex'), texto: limpio, por, fecha: new Date().toISOString(), faseActiva: e.faseActiva ?? null };
  modificar(e, (c) => c.instrucciones.push(nueva));
  return nueva;
}

export function pausar(e, nota = '') {
  return modificar(e, (c) => { c.pausa = { fecha: new Date().toISOString(), nota: String(nota).slice(0, 300) }; });
}

export function reanudar(e) {
  return modificar(e, (c) => { c.pausa = null; });
}

// Permiso que solo da el usuario (dashboard o su terminal): los agentes pueden escribir documentación
// (.md, diagramas) en cualquier fase y entre fases. El código sigue gobernado por las fases.
export function permitirEscritura(e, por = 'dashboard', nota = '') {
  return modificar(e, (c) => { c.escritura = { nivel: 'docs', por, fecha: new Date().toISOString(), nota: String(nota).slice(0, 300) }; });
}

export function revocarEscritura(e) {
  return modificar(e, (c) => { c.escritura = null; });
}

export function instruccionesConEstado(e) {
  const entregas = leerEntregas(e);
  return leerControl(e).instrucciones.map((i) => ({ ...i, entregada: entregas[i.id] ?? null }));
}

export function pendientes(e) {
  return instruccionesConEstado(e).filter((i) => !i.entregada);
}

export function marcarEntregadas(e, lista, info) {
  if (!lista.length) return;
  const entregas = leerEntregas(e);
  for (const i of lista) entregas[i.id] = { fecha: new Date().toISOString(), ...info };
  escribirJson(archivo(e, 'entregas.json'), entregas);
}

export function textoInstrucciones(lista) {
  return lista.map((i) => `- ${i.texto}`).join('\n');
}
