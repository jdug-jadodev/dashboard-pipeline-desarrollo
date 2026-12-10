// Comandos que el pipeline aprueba solo (preToolUse → permissionDecision "allow") mientras gobierna una corrida:
// pdd, lectura (git de consulta, Get-Content, Select-String, rg…) y Gradle (compilar/probar). Así la corrida no se
// queda esperando un "¿permitir?" que nadie contesta. Todo lo demás sigue el flujo normal de permisos de Copilot.

import path from 'node:path';

const LECTURA = new Set([
  'get-content', 'gc', 'cat', 'type', 'select-string', 'sls', 'get-childitem', 'gci', 'ls', 'dir', 'test-path', 'get-item',
  'resolve-path', 'split-path', 'join-path', 'get-location', 'pwd', 'measure-object', 'select-object', 'select', 'sort-object',
  'sort', 'where-object', 'where', '?', 'foreach-object', '%', 'group-object', 'format-table', 'ft', 'format-list', 'fl',
  'out-string', 'out-null', 'write-output', 'write-host', 'echo', 'convertfrom-json', 'convertto-json', 'get-filehash',
  'rg', 'findstr', 'grep', 'head', 'tail', 'wc', 'set-location', 'cd', 'push-location', 'pop-location', 'foreach', 'if',
  'else', 'elseif', 'in',
]);
const GIT_LECTURA = /^(status|diff|log|show|rev-parse|ls-files|blame|shortlog|describe|merge-base|cat-file|grep)$/;
const GRADLE_PROHIBIDO = /\b(publish\w*|upload\w*|deploy\w*|release\w*)\b/i;
const PELIGRO = /\$\(|`|\b(invoke-expression|iex|invoke-command|icm|start-process|saps|invoke-webrequest|iwr|invoke-restmethod|irm|add-type|remove-\w+|set-(?!location)\w+|new-\w+|clear-\w+|stop-\w+|out-file|copy-item|move-item|rename-item|-encodedcommand)\b|\[\s*(system\.)?(io|net|diagnostics|reflection|convert)\b/i;
const REDIRECCION_OK = /\s*(2>&1|[*2]?>\s*\$null|[*2]?>\s*nul\b)/gi;

// Divide fuera de comillas por ; | & && || saltos de línea, llaves y paréntesis.
function segmentos(c) {
  const out = [];
  let actual = '';
  let comilla = null;
  for (const ch of c) {
    if (comilla) {
      actual += ch;
      if (ch === comilla) comilla = null;
    } else if (ch === '"' || ch === "'") {
      comilla = ch;
      actual += ch;
    } else if (';|&\n\r{}()'.includes(ch)) {
      out.push(actual);
      actual = '';
    } else actual += ch;
  }
  if (comilla) return null;
  out.push(actual);
  return out.map((s) => s.trim()).filter(Boolean);
}

const sinComillas = (t) => t.replace(/^["']|["']$/g, '');
const mismoArchivo = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

function segmentoSeguro(s, { pdd, gradle }) {
  if (/^["'\d@,$-]/.test(s) && !/^\$[\w:]+\s*=/.test(s)) return true; // literal, operador o expresión ($x.Prop -like ...)
  const asignacion = /^\$[\w:]+\s*=\s*(.*)$/.exec(s);
  if (asignacion) return !asignacion[1] || segmentoSeguro(asignacion[1], { pdd, gradle });
  const tokens = s.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const cmd = sinComillas(tokens[0] ?? '').toLowerCase();
  if (LECTURA.has(cmd)) return true;
  if (cmd === 'git') {
    const resto = tokens.slice(1).filter((t, i, a) => !/^--no-pager$/.test(t) && !(a[i - 1] === '-C') && t !== '-C');
    const sub = (resto[0] ?? '').toLowerCase();
    if (sub === 'branch') return resto.slice(1).every((t) => /^(--show-current|-a|-r|-v|-vv|--list)$/.test(t));
    if (sub === 'remote') return resto.slice(1).every((t) => t === '-v');
    return GIT_LECTURA.test(sub);
  }
  if (/^(node|node\.exe)$/.test(path.basename(cmd)) && pdd && tokens[1] && mismoArchivo(sinComillas(tokens[1]), pdd)) return true;
  if (gradle && /^(\.[\\/])?gradlew(\.bat)?$/.test(cmd)) return !GRADLE_PROHIBIDO.test(s);
  return false;
}

// pdd: ruta absoluta de bin/pdd.mjs. gradle: si se permite gradlew (corrida activa).
export function autoAprobable(comando, { pdd = null, gradle = true } = {}) {
  const c = String(comando ?? '').replace(REDIRECCION_OK, ' ');
  if (!c.trim() || c.length > 4000 || PELIGRO.test(c) || />/.test(c)) return false;
  const segs = segmentos(c);
  return Boolean(segs?.length) && segs.every((s) => segmentoSeguro(s, { pdd, gradle }));
}
