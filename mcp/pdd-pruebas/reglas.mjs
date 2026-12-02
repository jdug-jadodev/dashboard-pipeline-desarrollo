// Reglas de seguridad del MCP de pruebas manuales, sin dependencias (se prueban con node --test).

export const METODOS = ['GET', 'POST', 'PUT', 'PATCH'];
const SECRETO = /(CLAVE|PASSWORD|PASS|TOKEN|SECRET|VALOR|COOKIE|KEY)$/i;

export function parsearEnv(texto) {
  const env = {};
  for (const linea of String(texto ?? '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = linea.match(/^\s*(?:export\s+)?([A-Za-z_][\w.]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    env[m[1].toUpperCase()] = v;
  }
  return env;
}

// Valores que nunca deben aparecer en la evidencia ni en lo que ve el modelo.
export function secretosDe(env) {
  return Object.entries(env).filter(([k, v]) => SECRETO.test(k) && String(v).length >= 4).map(([, v]) => String(v));
}

export function redactar(texto, secretos) {
  let t = String(texto ?? '');
  for (const s of [...secretos].sort((a, b) => b.length - a.length)) t = t.split(s).join('***');
  return t.replace(/(authorization|cookie|set-cookie|x-api-key)(["']?\s*[:=]\s*["']?)([^"'\r\n,}]+)/gi, '$1$2***');
}

const lista = (v) => String(v ?? '').split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);

export function hostsPermitidos(env) {
  const hosts = new Set(lista(env.HOSTS_PERMITIDOS));
  for (const k of ['API_URL', 'FRONT_URL']) {
    try { if (env[k]) hosts.add(new URL(env[k]).host.toLowerCase()); } catch { /* URL inválida: se reporta al usarla */ }
  }
  return hosts;
}

export function urlPermitida(url, env) {
  let u;
  try { u = new URL(url); } catch { return { ok: false, motivo: `URL inválida: ${url}` }; }
  if (!/^https?:$/.test(u.protocol)) return { ok: false, motivo: `solo http/https (${u.protocol})` };
  const hosts = hostsPermitidos(env);
  if (!hosts.has(u.host.toLowerCase()) && !hosts.has(u.hostname.toLowerCase())) {
    return { ok: false, motivo: `el host ${u.host} no está permitido; agrégalo a HOSTS_PERMITIDOS en .pipeline-de-desarrollo/.env si corresponde` };
  }
  return { ok: true, url: u.toString() };
}

export function metodoPermitido(metodo, headers = {}) {
  const m = String(metodo ?? 'GET').toUpperCase();
  if (!METODOS.includes(m)) return { ok: false, motivo: `método ${m} no permitido: las pruebas manuales usan ${METODOS.join(', ')} (DELETE está bloqueado)` };
  const override = Object.entries(headers ?? {}).find(([k]) => /^x-http-method(-override)?$/i.test(k));
  if (override && !METODOS.includes(String(override[1]).toUpperCase())) return { ok: false, motivo: `el header ${override[0]} intenta cambiar el método a ${override[1]}` };
  return { ok: true, metodo: m };
}

