# Matriz Funcional: <feature>

| ID de caso | Requisitos | Feature | Escenario | Resultado esperado | Prioridad | Tipo de prueba |
|---|---|---|---|---|---|---|
| [TC-01](./TC-01/test-case.md) | AC-01 | Login | Credenciales válidas | Redirige a /dashboard | Critical | E2E |
| [TC-02](../TC-02/test-case.md) | AC-02 | Login | Credenciales inválidas | Error inline, sin redirección | High | E2E |
| [TC-03](../TC-03/test-case.md) | AC-03 | Login | Campos vacíos | Errores de validación por campo | Medium | Integración |
| UT-01 | AC-02 | Login | Contraseña con longitud mínima menos uno | Rechazada por el validador | High | Unitaria |

Sustituye los requisitos de ejemplo por los de la fuente y conserva los mismos
IDs de caso en `resources/qa/<feature>/<CASE-ID>/test-case.md` y en el resultado estructurado.
Los casos `UT-` no tienen `test-case.md`: su fila es el diseño completo.
