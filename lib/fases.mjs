// Fases estándar del pipeline. El agente de cada fase sale de la configuración.

export const FASES = [
  {
    id: 'F1', clave: 'refinar', nombre: 'Refinamiento', condicional: true,
    edicion: 'docs', reintentaEn: 'F1', porDefecto: null,
  },
  {
    id: 'F2', clave: 'arquitectura', nombre: 'Arquitectura',
    edicion: 'docs', reintentaEn: 'F2', porDefecto: null,
  },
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
];

export const IDS = FASES.map((f) => f.id);

export function fase(id) {
  return FASES.find((f) => f.id === id) ?? null;
}

export function faseDeClave(clave) {
  return FASES.find((f) => f.clave === clave) ?? null;
}

export function indice(id) {
  return IDS.indexOf(id);
}

export const EXT_DOCS = ['.md', '.mmd', '.puml', '.plantuml', '.drawio', '.adoc', '.txt', '.svg'];
