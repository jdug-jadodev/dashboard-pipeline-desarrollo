---
name: builder
metadata:
  display-name: "Constructor de código"
  capability: "Construcción de módulos"
  capability-summary: "Implementa funcionalidades, correcciones e integraciones con pruebas y evidencia del cambio."
description: >
  Genera el scaffold completo de un nuevo módulo de dominio para cualquier
  proyecto, en cualquier lenguaje y stack. Recibe como entrada un ID de historia
  de usuario o tarea técnica de Jira, o la ruta a un archivo Markdown en
  resources/functional/hu/. Detecta automáticamente el lenguaje, framework, ORM
  y patrón arquitectónico del proyecto. Si no existe documentación técnica en
  resources/design o resources/architecture, analiza el codebase y la crea.
  Luego genera el scaffold respetando los patrones reales del proyecto.
---

# Skill: Scaffold de Módulo — Agnóstico de Stack

Genera un módulo completo siguiendo los patrones arquitectónicos y el lenguaje
reales del proyecto. Opera en cuatro fases secuenciales: resolución de entrada,
descubrimiento de arquitectura, análisis del recurso y generación.

La skill **no asume ningún lenguaje ni framework**. Todo lo que genera deriva
del análisis del codebase y del requerimiento funcional provisto, nunca de
suposiciones externas.

---

## FASE E — RESOLUCIÓN DE ENTRADA

Esta es la primera fase. Antes de analizar el codebase, resolver la fuente
de requerimientos del módulo a construir.

### E.1 Determinar la fuente de entrada

El usuario invoca la skill con uno de estos dos formatos:

```
/builder PROJ-123
/builder resources/functional/hu/nombre-del-archivo.md
```

Si el usuario no proveyó ningún argumento, preguntar:

> ¿Cuál es la fuente de requerimientos? Puedes indicar:
> - La ruta a un archivo en `resources/functional/hu/` (ej: `hu-crear-proveedor.md`)

### E.2 El usuario no tiene todavía una historia (quiere crear algo nuevo)

Si el usuario responde que no tiene un archivo ni un ID — quiere construir algo que aún no existe
como requerimiento — Builder **no improvisa un cuestionario propio para armar la especificación**:
esa es la responsabilidad de Epicureo (ambigüedad, rondas de clarificación, criterios de
aceptación), y duplicarla aquí produce una historia sin ese análisis.

Decidir según el tamaño real del pedido:

- **Requiere especificación** (un recurso/módulo nuevo, reglas de negocio, múltiples campos o
  actores, algo que un tercero necesitaría entender sin más contexto): recomienda primero
  refinar con Epicureo y explica el beneficio de trazabilidad. No bloquees por defecto: si el
  usuario confirma que desea continuar, registra en el entregable técnico el alcance directo,
  supuestos, criterios de aceptación acordados y pruebas realizadas. Solo detente para pedir
  aclaración cuando falte un dato indispensable o el cambio pueda romper una interfaz existente.
- **No requiere especificación** (un cambio puntual y acotado: un campo suelto, un ajuste menor,
  algo que se entiende completo en una frase): preguntar directo lo mínimo necesario y continuar
  con la Fase 0 sin pasar por Epicureo ni por un archivo de HU intermedio.

Ante la duda, haz una pregunta corta sobre el alcance o propone el flujo con Epicureo; no impidas
un ajuste que el usuario pueda describir y confirmar con claridad.

---

### E.3 Entrada desde archivo Markdown

Si el input es una ruta a un archivo Markdown:

1. Verificar que el archivo existe en `resources/functional/hu/`.
2. Si no existe, informar al usuario y detener la ejecución.
3. Leer el archivo y extraer los datos según la estructura del §E.4.

---

### E.4 Estructura esperada del archivo Markdown de HU

Los archivos en `resources/functional/hu/` deben seguir esta estructura.
La skill la usa para extraer información y también la produce cuando guarda
un issue de Jira.

```markdown
# [ID] Título del recurso / historia

## Descripción funcional
<!-- Qué necesita el negocio. Como [actor], quiero [acción], para [beneficio]. -->

## Recurso a crear
- **Nombre:** NombreDelRecurso (en el naming convention del proyecto)
- **Capa(s):** backend / frontend / ambas

## Campos del recurso
| Campo | Tipo | Requerido | Descripción / Restricciones |
|---|---|---|---|
| nombre | string | sí | Mínimo 3 caracteres |
| ... | | | |

## Relaciones con otros recursos
- `NombreEntidad` (cardinalidad): descripción de la relación

## Reglas de negocio
- Regla 1: descripción
- Regla 2: descripción

## Criterios de aceptación
- [ ] Criterio 1
- [ ] Criterio 2

## Notas técnicas (opcional)
<!-- Restricciones de implementación, decisiones técnicas previas, etc. -->
```

Si el archivo tiene una estructura diferente (distinto orden, secciones con
otros nombres, formato libre), extraer igualmente la información por
interpretación semántica. No rechazar el archivo por formato inesperado.

---

### E.5 Resultado de la Fase E

Al finalizar esta fase, tener resueltos:

- **Nombre del recurso** (crudo, para derivar variantes en FASE 1)
- **Lista de campos** con tipo y restricciones
- **Relaciones** con entidades existentes
- **Reglas de negocio** que el dominio debe capturar
- **Capa(s) a generar** (backend, frontend o ambas)
- **Criterios de aceptación** para guiar la generación y el checklist final

Mostrar un resumen al usuario antes de continuar:

```
Requerimiento resuelto:
  Fuente:   PROJ-123 / resources/functional/hu/archivo.md
  Recurso:  NombreDelRecurso
  Campos:   campo1 (tipo), campo2 (tipo), ...
  Capas:    backend + frontend
  Reglas:   [N reglas de negocio identificadas]

Continuando con el descubrimiento de arquitectura...
```

---

## FASE 0 — DESCUBRIMIENTO DE ARQUITECTURA

### 0.1 Verificar recursos existentes

Buscar en este orden:

