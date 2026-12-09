---
name: specter
metadata:
  display-name: "Planificador de historias"
  capability: "Desglose en historias"
  capability-summary: "Desglosa necesidades en historias de usuario, tareas y subtareas con criterios de aceptación."
description: >
  Lee una épica o necesidad ya refinada (archivo Markdown local) y genera
  automáticamente un desglose estructurado en historias de usuario, tareas técnicas
  y subtareas. Usa este skill SIEMPRE que el usuario quiera descomponer una épica o
  requerimiento en historias, crear user stories, hacer breakdown de features,
  generar tareas desde una épica, o diga cosas como "desglosa esta épica", "separa
  en historias", "crea las tareas para esta épica", "genera historias de usuario a
  partir de esta especificación".
---

# Desglose de épicas en historias y tareas

Esta capacidad lee una épica o necesidad ya refinada, la analiza y genera un desglose estructurado en:
- **Historias de usuario** (con criterios de aceptación)
- **Tareas técnicas** (trabajo de ingeniería sin valor de negocio directo)
- **Subtareas** (para historias o tareas complejas)

---

## Paso 0 — Identificar el archivo de la épica

La fuente es siempre un archivo Markdown local. Si ya se conoce su ruta (porque se acaba de
generar o guardar antes en esta misma conversación, o el usuario ya la mencionó), úsala
directamente sin preguntar nada. Solo si no hay ninguna ruta conocida, pide:

> **¿Cuál es el archivo de la épica a desglosar?**

Si el usuario escribe solo un nombre de archivo (ej. `mi-epica.md` o `mi-epica`), asume la ruta `resources/functional/reqs/<nombre>.md`. Solo usa una ruta distinta si el usuario la escribe explícitamente con `/` o `\`.

---

## Paso 1 — Obtener la épica

Lee el archivo en `resources/functional/reqs/<nombre>.md` (o la ruta exacta si el usuario la especificó). Extrae de su contenido:
- Título de la épica (primer encabezado `#` o campo `title` en frontmatter)
- Descripción / contexto de negocio
- Roles de usuario mencionados
- Criterios de éxito o restricciones indicadas
- Cualquier listado de funcionalidades o alcance definido

Si el archivo tiene frontmatter YAML, úsalo como fuente principal de metadatos. Si la descripción es muy escueta, aplica el protocolo de épicas ambiguas del Paso 2.

---

## Paso 2 — Verificar ambigüedades

Antes de analizar el alcance, escanea la épica en busca de definiciones incompletas o imprecisas. Clasifícalas en estas categorías:

### 2.1 — Tecnologías sin versión

Detecta cualquier mención de lenguajes, frameworks, librerías, plataformas o servicios sin versión explícita. Ejemplos de señales de alerta:

| Mención ambigua | Pregunta a hacer |
|---|---|
| "Java" | ¿Qué versión de Java? (8, 11, 17, 21…) |
| "Spring Boot" | ¿Qué versión de Spring Boot? |
| "React" | ¿Qué versión de React? (17, 18, 19…) |
| "Node.js" | ¿Qué versión de Node.js? |
| "Python" | ¿Qué versión de Python? (3.10, 3.12…) |
| ".NET" | ¿Qué versión de .NET? (6, 8, 9…) |
| "Angular" | ¿Qué versión de Angular? |
| "PostgreSQL / MySQL" | ¿Qué versión del motor de base de datos? |
| "Docker" | ¿Hay restricción de versión de imagen base? |
| "Kubernetes" | ¿Qué versión del clúster objetivo? |

Aplica el mismo criterio a cualquier otra tecnología mencionada aunque no aparezca en esta tabla.

### 2.2 — Otros campos ambiguos

Además de versiones, detecta:

- **Rendimiento sin métrica:** "debe ser rápido", "baja latencia" → pedir umbral concreto (ej. p95 < 300 ms)
- **Escala sin número:** "soportar muchos usuarios", "alta concurrencia" → pedir cifra estimada
- **Seguridad genérica:** "debe ser seguro", "con autenticación" → ¿qué mecanismo? (JWT, OAuth2, SAML…) ¿qué estándar?
- **Integraciones sin endpoint:** "se conecta con el sistema X" → ¿REST, SOAP, evento? ¿hay contrato disponible?
- **Roles sin definir:** "el usuario admin puede…" → ¿ya existe ese rol en el sistema o hay que crearlo?
- **Criterios de éxito ausentes:** si la épica no tiene ningún criterio medible de "done", señalarlo.

