// Navegador de pruebas: se conecta por CDP al perfil dedicado que abrió "pdd navegador" (Edge, Chrome o Brave),
// donde el usuario ya inició sesión. Cada acción deja una captura en la evidencia.
import path from 'node:path';
import { redactar, urlPermitida } from './reglas.mjs';
import { registrar, siguienteNumero } from './contexto.mjs';

let conexion = null;

async function playwright() {
  try {
    return (await import('playwright-core')).chromium;
  } catch {
    throw new Error('falta la dependencia playwright-core: ejecuta "pnpm install" en mcp/pdd-pruebas del pipeline');
  }
}

export async function pagina(env) {
  const puerto = Number(env.NAVEGADOR_PUERTO) || 9333;
  if (!conexion?.isConnected()) {
    const chromium = await playwright();
    try {
      conexion = await chromium.connectOverCDP(`http://127.0.0.1:${puerto}`, { timeout: 8000 });
    } catch {
      conexion = null;
      const e = new Error(`no hay navegador de pruebas abierto en el puerto ${puerto}. Pídele al usuario que ejecute "pdd navegador" en la raíz del proyecto, inicie sesión en el frontend y te avise; mientras tanto el caso queda bloqueado.`);
      e.sinNavegador = true;
      throw e;
    }
  }
  const ctx = conexion.contexts()[0] ?? await conexion.newContext();
  const abiertas = ctx.pages().filter((p) => !/^(devtools|chrome|edge|brave):/.test(p.url()));
  return abiertas.at(-1) ?? ctx.newPage();
}

function localizador(p, a) {
  if (a.selector) return p.locator(a.selector).first();
  if (a.etiqueta) return p.getByLabel(a.etiqueta).or(p.getByPlaceholder(a.etiqueta)).first();
  if (a.texto) {
    const t = a.texto;
    return p.getByRole('button', { name: t }).or(p.getByRole('link', { name: t })).or(p.getByRole('menuitem', { name: t })).or(p.getByRole('tab', { name: t })).or(p.getByText(t)).first();
  }
  throw new Error('indica selector, etiqueta o texto del elemento');
}

const ACCIONES = {
  async ir(p, a, env) {
    const destino = /^https?:/i.test(a.url ?? '') ? a.url : new URL(a.url ?? '/', env.FRONT_URL).toString();
    const r = urlPermitida(destino, env);
    if (!r.ok) throw new Error(r.motivo);
    await p.goto(r.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    return destino;
  },
  async clic(p, a) { await localizador(p, a).click({ timeout: 10000 }); return a.selector ?? a.texto ?? a.etiqueta; },
  async escribir(p, a) { await localizador(p, a).fill(String(a.valor ?? ''), { timeout: 10000 }); return a.selector ?? a.etiqueta ?? a.texto; },
  async seleccionar(p, a) { await localizador(p, a).selectOption(String(a.valor ?? ''), { timeout: 10000 }); return a.selector ?? a.etiqueta ?? a.texto; },
  async tecla(p, a) { await p.keyboard.press(a.tecla || 'Enter'); return a.tecla || 'Enter'; },
  async esperar(p, a) {
    if (a.selector || a.texto || a.etiqueta) await localizador(p, a).waitFor({ state: 'visible', timeout: Math.min(Number(a.ms) || 15000, 60000) });
    else await p.waitForTimeout(Math.min(Number(a.ms) || 1500, 15000));
    return a.selector ?? a.texto ?? a.etiqueta ?? `${a.ms ?? 1500} ms`;
  },
  async leer(p, a) {
    const objetivo = a.selector ?? a.texto ?? a.etiqueta;
    if (objetivo) await localizador(p, a).waitFor({ state: 'visible', timeout: 10000 });
    return objetivo ?? 'página';
  },
  async captura() { return ''; },
  async volver(p) { await p.goBack({ timeout: 15000 }); return ''; },
  async recargar(p) { await p.reload({ timeout: 30000 }); return ''; },
};
export const NOMBRES_ACCIONES = Object.keys(ACCIONES);

export async function navegador(ctx, dir, a) {
  const accion = ACCIONES[a.accion];
  if (!accion) throw new Error(`acción desconocida "${a.accion}" (usa: ${NOMBRES_ACCIONES.join(', ')})`);
  const p = await pagina(ctx.env);
  const red = [];
  const alResponder = (r) => {
    const tipo = r.request().resourceType();
    if ((tipo === 'xhr' || tipo === 'fetch') && red.length < 25) red.push({ metodo: r.request().method(), url: redactar(r.url(), ctx.secretos), estado: r.status() });
  };
  p.on('response', alResponder);
  const n = siguienteNumero(dir);
  let objetivo = '';
  let error = null;
  try {
    objetivo = await accion(p, a, ctx.env);
    await p.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  } catch (e) {
    error = String(e.message ?? e).split('\n')[0].slice(0, 300);
  } finally {
    p.off('response', alResponder);
  }
  const captura = `${String(n).padStart(3, '0')}.png`;
  let png = null;
  try {
    png = await p.screenshot({ path: path.join(dir, captura), timeout: 15000 });
  } catch { /* la página se cerró */ }
  const url = redactar(p.url(), ctx.secretos);
  const titulo = await p.title().catch(() => '');
  let texto = '';
  if (a.accion === 'leer' && (a.selector || a.texto || a.etiqueta) && !error) texto = await localizador(p, a).innerText({ timeout: 5000 }).catch(() => '');
  else texto = await p.evaluate(() => document.body?.innerText ?? '').catch(() => '');
  texto = redactar(texto.replace(/\n{3,}/g, '\n\n').trim(), ctx.secretos).slice(0, a.accion === 'leer' ? 6000 : 2500);
  const patron = ctx.env.LOGIN_PATRON;
  const sesionExpirada = Boolean(patron && url.toLowerCase().includes(patron.toLowerCase()));
  registrar(dir, {
    n, tipo: 'navegador', criterio: a.criterio ?? '', paso: a.paso ?? '', accion: a.accion, objetivo: redactar(objetivo, ctx.secretos),
    valor: a.accion === 'escribir' ? redactar(a.valor, ctx.secretos) : undefined, url, titulo, red, captura: png ? captura : null, error, sesionExpirada, texto: texto.slice(0, 1500),
  });
  return { n, url, titulo, error, sesionExpirada, red, texto, png };
}

// Valor de la sesión del navegador (token) para llamar al backend como el usuario logueado.
export async function valorDeSesion(env, fuente) {
  const [tipo, clave] = String(fuente).split(':');
  const p = await pagina(env);
  if (tipo === 'cookie') return (await p.context().cookies()).find((c) => c.name === clave)?.value ?? null;
  if (tipo === 'localStorage' || tipo === 'sessionStorage') return p.evaluate(([t, k]) => window[t].getItem(k), [tipo, clave]);
  throw new Error(`API_AUTH_DESDE_NAVEGADOR debe ser localStorage:clave, sessionStorage:clave o cookie:nombre (es "${fuente}")`);
}