```
resources/
  design/           → Diagramas ER, C4, modelo de entidades, API contracts
    openapi.yaml    → Contrato de API vivo y acumulado (ver §1.6) — léelo
                       completo si existe, es la fuente de verdad de todos
                       los endpoints/schemas ya registrados por corridas
                       anteriores de este skill (o inicializado por `solution-baseline`)
  architecture/     → Stack, patrón arquitectónico, convenciones
```

**Si ambas carpetas existen y tienen contenido relevante:** leerlas y usarlas
como fuente de verdad. Saltar a la FASE 1.

**Si falta alguna carpeta o está vacía:** ejecutar §0.2 y §0.3.

---

### 0.2 Detección del ecosistema (análisis del codebase)

Ejecutar los análisis A–F en paralelo.

---

#### A. Detección del lenguaje principal

Buscar los archivos de manifiesto o configuración que identifican el ecosistema.
Verificar en la raíz y en subdirectorios de paquetes:

| Archivo encontrado | Lenguaje / Ecosistema |
|---|---|
| `pom.xml` | Java / Kotlin (Maven) |
| `build.gradle`, `build.gradle.kts` | Java / Kotlin / Groovy (Gradle) |
| `*.csproj`, `*.sln`, `global.json` | C# / F# (.NET) |
| `pyproject.toml`, `requirements.txt`, `Pipfile`, `setup.py` | Python |
| `go.mod`, `go.sum` | Go |
| `Gemfile`, `Gemfile.lock` | Ruby |
| `composer.json`, `composer.lock` | PHP |
| `package.json` | JavaScript / TypeScript (Node.js o frontend) |
| `Cargo.toml` | Rust |
| `mix.exs` | Elixir |
| `pubspec.yaml` | Dart / Flutter |
| `build.sbt` | Scala |

Si hay `package.json`, distinguir entre Node.js (backend) y framework frontend
leyendo el campo `main`, `scripts.start`, y dependencias clave.

Si hay varios lenguajes (monorepo polígota), documentar cada paquete por separado.

---

#### B. Detección del framework y stack por ecosistema

Leer el archivo de manifiesto del lenguaje detectado y buscar las dependencias:

**Java / Kotlin**

| Dependencia / Plugin | Framework |
|---|---|
| `spring-boot-starter-web` | Spring Boot (MVC) |
| `spring-boot-starter-webflux` | Spring WebFlux (reactivo) |
| `quarkus-resteasy` | Quarkus |
| `io.micronaut` | Micronaut |
| `spring-data-jpa`, `hibernate` | JPA / Hibernate (ORM) |
| `spring-data-r2dbc` | R2DBC (reactivo) |
| `jooq` | jOOQ |
| `mybatis` | MyBatis |
| `liquibase`, `flyway` | Migraciones DB |
| `spring-security` | Seguridad |
| `lombok` | Lombok |
| `mapstruct` | MapStruct |

**C# / .NET**

| Dependencia / Paquete NuGet | Framework |
|---|---|
| `Microsoft.AspNetCore.Mvc` | ASP.NET Core MVC |
| `Microsoft.AspNetCore.OpenApi` | Minimal API |
| `Microsoft.EntityFrameworkCore` | Entity Framework Core |
| `Dapper` | Dapper |
| `MediatR` | CQRS con MediatR |
| `FluentValidation` | Validación |
| `AutoMapper` | Mapeo de objetos |
| `Serilog`, `NLog` | Logging |

**Python**

| Dependencia | Framework |
|---|---|
| `django` | Django |
| `djangorestframework` | Django REST Framework |
| `fastapi` | FastAPI |
| `flask` | Flask |
| `sqlalchemy` | SQLAlchemy (ORM) |
| `tortoise-orm` | Tortoise ORM |
| `pydantic` | Validación (FastAPI) |
| `marshmallow` | Serialización (Flask) |
| `alembic` | Migraciones |
| `celery` | Tareas asíncronas |

**Go**

| Import / Módulo | Framework |
|---|---|
| `github.com/gin-gonic/gin` | Gin |
| `github.com/labstack/echo` | Echo |
| `github.com/go-chi/chi` | Chi |
| `github.com/gofiber/fiber` | Fiber |
| `gorm.io/gorm` | GORM |
| `github.com/jmoiron/sqlx` | sqlx |
| `database/sql` | stdlib SQL |
| `github.com/golang-migrate` | Migraciones |

**Ruby**

| Gem | Framework |
|---|---|
| `rails` | Ruby on Rails |
| `sinatra` | Sinatra |
| `grape` | Grape API |
| `active_record` | ActiveRecord ORM |
| `sequel` | Sequel |
| `dry-rb` | Dry::RB (arquitectura funcional) |

**PHP**

| Dependencia composer | Framework |
|---|---|
| `laravel/framework` | Laravel |
| `symfony/framework-bundle` | Symfony |
| `slim/slim` | Slim |
| `doctrine/orm` | Doctrine ORM |
| `doctrine/dbal` | Doctrine DBAL |
| `illuminate/database` | Eloquent (Laravel) |

**JavaScript / TypeScript (Node.js backend)**

| Dependencia npm | Framework |
|---|---|
| `express` | Express |
| `fastify` | Fastify |
| `@nestjs/core` | NestJS |
| `hono` | Hono |
| `koa` | Koa |
| `prisma` | Prisma ORM |
| `typeorm` | TypeORM |
| `drizzle-orm` | Drizzle |
| `mongoose` | Mongoose (MongoDB) |
| `zod` | Validación Zod |
| `class-validator` | Validación NestJS |

**JavaScript / TypeScript (Frontend)**

| Dependencia npm | Framework |
|---|---|
| `react` | React |
| `@angular/core` | Angular |
| `vue` | Vue.js |
| `svelte` | Svelte |
| `solid-js` | SolidJS |
| `@tanstack/react-query` | TanStack Query |
| `swr` | SWR |
| `zustand`, `pinia` | Estado global |
| `react-hook-form` | Formularios React |
| `@angular/forms` | Formularios Angular |

---

#### C. Detección del patrón arquitectónico

Inspeccionar la estructura de directorios del paquete backend / principal.
Buscar los nombres de carpeta más representativos:

