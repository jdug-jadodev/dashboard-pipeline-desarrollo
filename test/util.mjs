import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function proyectoTemporal({ claude = [], github = [], usuario = [], config } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'pdd-'));
  const proyecto = path.join(raiz, 'proyecto');
  const home = path.join(raiz, 'copilot');
  const datos = path.join(raiz, 'datos');
  fs.mkdirSync(path.join(proyecto, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(proyecto, '.git', 'HEAD'), 'ref: refs/heads/feature/HU-1\n');
  const agentes = (dir, lista) => {
    fs.mkdirSync(dir, { recursive: true });
    for (const a of lista) {
      const [archivo, nombre, tools] = Array.isArray(a) ? a : [`${a}.agent.md`, a];
      const extra = tools ? `tools: ${tools}\n` : '';
      fs.writeFileSync(path.join(dir, archivo), nombre ? `---\nname: ${nombre}\ndescription: agente ${nombre}\n${extra}---\nhola\n` : 'sin frontmatter\n');
    }
  };
  agentes(path.join(proyecto, '.claude', 'agents'), claude);
  agentes(path.join(proyecto, '.github', 'agents'), github);
  agentes(path.join(home, 'agents'), usuario);
  if (config) fs.writeFileSync(path.join(proyecto, '.pipeline-de-desarrollo.yml'), config);
  return { raiz, proyecto, home, datos, limpiar: () => fs.rmSync(raiz, { recursive: true, force: true }) };
}

export function bloque(c) {
  return `Listo.\n\n\`\`\`pipeline-de-desarrollo\n${JSON.stringify(c)}\n\`\`\``;
}
