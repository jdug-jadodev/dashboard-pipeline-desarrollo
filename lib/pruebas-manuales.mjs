// Pruebas manuales (fase F9): evidencia que registra el MCP pdd-pruebas y su cruce con el contrato del agente.
import fs from 'node:fs';
import path from 'node:path';
import { dirCorrida, dirProyecto } from './rutas.mjs';

export const VEREDICTOS = ['cumple', 'no-cumple', 'bloqueado'];
export const ARCHIVOS = { env: '.env', datos: 'datos.yml', datosPrueba: 'datos-prueba.yml' };

export const dirEvidencia = (proyecto, runId) => path.join(dirCorrida(proyecto, runId), 'pruebas-manuales');

export function leerRegistro(proyecto, runId) {
  const reg = path.join(dirEvidencia(proyecto, runId), 'registro.jsonl');
  if (!fs.existsSync(reg)) return [];
  return fs.readFileSync(reg, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

const mismoCriterio = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

// Evidencia de un caso: la que el agente cita (números) y la que el MCP registró con ese criterio.
export function evidenciasDe(caso, registro) {
  const citadas = new Set((caso?.evidencias ?? []).map(Number).filter(Number.isFinite));
  return registro.filter((r) => citadas.has(r.n) || (caso?.criterio && mismoCriterio(r.criterio, caso.criterio)));
}

export function faltantes(caso, registro) {
  const hay = new Set(registro.map((r) => r.n));
  return (caso?.evidencias ?? []).map(Number).filter((n) => Number.isFinite(n) && !hay.has(n));
}

const linea = (r) => {
  if (r.tipo === 'api') return `${r.metodo} ${r.url} → ${r.estado ?? r.error ?? '?'}${r.ms != null ? ` (${r.ms} ms)` : ''}`;
  if (r.tipo === 'bd') return `consulta: ${r.proposito ?? ''} → ${r.error ? `error: ${r.error}` : `${r.filas ?? 0} fila(s)`}`;
  if (r.tipo === 'navegador') return `${r.accion}${r.objetivo ? ` «${r.objetivo}»` : ''}${r.url ? ` · ${r.url}` : ''}${r.error ? ` · error: ${r.error}` : ''}`;
  return r.tipo;
};

export function markdownCaso(caso, entradas) {
  const v = { cumple: '✅ Cumple', 'no-cumple': '❌ No cumple', bloqueado: '⛔ Bloqueado' }[caso.veredicto] ?? caso.veredicto;
  const partes = [
    `# ${caso.criterio}${caso.titulo ? ` · ${caso.titulo}` : ''}`,
    '',
    `**Veredicto:** ${v}`,
    caso.datos ? `**Datos de prueba:** ${caso.datos}` : null,
    caso.esperado ? `**Esperado:** ${caso.esperado}` : null,
    caso.obtenido ? `**Obtenido:** ${caso.obtenido}` : null,
    caso.porque ? `**Por qué:** ${caso.porque}` : null,
    '',
    caso.pasos?.length ? `## Pasos\n${caso.pasos.map((p, i) => `${i + 1}. ${p}`).join('\n')}\n` : null,
    `## Evidencia registrada por el pipeline (${entradas.length})`,
    ...entradas.map((r) => [
      `### #${r.n} · ${r.tipo}${r.paso ? ` · ${r.paso}` : ''}`,
      linea(r),
      r.captura ? `\n![captura #${r.n}](${r.captura})` : null,
      r.tipo === 'api' && r.respuesta ? `\n\`\`\`\n${String(r.respuesta).slice(0, 3000)}\n\`\`\`` : null,
      r.tipo === 'bd' && r.sql ? `\n\`\`\`sql\n${r.sql}\n\`\`\`` : null,
    ].filter(Boolean).join('\n')),
  ];
  return partes.filter((x) => x !== null).join('\n');
}

// Al cerrar F9: une cada caso con su evidencia real y escribe un .md por criterio.
export function consolidar(proyecto, runId, contrato) {
  const casos = contrato?.data?.casos;
  if (!Array.isArray(casos)) return;
  const registro = leerRegistro(proyecto, runId);
  const dir = dirEvidencia(proyecto, runId);
  fs.mkdirSync(dir, { recursive: true });
  for (const c of casos) {
    const entradas = evidenciasDe(c, registro);
    c.evidencias = entradas.map((r) => r.n);
    c.conEvidencia = entradas.length > 0;
    const archivo = `${String(c.criterio ?? 'caso').replace(/[^\w.-]+/g, '_')}.md`;
    fs.writeFileSync(path.join(dir, archivo), markdownCaso(c, entradas));
    c.archivo = archivo;
  }
  contrato.data.registro = registro.length;
}

export const PLANTILLA_ENV = `# pipeline-de-desarrollo · pruebas manuales
# Este archivo NO se sube a git (.pipeline-de-desarrollo/ está excluido) y el agente NO lo lee:
# solo lo usa el MCP pdd-pruebas, que enmascara los secretos en la evidencia.

# Backend
API_URL=https://mi-servicio-qa.ejemplo.com/api
# Autenticación fija (opcional): el MCP la agrega a cada petición
API_AUTH_HEADER=Authorization
API_AUTH_VALOR=
# O tomar el token de la sesión del navegador de pruebas (localStorage:clave | sessionStorage:clave | cookie:nombre)
API_AUTH_DESDE_NAVEGADOR=
API_AUTH_PREFIJO=Bearer 
# Headers adicionales: "Nombre: valor; Otro: valor"
API_HEADERS=

# Frontend (el usuario deja la sesión iniciada en el navegador de pruebas: pdd navegador)
FRONT_URL=https://mi-app-qa.ejemplo.com
# Si la URL contiene esto, la sesión expiró (el caso queda bloqueado y suena la alarma)
LOGIN_PATRON=/login

# Navegador: edge | chrome | brave (o la ruta exacta en NAVEGADOR_RUTA)
NAVEGADOR=edge
NAVEGADOR_RUTA=
NAVEGADOR_PUERTO=9333

# Otros hosts a los que se permite llamar (además de los de API_URL y FRONT_URL), separados por coma
HOSTS_PERMITIDOS=

# Base de datos PostgreSQL · usa un usuario con permisos SOLO de lectura (SELECT)
BD_HOST=
BD_PUERTO=5432
BD_NOMBRE=
BD_USUARIO=
BD_CLAVE=
BD_SSL=false
`;

export const PLANTILLA_DATOS = `# Qué puede leer el agente en la base de datos (solo SELECT, en transacción de solo lectura).
# Cada tabla lista las columnas permitidas, o * para todas.
maximo-filas: 50
timeout-ms: 5000
tablas:
  # public.vehiculos: placa, marca, modelo, estado
  # propietarios: id, nombre
# Columnas que se enmascaran en la evidencia y en lo que ve el agente
enmascarar: documento, telefono, correo
`;

export const PLANTILLA_DATOS_PRUEBA = `# Datos que dejas disponibles para las pruebas manuales (el agente los lee con la herramienta "contexto").
# Escríbelos como quieras; por ejemplo:
placas:
  - ABC123   # vehículo activo con SOAT vigente
  - XYZ987   # vehículo sin propietario
usuarios:
  - perfil: operador
    nota: la sesión del navegador ya está iniciada con este perfil
`;

// Crea las plantillas que no existan. Devuelve las rutas creadas.
export function crearPlantillas(proyecto) {
  const dir = dirProyecto(proyecto);
  fs.mkdirSync(dir, { recursive: true });
  const creadas = [];
  for (const [nombre, texto] of [[ARCHIVOS.env, PLANTILLA_ENV], [ARCHIVOS.datos, PLANTILLA_DATOS], [ARCHIVOS.datosPrueba, PLANTILLA_DATOS_PRUEBA]]) {
    const archivo = path.join(dir, nombre);
    if (fs.existsSync(archivo)) continue;
    fs.writeFileSync(archivo, texto);
    creadas.push(archivo);
  }
  return creadas;
}

export const configurado = (proyecto) => fs.existsSync(path.join(dirProyecto(proyecto), ARCHIVOS.env));