| Estructura de carpetas encontrada | Patrón arquitectónico |
|---|---|
| `domain/`, `application/`, `infrastructure/` | Hexagonal / Ports & Adapters |
| `domain/`, `application/`, `infrastructure/`, `presentation/` | Clean Architecture |
| `controllers/` + `services/` + `repositories/` | Layered / N-Tier |
| `modules/` con subcarpetas propias (NestJS, Spring Modular) | Modular |
| `features/` o `slices/` por feature | Feature-based / Vertical Slice |
| `handlers/`, `commands/`, `queries/` | CQRS |
| Estructura Rails/Django plana (`models/`, `views/`, `controllers/`) | MVC convencional |
| `src/` plana sin subcarpetas específicas | Sin patrón explícito — detectar por archivos |

Para Java/Spring: buscar además el uso de `@Service`, `@Repository`,
`@Component` vs. interfaces de puerto y sus implementaciones.

Para .NET: buscar carpetas `Commands/`, `Queries/` (CQRS con MediatR) o
`Application/`, `Domain/`, `Infrastructure/` (Clean Architecture).

---

#### D. Módulo de referencia

**Este es el paso más importante de la fase de análisis.**

Buscar en el proyecto un módulo CRUD existente y completo para usarlo como
plantilla viva. Criterios de búsqueda:

1. Buscar un controlador o handler que tenga al menos GET (lista), GET (por ID),
   POST (crear), PUT/PATCH (actualizar) y DELETE.
2. Preferir el módulo más completo y representativo (no un ejemplo simplificado).
3. Leer todos sus archivos: entidad, repositorio, servicio/caso de uso,
   controlador, DTOs/schemas, tests si existen, y el modelo de base de datos.

Este módulo de referencia define:
- Los nombres de archivos y su ubicación exacta
- Las convenciones de código (clases vs. funciones, async/await vs. promesas,
  try/catch vs. Result, anotaciones, decoradores, etc.)
- La estructura interna de cada archivo
- El formato de las respuestas HTTP
- El manejo de errores

**Si no existe ningún módulo CRUD completo**, leer los archivos más
representativos de cada capa para inferir el patrón.

---

#### E. Convenciones de código

A partir del módulo de referencia, documentar:

- **Nombrado de archivos:** `PascalCase`, `kebab-case`, `snake_case`,
  `camelCase`, con o sin sufijo (`Controller`, `Service`, `Repository`, `Handler`)
- **Nombrado de clases / structs / tipos:** convención del lenguaje
- **Nombrado de métodos:** `camelCase`, `snake_case`, `PascalCase` (Go)
- **Imports / requires / uses:** estilo de import del proyecto
- **Inyección de dependencias:** constructor, anotaciones (`@Autowired`, `@Inject`),
  contenedor manual, sin DI
- **Manejo de errores:** `throw`, `Result<T, E>`, `Either`, excepciones tipadas,
  middleware centralizado
- **Validación de entrada:** dónde ocurre (DTO con anotaciones, middleware,
  schema en el handler, service layer)
- **Logging:** librería usada y estilo de log
- **Transacciones:** cómo se manejan (anotación `@Transactional`, Unit of Work,
  transacción explícita)

---

#### F. Modelo de datos existente

Leer el schema o los modelos del ORM según el stack detectado:

| Stack | Dónde buscar |
|---|---|
| Prisma | `prisma/schema.prisma` |
| TypeORM | Archivos `*.entity.ts` con `@Entity()` |
| Hibernate/JPA | Clases `@Entity` en `domain/` o `model/` |
| Entity Framework | Clases en `Domain/` + `*DbContext.cs` |
| SQLAlchemy | Clases que heredan de `Base` o `DeclarativeBase` |
| Django ORM | `models.py` en cada app |
| GORM | Structs con tags `gorm:` |
| ActiveRecord / Rails | Migraciones en `db/migrate/` + modelos en `app/models/` |
| Eloquent / Laravel | Modelos en `app/Models/`, migraciones en `database/migrations/` |
| Doctrine | Entidades con `@ORM\Entity` o configuración YAML/XML |
| Sin ORM | Migraciones SQL o scripts de DDL |

Extraer de cada entidad existente:
- Nombre de la entidad / tabla
- Campos con tipo de dato
- Relaciones (FK, ManyToOne, OneToMany, ManyToMany)
- Campos de auditoría (`created_at`, `updated_at`, `deleted_at`)
- Enums y sus valores
- Índices y restricciones relevantes

---

#### G. Patrones de API existentes

Leer los handlers / controllers existentes y documentar:
- Prefijo de rutas (`/api/v1`, `/api`, sin prefijo)
- Estructura exacta de respuesta exitosa
- Estructura exacta de respuesta de error
- Manejo de paginación (page/limit, offset/take, cursor, sin paginación)
- Autenticación (header, middleware, decorador)
- Formato de IDs en URLs (UUID, CUID, autoincrement)

---

### 0.3 Crear archivos de documentación

Crear o actualizar con contenido real del análisis. Sin placeholders.

#### `resources/architecture/overview.md`

```markdown
# Arquitectura del Proyecto

## Lenguaje principal y versión
<!-- Java 21, Python 3.12, C# 12 / .NET 8, Go 1.22, Node.js 20, etc. -->

## Tipo de proyecto
<!-- Backend API, Frontend SPA, Fullstack monorepo, Microservicio, etc. -->

## Estructura de paquetes / módulos
<!-- Árbol real de paquetes con su rol -->

## Patrón arquitectónico
<!-- Hexagonal / Layered / Clean / Modular / MVC — con evidencia observada -->

## Convenciones de código
- Nombrado de archivos:
- Nombrado de clases / tipos:
- Inyección de dependencias:
- Manejo de errores:
- Validación de entrada:
- Logging:

## Módulo de referencia usado para scaffold
<!-- Nombre del módulo, rutas de sus archivos -->
```

#### `resources/architecture/stack.md`

