---
name: security-analysis-checkmarx
description: >
  Checkmarx One-aligned security analysis. Use when the user needs to analyze security
  vulnerabilities in the project, or when they mention Checkmarx, SAST, SCA, IaC,
  Secrets Detection, OWASP, CWE, CVE, CVSS, PCI DSS, HIPAA, NIST, ISO 27001, or any
  security audit / scan. Also applies when the QA agent needs to run a security gap
  analysis, generate or update the brechas-seguridad.md file, or review dependencies,
  exposed credentials, or insecure infrastructure-as-code configurations.
  Use even for a "quick security check" or when asking whether the project has
  vulnerabilities.
---

# Security Analysis — Checkmarx-Aligned

## Objective

Automatically analyze the project to detect security vulnerabilities aligned with the
official Checkmarx One standards and presets (SAST, SCA, IaC, Secrets), **plus OWASP
API Security Top 10 2023** for API surface review. This is the **single canonical
security-analysis skill** for the pipeline — used by `agent-security`, `agent-tester`
and on-demand requests.

> For triggering the **real Checkmarx pipeline** in Azure DevOps (CXOne job, work-item
> management), see the operational skill `devops/checkmarx-pipeline`. This skill is the
> **local/static analysis + reporting** counterpart.

---

## Step 0 — Determine scope (git diff) — DO THIS FIRST

Prefer analyzing only what changed on the active branch (cheaper, focused):

```bash
git branch --show-current
git remote show origin | grep 'HEAD branch'        # detect base branch
git diff --name-only origin/main...HEAD            # changed files vs base
```

Classify changed files:
- Code (`.java .ts .js .py .go ...`) → **SAST** + **OWASP API** (if endpoints)
- Deps (`pom.xml package.json requirements.txt go.sum`) → **SCA**
- IaC (`.tf .yaml .yml Dockerfile`) → **IaC scan**
- All files → **Secrets scan**

> If no base branch detected → ask the user. If diff is empty → report "no pending
> changes" and stop. For a full-project audit (not diff), the user must request it explicitly.

---

## Required Coverage Standards

Analyze covering ALL of the following frameworks (as handled by Checkmarx):

### Source Code (SAST)
- **OWASP Top 10 2021** — A01 through A10 with their mapped CWEs
- **OWASP API Security Top 10 2023** — for any HTTP/API surface in the diff. SURA-critical:
  **API1 BOLA**, **API2 Broken Authentication (JWT)**, **API9 Improper Inventory Management**.
  Full criteria, detection patterns and JWT algorithm table in
  `references/owasp-api-top10.md`.
- **OWASP Mobile Top 10 2024** — If applicable to the project
- **SANS/CWE Top 25** — Highest-impact weaknesses per MITRE
- **CWE** — Common Weakness Enumeration as the base identifier
- **NIST SSDF (SP 800-218)** — Secure software development practices
- **NIST SP 800-53** — Security controls (applies to federal/FISMA apps)
- **PCI DSS** — If the project handles credit card data
- **HIPAA** — If the project handles health data
- **ISO 27001** — General information security controls

### Dependencies (SCA)
- **CVE / CVSS v4.0** — Vulnerabilities in open-source libraries (severity per NVD)
- **License legal risk** — Incompatible or restrictive licenses
- **Package malware** — Suspicious or malicious packages in dependencies

### Infrastructure as Code (IaC)
- **Insecure configurations** in Docker, Kubernetes, Terraform, CloudFormation, etc.
- **GDPR / privacy** — Personal data exposure in configs

### Secrets and Credentials (Secrets Detection)
- API keys, tokens, hardcoded passwords, exposed certificates

---

## Severity Classification (per Checkmarx)

| Level    | Criteria                                                     |
|----------|--------------------------------------------------------------|
| CRITICAL | CVSS 9.0–10.0 / Immediately exploitable                     |
| HIGH     | CVSS 7.0–8.9 / Significant impact                           |
| MEDIUM   | CVSS 4.0–6.9 / Requires specific conditions                 |
| LOW      | CVSS 0.1–3.9 / Minor impact                                 |
| INFO     | Best practices / no direct risk                              |

Status for each finding: `To Verify` | `Confirmed` | `Urgent` | `Not Exploitable`

---

## Output Format — `brechas-seguridad.md`

Generate the report with the following sections:

### 1. Executive Summary

- Detected technologies and languages
- Global security score (0–100)
- Vulnerability count by severity (Critical / High / Medium / Low / Info)
- Applicable scanners: SAST / SCA / IaC / Secrets
- Compliance frameworks evaluated

### 2. Vulnerability Table

| # | Severity | Scanner | Type | Location (file:line) | CWE/CVE | OWASP | Status | Description | Source node → Sink node (data flow) | Best fix location | Remediation | Effort |
|---|----------|---------|------|----------------------|---------|-------|--------|-------------|-------------------------------------|--------------------|-------------|--------|

### 3. Compliance Framework Coverage

For each applied standard, indicate:
- Categories evaluated
- Associated findings per category
- Compliance status: `Compliant` | `Partial` | `Non-compliant`

### 4. At-Risk Dependencies (SCA)

- Package, affected version, CVE, CVSS, recommended safe version, license risk

### 5. Exposed Secrets and Credentials

- Secret type, file, line, risk level, required action

### 6. IaC Findings

- Misconfigured resource, file, violated rule, remediation

### 7. Prioritized Recommendations

- **Inmediato (0–7 días)** — Críticas y Altas explotables
- **Corto plazo (8–30 días)** — Altas y Medias confirmadas
- **Mediano plazo (31–90 días)** — Medias, Bajas y mejoras estructurales

### 8. Métricas de Remediación

- MTTR estimado por severidad
- Vulnerabilidades recurrentes detectadas (mismo similarityID)
- Deuda técnica de seguridad acumulada

---

## Reglas de análisis

1. Para cada vulnerabilidad SAST, identificar el **nodo origen (source)** y el
   **nodo destino (sink)** del flujo de datos contaminado.
2. Señalar la **mejor ubicación de fix (BFL)** — el punto óptimo del código donde
   corregir impacta múltiples vulnerabilidades.
3. Marcar como **Recurrente** si la misma vulnerabilidad (mismo source/sink/vector)
   aparece en múltiples escaneos o archivos.
4. Para SCA, usar **CVSS v4.0** si está disponible; si no, usar v3.1 del NVD.
5. Incluir evidencia de **falsos positivos** identificados con su justificación.
6. Evaluar riesgo de **cadena de suministro (supply chain)** en dependencias de terceros.

---

## Gestión del archivo `brechas-seguridad.md`

- **Crear** el archivo en la raíz del proyecto si no existe.
- **Si ya existe**: actualízalo incorporando los nuevos hallazgos y marcando los resueltos.
- **Mantener historial de cambios** al final del archivo:

```markdown
---
## Historial de cambios

| Fecha | Versión | Resumen |
|-------|---------|---------|
| YYYY-MM-DD | v1.0 | Análisis inicial |
| YYYY-MM-DD | v1.1 | Nuevos hallazgos en SCA; resueltas 3 críticas |
```