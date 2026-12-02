#!/usr/bin/env node
// MCP "pdd-pruebas": herramientas para que el agente probador pruebe como lo haría una persona
// (backend, frontend y consultas de solo lectura) dejando evidencia en la corrida del pipeline.
// Protocolo MCP por stdio (JSON-RPC 2.0, un mensaje por línea), sin SDK.
import readline from 'node:readline';
import { cargar, carpetaEvidencia, proyectoDe } from './contexto.mjs';
import { hostsPermitidos, METODOS } from './reglas.mjs';
import { NOMBRES_ACCIONES, navegador } from './navegador.mjs';
import { api } from './api.mjs';
import { consultaBd } from './bd.mjs';

const VERSION = '1.0.0';
const comun = {
  proyecto: { type: 'string', description: 'Ruta absoluta de la raíz del proyecto (la que indica el pipeline). Si se omite, se usa el directorio de trabajo.' },
  criterio: { type: 'string', description: 'Criterio de aceptación que estás probando, p. ej. "CA-01". Asocia esta evidencia al criterio.' },
  paso: { type: 'string', description: 'Qué estás haciendo en este paso, en lenguaje natural (queda en la evidencia).' },
};

const HERRAMIENTAS = [
  {
    name: 'contexto',
    description: 'Empieza por aquí. Devuelve la corrida, las URLs del backend y del frontend, los datos de prueba que dejó el usuario (placas, usuarios…), las tablas que puedes consultar y qué herramientas están configuradas. Nunca devuelve credenciales.',
    inputSchema: { type: 'object', properties: { proyecto: comun.proyecto } },
  },
  {
    name: 'api',
    description: `Llama al backend como lo haría una persona con Postman. Métodos: ${METODOS.join(', ')} (DELETE está bloqueado). La autenticación la agrega el MCP desde el .env: no la pidas ni la inventes. Cada llamada queda como evidencia numerada (n).`,
    inputSchema: {
      type: 'object',
      required: ['metodo', 'ruta', 'criterio'],
      properties: {
        ...comun,
        metodo: { type: 'string', enum: METODOS },
        ruta: { type: 'string', description: 'Ruta relativa a API_URL (p. ej. "/vehiculos/ABC123") o URL completa de un host permitido.' },
        query: { type: 'object', description: 'Parámetros de consulta (clave: valor).' },
        headers: { type: 'object', description: 'Headers adicionales (no de autenticación).' },
        cuerpo: { description: 'Cuerpo JSON (objeto) o texto, para POST/PUT/PATCH.' },
      },
    },
  },
  {
    name: 'navegador',
    description: `Usa el frontend en el navegador de pruebas del usuario (Edge, Chrome o Brave, con la sesión ya iniciada). Acciones: ${NOMBRES_ACCIONES.join(', ')}. Ubica elementos por "texto" visible (botones, enlaces), "etiqueta" (label o placeholder de un campo) o "selector" (CSS/Playwright). Cada acción deja una captura de pantalla como evidencia numerada (n) y devuelve el texto visible de la página.`,
    inputSchema: {
      type: 'object',
      required: ['accion', 'criterio'],
      properties: {
        ...comun,
        accion: { type: 'string', enum: NOMBRES_ACCIONES },
        url: { type: 'string', description: 'Para "ir": ruta relativa a FRONT_URL o URL completa de un host permitido.' },
        texto: { type: 'string', description: 'Texto visible del elemento (botón, enlace, pestaña…).' },
        etiqueta: { type: 'string', description: 'Label o placeholder del campo.' },
        selector: { type: 'string', description: 'Selector CSS o de Playwright, si texto/etiqueta no alcanzan.' },
        valor: { type: 'string', description: 'Para "escribir" o "seleccionar".' },
        tecla: { type: 'string', description: 'Para "tecla": Enter, Tab, Escape…' },
        ms: { type: 'number', description: 'Para "esperar": milisegundos máximos.' },
        ver: { type: 'boolean', description: 'true para recibir la captura como imagen (úsalo para verificar lo que se ve en pantalla).' },
      },
    },
  },
  {
    name: 'consulta_bd',
    description: 'Consulta de SOLO LECTURA a PostgreSQL para buscar datos de prueba (p. ej. placas en cierto estado) o verificar el efecto de una prueba. Una sola sentencia SELECT, solo sobre las tablas y columnas que permitió el usuario; algunas columnas llegan enmascaradas. No intentes escribir: se rechaza.',
    inputSchema: {
      type: 'object',
      required: ['sql', 'proposito', 'criterio'],
      properties: { ...comun, sql: { type: 'string' }, proposito: { type: 'string', description: 'Para qué la necesitas (queda en la evidencia).' } },
    },
  },
];