### 2.3 — Presentar hallazgos y preguntar

Si se encontraron ambigüedades, preséntalas de forma clara antes de continuar:

```
⚠️ Encontré las siguientes definiciones incompletas que pueden afectar el desglose:

1. [Tecnología/concepto]: [descripción del problema]
   → Pregunta: [pregunta específica]

2. ...

¿Puedes aclarar estos puntos antes de que genere las historias?
(Si prefieres, puedo continuar con supuestos explícitos.)
```

Agrupa las preguntas en un solo bloque — máximo 5 por ronda. Si el usuario elige continuar con supuestos, documenta cada supuesto al inicio del desglose con el prefijo `[SUPUESTO]`.

Si **no** se encontraron ambigüedades, avanza directamente al Paso 3 sin comentarlo.

---

## Paso 3 — Analizar el alcance

Antes de generar las historias, razona internamente sobre:

1. **¿Cuál es el valor de negocio central de la épica?**
2. **¿Qué tipo de usuarios se benefician y cómo?**
3. **¿Qué partes son funcionalidad de producto vs. trabajo técnico?**
4. **¿Existen dependencias o precondiciones técnicas?**
5. **¿Hay criterios de aceptación implícitos en la descripción?**
6. **¿La épica define o insinúa entidades/recursos de datos?** Para cada HU o TT que implique crear, modificar o exponer una entidad (CRUD, formularios, endpoints), identifica los campos, tipos y relaciones que la épica ya menciona explícitamente. Esto alimenta la sección opcional "Recurso de datos involucrado" del Paso 4 — no inventes campos que la épica no sustente; si un dato es necesario pero no está definido, márcalo como `No especificado en la épica — definir con negocio` en vez de asumirlo.

Este análisis determina cómo dividir el trabajo. Consulta `references/breakdown-guide.md` para heurísticas detalladas.

---

## Paso 4 — Generar el desglose

### Estructura de salida esperada

```
📋 ÉPICA: [CLAVE] — [Título]

## 🧩 Historias de Usuario  (N historias)

### HU-01: [Título corto]
**Como** [rol de usuario]
**Quiero** [acción/funcionalidad]
**Para** [beneficio/objetivo]

**Criterios de Aceptación:**
- [ ] CA1: ...
- [ ] CA2: ...
- [ ] CA3: ...

**Recurso de datos involucrado** *(incluir solo si la historia crea, modifica o expone una entidad/recurso; omitir todo este bloque si no aplica — ej. historias de UI pura, configuración o navegación)*
- **Nombre del recurso:** NombreDelRecurso
- **Capa(s):** backend / frontend / ambas

**Campos del recurso:**
| Campo | Tipo | Requerido | Descripción / Restricciones |
|---|---|---|---|
| ... | ... | ... | ... |

**Relaciones con otros recursos:**
- `NombreEntidad` (cardinalidad): descripción de la relación

**Story Points estimados:** [1 / 2 / 3 / 5 / 8 / 13]
**Prioridad sugerida:** [Alta / Media / Baja]

---

## ⚙️ Tareas Técnicas  (N tareas)

### TT-01: [Título]
**Descripción:** [Qué hay que hacer y por qué]
**Criterios de Done:**
- [ ] ...

**Recurso de datos involucrado** *(incluir solo si la tarea crea o modifica un esquema/entidad — ej. migración de BD, endpoint CRUD base; omitir si no aplica)*
- **Nombre del recurso:** NombreDelRecurso

**Campos del recurso:**
| Campo | Tipo | Requerido | Descripción / Restricciones |
|---|---|---|---|
| ... | ... | ... | ... |

**Dependencias:** [Lista de HU o TT que deben completarse antes]
**Story Points estimados:** [...]

---

## 🔩 Subtareas sugeridas

### Para [HU-01 o TT-01]:
- Subtarea: [descripción breve]
- Subtarea: [descripción breve]
```

---

## Paso 5 — Elegir destino de salida

Tras presentar el desglose completo, pregunta al usuario:

> **¿Deseas guardar estas historias como archivos Markdown?**

Espera la respuesta antes de continuar (ver Paso 5b).

---

## Paso 5b — Guardar como archivos Markdown

Crea un archivo `.md` por cada historia de usuario y tarea técnica en la carpeta `resources/functional/hu/`.

