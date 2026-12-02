// Alarma sonora que reproduce el propio servidor cuando la terminal de Copilot espera al usuario.
// No depende del navegador: Chrome/Edge no dejan sonar una pestaña sin clic previo y congelan las de segundo plano.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { dirDatos, escribirJson, leerJson } from './rutas.mjs';

const archivoPreferencias = () => path.join(dirDatos(), 'preferencias.json');

export function preferencias() {
  const p = leerJson(archivoPreferencias(), {}) ?? {};
  return { sonidoServidor: process.env.PDD_SONIDO !== '0' && p.sonidoServidor !== false };
}

export function guardarPreferencias(cambios) {
  const p = { ...(leerJson(archivoPreferencias(), {}) ?? {}) };
  if (typeof cambios?.sonidoServidor === 'boolean') p.sonidoServidor = cambios.sonidoServidor;
  escribirJson(archivoPreferencias(), p);
  return preferencias();
}

function sonidoWindows() {
  const media = path.join(process.env.SystemRoot || 'C:\\Windows', 'Media');
  return ['Alarm01.wav', 'Windows Notify System Generic.wav', 'Windows Exclamation.wav'].map((n) => path.join(media, n)).find((a) => fs.existsSync(a)) ?? null;
}

// Comando que suena en bucle durante `segundos`; el servidor lo corta en cuanto el usuario responde.
export function comandoAlarma(segundos, plataforma = process.platform) {
  if (plataforma === 'win32') {
    const wav = sonidoWindows();
    const tocar = wav
      ? `$p = New-Object System.Media.SoundPlayer '${wav.replace(/'/g, "''")}'; $p.Load(); $p.PlaySync()`
      : '[console]::Beep(880,180); [console]::Beep(1175,180); [console]::Beep(880,180); [console]::Beep(1175,180)';
    const script = `$fin = (Get-Date).AddSeconds(${segundos}); while ((Get-Date) -lt $fin) { ${tocar}; Start-Sleep -Milliseconds 700 }`;
    return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script]];
  }
  if (plataforma === 'darwin') return ['sh', ['-c', `end=$(($(date +%s)+${segundos})); while [ $(date +%s) -lt $end ]; do afplay /System/Library/Sounds/Glass.aiff; sleep 1; done`]];
  return ['sh', ['-c', `end=$(($(date +%s)+${segundos})); while [ $(date +%s) -lt $end ]; do paplay /usr/share/sounds/freedesktop/stereo/complete.oga 2>/dev/null || printf '\\a'; sleep 1; done`]];
}

export function crearAlarma({ duracionMs = 30000, lanzar = spawn } = {}) {
  let proceso = null;
  let reloj = null;

  function callar() {
    clearTimeout(reloj);
    reloj = null;
    if (proceso) {
      try { proceso.kill(); } catch { /* ya terminó */ }
      proceso = null;
    }
  }

  function sonar() {
    callar();
    if (!preferencias().sonidoServidor) return false;
    try {
      const [cmd, args] = comandoAlarma(Math.ceil(duracionMs / 1000));
      const p = lanzar(cmd, args, { stdio: 'ignore', windowsHide: true });
      p.on?.('error', () => { if (proceso === p) proceso = null; });
      p.on?.('exit', () => { if (proceso === p) proceso = null; });
      proceso = p;
      reloj = setTimeout(callar, duracionMs + 2000);
      reloj.unref?.();
      return true;
    } catch {
      return false;
    }
  }

  return { sonar, callar, sonando: () => Boolean(proceso) };
}