function resumenContexto(ctx) {
  if (!ctx.env) {
    return { configurado: false, mensaje: `No existe ${ctx.proyecto}\\.pipeline-de-desarrollo\\.env. Marca los casos como bloqueados y dile al usuario exactamente esto: ejecuta "pdd pruebas init" en la raíz del proyecto; en .pipeline-de-desarrollo\\.env completa API_URL, API_AUTH_HEADER y API_AUTH_VALOR (o API_AUTH_DESDE_NAVEGADOR), FRONT_URL si hay frontend y BD_* si quieres que busque datos; en datos-prueba.yml escribe las placas o datos de prueba; luego "pdd navegador" si hay frontend. No inventes otros nombres de variables ni ofrezcas alternativas (curl, leer variables de entorno, el .env de la raíz).` };
  }
  const e = ctx.env;
  return {
    configurado: true,
    proyecto: ctx.proyecto,
    corrida: ctx.runId ?? '(sin corrida activa: la evidencia queda en .pipeline-de-desarrollo/pruebas-manuales/sin-corrida)',
    backend: e.API_URL ? { url: e.API_URL, autenticacion: e.API_AUTH_VALOR ? 'fija (.env)' : e.API_AUTH_DESDE_NAVEGADOR ? `de la sesión del navegador (${e.API_AUTH_DESDE_NAVEGADOR.split(':')[0]})` : 'ninguna' } : null,
    frontend: e.FRONT_URL ? { url: e.FRONT_URL, navegador: e.NAVEGADOR || 'edge', puerto: Number(e.NAVEGADOR_PUERTO) || 9333 } : null,
    hostsPermitidos: [...hostsPermitidos(e)],
    baseDeDatos: e.BD_HOST ? { tablas: ctx.datos?.tablas ?? {}, enmascaradas: ctx.datos?.enmascarar ?? [], maximoFilas: ctx.datos?.maximoFilas ?? 50 } : null,
    datosDePrueba: ctx.datosPrueba ?? '(el usuario no dejó datos de prueba en .pipeline-de-desarrollo/datos-prueba.yml: búscalos con consulta_bd si está configurada)',
    criteriosDelWorkItem: ctx.criterios ?? null,
  };
}

async function llamar(nombre, a) {
  const ctx = cargar(proyectoDe(a.proyecto));
  if (nombre === 'contexto') return { texto: JSON.stringify(resumenContexto(ctx), null, 2) };
  if (!ctx.env) throw new Error(resumenContexto(ctx).mensaje);
  const dir = carpetaEvidencia(ctx);
  if (nombre === 'api') return { texto: JSON.stringify(await api(ctx, dir, a), null, 2) };
  if (nombre === 'consulta_bd') return { texto: JSON.stringify(await consultaBd(ctx, dir, a), null, 2) };
  if (nombre === 'navegador') {
    const { png, ...r } = await navegador(ctx, dir, a);
    const aviso = r.sesionExpirada ? '\n⚠ La sesión del frontend expiró (la URL es la de login). No intentes iniciar sesión: marca el caso como bloqueado y pide al usuario que inicie sesión en el navegador de pruebas.' : '';
    return { texto: `${JSON.stringify(r, null, 2)}${aviso}`, imagen: a.ver && png ? png.toString('base64') : null, error: Boolean(r.error) };
  }
  throw new Error(`herramienta desconocida: ${nombre}`);
}

const enviar = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);

async function atender(m) {
  const { id, method, params } = m;
  if (id === undefined || id === null) return;
  try {
    switch (method) {
      case 'initialize':
        return enviar({ id, result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'pdd-pruebas', version: VERSION } } });
      case 'ping':
        return enviar({ id, result: {} });
      case 'tools/list':
        return enviar({ id, result: { tools: HERRAMIENTAS } });
      case 'tools/call': {
        try {
          const r = await llamar(params?.name, params?.arguments ?? {});
          const content = [{ type: 'text', text: r.texto }];
          if (r.imagen) content.push({ type: 'image', data: r.imagen, mimeType: 'image/png' });
          return enviar({ id, result: { content, isError: Boolean(r.error) } });
        } catch (e) {
          return enviar({ id, result: { content: [{ type: 'text', text: `Error: ${e.message ?? e}` }], isError: true } });
        }
      }
      default:
        return enviar({ id, error: { code: -32601, message: `método no soportado: ${method}` } });
    }
  } catch (e) {
    return enviar({ id, error: { code: -32603, message: String(e.message ?? e) } });
  }
}

readline.createInterface({ input: process.stdin }).on('line', (l) => {
  if (!l.trim()) return;
  let m;
  try { m = JSON.parse(l); } catch { return enviar({ id: null, error: { code: -32700, message: 'JSON inválido' } }); }
  for (const x of Array.isArray(m) ? m : [m]) atender(x);
});
process.stdin.on('end', () => process.exit(0));
