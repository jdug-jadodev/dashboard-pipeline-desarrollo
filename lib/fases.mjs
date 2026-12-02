// Fases estándar del pipeline. El agente de cada fase sale de la configuración.
// El refinamiento y la arquitectura quedan fuera: el usuario llega con la historia ya refinada.
// Los ids F3–F8 se conservan para que las corridas guardadas sigan siendo legibles; F9 son las pruebas manuales.

export const FASES = [
  {
    id: 'F3', clave: 'plan', nombre: 'Plan', edicion: 'ninguna', reintentaEn: 'F3', porDefecto: null,
  },
  {
    id: 'F4', clave: 'seguridad-plan', nombre: 'Seguridad del plan', edicion: 'ninguna',
    veredicto: true, reintentaEn: 'F3', porDefecto: 'argos-pre',
  },
  {
    id: 'F5', clave: 'implementar', nombre: 'Implementación', edicion: 'todo',
    requiereAprobacion: true, reintentaEn: 'F5', porDefecto: null,
  },
  {
    id: 'F6', clave: 'pruebas', nombre: 'Pruebas', edicion: 'todo', reintentaEn: 'F5', porDefecto: null,
  },
  {
    id: 'F7', clave: 'sast', nombre: 'SAST', edicion: 'ninguna', veredicto: true,
    reintentaEn: 'F5', porDefecto: 'argos',
  },
  {
    id: 'F8', clave: 'revision', nombre: 'Code review', edicion: 'ninguna',
    reintentaEn: 'F5', porDefecto: 'revisor',
  },
  {
    id: 'F9', clave: 'pruebas-manuales', nombre: 'Pruebas manuales', edicion: 'ninguna',
    reintentaEn: 'F5', porDefecto: 'probador',
  },
];

export const IDS = FASES.map((f) => f.id);

// Fases de versiones anteriores: solo para mostrar corridas guardadas.
const HISTORICAS = { F1: { id: 'F1', clave: 'refinar', nombre: 'Refinamiento' }, F2: { id: 'F2', clave: 'arquitectura', nombre: 'Arquitectura' } };
export const IDS_HISTORICOS = [...Object.keys(HISTORICAS), ...IDS];
export const nombreFase = (id) => (fase(id) ?? HISTORICAS[id])?.nombre ?? id;
export const claveFase = (id) => (fase(id) ?? HISTORICAS[id])?.clave ?? 'fase';

export function fase(id) {
  return FASES.find((f) => f.id === id) ?? null;
}

export function faseDeClave(clave) {
  return FASES.find((f) => f.clave === clave) ?? null;
}

export function indice(id) {
  return IDS.indexOf(id);
}

// Una fase se puede pedir por su clave, su id o su nombre ("plan", "F3", "pruebas", "code review"…).
const ALIAS = {
  plan: 'F3', planear: 'F3', planificar: 'F3',
  'seguridad-plan': 'F4', 'seguridad-del-plan': 'F4',
  implementar: 'F5', implementacion: 'F5', desarrollo: 'F5', desarrollar: 'F5',
  pruebas: 'F6', tests: 'F6', test: 'F6', qa: 'F6',
  sast: 'F7', seguridad: 'F7',
  revision: 'F8', 'code-review': 'F8', review: 'F8', revisar: 'F8',
  'pruebas-manuales': 'F9', manual: 'F9', manuales: 'F9', funcional: 'F9', 'pruebas-funcionales': 'F9', e2e: 'F9', probador: 'F9',
};

export function faseDePedido(texto) {
  const t = String(texto ?? '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '-');
  if (!t) return null;
  return fase(t.toUpperCase()) ?? faseDeClave(t) ?? fase(ALIAS[t]) ?? FASES.find((f) => f.nombre.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '-') === t) ?? null;
}

// Fases que necesitan a otra para tener sentido dentro de la misma corrida.
export const REQUIERE = { F4: 'F3' };

export const EXT_DOCS = ['.md', '.mmd', '.puml', '.plantuml', '.drawio', '.adoc', '.txt', '.svg'];
