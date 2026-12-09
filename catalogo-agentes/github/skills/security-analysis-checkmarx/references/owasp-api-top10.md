# OWASP API Security Top 10 2023 — criterios de validación

Referencia para revisar la superficie de API (endpoints, contratos OpenAPI, Apigee).
Orden de evaluación por criticidad. SURA-críticos: **API1, API2, API9**.

| Riesgo | Severidad | Foco |
|--------|-----------|------|
| 🔴 API1 BOLA | CRÍTICO | Autorización a nivel de objeto |
| 🔴 API2 Broken Authentication | CRÍTICO | JWT, claims, rate limiting auth |
| 🟠 API3 Broken Object Property Level Auth | ALTO | Mass assignment, exposición excesiva |
| 🟠 API4 Unrestricted Resource Consumption | ALTO | Paginación, rate limiting, payload máx |
| 🟠 API5 Broken Function Level Auth | ALTO | Roles en endpoints admin |
| 🟡 API6 Unrestricted Access to Sensitive Business Flows | MEDIO | Anti-abuso en flujos críticos |
| 🟠 API7 SSRF | ALTO | URLs de usuario → whitelist dominios |
| 🟡 API8 Security Misconfiguration | MEDIO | CORS, headers, TLS, errores |
| 🟠 API9 Improper Inventory Management | ALTO | Versiones/rutas no documentadas |
| 🟡 API10 Unsafe Consumption of APIs | MEDIO | Validar datos de terceros, timeouts |

---

## API1 — BOLA 🔴
- IDs de recurso deben ser UUID v4, no enteros secuenciales.
- Cada endpoint con ID valida que el recurso pertenece al usuario del token (`sub`/`userId` vs `owner` en BD).
- Error de autorización → **HTTP 403**.
- No exponer conteos totales que permitan enumerar (`X-Total-Count`).

## API2 — Broken Authentication 🔴
**Algoritmos JWT:**
| Algoritmo | Estado SURA |
|-----------|-------------|
| RS256 / ES256 | ✅ Recomendado |
| RS384/512, ES384, PS256 | ✅ Aceptado |
| HS256/384/512 | ⚠️ Solo con secreto ≥ 256 bits aleatorios |
| `none` | ❌ Prohibido |

- Whitelist explícita de algoritmos (nunca `algorithms=["*"]` ni el alg del token).
- Validar `exp`, `iss`, `aud`, `sub` en cada request.
- Access token ≤ 1h; refresh ≤ 24h con rotación.
- Nunca tokens en query params ni logs. HTTPS/TLS 1.2+ obligatorio.
- Rate limiting en `/auth`, `/login`, `/token`. Hashing robusto (bcrypt/argon2).

## API3 — Object Property Level Auth 🟠
- DTOs explícitos de request/response — nunca exponer el modelo de BD.
- Whitelist de campos editables (nunca `role`, `isAdmin`, `ownerId`, `balance` desde cliente).
- Filtrar campos sensibles en respuestas (`password_hash`, `internalId`, etc.).

## API4 — Resource Consumption 🟠
- Paginación obligatoria en GET de colecciones (`limit` máx 100, default 20).
- Payload máximo en gateway (ej. 1MB JSON). Timeout queries ≤ 30s.
- Rate limiting: auth 5 req/min, general 100 req/min. `Retry-After` en 429.

## API5 — Function Level Auth 🟠
- Validar rol/permiso en cada endpoint (autenticación ≠ autorización).
- Rutas admin (`/admin/`) con rol explícito. Deshabilitar métodos HTTP no usados.
- Mínimo privilegio por defecto.

## API6 — Sensitive Business Flows 🟡
- Rate limiting más restrictivo en flujos críticos (transferencias, compras, alta de cuentas).
- Considerar CAPTCHA / device fingerprinting. Límites de negocio por usuario/período.

## API7 — SSRF 🟠
- Validar/sanitizar TODAS las URLs recibidas como parámetro (`callbackUrl`, `webhookUrl`, etc.).
- Whitelist de dominios (no blacklist). Solo HTTPS.
- Bloquear rangos IP privados: `10.x`, `172.16-31.x`, `192.168.x`, `127.x`, `169.254.x`.
- No seguir redirecciones automáticamente.

## API8 — Security Misconfiguration 🟡
- CORS restringido a dominios SURA (nunca `*`).
- Headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Strict-Transport-Security`, `Content-Security-Policy`, `Cache-Control: no-store` (datos sensibles).
- Errores genéricos en prod (sin stack traces ni nombres de tabla).
- Eliminar `X-Powered-By` / `Server`. Swagger/actuator protegido o deshabilitado en prod.

## API9 — Improper Inventory Management 🟠
- Todas las versiones activas documentadas en OpenAPI.
- Deprecated con headers `Deprecation: true` + `Sunset: <fecha RFC 7231>` + `Link rel="successor-version"`.
- Separación estricta de entornos (dev/staging/prod con URLs distintas).
- Sin rutas "fantasma" no documentadas en prod. Buscar `/v\d+/ /beta/ /internal/ /test/ /dev/`.

## API10 — Unsafe Consumption 🟡
- Tratar datos de APIs de terceros como untrusted input; validar esquema.
- No seguir redirecciones de terceros sin validar destino.
- Timeouts: conexión ≤ 5s, lectura ≤ 30s.

---

## Escala de severidad (mapea a la tabla principal del skill)

| Nivel | Riesgos | Acción |
|-------|---------|--------|
| 🔴 CRÍTICO | API1, API2 | Bloquear deploy — corregir antes de producción |
| 🟠 ALTO | API3, API4, API5, API7, API9 | Corregir en sprint actual o siguiente |
| 🟡 MEDIO | API6, API8, API10 | Backlog prioritario |
