# Plantilla de casos: cliente Sura

Sura diseña cada caso como un escenario Gherkin en español derivado de un
criterio de aceptación de la historia. Esta plantilla reemplaza la sección de
pasos y resultado esperado de la genérica; la ubicación de los archivos, los
datos de prueba y la evidencia siguen igual.

## Reglas del escenario

- Palabras clave en español: `Dado` (contexto), `Cuando` (acción), `Entonces`
  (resultado). Usa `Y` para encadenar pasos del mismo tipo.
- Un solo `Cuando` por escenario: cada escenario prueba un único comportamiento.
- Lenguaje de negocio: qué hace el usuario y qué observa. Sin clics, selectores
  ni detalles de pantalla.
- Mínimo 3 escenarios por historia y mínimo 1 por criterio. Incluye negativos,
  bordes, validación de datos o permisos solo cuando aporten cobertura.
- El nombre empieza con "Validar" y describe acción y resultado esperado.
- No inventes funcionalidad que no esté en la historia. Si un criterio es
  ambiguo, márcalo con `# [DUDA: ...]` y regístralo en `pending`, sin caso.
- `Entonces` y sus `Y` son el resultado esperado del caso.

## Identificadores

- ID del caso: `TC-NN`, como en la plantilla genérica. El validador y los
  reporteros de evidencia solo reconocen esos prefijos.
- Código de trazabilidad: `C<criterio>E<escenario>` (C1E1, C1E2, C2E1…). Va en
  el título del caso y en la matriz; el criterio `C1` es el requisito del caso.

## Matriz del feature (`cases.md`)

```markdown
# Matriz Funcional: <feature>

| ID de caso | Código | Requisitos | Escenario | Resultado esperado | Prioridad | Tipo de prueba |
|---|---|---|---|---|---|---|
| [TC-01](./TC-01/test-case.md) | C1E1 | C1 | Validar inicio de sesión exitoso con credenciales válidas | Ingresa a su panel principal | Critical | E2E |
| [TC-02](./TC-02/test-case.md) | C1E2 | C1 | Validar rechazo del inicio de sesión con contraseña incorrecta | Ve un mensaje de credenciales inválidas | High | E2E |

## Cobertura

| Criterio | Escenarios | Dudas |
|---|---|---|
| C1 | C1E1, C1E2 | — |
| C2 | — | [DUDA: ¿cuántos intentos fallidos bloquean la cuenta?] |
```

## Caso (`<CASE-ID>/test-case.md`)

````markdown
## Caso de Prueba TC-01 - C1E1 - Validar inicio de sesión exitoso con credenciales válidas

- Prioridad: critical
- Requisito: C1
- Grabación requerida: sí
- Ruta del spec automatizado: e2e/login-TC-01.spec.ts
- Datos de prueba:
  - Usuario: ${QA_USER_EMAIL} / ${QA_USER_PASSWORD}

### Escenario

```gherkin
Escenario: Validar inicio de sesión exitoso con credenciales válidas
  Dado que el usuario está registrado
  Y su cuenta está activa
  Cuando inicia sesión con sus credenciales
  Entonces ingresa a su panel principal
  Y ve su nombre en el encabezado
```

### Evidencia
- Video del flujo completo (obligatorio, en cada ejecución).
- Screenshot después del inicio de sesión.
- Trace de Playwright.
````