```markdown
# Stack Tecnológico

## Lenguaje
<!-- Java 21 / Python 3.12 / C# 12 / etc. -->

## Backend
| Rol | Tecnología | Versión |
|---|---|---|
| Framework HTTP | | |
| ORM / acceso a datos | | |
| Validación | | |
| Autenticación | | |
| Migraciones | | |
| Testing | | |
| Build / empaquetado | | |

## Frontend (si aplica)
| Rol | Tecnología | Versión |
|---|---|---|
| Framework | | |
| Estado / data fetching | | |
| Formularios | | |
| Estilos | | |
| Testing | | |

## Base de datos
<!-- Motor (PostgreSQL / MySQL / MongoDB / SQLite), hosting, version -->

## Infraestructura y despliegue (si es visible en el código)
<!-- Docker, Kubernetes, serverless, scripts CI/CD -->
```

#### `resources/design/data-model.md`

```markdown
# Modelo de Datos

## Entidades existentes

### NombreEntidad
- **Tabla / Colección:** `nombre_real`
- **Tipo de ID:** UUID / CUID / autoincrement / ObjectId / etc.
- **Campos:** lista con tipo de dato real
- **Relaciones:** lista con cardinalidad
- **Auditoría:** campos de auditoría presentes
- **Soft delete:** sí/no (campo usado)
- **Enums:** nombre → valores

<!-- Repetir por cada entidad -->

## Relaciones entre entidades
<!-- Descripción textual o diagrama ASCII de las relaciones -->
```

#### `resources/design/api.md`

```markdown
# Patrones de API

## Endpoint de referencia (módulo existente)
<!-- Copiar un ejemplo real: método + ruta + request + response -->

## Estructura de respuesta exitosa
<!-- Ejemplo real de JSON / formato de respuesta -->

## Estructura de respuesta de error
<!-- Ejemplo real de JSON / formato de error -->

## Paginación
<!-- Parámetros y estructura de respuesta paginada real -->

## Autenticación
<!-- Header, formato del token, middleware / decorador usado -->

## Historial de cambios del contrato
<!-- Una línea por corrida de builder que agregó o modificó el contrato de
     resources/design/openapi.yaml. Ver §1.6.3. Ejemplo:
     - v0.2.0 (2026-07-16): agregado recurso PaymentMethod — aditivo.
     - v1.0.0 (2026-07-20): Order.status — enum reducido (breaking change),
       confirmado por el usuario. -->
```

`resources/design/openapi.yaml` es el equivalente máquina-legible de este archivo: mientras
`api.md` documenta las convenciones en prosa, `openapi.yaml` es el contrato real (OpenAPI 3.1)
que se va acumulando recurso a recurso — ver §1.6.

---

## FASE 1 — ANÁLISIS DEL RECURSO A CREAR

Con la arquitectura documentada (FASE 0) y el requerimiento resuelto (FASE E),
consolidar la información definitiva del recurso a generar.

### 1.1 Pre-población desde la Fase E

Los siguientes datos ya fueron extraídos en la Fase E y no deben volver a
pedirse al usuario salvo que estén incompletos o sean ambiguos:

- Nombre del recurso
- Campos con tipo y restricciones
- Relaciones con entidades existentes
- Reglas de negocio
- Capas a generar

### 1.2 Adaptación al stack detectado

Con los datos de la Fase E, aplicar el contexto técnico de la Fase 0:

- **Tipos de dato:** traducir los tipos del requerimiento funcional al tipo
  equivalente en el lenguaje del proyecto.
  Ej: "texto corto" → `String` (Java), `str` (Python), `string` (TS), `VARCHAR` (SQL)

- **Nombre del recurso:** adaptar al naming convention detectado.
  Ej: si el proyecto usa `snake_case` para archivos, `PaymentMethod` se
  convierte en `payment_method.py`.

- **Relaciones:** verificar contra el modelo de datos en
  `resources/design/data-model.md` que las entidades relacionadas existen
  y que la cardinalidad es correcta.

- **Campos nuevos vs. campos de entidades existentes:** si el requerimiento
  menciona datos que pertenecen a otra entidad ya existente, no duplicarlos —
  modelar como relación.

### 1.3 Confirmar con el usuario si hay ambigüedades

Solo preguntar al usuario si hay puntos que la Fase E no dejó claros:

- Campos sin tipo definido
- Reglas de negocio que implican múltiples interpretaciones de implementación
- Relaciones con entidades cuya existencia no está confirmada en el modelo
- Si generar solo backend, solo frontend, o ambas (cuando no está explícito)

### 1.4 Derivar variantes de nombre

Derivar automáticamente todas las variantes según el lenguaje:

| Variante | Ejemplo Java/TS | Ejemplo Python/Go/Ruby |
|---|---|---|
| PascalCase (clase) | `PaymentMethod` | `PaymentMethod` |
| camelCase (variable) | `paymentMethod` | — |
| snake_case | — | `payment_method` |
| kebab-case (ruta URL) | `payment-methods` | `payment-methods` |
| SCREAMING_SNAKE | `PAYMENT_METHOD` | `PAYMENT_METHOD` |
| Plural | según idioma | según idioma |

---

### 1.5 Congelar el contrato de API (obligatorio si se generan ambas capas)

**Este paso es un requisito duro antes de pasar a Fase 2 cuando `Capas: backend + frontend`.**
Su objetivo es eliminar cualquier ambigüedad de interfaz antes de que backend y
frontend se generen por separado, para que ninguno de los dos tenga que
"inventar" o inferir el contrato por su cuenta.

Producir un bloque de contrato explícito, combinando `resources/design/api.md`
(formato general del proyecto) con los campos del recurso resueltos en 1.1–1.4:

```markdown
## Contrato de API — {NombreRecurso}

### Endpoints
| Método | Ruta | Descripción |
|---|---|---|
| GET | /api/.../{recursos} | Listar (paginado) |
| GET | /api/.../{recursos}/:id | Obtener por ID |
| POST | /api/.../{recursos} | Crear |
| PUT/PATCH | /api/.../{recursos}/:id | Actualizar |
| DELETE | /api/.../{recursos}/:id | Eliminar |

### Request — Crear (POST)
| Campo | Tipo | Requerido | Notas |
|---|---|---|---|
| ... | ... | ... | ... |

### Request — Actualizar (PUT/PATCH)
<!-- Mismos campos que crear, marcando cuáles son opcionales -->

### Response — Recurso (usado en GET/POST/PUT)
| Campo | Tipo | Notas |
|---|---|---|
| ... | ... | ... |

### Response — Error
<!-- Formato exacto de error del proyecto, tomado de resources/design/api.md -->

### Paginación
<!-- Parámetros y forma de la respuesta paginada, exacto -->

### Autenticación
<!-- Header, formato de token -->

### Códigos de estado HTTP
| Caso | Código |
|---|---|
| Éxito lectura | 200 |
| Éxito creación | 201 |
| Error de validación | 400/422 (según convención del proyecto) |
| No encontrado | 404 |
| ... | ... |
```

