// Proyecto, corrida activa, configuración (.env, datos.yml, datos-prueba.yml) y registro de evidencia.
import fs from 'node:fs';
import path from 'node:path';
import { cargarActual } from '../../lib/estado.mjs';
import { dirProyecto, raizProyecto } from '../../lib/rutas.mjs';
import { ARCHIVOS, dirEvidencia } from '../../lib/pruebas-manuales.mjs';
import { parsearDatos, parsearEnv, secretosDe } from './reglas.mjs';

const leer = (archivo) => (fs.existsSync(archivo) ? fs.readFileSync(archivo, 'utf8') : null);

export function proyectoDe(arg) {
  return raizProyecto(arg || process.env.PDD_PROYECTO || process.cwd());
}

export function cargar(proyecto) {
  const dir = dirProyecto(proyecto);
  const envTexto = leer(path.join(dir, ARCHIVOS.env));
  const env = envTexto ? parsearEnv(envTexto) : null;
  const datosTexto = leer(path.join(dir, ARCHIVOS.datos));
  const corrida = cargarActual(proyecto);
  return {
    proyecto,
    env,
    secretos: env ? secretosDe(env) : [],
    datos: datosTexto ? parsearDatos(datosTexto) : null,
    datosPrueba: leer(path.join(dir, ARCHIVOS.datosPrueba)),
    runId: corrida && !['cerrada', 'interrumpida'].includes(corrida.estado) ? corrida.runId : null,
    criterios: corrida?.item?.criterios ?? null,
  };
}

export function carpetaEvidencia(ctx) {
  const dir = ctx.runId ? dirEvidencia(ctx.proyecto, ctx.runId) : path.join(dirProyecto(ctx.proyecto), 'pruebas-manuales', 'sin-corrida');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function siguienteNumero(dir) {
  const reg = path.join(dir, 'registro.jsonl');
  if (!fs.existsSync(reg)) return 1;
  return fs.readFileSync(reg, 'utf8').split(/\r?\n/).filter(Boolean).length + 1;
}

export function registrar(dir, entrada) {
  fs.appendFileSync(path.join(dir, 'registro.jsonl'), `${JSON.stringify({ t: new Date().toISOString(), ...entrada })}\n`);
}