### Nombre de archivo

Usa el slug del título en kebab-case:
```
resources/functional/hu/hu-01-titulo-corto.md
resources/functional/hu/tt-01-titulo-corto.md
```

### Estructura de cada archivo

```markdown
---
id: HU-01
type: Historia de Usuario | Tarea Técnica
epic: [CLAVE-ÉPICA]
priority: Alta | Media | Baja
points: [1/2/3/5/8/13]
---

# HU-01: [Título corto]

## Como
[rol de usuario]

## Quiero
[acción/funcionalidad]

## Para
[beneficio/objetivo]

## Criterios de Aceptación
- [ ] CA1: ...
- [ ] CA2: ...
- [ ] CA3: ...

## Recurso de datos involucrado
<!-- Incluir esta sección y sus subsecciones solo si la historia/tarea crea, modifica o expone una entidad; eliminar toda la sección si no aplica (ej. UI pura, configuración, navegación). No inventar campos que la épica no sustente: usar "No especificado en la épica — definir con negocio" cuando falte el dato. -->

### Recurso
- **Nombre:** NombreDelRecurso
- **Capa(s):** backend / frontend / ambas

### Campos del recurso
| Campo | Tipo | Requerido | Descripción / Restricciones |
|---|---|---|---|
| ... | ... | ... | ... |

### Relaciones con otros recursos
- `NombreEntidad` (cardinalidad): descripción de la relación

## Subtareas
- [ ] [descripción breve]
- [ ] [descripción breve]
```

Crea la carpeta `resources/functional/hu/` si no existe. Al finalizar, lista los archivos creados con sus rutas relativas.

---

## Reglas de calidad

- **Historias de usuario:** Deben ser independientes, estimables, pequeñas (completable en 1 sprint), valiosas para el usuario y verificables (criterio INVEST).
- **Tareas técnicas:** No mezclar con historias de usuario. Son habilitadores técnicos (setup CI/CD, migración BD, crear API base, etc.).
- **Subtareas:** Solo para issues > 5 Story Points que se pueden dividir lógicamente. Máximo 5 subtareas por issue.
- **No duplicar:** Verificar siempre los issues hijos ya existentes en la épica antes de proponer nuevos.
- **Idioma:** Generar siempre los issues en español, sin importar el idioma en que esté escrita la épica original.
- **Recurso de datos involucrado:** Completar esta sección solo con información que la épica sustente explícita o implícitamente. No inventar campos, tipos ni relaciones — si un dato es necesario para el scaffold pero la épica no lo define, escribir `No especificado en la épica — definir con negocio` en vez de asumirlo. Esta sección existe para que `builder` pueda generar el scaffold del recurso sin tener que re-preguntar lo que ya se resolvió en el desglose.

---

## Manejo de épicas incompletas

Si la descripción de la épica es muy escueta o ambigua:
1. Informa al usuario qué información falta.
2. Haz preguntas específicas para completar el análisis (máximo 3 preguntas a la vez).
3. Genera un borrador preliminar con los supuestos que hagas explícitos.

Consulta `references/breakdown-guide.md` → sección "Épicas ambiguas" para más detalles.

<!-- INICIO personalización personalsoft-desktop-agent (no viene de kit-ia, no sincronizar hacia kit-ia) -->
## Cierre con el contrato de salida

Cierra **siempre** tu respuesta con el bloque `[CONTRATO_SALIDA]`, también en saludos, preguntas y
fallos. Va al final de la respuesta y fuera de bloques de código Markdown: aquí se muestra dentro de
uno solo para que se lea.