// datos.yml: qué puede leer el agente en la base de datos.
//   maximo-filas: 50
//   timeout-ms: 5000
//   tablas:
//     public.vehiculos: placa, marca, estado
//     propietarios: *
//   enmascarar: documento, telefono
export function parsearDatos(texto) {
  const r = { maximoFilas: 50, timeoutMs: 5000, tablas: {}, enmascarar: [] };
  let seccion = null;
  for (const cruda of String(texto ?? '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const linea = cruda.replace(/\s+#.*$/, '').replace(/^#.*$/, '');
    if (!linea.trim()) continue;
    const m = linea.match(/^(\s*)([\w."-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const [, sangria, clave, valor] = m;
    if (!sangria) {
      seccion = null;
      if (clave === 'tablas' && !valor.trim()) seccion = 'tablas';
      else if (clave === 'maximo-filas') r.maximoFilas = Math.max(1, Math.min(500, Number(valor) || 50));
      else if (clave === 'timeout-ms') r.timeoutMs = Math.max(500, Math.min(60000, Number(valor) || 5000));
      else if (clave === 'enmascarar') r.enmascarar = lista(valor);
    } else if (seccion === 'tablas') {
      const cols = valor.trim() === '*' ? '*' : lista(valor);
      r.tablas[normTabla(clave)] = cols;
    }
  }
  return r;
}

const normTabla = (t) => String(t).replace(/"/g, '').toLowerCase().replace(/^public\./, '');

// Dentro de un SELECT solo escriben los CTE con DML, SELECT INTO, FOR UPDATE/SHARE y ciertas funciones.
const PROHIBIDAS = /\b(insert|update|delete|merge|into|drop|alter|create|truncate|grant|revoke|copy|call|execute|vacuum|lock)\b|\bfor\s+(share|no\s+key|key\s+share)\b/i;
const FUNCIONES = /\b(pg_\w+|lo_\w+|dblink\w*|set_config|current_setting|query_to_xml\w*|xpath|txid_\w+|nextval|setval|currval|inet_\w+|version)\s*\(/i;

function sinLiterales(sql) {
  return sql.replace(/'(?:[^']|'')*'/g, "''").replace(/\$\$[\s\S]*?\$\$/g, "''");
}

// Validador de una sola consulta SELECT contra la lista de tablas y columnas permitidas.
export function validarSql(sql, datos) {
  const original = String(sql ?? '').trim().replace(/;\s*$/, '');
  if (!original) return { ok: false, motivo: 'la consulta está vacía' };
  if (/--|\/\*/.test(original)) return { ok: false, motivo: 'la consulta no puede tener comentarios' };
  if (/\$\w*\$/.test(original.replace(/\$\$[\s\S]*?\$\$/g, ''))) return { ok: false, motivo: 'no se permiten literales con $tag$' };
  const s = sinLiterales(original);
  if (s.includes(';')) return { ok: false, motivo: 'solo una consulta por llamada' };
  if (!/^\s*(select|with)\b/i.test(s)) return { ok: false, motivo: 'solo se permiten consultas SELECT (o WITH … SELECT)' };
  const prohibida = s.match(PROHIBIDAS);
  if (prohibida) return { ok: false, motivo: `palabra no permitida en modo solo lectura: ${prohibida[0].toUpperCase()}` };
  const funcion = s.match(FUNCIONES);
  if (funcion) return { ok: false, motivo: `función no permitida: ${funcion[1]}` };
  if (/\binformation_schema\b|\bpg_catalog\b/i.test(s)) return { ok: false, motivo: 'no se consultan los catálogos del sistema' };

  const ctes = new Set([...s.matchAll(/(?:\bwith\b|,)\s*(?:recursive\s+)?("?[\w]+"?)\s*(?:\([^)]*\))?\s+as\s*\(/gi)].map((m) => normTabla(m[1])));
  const tablas = new Set();
  const fin = '(?=\\s+(?:where|group|order|limit|offset|having|union|intersect|except|window|fetch|for|on|using|natural|inner|left|right|full|cross|join)\\b|\\)|$)';
  for (const m of s.matchAll(new RegExp(`\\b(?:from|join)\\s+([\\s\\S]+?)${fin}`, 'gi'))) {
    for (const parte of m[1].split(',')) {
      const t = parte.trim();
      if (!t || t.startsWith('(')) continue;
      const nombre = t.match(/^((?:"[^"]+"|[\w]+)(?:\.(?:"[^"]+"|[\w]+))?)/)?.[1];
      if (!nombre) continue;
      if (/^lateral$/i.test(nombre)) continue;
      const n = normTabla(nombre);
      if (!ctes.has(n)) tablas.add(n);
    }
  }
  if (!tablas.size) return { ok: false, motivo: 'la consulta debe leer al menos una tabla permitida' };
  const noPermitidas = [...tablas].filter((t) => !(t in (datos?.tablas ?? {})));
  if (noPermitidas.length) {
    return { ok: false, motivo: `tabla(s) no permitida(s): ${noPermitidas.join(', ')}. Permitidas: ${Object.keys(datos?.tablas ?? {}).join(', ') || '(ninguna; configúralas en .pipeline-de-desarrollo/datos.yml)'}` };
  }
  const restringidas = [...tablas].filter((t) => datos.tablas[t] !== '*');
  if (restringidas.length && /(^|[\s,(.])\*/.test(s.replace(/count\s*\(\s*\*\s*\)/gi, 'count(1)'))) {
    return { ok: false, motivo: `lista las columnas en vez de * (${restringidas.join(', ')} tienen columnas restringidas)` };
  }
  return { ok: true, tablas: [...tablas], sql: original };
}

// Columnas que la consulta menciona y no están permitidas (se calcula con las columnas reales de cada tabla).
export function columnasNoPermitidas(sql, tablas, columnasReales, datos) {
  const tokens = new Set([...sinLiterales(String(sql)).toLowerCase().matchAll(/"?([a-z_][\w]*)"?/g)].map((m) => m[1]));
  const malas = [];
  for (const t of tablas) {
    const permitidas = datos.tablas[t];
    if (permitidas === '*') continue;
    for (const c of columnasReales[t] ?? []) if (tokens.has(c.toLowerCase()) && !permitidas.includes(c.toLowerCase())) malas.push(`${t}.${c}`);
  }
  return malas;
}

export function enmascarar(filas, columnas) {
  if (!columnas?.length) return filas;
  const set = new Set(columnas.map((c) => c.toLowerCase()));
  return filas.map((f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, set.has(k.toLowerCase()) && v != null ? mascara(v) : v])));
}

function mascara(v) {
  const s = String(v);
  return s.length <= 4 ? '***' : `${'*'.repeat(Math.min(8, s.length - 2))}${s.slice(-2)}`;
}
