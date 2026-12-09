## Caso de Prueba TC-01 - Login con credenciales válidas

- Prioridad: critical
- Grabación requerida: sí
- Ruta del spec automatizado: e2e/login-TC-01.spec.ts
- Datos de prueba:
  - Usuario: ${QA_USER_EMAIL} / ${QA_USER_PASSWORD}

### Pasos
1. Abrir /login.
2. Ingresar credenciales válidas.
3. Hacer clic en Ingresar.

### Resultado esperado
- El usuario es redirigido a /dashboard.
- El nombre del usuario es visible en el header.

### Evidencia
- Video del flujo completo (obligatorio, en cada ejecución).
- Screenshot después del login exitoso.
- Trace de Playwright.