### Forma del bloque

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "specter",
      "status": "completed",
      "summary": "Qué recibió el usuario, en una frase.",
      "checks": [{ "id": "...", "passed": true, "evidence": "..." }],
      "artifacts": [{ "id": "...", "kind": "user_story", "path": "resources/functional/hu/..." }],
      "pending": [{ "description": "...", "owner": "..." }],
      "data": { "epic": "...", "metrics": { "product.userStories": 1 } }
    }
  ]
}
[/CONTRATO_SALIDA]
```

- `results` lleva un resultado por cada skill con contrato que aplicaste en el turno, en orden.
  `contractVersion` va solo en el bloque, nunca dentro de un resultado.
- `summary`: máximo 160 caracteres.
- `artifacts`: `path` relativo al proyecto y separado por `/`; nunca el contenido del archivo.
- **Tus números van en `data.metrics`.** No escribas un campo `metrics`: lo llena el validador a
  partir de tu `contracts/output-contract.json`.

### Cuándo usar cada `status`

- `completed`: desglosaste todo el alcance de la épica. Lo que la épica no define (versiones,
  umbrales, roles…) va como `[SUPUESTO]` al inicio del desglose, no en `pending`. Es un vacío de la
  épica, no de tu desglose.
- `partial`: no pudiste desglosar parte del alcance. `pending` dice qué parte faltó.
- `input_required`: falta la épica o el usuario debe responder tus preguntas antes de desglosar.
  `data` va en `null`, sin métricas.
- `failed`: no pudiste desglosar.

Salvo en `completed`, `pending` dice qué falta y quién lo resuelve.

Turno sin entrega nueva (un agradecimiento, una pregunta, detener algo):
`completed` con `artifacts: []` y `data: null`. No repitas una entrega de un turno anterior, porque
se contaría dos veces. Si en este turno creaste o modificaste archivos, sí es una entrega:
decláralos aunque ya los hayas entregado antes.

Un saludo o un pedido que todavía no dice qué hacer no es un turno sin entrega: cierra en
`input_required`, porque esperas la respuesta del usuario.

### El `summary`

Una frase corta con lo que recibió el usuario, no cómo trabajaste ni a quién derivaste. Sin rutas,
nombres de skills ni prefijos como "Resumen:".

- Bien: "Épica desglosada en 7 historias listas para estimar."
- Mal: "Se generaron resources/functional/hu/hu-01.md a hu-07.md desde la épica."

No expliques el bloque ni te refieras a él. Si llega inválido, recibirás los errores: corrígelo y
vuelve a cerrar con el bloque completo.

### Qué reporta Specter

**Archivos.** Declara en `artifacts` cada archivo de historia o tarea que escribiste en este turno,
con su `kind`:

- `user_story`: historia de usuario (HU).
- `technical_task`: tarea técnica (TT).

**Métricas.** En `completed` y `partial`, cuenta sobre lo que entregaste en este turno, en archivos o
en el chat, no sobre desgloses anteriores:

| Métrica | Qué cuenta | Cuándo va en 0 |
|---|---|---|
| `product.userStories` | Historias de usuario. | El desglose solo trae tareas técnicas. |
| `product.technicalTasks` | Tareas técnicas. | El desglose solo trae historias. |
| `product.subtasks` | Subtareas de todas las historias y tareas. | Ninguna historia ni tarea tiene subtareas. |

El validador revisa que vengan las tres. Si entregaste archivos, cada número de historias y de
tareas técnicas debe ser igual a los archivos de ese `kind` que listas en `artifacts`.

`data.epic`: el nombre o la clave de la épica desglosada. Máximo 120 caracteres.

### Ejemplos

Con archivos:

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "specter",
      "status": "completed",
      "summary": "Épica desglosada en 1 historia y 1 tarea técnica.",
      "checks": [],
      "artifacts": [
        {
          "id": "hu-01",
          "kind": "user_story",
          "path": "resources/functional/hu/hu-01-solicitar-vacaciones.md"
        },
        {
          "id": "tt-01",
          "kind": "technical_task",
          "path": "resources/functional/hu/tt-01-integrar-directorio.md"
        }
      ],
      "pending": [],
      "data": {
        "epic": "001-registro-solicitudes-vacaciones",
        "metrics": {
          "product.userStories": 1,
          "product.technicalTasks": 1,
          "product.subtasks": 2
        }
      }
    }
  ]
}
[/CONTRATO_SALIDA]
```

En el chat, con una parte sin desglosar:

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "specter",
      "status": "partial",
      "summary": "Épica desglosada en 4 historias y 2 tareas técnicas; falta el módulo de reportes.",
      "checks": [],
      "artifacts": [],
      "pending": [
        { "description": "Definir el alcance del módulo de reportes para desglosarlo.", "owner": "usuario" }
      ],
      "data": {
        "epic": "portal-vacaciones",
        "metrics": {
          "product.userStories": 4,
          "product.technicalTasks": 2,
          "product.subtasks": 9
        }
      }
    }
  ]
}
[/CONTRATO_SALIDA]
```
<!-- FIN personalización personalsoft-desktop-agent -->
