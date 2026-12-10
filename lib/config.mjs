import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FASES, REQUIERE, fase, faseDePedido } from './fases.mjs';
import { configurado } from './pruebas-manuales.mjs';

export const NOMBRE_CONFIG = '.pipeline-de-desarrollo.yml';

const GENERALES = {
  autonomia: 'supervisado',
  'cobertura-minima': '80',
  'reintentos-maximos': '2',
  'abrir-dashboard': 'si',
  compilar: '',
  probar: '',
  'java-home': '',
  'pruebas-ajuste': 'afectadas',
  paralelo: 'si',
  'permisos-auto': 'si',
  'creditos-maximos': '',
  'modelo-escritura': '',
  modelo: '',
  effort: '',
  entrega: 'pr',
};
export const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
// Recomendado por fase: Sonnet en lugar de heredar Opus/high de la sesión (≈10–15× menos créditos por llamada).
// El esfuerzo sube donde se razona (plan, implementación, SAST, revisión) y baja donde se ejecuta (pruebas, pruebas manuales).
export const RECOMENDADO = {
  plan: { modelo: 'claude-sonnet-5.5', effort: 'medium' },
  'seguridad-plan': { modelo: 'claude-sonnet-5.5', effort: 'low' },
  implementar: { modelo: 'claude-sonnet-5.5', effort: 'medium' },
  pruebas: { modelo: 'claude-sonnet-5.5', effort: 'low' },
  sast: { modelo: 'claude-sonnet-5.5', effort: 'medium' },
  revision: { modelo: 'claude-sonnet-5.5', effort: 'medium' },
  'pruebas-manuales': { modelo: 'claude-haiku-5.5', effort: 'low' },
};
// "sesion" = no pasar nada: el subagente hereda el modelo o el esfuerzo del chat.
const HEREDA = /^(sesion|sesión|heredar|hereda|auto)$/i;
// El orquestador solo coordina, pero arrastra todo el contexto del chat y lo reescribe en caché tras cada espera larga:
// con Opus/high fue ~70 % de los créditos de una corrida. Se fija en el frontmatter del agente (nivel usuario).
export const ORQUESTADOR_RECOMENDADO = { modelo: 'claude-sonnet-5.5', effort: 'medium' };
const archivoOrquestador = (dir) => path.join(dir, 'orquestador.json');
function leerOrquestador(dir) {
  try { return JSON.parse(fs.readFileSync(archivoOrquestador(dir), 'utf8')) ?? {}; } catch { return {}; }
}
// '' = hereda el modelo o el esfuerzo del chat.
export function modeloOrquestador(dir) {
  const j = leerOrquestador(dir);
  const v = (k) => (j[k] == null ? ORQUESTADOR_RECOMENDADO[k] : HEREDA.test(j[k]) ? '' : j[k]);
  return { modelo: v('modelo'), effort: v('effort'), fuente: j.modelo == null && j.effort == null ? 'recomendado' : 'usuario' };
}
// cambios: { modelo?, effort? } con null = volver al recomendado.
export function fijarModeloOrquestador(dir, cambios) {
  const e = cambios.effort;
  if (e && !HEREDA.test(e) && !EFFORTS.includes(e.toLowerCase())) throw new Error(`effort debe ser ${EFFORTS.join(', ')} o sesion (es "${e}")`);
  const j = leerOrquestador(dir);
  for (const [k, x] of Object.entries(cambios)) {
    if (x === undefined) continue;
    if (x === null) delete j[k];
    else j[k] = k === 'effort' ? x.toLowerCase() : x;
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(archivoOrquestador(dir), `${JSON.stringify(j, null, 2)}\n`);
  return modeloOrquestador(dir);
}
// Copilot CLI entiende el id (claude-sonnet-5.5) y VS Code el nombre visible (Claude Sonnet 5.5 (copilot)):
// con una lista cada uno toma el primero que reconoce.
function nombresModelo(modelo) {
  const m = /^claude-([a-z]+)-([\d.]+)$/i.exec(modelo);
  const lista = m ? [modelo, `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]} (copilot)`] : [modelo];
  return `[${lista.map((x) => `'${x}'`).join(', ')}]`;
}
export function conModeloOrquestador(texto, { modelo, effort }) {
  const lineas = [modelo && `model: ${nombresModelo(modelo)}`, effort && `reasoning-effort: ${effort}`].filter(Boolean);
  if (!lineas.length) return texto;
  return texto.replace(/^(---\r?\n[\s\S]*?)(\r?\n---)/, (_, a, b) => `${a}\n${lineas.join('\n')}${b}`);
}
// Claves de versiones anteriores: se aceptan para no romper archivos existentes, pero ya no hacen nada.
const OBSOLETAS = {
  refinar: 'el refinamiento ya no es parte del pipeline (llega con la historia refinada)',
  arquitectura: 'la arquitectura ya no es parte del pipeline',
  'umbral-ambiguedad': 'el refinamiento ya no es parte del pipeline',
  'aprobar-en': 'el plan se aprueba en el chat; en el dashboard solo se aprueba el PR',
};
export const MODOS_ENTREGA = ['pr', 'push', 'commit'];
const esWindows = () => (process.env.PDD_PLATAFORMA || process.platform) === 'win32';
// En Windows Copilot no expone `bash`: un agente con tools: [Bash] (formato Claude) queda sin terminal.
const SHELL_WINDOWS = /^(\*|shell|powershell|execute|runcommands|runinterminal|terminal)$/i;
const SHELL_UNIX = /^(\*|shell|bash|execute|runcommands|runinterminal|terminal)$/i;

function listaTools(yaml) {
  const lineas = yaml.split(/\r?\n/);
  const i = lineas.findIndex((l) => /^tools:/.test(l));
  if (i < 0) return null;
  const enLinea = lineas[i].replace(/^tools:\s*/, '').replace(/\s#.*$/, '').trim();
  const crudos = enLinea
    ? enLinea.replace(/^\[|\]$/g, '').split(',')
    : lineas.slice(i + 1).filter((l, j, arr) => arr.slice(0, j + 1).every((x) => /^\s+-/.test(x))).map((l) => l.replace(/^\s+-\s*/, ''));
  return crudos.map((t) => t.trim().replace(/^(['"])(.*)\1$/, '$2')).filter(Boolean);
}

export function tieneShell(tools) {
  const shell = esWindows() ? SHELL_WINDOWS : SHELL_UNIX;
  return !tools || tools.some((t) => shell.test(String(t).split('/').pop()));
}

// Con modelos GPT Copilot edita con apply_patch: un agente con tools: [Write, Edit] (formato Claude) queda en solo lectura.
export function escrituraSoloClaude(tools) {
  if (!tools) return false;
  const nombres = tools.map((t) => String(t).split('/').pop().toLowerCase());
  return !nombres.some((t) => t === '*' || t === 'apply_patch') && nombres.some((t) => /^(write|edit|multiedit|create)$/.test(t));
}
const CLAVES_FASE = FASES.map((f) => f.clave);
const CLAVES_MODELO = CLAVES_FASE.flatMap((k) => [`modelo-${k}`, `effort-${k}`]);
const ORIGENES = ['claude', 'github', 'usuario'];

export function parsear(texto) {
  const valores = {};
  const errores = [];
  const obsoletas = [];
  String(texto ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).forEach((linea, i) => {
    const limpia = linea.replace(/(^|\s)#.*$/, '').trim();
    if (!limpia) return;
    const m = limpia.match(/^([a-z][a-z0-9-]*)\s*:\s*(.*)$/i);
    if (!m) {
      errores.push(`línea ${i + 1}: se esperaba "clave: valor"`);
      return;
    }
    const clave = m[1].toLowerCase();
    const valor = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    if (clave in OBSOLETAS) {
      obsoletas.push(clave);
      return;
    }
    if (!(clave in GENERALES) && !CLAVES_FASE.includes(clave) && !CLAVES_MODELO.includes(clave)) {
      errores.push(`línea ${i + 1}: clave desconocida "${clave}"`);
      return;
    }
    valores[clave] = valor;
  });
  return { valores, errores, obsoletas };
}

function frontmatter(texto) {
  const m = texto.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const campo = (k) => (m[1].match(new RegExp(`^${k}:\\s*(.+)$`, 'm'))?.[1] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2');
  // Copilot descarta el agente si el YAML es inválido; el caso típico es un valor sin comillas con ": ".
  const invalido = m[1].split(/\r?\n/).some((l) => {
    const v = l.match(/^[\w-]+:\s*(.+)$/)?.[1]?.trim();
    return v && !/^['"[{>|]/.test(v) && /:\s/.test(v.replace(/\s#.*$/, ''));
  });
  return { name: campo('name'), description: campo('description'), invalido, tools: listaTools(m[1]) };
}

export function detectarAgentes(proyecto, home = os.homedir()) {
  const dirs = [
    [path.join(proyecto, '.claude', 'agents'), 'claude'],
    [path.join(proyecto, '.github', 'agents'), 'github'],
    [path.join(process.env.COPILOT_HOME || path.join(home, '.copilot'), 'agents'), 'usuario'],
  ];
  const vistos = new Set();
  const agentes = [];
  for (const [dir, origen] of dirs) {
    let archivos = [];
    try {
      archivos = fs.readdirSync(dir).filter((a) => a.toLowerCase().endsWith('.md'));
    } catch {
      continue;
    }
    for (const archivo of archivos.sort()) {
      if (/^readme\.md$/i.test(archivo)) continue;
      let fm = {};
      try {
        fm = frontmatter(fs.readFileSync(path.join(dir, archivo), 'utf8'));
      } catch {
        continue;
      }
      const nombre = fm.name || archivo.replace(/\.agent\.md$/i, '').replace(/\.md$/i, '');
      const clave = `${origen}:${nombre.toLowerCase()}`;
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      agentes.push({ nombre, origen, archivo: path.join(dir, archivo), descripcion: (fm.description ?? '').replace(/^>\s*/, '').slice(0, 140), yamlInvalido: Boolean(fm.invalido), sinShell: !tieneShell(fm.tools), escrituraSoloClaude: escrituraSoloClaude(fm.tools) });
    }
  }
  return agentes;
}

// Nombre exacto conocido > nombre parecido > descripción; siempre respetando el origen preferido.
const HEURISTICAS = {
  plan: {
    nombre: [/^builder$/, /^agent-developer$/, /plan/, /developer|builder|desarroll|^dev$/],
    descripcion: [/planific|plan de implementaci|implementation plan/, /desarroll|developer/],
  },
  implementar: {
    nombre: [/^builder$/, /^agent-developer$/, /developer|builder|desarroll|^dev$|implement/],
    descripcion: [/desarroll|developer|implementa/],
  },
  pruebas: {
    nombre: [/^ranger$/, /^agent-tester$/, /tester|ranger|(^|-)qa($|-)|prueba|probador|test/],
    descripcion: [/\bqa\b|pruebas|testing|unit tests?/],
  },
};
const ORQUESTADORES = /pipeline-de-desarrollo|orquest|orchestr/;

export function proponer(agentes, preferido = 'claude') {
  const orden = [preferido, ...ORIGENES.filter((o) => o !== preferido)];
  const candidatos = agentes.filter((a) => !ORQUESTADORES.test(a.nombre.toLowerCase()));
  const buscar = (h) => {
    for (const origen of orden) {
      for (const campo of ['nombre', 'descripcion']) {
        for (const re of h?.[campo] ?? []) {
          const a = candidatos.find((x) => x.origen === origen && re.test(String(x[campo] ?? '').toLowerCase()));
          if (a) return a;
        }
      }
    }
    return null;
  };
  const propuesta = {};
  for (const f of FASES) {
    if (f.porDefecto) {
      propuesta[f.clave] = f.porDefecto;
      continue;
    }
    const elegido = buscar(HEURISTICAS[f.clave]);
    propuesta[f.clave] = elegido ? elegido.nombre : 'no';
  }
  return propuesta;
}

function separarOrigen(valor) {
  const m = valor.match(/^(claude|github|usuario):(.+)$/i);
  return m ? { origen: m[1].toLowerCase(), nombre: m[2].trim() } : { origen: null, nombre: valor };
}

export function resolver(proyecto, { home, preferido } = {}) {
  const archivo = path.join(proyecto, NOMBRE_CONFIG);
  const existeArchivo = fs.existsSync(archivo);
  const agentes = detectarAgentes(proyecto, home);
  const { valores, errores, obsoletas } = existeArchivo ? parsear(fs.readFileSync(archivo, 'utf8')) : { valores: {}, errores: [], obsoletas: [] };
  const propuesta = existeArchivo ? null : proponer(agentes, preferido);
  const avisos = obsoletas.map((k) => `"${k}" en ${NOMBRE_CONFIG} ya no se usa: ${OBSOLETAS[k]}. Puedes borrar esa línea.`);
  const v = (k) => valores[k] ?? GENERALES[k];

  const autonomia = v('autonomia').toLowerCase();
  if (!['supervisado', 'autonomo'].includes(autonomia)) errores.push(`autonomia debe ser supervisado o autonomo (es "${autonomia}")`);
  const coberturaMinima = Number(v('cobertura-minima'));
  if (!(coberturaMinima >= 0 && coberturaMinima <= 100)) errores.push('cobertura-minima debe ser un número entre 0 y 100');
  const reintentosMaximos = Number(v('reintentos-maximos'));
  if (!(Number.isInteger(reintentosMaximos) && reintentosMaximos >= 0)) errores.push('reintentos-maximos debe ser un entero ≥ 0');
  const creditosMaximos = v('creditos-maximos') ? Number(v('creditos-maximos')) : 0;
  if (!(creditosMaximos >= 0)) errores.push('creditos-maximos debe ser un número ≥ 0 (vacío o 0 = sin tope)');
  for (const k of ['effort', ...CLAVES_FASE.map((c) => `effort-${c}`)]) {
    const x = valores[k];
    if (x && !HEREDA.test(x) && !EFFORTS.includes(x.toLowerCase())) errores.push(`${k} debe ser ${EFFORTS.join(', ')} o sesion (es "${x}")`);
  }
  for (const k of ['modelo', 'modelo-escritura', ...CLAVES_FASE.map((c) => `modelo-${c}`)]) {
    const x = valores[k];
    if (x && !/^[\w.:-]+$/.test(x)) errores.push(`${k}: "${x}" no parece un id de modelo (p. ej. claude-sonnet-5)`);
  }
  const entrega = v('entrega').toLowerCase();
  if (!MODOS_ENTREGA.includes(entrega)) errores.push(`entrega debe ser pr, push o commit (es "${entrega}")`);

  const fases = FASES.map((f) => {
    const crudo = (existeArchivo ? valores[f.clave] ?? f.porDefecto ?? '' : propuesta[f.clave]) || '';
    const r = { id: f.id, clave: f.clave, nombre: f.nombre, agente: null, origen: null, omitida: false, motivo: '' };
    if (!crudo || /^(no|-|ninguno)$/i.test(crudo)) {
      r.omitida = true;
      r.motivo = crudo ? 'omitida en la configuración' : 'sin agente configurado';
      return r;
    }
    const { origen, nombre } = separarOrigen(crudo);
    const candidatos = agentes.filter((a) => a.nombre.toLowerCase() === nombre.toLowerCase() && (!origen || a.origen === origen));
    if (!candidatos.length) {
      if (nombre === f.porDefecto) {
        r.omitida = true;
        r.motivo = `${nombre} todavía no está instalado`;
        avisos.push(`${f.id} ${f.nombre}: ${r.motivo}; la fase se omite.`);
      } else {
        errores.push(`${f.id} ${f.nombre}: no encontré el agente "${crudo}" en .claude/agents, .github/agents ni ~/.copilot/agents`);
        r.agente = nombre;
        r.motivo = 'agente no encontrado';
      }
      return r;
    }
    r.agente = candidatos[0].nombre;
    r.origen = candidatos[0].origen;
    r.sinShell = candidatos[0].sinShell;
    if (f.clave === 'pruebas-manuales' && !configurado(proyecto)) {
      r.omitida = true;
      r.motivo = 'faltan los datos de las pruebas manuales: pídele al usuario la URL del backend o frontend y los datos de prueba, y guárdalos con "pdd pruebas configurar" (el secreto con "pdd pruebas clave")';
      return r;
    }
    Object.assign(r, modeloDeFase(valores, f.clave));
    if (['implementar', 'pruebas'].includes(f.clave)) {
      r.escrituraSoloClaude = Boolean(candidatos[0].escrituraSoloClaude);
      if (r.escrituraSoloClaude && (!r.modelo || !/claude/i.test(r.modelo))) {
        avisos.push(`${f.id}: "${r.agente}" declara tools Write/Edit; con modelos GPT (o el modo auto) queda sin herramientas de escritura. Usa un modelo Claude: pdd modelo ${f.clave} claude-sonnet-5.5`);
      }
    }
    if (r.sinShell && ['implementar', 'pruebas'].includes(f.clave)) {
      avisos.push(`${f.id}: "${r.agente}" no tiene terminal en este sistema (sus tools no incluyen shell${esWindows() ? '; "Bash" no existe en Windows' : ''}). No podrá compilar ni ejecutar pruebas: el pipeline lo hará con "pdd verificar" al cerrar la fase.`);
    }
    if (candidatos[0].yamlInvalido) {
      avisos.push(`${f.id}: el encabezado YAML de ${candidatos[0].archivo} parece inválido (un valor sin comillas contiene ": "); Copilot no cargará "${r.agente}". Pon el valor entre comillas.`);
    }
    const origenes = [...new Set(agentes.filter((a) => a.nombre.toLowerCase() === nombre.toLowerCase()).map((a) => a.origen))];
    if (!origen && origenes.length > 1) {
      avisos.push(`${f.id}: "${nombre}" existe en ${origenes.join(' y ')}; usa ${origenes.map((o) => `${o}:${nombre}`).join(' o ')} si quieres fijar uno.`);
    }
    return r;
  });

  return {
    archivo, existeArchivo, propuesta, errores, avisos, agentes, fases,
    general: { autonomia, coberturaMinima, reintentosMaximos, abrirDashboard: !/^(no|false)$/i.test(v('abrir-dashboard')), compilar: v('compilar'), probar: v('probar'), javaHome: v('java-home'), pruebasAjuste: /^complet/i.test(v('pruebas-ajuste')) ? 'completas' : 'afectadas', paralelo: !/^(no|false)$/i.test(v('paralelo')), permisosAuto: !/^(no|false)$/i.test(v('permisos-auto')), creditosMaximos, entrega },
  };
}

// Modelo y esfuerzo de una fase: modelo-<fase> > modelo-escritura (implementar/pruebas) > modelo > recomendado.
export function modeloDeFase(valores, clave) {
  const rec = RECOMENDADO[clave] ?? {};
  const elegir = (claves, porDefecto) => {
    for (const [k, fuente] of claves) if (valores[k]) return { valor: HEREDA.test(valores[k]) ? '' : valores[k], fuente };
    return { valor: porDefecto ?? '', fuente: porDefecto ? 'recomendado' : 'sesion' };
  };
  const m = elegir([[`modelo-${clave}`, 'fase'], ...(['implementar', 'pruebas'].includes(clave) ? [['modelo-escritura', 'modelo-escritura']] : []), ['modelo', 'general']], rec.modelo);
  const ef = elegir([[`effort-${clave}`, 'fase'], ['effort', 'general']], rec.effort);
  return { modelo: m.valor, effort: ef.valor.toLowerCase(), fuenteModelo: m.fuente, fuenteEffort: ef.fuente };
}

// Cambia o borra (valor null) claves del .yml sin tocar el resto de líneas ni comentarios.
export function fijarClaves(archivo, cambios) {
  const lineas = fs.readFileSync(archivo, 'utf8').replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  for (const [k, valor] of Object.entries(cambios)) {
    const re = new RegExp(`^\\s*${k.replace(/[-]/g, '\\-')}\\s*:`, 'i');
    const i = lineas.findIndex((l) => re.test(l));
    if (valor == null) { if (i >= 0) lineas.splice(i, 1); continue; }
    const linea = `${`${k}:`.padEnd(26)}${valor}`;
    if (i >= 0) lineas[i] = linea;
    else lineas.push(linea);
  }
  fs.writeFileSync(archivo, `${lineas.join('\n')}\n`);
}

// Deja activas solo las fases pedidas en esta corrida; el resto queda omitida con el motivo.
export function seleccionarFases(fases, pedido) {
  const errores = [];
  const avisos = [];
  const piezas = String(pedido ?? '').split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
  if (!piezas.length) return { fases, errores, avisos };
  const ids = new Set();
  for (const p of piezas) {
    const f = faseDePedido(p);
    if (f) ids.add(f.id);
    else errores.push(`no conozco la fase "${p}" (usa: ${FASES.map((x) => x.clave).join(', ')})`);
  }
  for (const [id, necesita] of Object.entries(REQUIERE)) {
    if (ids.has(id) && !ids.has(necesita)) errores.push(`${fase(id).nombre} revisa el plan: pídela junto con ${fase(necesita).clave}`);
  }
  const nuevas = fases.map((f) => {
    if (!ids.has(f.id)) return { ...f, omitida: true, motivo: 'no se pidió en esta corrida', noPedida: true };
    if (f.omitida) avisos.push(`pediste ${f.nombre} pero no se puede ejecutar: ${f.motivo}.`);
    return f;
  });
  return { fases: nuevas, errores, avisos, pedidas: [...ids] };
}

export function serializar(valores) {
  const comentario = (k) => {
    const f = FASES.find((x) => x.clave === k);
    return f ? `# ${f.nombre}` : '';
  };
  const lineas = [
    '# pipeline-de-desarrollo · agente de cada fase · "no" omite la fase · cada corrida usa solo las fases que pidas',
    `autonomia: ${valores.autonomia ?? GENERALES.autonomia}        # supervisado | autonomo`,
    `cobertura-minima: ${valores['cobertura-minima'] ?? GENERALES['cobertura-minima']}`,
    `entrega: ${valores.entrega ?? GENERALES.entrega}               # pr | push | commit (al final: PR, solo commit y push, o solo commit)`,
    '',
  ];
  for (const k of CLAVES_FASE) lineas.push(`${`${k}:`.padEnd(16)}${String(valores[k] ?? 'no').padEnd(18)}${comentario(k)}`);
  lineas.push('', '# Modelo y esfuerzo por fase (ahorro de créditos). Sin estas líneas se usa el recomendado:', ...CLAVES_FASE.map((k) => `#   ${k}: ${RECOMENDADO[k]?.modelo ?? 'sesion'} · ${RECOMENDADO[k]?.effort ?? 'sesion'}`),
    '# Cambia con: pdd modelo <fase|todas> <modelo|sesion|recomendado> [--effort none|low|medium|high|xhigh|max|sesion]', '# o aquí: modelo-<fase>: <modelo>, effort-<fase>: <nivel>, y modelo / effort para todas.');
  return `${lineas.join('\n')}\n`;
}
