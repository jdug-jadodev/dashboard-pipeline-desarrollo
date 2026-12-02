// Llamadas al backend como lo haría el usuario en Postman: solo GET/POST/PUT/PATCH y solo a hosts permitidos.
import { metodoPermitido, redactar, urlPermitida } from './reglas.mjs';
import { registrar, siguienteNumero } from './contexto.mjs';
import { valorDeSesion } from './navegador.mjs';

function unir(base, ruta) {
  if (/^https?:/i.test(ruta)) return ruta;
  if (!base) throw new Error('falta API_URL en .pipeline-de-desarrollo/.env');
  return `${base.replace(/\/+$/, '')}/${String(ruta ?? '').replace(/^\/+/, '')}`;
}

function headersFijos(env) {
  const h = {};
  for (const par of String(env.API_HEADERS ?? '').split(';')) {
    const i = par.indexOf(':');
    if (i > 0) h[par.slice(0, i).trim()] = par.slice(i + 1).trim();
  }
  if (env.API_AUTH_VALOR) h[env.API_AUTH_HEADER || 'Authorization'] = env.API_AUTH_VALOR;
  return h;
}

export async function api(ctx, dir, a) {
  const env = ctx.env;
  const m = metodoPermitido(a.metodo, a.headers);
  if (!m.ok) throw new Error(m.motivo);
  const u = new URL(unir(env.API_URL, a.ruta ?? a.url ?? ''));
  for (const [k, v] of Object.entries(a.query ?? {})) u.searchParams.set(k, String(v));
  const permitida = urlPermitida(u.toString(), env);
  if (!permitida.ok) throw new Error(permitida.motivo);
  const headers = { accept: 'application/json, */*', ...(a.headers ?? {}), ...headersFijos(env) };
  const secretos = [...ctx.secretos];
  if (env.API_AUTH_DESDE_NAVEGADOR && !env.API_AUTH_VALOR) {
    const token = await valorDeSesion(env, env.API_AUTH_DESDE_NAVEGADOR);
    if (!token) throw new Error(`no encontré ${env.API_AUTH_DESDE_NAVEGADOR} en el navegador de pruebas: ¿la sesión está iniciada?`);
    headers[env.API_AUTH_HEADER || 'Authorization'] = `${env.API_AUTH_PREFIJO ?? 'Bearer '}${token}`;
    secretos.push(token);
  }
  let cuerpo;
  if (a.cuerpo !== undefined && m.metodo !== 'GET') {
    cuerpo = typeof a.cuerpo === 'string' ? a.cuerpo : JSON.stringify(a.cuerpo);
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
  }
  const n = siguienteNumero(dir);
  const t0 = Date.now();
  let estado = null;
  let texto = '';
  let error = null;
  let tipo = '';
  try {
    const r = await fetch(u, { method: m.metodo, headers, body: cuerpo, redirect: 'manual', signal: AbortSignal.timeout(Math.min(Number(a.timeoutMs) || 30000, 120000)) });
    estado = r.status;
    tipo = r.headers.get('content-type') ?? '';
    texto = await r.text();
    if (/json/i.test(tipo)) {
      try { texto = JSON.stringify(JSON.parse(texto), null, 2); } catch { /* se deja como llegó */ }
    }
    if (estado >= 300 && estado < 400) texto = `(redirección a ${r.headers.get('location') ?? '?'}; no se sigue automáticamente)\n${texto}`;
  } catch (e) {
    error = e.name === 'TimeoutError' ? 'tiempo de espera agotado' : String(e.cause?.code ?? e.message ?? e);
  }
  const ms = Date.now() - t0;
  const respuesta = redactar(texto, secretos);
  const headersVisibles = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, /authorization|cookie|key|token/i.test(k) ? '***' : redactar(v, secretos)]));
  registrar(dir, {
    n, tipo: 'api', criterio: a.criterio ?? '', paso: a.paso ?? '', metodo: m.metodo, url: redactar(u.toString(), secretos),
    headers: headersVisibles, cuerpo: cuerpo ? redactar(cuerpo, secretos).slice(0, 10000) : undefined,
    estado, ms, tipoContenido: tipo, respuesta: respuesta.slice(0, 20000), error,
  });
  return { n, metodo: m.metodo, url: redactar(u.toString(), secretos), estado, ms, error, respuesta: respuesta.slice(0, 8000), truncada: respuesta.length > 8000 };
}