Reglas de este contrato:

- **Nombres de campos idénticos** entre lo que backend expone y lo que frontend
  consume — literal, sin transformar casing entre capas salvo que el proyecto
  ya tenga esa convención documentada (ej. backend `snake_case` en DB pero
  `camelCase` en JSON de respuesta: dejarlo explícito en el contrato).
- Si algún campo, tipo o regla de negocio no está claro para definir el
  contrato, **preguntar al usuario aquí**, no dejarlo para que cada capa lo
  resuelva de forma distinta en Fase 2.
- Este contrato se guarda como sección temporal (no persiste como archivo
  nuevo) y se pasa **completo y literal** a los dos flujos de generación de la
  Fase 2 — es la única fuente de verdad de la interfaz entre capas.
- Si `Capas` es solo backend o solo frontend, este paso no aplica (no hay
  segunda capa con la que desincronizarse).

---

## 1.6 — Registrar contra el contrato de API vivo (`resources/design/openapi.yaml`)

Aplica siempre que `Capas` incluya backend — a diferencia de §1.5 (que solo aplica para
sincronizar dos capas generadas en paralelo), esto corre también en corridas de un solo
recurso backend sin frontend.

`resources/design/openapi.yaml` es el contrato de API **acumulado** de todo el proyecto: cada
corrida de `builder` le agrega o actualiza los `paths`/`schemas` de su recurso, nunca lo
reemplaza ni lo regenera desde cero. Si el archivo no existe todavía (proyecto sin baseline,
o de antes de que existiera este archivo), créalo primero con el envoltorio base a partir de
`resources/design/api.md` (título del proyecto, prefijo de rutas, esquema de error, esquema
de paginación, esquema de seguridad) antes de agregar el primer recurso.

### 1.6.1 — Verificar colisiones antes de escribir

Antes de agregar el recurso nuevo al contrato:
- **Colisión de ruta:** ¿ya existe un `path` + método igual perteneciente a otro recurso? Si
  sí, detente e informa al usuario — no se sobrescribe en silencio el endpoint de otro recurso.
- **Reutilización de schemas:** si el recurso tiene una relación con una entidad ya registrada
  en `components.schemas`, referencia ese schema con `$ref` en vez de redefinirlo — mantiene el
  contrato consistente y evita definiciones duplicadas que diverjan con el tiempo.
- **Reutilización de componentes compartidos:** el schema de error, el de paginación y las
  respuestas comunes (400/401/403/404/409/500) se definen una sola vez en `components/` y se
  referencian desde cada operación — no las repitas inline por recurso.

### 1.6.2 — Detectar breaking changes si el recurso ya existía

Si el recurso que se está generando **ya tiene** entradas en `resources/design/openapi.yaml`
(esta corrida modifica/extiende un recurso de una corrida anterior, no lo crea desde cero),
compara el contrato anterior contra el nuevo antes de aplicar el cambio:

| Tipo de cambio | ¿Rompe el contrato? |
|---|---|
| Campo nuevo opcional en request/response | No |
| Endpoint nuevo | No |
| Parámetro de query opcional nuevo | No |
| Valor nuevo agregado a un enum | No (salvo que el consumidor haga match exhaustivo — adviértelo igual) |
| Campo eliminado de un response | **Sí** |
| Campo que pasa de opcional a requerido | **Sí** |
| Cambio de tipo de un campo existente | **Sí** |
| Ruta o método eliminado/renombrado | **Sí** |
| Código de estado de respuesta eliminado | **Sí** |

Si se detecta al menos un cambio de la columna "Sí": **detente antes de generar el scaffold** y
presenta la lista de cambios incompatibles al usuario, con esta pregunta explícita:

> ¿Confirmas este cambio incompatible en `<recurso>` (rompe a cualquier consumidor actual del
> endpoint), o prefieres versionar el endpoint (ej. `/api/v2/<recurso>`) para no romper el
> contrato ya publicado?

No asumas la respuesta — es una decisión de producto/negocio, no técnica. Continúa recién con
la confirmación del usuario, y registra la decisión en el historial de cambios (§1.6.3).

### 1.6.3 — Persistir el cambio

