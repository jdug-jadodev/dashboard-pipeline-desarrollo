// Consultas de solo lectura a PostgreSQL, en cuatro capas:
// 1) el usuario de BD del .env debe tener solo SELECT (se rechaza un superusuario y se avisa si puede escribir);
// 2) transacción READ ONLY con statement_timeout y límite de filas, siempre con ROLLBACK;
// 3) solo las tablas y columnas de datos.yml, con columnas enmascaradas;
// 4) validador: una sola sentencia SELECT, sin DML, sin funciones peligrosas.
import { columnasNoPermitidas, enmascarar, redactar, validarSql } from './reglas.mjs';
import { registrar, siguienteNumero } from './contexto.mjs';

async function pg() {
  try {
    return (await import('pg')).default;
  } catch {
    throw new Error('falta la dependencia pg: ejecuta "pnpm install" en mcp/pdd-pruebas del pipeline');
  }
}

export async function consultaBd(ctx, dir, a) {
  const { env, datos } = ctx;
  if (!env.BD_HOST || !env.BD_NOMBRE || !env.BD_USUARIO) throw new Error('la base de datos no está configurada (BD_HOST, BD_NOMBRE, BD_USUARIO en .pipeline-de-desarrollo/.env)');
  if (!datos || !Object.keys(datos.tablas).length) throw new Error('no hay tablas permitidas: el usuario las define en .pipeline-de-desarrollo/datos.yml');
  const v = validarSql(a.sql, datos);
  const n = siguienteNumero(dir);
  const base = { n, tipo: 'bd', criterio: a.criterio ?? '', paso: a.paso ?? '', proposito: a.proposito ?? '', sql: redactar(a.sql, ctx.secretos) };
  if (!v.ok) {
    registrar(dir, { ...base, error: `rechazada: ${v.motivo}` });
    throw new Error(`consulta rechazada: ${v.motivo}`);
  }
  const { Client } = await pg();
  const cliente = new Client({
    host: env.BD_HOST, port: Number(env.BD_PUERTO) || 5432, database: env.BD_NOMBRE, user: env.BD_USUARIO, password: env.BD_CLAVE,
    ssl: /^(true|si|sí|1|require)$/i.test(env.BD_SSL ?? '') ? { rejectUnauthorized: false } : undefined,
    connectionTimeoutMillis: 8000, application_name: 'pdd-pruebas (solo lectura)', statement_timeout: datos.timeoutMs,
  });
  const avisos = [];
  try {
    await cliente.connect();
    const rol = await cliente.query('select rolsuper from pg_roles where rolname = current_user');
    if (rol.rows[0]?.rolsuper) throw new Error(`el usuario ${env.BD_USUARIO} es superusuario: configura en .env un usuario con permisos solo de lectura`);
    await cliente.query('BEGIN TRANSACTION READ ONLY');
    await cliente.query(`SET LOCAL statement_timeout = ${Number(datos.timeoutMs)}`);
    const cols = await cliente.query(
      `select table_schema, table_name, column_name,
              has_table_privilege(current_user, quote_ident(table_schema) || '.' || quote_ident(table_name), 'INSERT,UPDATE,DELETE') as escribe
         from information_schema.columns
        where lower(table_schema || '.' || table_name) = any($1)
           or (lower(table_name) = any($1) and table_schema = any(current_schemas(false)))`,
      [v.tablas],
    );
    const reales = {};
    for (const r of cols.rows) {
      for (const k of [`${r.table_schema}.${r.table_name}`.toLowerCase(), r.table_name.toLowerCase()]) {
        if (v.tablas.includes(k)) (reales[k] ??= []).push(r.column_name);
      }
      if (r.escribe && !avisos.length) avisos.push(`el usuario ${env.BD_USUARIO} tiene permisos de escritura sobre ${r.table_name}; usa uno de solo lectura`);
    }
    const malas = columnasNoPermitidas(v.sql, v.tablas, reales, datos);
    if (malas.length) throw new Error(`columna(s) no permitida(s) en datos.yml: ${malas.join(', ')}`);
    const r = await cliente.query(`SELECT * FROM (${v.sql}) AS pdd_consulta LIMIT ${datos.maximoFilas + 1}`);
    await cliente.query('ROLLBACK');
    const truncada = r.rows.length > datos.maximoFilas;
    const filas = enmascarar(r.rows.slice(0, datos.maximoFilas), datos.enmascarar);
    const json = JSON.parse(redactar(JSON.stringify(filas), ctx.secretos));
    registrar(dir, { ...base, filas: json.length, truncada, columnas: r.fields.map((f) => f.name), muestra: json.slice(0, 20), avisos });
    return { n, columnas: r.fields.map((f) => f.name), filas: json, truncada, avisos };
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    const msg = String(e.message ?? e).slice(0, 300);
    registrar(dir, { ...base, error: msg });
    throw new Error(msg);
  } finally {
    await cliente.end().catch(() => {});
  }
}
