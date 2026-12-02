// Aceptación funcional manual: antes del PR, el usuario prueba la funcionalidad y dice, criterio por criterio,
// si funciona, si no funciona (queda para revisión y solución) o si lo deja para después. Queda como evidencia.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { archivoEstado, dirCorrida, escribirJson } from './rutas.mjs';
import { criteriosDe, normalizarId } from './criterios.mjs';

export const GLOBAL = 'GLOBAL';
export const RESPUESTAS = { ok: 'funciona', no: 'no funciona: queda para revisión y solución', despues: 'se revisa después' };
const MANUAL = { cumple: '✅ cumple', 'no-cumple': '❌ no cumple', bloqueado: '⛔ bloqueado' };
const hayManual = (a) => Object.values(a.criterios ?? {}).some((c) => c.manual);
const cabecera = (conManual) => (conManual
  ? ['| Criterio | Resultado | Pruebas automáticas | Prueba manual (agente) | Nota |', '|---|---|---|---|---|']
  : ['| Criterio | Resultado | Pruebas automáticas | Nota |', '|---|---|---|---|']);

// Lo que se acepta: los criterios del work item (con el resultado de sus pruebas si F6 los cruzó) o uno global.
// Si el agente probador ya los probó (F9), cada criterio trae su veredicto como sugerencia; el usuario decide.
export function criteriosParaAceptar(e) {
  const cruzados = e.contratos?.F6?.data?.criteriosAceptacion ?? [];
  const porId = new Map(cruzados.filter((c) => c?.id).map((c) => [normalizarId(c.id), c]));
  const casos = (e.contratos?.F9?.data?.casos ?? []).filter((c) => c?.criterio);
  const manual = new Map(casos.map((c) => [normalizarId(c.criterio), { veredicto: c.veredicto, porque: c.porque ?? '', obtenido: c.obtenido ?? '', evidencias: c.evidencias?.length ?? 0 }]));
  const base = criteriosDe(e);
  let lista = base.map((c) => ({ id: c.id, titulo: c.titulo, texto: c.texto }));
  if (!lista.length) lista = [...porId.values()].map((c) => ({ id: normalizarId(c.id), titulo: c.titulo ?? '', texto: '' }));
  if (!lista.length) lista = casos.map((c) => ({ id: normalizarId(c.criterio), titulo: c.titulo ?? '', texto: c.esperado ?? '' }));
  if (!lista.length) return [{ id: GLOBAL, titulo: 'La funcionalidad pedida funciona como se esperaba', texto: '' }];
  return lista.map((c) => ({ ...c, pruebas: porId.get(c.id)?.estado ?? null, manual: manual.get(c.id) ?? null }));
}

export function bloqueoAceptacion(e) {
  if (!['lista_para_cierre', 'cerrada'].includes(e.estado)) return `la corrida está ${e.estado}: la aceptación se habilita cuando pasan todas las fases`;
  if (e.pr?.url) return 'el PR ya se creó';
  return null;
}

// datos = { criterios: { 'CA-01': { estado: 'ok'|'no'|'despues', nota } }, nota }
export function validarAceptacion(e, datos) {
  const bloqueo = bloqueoAceptacion(e);
  if (bloqueo) return { error: bloqueo };
  const lista = criteriosParaAceptar(e);
  const resp = datos?.criterios ?? {};
  const criterios = {};
  for (const c of lista) {
    const r = resp[c.id];
    if (!r || !RESPUESTAS[r.estado]) return { error: `falta indicar si ${c.id === GLOBAL ? 'la funcionalidad' : c.id} funciona` };
    const nota = String(r.nota ?? '').trim().slice(0, 2000);
    if (r.estado !== 'ok' && !nota) return { error: `${c.id === GLOBAL ? 'la funcionalidad' : c.id}: explica qué falla o por qué se deja para después` };
    criterios[c.id] = { titulo: c.titulo, estado: r.estado, nota, pruebas: c.pruebas ?? null, manual: c.manual?.veredicto ?? null };
  }
  const valores = Object.values(criterios);
  return {
    aceptacion: {
      criterios,
      aceptada: !valores.some((c) => c.estado === 'no'),
      pendientes: valores.filter((c) => c.estado !== 'ok').length,
      nota: String(datos?.nota ?? '').trim().slice(0, 4000),
      por: datos?.por || os.userInfo().username,
      fecha: new Date().toISOString(),
    },
  };
}

export function textoAceptacion(e, a) {
  const icono = { ok: '✅', no: '❌', despues: '⏭' };
  const conManual = hayManual(a);
  const lineas = [
    `# Aceptación funcional · corrida ${e.runId}`, '',
    `- **Resultado:** ${a.aceptada ? 'aceptada' : 'no aceptada: hay criterios que no funcionan'}${a.pendientes ? ` (${a.pendientes} criterio(s) no cerrados)` : ''}`,
    `- **Quién:** ${a.por}`, `- **Cuándo:** ${a.fecha}`,
    ...(e.item?.id ? [`- **Work item:** ${e.item.tipo} ${e.item.id} · ${e.item.titulo}`] : []),
    '', ...cabecera(conManual),
    ...Object.entries(a.criterios).map(([id, c]) => `| ${id === GLOBAL ? 'Funcionalidad' : id}${c.titulo ? ` — ${c.titulo.replace(/\|/g, '/')}` : ''} | ${icono[c.estado]} ${RESPUESTAS[c.estado]} | ${c.pruebas ?? '—'} |${conManual ? ` ${MANUAL[c.manual] ?? '—'} |` : ''} ${(c.nota || '').replace(/\r?\n/g, ' ').replace(/\|/g, '/')} |`),
  ];
  if (a.nota) lineas.push('', '## Observaciones', '', a.nota);
  return `${lineas.join('\n')}\n`;
}

// Guarda en el estado de la corrida (sin mover la corrida "actual") y deja aceptacion.json/.md como evidencia.
export function registrarAceptacion(e, datos) {
  const r = validarAceptacion(e, datos);
  if (r.error) return r;
  e.aceptacion = r.aceptacion;
  e.actualizada = r.aceptacion.fecha;
  escribirJson(archivoEstado(e.proyecto, e.runId), e);
  const dir = dirCorrida(e.proyecto, e.runId);
  fs.mkdirSync(dir, { recursive: true });
  escribirJson(path.join(dir, 'aceptacion.json'), r.aceptacion);
  fs.writeFileSync(path.join(dir, 'aceptacion.md'), textoAceptacion(e, r.aceptacion));
  return r;
}

// Tabla para la descripción del PR.
export function lineasPr(a) {
  if (!a) return [];
  const icono = { ok: '✅', no: '❌', despues: '⏭' };
  const conManual = hayManual(a);
  return [
    '### Aceptación funcional (manual)', '',
    `Probado por **${a.por}** el ${a.fecha.slice(0, 16).replace('T', ' ')}.${a.pendientes ? ` ${a.pendientes} criterio(s) quedan para después.` : ''}`, '',
    ...cabecera(conManual),
    ...Object.entries(a.criterios).map(([id, c]) => `| ${id === GLOBAL ? 'Funcionalidad' : id} | ${icono[c.estado]} ${c.estado === 'ok' ? 'funciona' : c.estado === 'despues' ? 'después' : 'no funciona'} | ${c.pruebas ?? '—'} |${conManual ? ` ${MANUAL[c.manual] ?? '—'} |` : ''} ${(c.nota || '').replace(/\r?\n/g, ' ').replace(/\|/g, '/')} |`),
    ...(a.nota ? ['', `> ${a.nota.replace(/\r?\n/g, '\n> ')}`] : []),
    '',
  ];
}
