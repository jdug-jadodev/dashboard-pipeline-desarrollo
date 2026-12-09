# Catálogo de agentes

Agentes del equipo elegidos para el pipeline, con las skills y contratos que necesitan. Copia de:

- `.claude`: 963-grmovilidad-csmovilidad-fr (la versión más reciente; en iconología y PAP hay una anterior).
- `.github`: 963-grmovilidad-csmovilidad-ms.

| Agente | Origen | Para qué | Skills |
|---|---|---|---|
| archi | .claude | Arquitectura: diseño, diagramas, decisiones y auditoría | archi |
| builder | .claude | Implementación (F3 plan y F5) | builder |
| ranger | .claude | Pruebas (F6) | ranger, qa-ranger-* |
| epicureo | .claude | Refinamiento de la necesidad en historias y tareas | epicureo, janus, specter |
| agent-security | .github | Seguridad del plan y SAST tipo Checkmarx (F4, F7) | security-analysis-checkmarx, devops/checkmarx-pipeline |

Los agentes de `.claude` comparten las skills frontend-design y manual-de-marca (builder las exige para tocar UI) y la carpeta `contracts` (la importan los validadores de las skills).

No se incluyen, porque el pipeline no las usa:

- Las skills pdf, docx, xlsx y pptx: sirven para generar o leer archivos Office/PDF y su licencia (Anthropic, "All rights reserved") no permite publicarlas. Si un proyecto las necesita, se copian de `.claude/skills` de csmovilidad-fr.
- Las evals de cada skill (`evals/`, `builder/evaluations/`, `contracts/evals`, `archi/release.md`): solo sirven para desarrollar las skills.

## Instalar en un proyecto

```
pdd agentes                                  # qué está instalado en el proyecto actual
pdd agentes instalar builder,ranger          # o: todos
pdd agentes instalar todos --proyecto <ruta> --forzar
```

- Se copian a `.claude/` o `.github/` del proyecto, porque las skills llaman a sus scripts con rutas relativas (`.claude/skills/...`).
- Lo que ya existe no se toca. `--forzar` lo reemplaza completo.
- `catalogo.json` define qué agentes hay y qué skills necesita cada uno.
