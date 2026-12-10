# pipeline-de-desarrollo

Pipeline de desarrollo con agentes de GitHub Copilot: fases fijas (plan, seguridad del plan, implementación, pruebas, SAST, code review, pruebas manuales), agentes intercambiables, gates por hooks y un dashboard local en vivo.

No es una app aparte: los hooks de Copilot levantan solos el servidor del dashboard la primera vez que los usas.

## Instalación (cada desarrollador, en su equipo)

**Requisitos:** Node.js 20 o superior, git y GitHub Copilot (Copilot CLI, VS Code o IntelliJ). No hay dependencias que instalar.

```powershell
git clone https://github.com/jdug-jadodev/dashboard-pipeline-desarrollo.git
cd dashboard-pipeline-desarrollo
node bin/pdd.mjs instalar
```

`instalar` deja en tu usuario:
- los hooks en `~/.copilot/hooks/pipeline-de-desarrollo.json`;
- los agentes (orquestador `pipeline-de-desarrollo`, `revisor`, `probador`…) en `~/.copilot/agents`;
- el MCP `pdd-pruebas` en `~/.copilot/mcp-config.json` y en el `mcp.json` de VS Code.

Después **reinicia Copilot CLI o recarga VS Code / IntelliJ** para que tome los hooks y los agentes.

Opcional: agrega `bin` al PATH (o crea un alias `pdd` → `node <ruta>/bin/pdd.mjs`) para usar `pdd` desde cualquier repo.

## Primer uso en un proyecto

1. Abre el repo del proyecto en tu IDE o terminal.
2. En el chat de Copilot elige el agente **pipeline-de-desarrollo** y pásale el requerimiento (o el número de la HU).
3. La primera vez detecta los agentes del proyecto (`.claude/agents`, `.github/agents`, `~/.copilot/agents`) y guarda `.pipeline-de-desarrollo.yml` (`pdd iniciar --guardar-config`). Ese archivo se puede subir al repo para que todo el equipo use la misma configuración.
4. Sigue la corrida en el dashboard: http://127.0.0.1:4319 (`pdd abrir`).

Azure DevOps (HU, PR): `pdd azure conectar` guarda tu PAT cifrado (DPAPI, solo Windows). Cada persona usa su propio PAT.

Modelos y esfuerzo por fase (ahorro de créditos): `pdd modelo` para verlos, `pdd modelo <fase|orquestador> <modelo> --effort <nivel>` para cambiarlos.

## Dashboard

- Es local por diseño: escucha solo en `127.0.0.1:4319` y lee las sesiones de Copilot de tu equipo. No hay servidor central compartido; cada quien ve sus corridas.
- La evidencia de cada corrida queda en `<proyecto>/.pipeline-de-desarrollo/runs/<runId>/`.
- **Borrar una corrida:** pasa el mouse sobre ella en la barra lateral y usa 🗑. Se quita del dashboard y se borra su carpeta de evidencia (no toca tu código ni git). Las corridas en curso o esperando aprobación no se pueden borrar: detenlas o ciérralas primero (`pdd cerrar`).

## Actualizar y desinstalar

```powershell
git pull
node bin/pdd.mjs instalar     # vuelve a copiar hooks y agentes; reinicia Copilot después
node bin/pdd.mjs desinstalar  # quita hooks, agentes y MCP
```

## Comandos

`pdd` sin argumentos lista todos los comandos (`iniciar`, `estado`, `aprobar`, `verificar`, `consumo`, `pr`, `entregar`, `cerrar`, `agentes`…).

## Desarrollo

```powershell
node --test test/
```