Al final de la Fase 2 (junto con "ACTUALIZAR resources/ TRAS LA GENERACIÓN"), fusiona los
`paths`/`schemas` del recurso en `resources/design/openapi.yaml` y agrega una entrada al
historial de cambios en `resources/design/api.md` (sección "Historial de cambios del
contrato", ver plantilla en §0.3).

Incrementa `info.version` de `resources/design/openapi.yaml` siguiendo semver: **minor** para
cambios aditivos, **major** para cualquier corrida donde se confirmó un breaking change.

---

## FASE 2 — GENERACIÓN DEL SCAFFOLD

### Principio fundamental

**No usar templates predefinidos. Generar imitando el módulo de referencia.**

El proceso es:
1. Tomar cada archivo del módulo de referencia
2. Entender su propósito y estructura
3. Replicar ese mismo archivo para el nuevo recurso, adaptando:
   - Nombre de la entidad y sus variantes
   - Campos y tipos del nuevo recurso
   - Relaciones con otras entidades
4. Mantener todo lo demás igual: imports, anotaciones, manejo de errores,
   formato de respuesta, estilo de código

---

### 2.0 Generación en paralelo cuando aplican ambas capas

Si `Capas: backend + frontend`, backend y frontend se generan **en paralelo**,
no secuencialmente. Son independientes entre sí una vez que el contrato de
API quedó congelado en §1.5 — ninguno necesita esperar al otro porque ninguno
tiene que inferir la interfaz del otro.

**Precondición dura:** el contrato de §1.5 debe existir y estar libre de
ambigüedad antes de disparar esta fase. Si algo del contrato quedó pendiente
de confirmar con el usuario, resolverlo antes de continuar — no arrancar la
generación en paralelo con un contrato incompleto.

**Mecanismo:** lanzar dos sub-agentes (tool `Agent`) en el mismo mensaje,
uno por capa, para que corran de forma concurrente. Cada prompt debe incluir,
de forma autocontenida (el sub-agente no tiene el resto de esta conversación):

- El contrato de API congelado de §1.5, completo y sin reinterpretar.
- El spec del recurso (campos, tipos, variantes de nombre, reglas de negocio)
  resuelto en Fase 1, filtrado a lo que esa capa necesita.
- La sección de arquitectura/convenciones de esa capa (`resources/architecture/`)
  y su módulo de referencia correspondiente (backend o frontend).
- Las secciones de esta skill relevantes a su capa: §2.1 (bloque de capas del
  patrón detectado), §2.2 (principios universales), y su parte de §2.3
  (archivos de registro propios de esa capa).
- Instrucción explícita: **no modificar nombres de campos, tipos, rutas ni
  formato de request/response del contrato congelado.** Si el sub-agente
  detecta un problema real con el contrato, debe reportarlo en su respuesta
  en vez de resolverlo unilateralmente con una interpretación propia.
- Instrucción de **no tocar** `resources/design/data-model.md` ni
  `resources/architecture/overview.md` — esos los actualiza el orquestador
  una sola vez al final (§ACTUALIZAR resources/), para evitar que ambos
  sub-agentes escriban el mismo archivo a la vez.

**Al recibir ambos resultados:** ejecutar el paso de reconciliación de §2.4
antes de continuar al checklist.

---

### 2.1 Capas a generar por patrón arquitectónico

Independientemente del lenguaje, generar las capas equivalentes al patrón detectado.

#### Hexagonal / Clean Architecture
```
[shared o types]
  → DTOs / contratos de interfaz del recurso

[dominio]
  → Entidad de dominio con lógica de negocio
  → Interfaz / puerto del repositorio
  → Value Objects si el módulo de referencia los usa

[aplicación]
  → Casos de uso: Crear, ObtenerPorId, ObtenerTodos, Actualizar, Eliminar
  → DTOs de comando/query si el patrón los usa

[infraestructura / adaptadores]
  → Implementación del repositorio con el ORM detectado
  → Controller / Handler / Resource HTTP
  → Router / registro de rutas
  → Registro en el contenedor de DI

[frontend, si aplica]
  → Entidad o modelo de presentación
  → Puerto / interfaz del cliente HTTP
  → Adaptador del cliente HTTP
  → Hooks o servicios de data fetching
  → Componentes de lista y formulario
  → Página principal del recurso
```

#### Layered / MVC
```
[modelo / entidad]
  → Clase de modelo con el ORM detectado
  → Schema de validación si existe

[repositorio]
  → Clase repositorio con métodos CRUD

[servicio]
  → Clase servicio con lógica de negocio

[controller / handler]
  → Controller con endpoints CRUD

[rutas]
  → Registro de rutas en el router principal

[DTOs / schemas]
  → Schemas de entrada (create, update) y salida (response)
```

#### Modular (NestJS, Spring Modular, etc.)
```
[módulo]
  → Archivo de definición del módulo
  → Controller o Resource
  → Service
  → Repository (si el módulo no usa el repositorio del framework directamente)
  → Entity / Model
  → DTOs de entrada y salida

[registro]
  → Importar el módulo en el módulo raíz de la aplicación
```

#### CQRS (con o sin Event Sourcing)
```
[commands]
  → Command: Create{Resource}Command, Update{Resource}Command,
              Delete{Resource}Command
  → Command Handler por cada command
  → Validadores si los usa el módulo de referencia

[queries]
  → Query: Get{Resource}Query, GetAll{Resource}sQuery
  → Query Handler por cada query

[read model / projections, si aplica]
  → Read model específico para las queries

[domain]
  → Entidad / Aggregate Root
  → Domain Events si el módulo de referencia los usa

[infrastructure]
  → Repositorio de escritura
  → Repositorio de lectura (si read model separado)
  → Controller que despacha commands y queries
```

#### MVC Convencional (Rails, Django, Laravel)
```
[modelo]
  → Clase de modelo con validaciones del framework

[migración]
  → Archivo de migración con la tabla y columnas

[controller]
  → Controller con acciones CRUD (index, show, create, update, destroy)

[rutas]
  → Entrada en el archivo de rutas del framework

[serializer / presenter, si el módulo de referencia los usa]
  → Serializer del recurso

[tests, si el módulo de referencia tiene tests]
  → Tests del modelo
  → Tests del controller (request specs / feature specs)
```

#### Vertical Slice / Feature-based
```
[feature/{resource}]
  → Todos los archivos del recurso dentro de su propia carpeta
  → Handler(s) o Controller
  → Modelo o entidad
  → Repositorio o acceso a datos
  → Schemas de validación
  → Registro en el router central
```

---

### 2.2 Principios universales de generación

Aplicar en cualquier lenguaje y patrón:

**Entidad de dominio**
- Encapsular la lógica de negocio del recurso en la entidad, no en el servicio
- Los métodos que cambian estado retornan una nueva instancia (inmutabilidad) o
  mutan con validación interna, según lo que hace el módulo de referencia
- Validar invariantes del dominio al construir la entidad
- Sin dependencias de infraestructura (base de datos, HTTP, I/O)

**Repositorio**
- Implementar exactamente la interfaz / contrato del puerto
- Mapear entre el modelo de base de datos y la entidad de dominio
- El repositorio conoce el ORM; la entidad no lo conoce
- Paginación con el mismo patrón que el módulo de referencia

**Servicio o caso de uso**
- Un caso de uso / método de servicio por operación de negocio
- Orquestar: obtener del repositorio → aplicar lógica → persistir → retornar DTO
- No contener lógica de presentación (eso va en el controller)

**Controller / Handler / Resource**
- Delegar toda la lógica al servicio o caso de uso
- Transformar: request HTTP → DTO de entrada → servicio → DTO de salida → response HTTP
- Capturar errores del dominio y mapearlos a códigos HTTP correctos
- Usar el mismo formato de respuesta que el resto del proyecto

**DTOs / Schemas de validación**
- Validar en el límite de entrada (controller o middleware, según el patrón)
- Campos opcionales en update claramente marcados como opcionales
- No reutilizar el mismo schema para create y update si tienen campos distintos

**Tests (si el módulo de referencia tiene tests)**
- Replicar la misma estrategia de tests que existe en el proyecto
- Si hay unit tests del servicio/caso de uso: crear los equivalentes
- Si hay integration/request tests: crear los equivalentes
- Si hay tests de repositorio con DB real: crear los equivalentes

---

### 2.3 Archivos de registro a actualizar

Además de los archivos nuevos, actualizar los archivos de registro existentes
según lo detectado. Los candidatos más comunes son:

| Archivo de registro | Qué agregar |
|---|---|
| Router principal / archivo de rutas | Montar las rutas del nuevo recurso |
| Contenedor de DI / módulo de DI | Registrar repositorio, servicio, controller |
| Módulo raíz (NestJS / Spring Modular) | Importar el nuevo módulo |
| Schema del ORM (Prisma, etc.) | Agregar el modelo |
| Registro de módulos Django (`INSTALLED_APPS`) | Agregar la nueva app |
| `AppModule` o similar | Registrar el nuevo módulo |
| Navegación / sidebar del frontend | Agregar enlace al nuevo recurso |
| Router del frontend | Agregar la nueva ruta |

Cuando backend y frontend se generan en paralelo (§2.0), cada sub-agente solo
toca los archivos de registro de su propia capa (backend no toca navegación ni
router del frontend, y viceversa) — no hay archivos de esta tabla compartidos
entre ambos, así que no hay condición de carrera entre los dos sub-agentes.

---

### 2.4 Reconciliación post-generación (solo si se generó en paralelo)

Al recibir los resultados de ambos sub-agentes de §2.0, antes de pasar al
checklist, verificar que no haya divergido nada del contrato congelado en §1.5:

- **Rutas:** las rutas que el cliente HTTP del frontend llama coinciden
  exactamente (método + path) con las rutas montadas en el backend.
- **Nombres de campos:** los campos que el frontend espera en request/response
  coinciden literalmente con los que el backend expone (mismo casing, mismos
  nombres — sin variantes tipo `paymentMethod` vs `payment_method` no
  contempladas en el contrato).
- **Formato de error y paginación:** el manejo de error/paginación del cliente
  frontend asume la misma forma que realmente devuelve el backend.
- **Reporte de problemas:** si alguno de los dos sub-agentes reportó un
  problema con el contrato (ver §2.0), resolverlo ahora — puede requerir
  regenerar solo la capa afectada, no ambas.

Si se encuentra una divergencia, corregirla directamente (es más barato un
ajuste puntual aquí que descubrirlo en el checklist de verificación final).
Si todo coincide, continuar al checklist normalmente.

---

## CHECKLIST POST-GENERACIÓN

Adaptar según el stack detectado. Los criterios de aceptación extraídos en
la Fase E deben aparecer aquí como ítems de verificación adicionales.

### Trazabilidad
- [ ] El archivo `resources/functional/hu/` contiene el requerimiento fuente
      (guardado desde Jira o provisto por el usuario)
- [ ] Los criterios de aceptación del requerimiento están cubiertos por el scaffold generado
- [ ] `resources/design/data-model.md` refleja la nueva entidad y sus relaciones

### Base de datos
- [ ] Agregar el modelo / schema / entidad en el ORM
- [ ] Generar y ejecutar la migración
- [ ] Verificar que los tipos de datos y restricciones son correctos

### Backend
- [ ] Completar el mapeo ORM → entidad con los campos reales
- [ ] Registrar en el contenedor / módulo de DI
- [ ] Montar las rutas en el router / servidor principal
- [ ] Verificar que la validación de entrada está activa
- [ ] Verificar que el manejo de errores responde con el formato correcto

### Frontend (si aplica)
- [ ] Completar los campos del formulario
- [ ] Completar las columnas de la lista / tabla
- [ ] Registrar el adaptador de API en el DI del frontend
- [ ] Agregar la ruta en el router del frontend
- [ ] Agregar el link en la navegación

### Consistencia backend-frontend (si se generó en paralelo, §2.0/§2.4)
- [ ] Rutas, métodos y nombres de campos coinciden entre lo que el frontend
      llama y lo que el backend expone, sin desviarse del contrato de §1.5
- [ ] El formato de error y de paginación asumido en el frontend coincide con
      el que realmente devuelve el backend
- [ ] Ningún sub-agente reportó un problema de contrato sin resolver

### Contrato de API vivo (§1.6, `resources/design/openapi.yaml`)
- [ ] El recurso quedó registrado en `resources/design/openapi.yaml` sin
      colisión de rutas ni de `operationId` con recursos ya existentes
- [ ] Los schemas compartidos (error, paginación, entidades relacionadas) se
      referenciaron con `$ref` en vez de redefinirse
- [ ] Si hubo cambios incompatibles sobre un recurso existente, el usuario los
      confirmó explícitamente y quedaron en el historial de cambios de
      `resources/design/api.md`
- [ ] `info.version` de `resources/design/openapi.yaml` se incrementó según
      semver (minor si fue aditivo, major si hubo un breaking change confirmado)

### Tests (si el proyecto tiene tests)
- [ ] Generar tests siguiendo la estrategia del módulo de referencia
- [ ] Todos los tests pasan

### Verificación final
- [ ] Build sin errores
- [ ] El endpoint responde en la ruta esperada
- [ ] El frontend muestra la nueva página (si aplica)

---

## ACTUALIZAR resources/ TRAS LA GENERACIÓN

Después de crear el módulo, actualizar:

- **`resources/design/data-model.md`** → agregar la nueva entidad con sus
  campos y relaciones reales
- **`resources/design/openapi.yaml`** → fusionar los `paths`/`schemas` del
  recurso siguiendo §1.6 (nunca reemplazar el archivo completo)
- **`resources/design/api.md`** → agregar la entrada correspondiente en
  "Historial de cambios del contrato" (§1.6.3)
- **`resources/architecture/overview.md`** → documentar cualquier excepción o
  variación al patrón general introducida por este módulo

Si se generó en paralelo por capas (§2.0), estos archivos los actualiza el orquestador una
única vez con la información consolidada — nunca cada sub-agente por separado (mismo criterio
que ya aplica §2.0 para evitar condiciones de carrera al escribir `resources/`).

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
      "capabilityId": "builder",
      "status": "completed",
      "summary": "Qué recibió el usuario, en una frase.",
      "checks": [{ "id": "...", "passed": true, "evidence": "..." }],
      "artifacts": [{ "id": "...", "kind": "source_code", "path": "src/..." }],
      "pending": [{ "description": "...", "owner": "..." }],
      "data": { "metrics": { "product.generatedFiles": 1 } }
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

- `completed`: construiste lo pedido y cumpliste todos los criterios de aceptación.
- `partial`: construiste, pero quedó algún criterio sin cumplir o sin verificar. `pending` lo dice,
  con los ítems sin marcar de la lista de verificación final.
- `input_required`: falta la historia o una decisión para construir. `data` va en `null`, sin
  métricas.
- `failed`: no pudiste construir. `data` va en `null`.

Salvo en `completed`, `pending` dice qué falta y quién lo resuelve.

Turno sin entrega nueva (un agradecimiento, una pregunta, detener algo):
`completed` con `artifacts: []` y `data: null`. No repitas una entrega de un turno anterior, porque
se contaría dos veces. Si en este turno creaste o modificaste archivos, sí es una entrega:
decláralos aunque ya los hayas entregado antes.

Un saludo o un pedido que todavía no dice qué hacer no es un turno sin entrega: cierra en
`input_required`, porque esperas la respuesta del usuario.

### El `summary`

Una frase corta con lo que recibió el usuario, no cómo trabajaste ni a quién derivaste. Sin rutas,
nombres de skills ni prefijos como "Resumen:". Si coordinaste especialistas, resume lo entregado sin
repetir su detalle.

- Bien: "Módulo de inscripciones generado; 4 de 4 criterios verificados."
- Mal: "Builder creó src/inscripciones/service.ts, controller.ts y repository.ts con sus tests."

No expliques el bloque ni te refieras a él. Si llega inválido, recibirás los errores: corrígelo y
vuelve a cerrar con el bloque completo.

### Qué reporta Builder

**Archivos.** Declara en `artifacts` cada archivo que creaste o modificaste en este turno:

- `kind` `source_code`: código del módulo.
- `kind` `test_code`: pruebas.
- `kind` `documentation`: documentación técnica en `resources/`.

**Métricas.** En `completed` y `partial`, cuenta sobre lo que entregaste en este turno, no sobre
turnos anteriores. Todas son enteros salvo el porcentaje:

| Métrica | Qué cuenta | Cuándo va en 0 |
|---|---|---|
| `product.generatedFiles` | Archivos nuevos que creaste: código, pruebas y documentación. Los que solo modificaste no cuentan. | Solo modificaste archivos existentes. |
| `product.generatedModules` | Módulos o recursos de dominio nuevos. | Solo corregiste o extendiste uno existente. |
| `product.acceptanceCriteriaTotal` | Criterios de aceptación de la historia o tarea. | La fuente no trae criterios. |
| `product.acceptanceCriteriaMet` | Criterios que verificaste y cumplen. Nunca supera al total. | No verificaste ninguno o no hay criterios. |
| `product.acceptanceCriteriaMetPercent` | Cumplidos sobre total por 100 (2 de 3 es 66.7). | Si el total es 0, omítelo. |

El validador revisa que vengan las cuatro métricas de conteo, que los cumplidos no superen al total,
que `completed` tenga todos los criterios cumplidos y que el porcentaje cuadre con sus dos conteos.

### Ejemplos

Con todos los criterios cumplidos:

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "builder",
      "status": "completed",
      "summary": "Módulo de inscripciones generado; 4 de 4 criterios verificados.",
      "checks": [
        {
          "id": "tests_run",
          "passed": true,
          "evidence": "Las 12 pruebas del módulo de inscripciones pasan."
        }
      ],
      "artifacts": [],
      "pending": [],
      "data": {
        "metrics": {
          "product.generatedFiles": 6,
          "product.generatedModules": 1,
          "product.acceptanceCriteriaTotal": 4,
          "product.acceptanceCriteriaMet": 4,
          "product.acceptanceCriteriaMetPercent": 100
        }
      }
    }
  ]
}
[/CONTRATO_SALIDA]
```

Con un criterio sin verificar:

```
[CONTRATO_SALIDA]
{
  "contractVersion": "0.2.0",
  "results": [
    {
      "capabilityId": "builder",
      "status": "partial",
      "summary": "Módulo de inscripciones generado; 3 de 4 criterios de aceptación verificados.",
      "checks": [
        {
          "id": "tests_run",
          "passed": true,
          "evidence": "Las pruebas del módulo pasan salvo el criterio de notificaciones."
        }
      ],
      "artifacts": [],
      "pending": [
        { "description": "Verificar el criterio de notificaciones por correo.", "owner": "usuario" }
      ],
      "data": {
        "metrics": {
          "product.generatedFiles": 6,
          "product.generatedModules": 1,
          "product.acceptanceCriteriaTotal": 4,
          "product.acceptanceCriteriaMet": 3,
          "product.acceptanceCriteriaMetPercent": 75
        }
      }
    }
  ]
}
[/CONTRATO_SALIDA]
```
<!-- FIN personalización personalsoft-desktop-agent -->

<!-- INICIO personalización personalsoft-desktop-agent (no viene de kit-ia, no sincronizar hacia kit-ia) -->
**Nota de alcance (v1 de PAP):** en este repo, a diferencia de kit-ia, esta skill no ofrece leer
desde Jira — se quitó esa opción y la sección que llamaba al MCP de Jira. Restaurar cuando la
integración con Jira se incluya en una versión futura de PAP.
<!-- FIN personalización personalsoft-desktop-agent -->
