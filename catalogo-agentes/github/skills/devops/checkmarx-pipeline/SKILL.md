---
name: checkmarx-pipeline
description: >
  Ejecuta y analiza el pipeline de Checkmarx (CXOne) en Azure DevOps para la rama
  actual de git. Verifica métricas SAST, alerta sobre nuevas brechas, actualiza la
  subtarea "Pruebas de seguridad" en Azure DevOps con el análisis en texto, completa
  el formato Excel de pruebas de seguridad, lo adjunta a la subtarea y la cierra.
  Úsalo cuando el agente DevOps invoque análisis de seguridad, o cuando el usuario
  pida correr Checkmarx, revisar brechas SAST, o actualizar la subtarea de seguridad.
  NUNCA ejecutar en ramas release o master.
---

# SKILL — Checkmarx Pipeline (CXOne + Azure DevOps)

## Objetivo

Ejecutar el pipeline de Checkmarx en la rama activa, analizar los resultados del
job **CXOne**, comparar brechas SAST contra la línea base, actualizar la subtarea
"Pruebas de seguridad" en Azure DevOps con el informe y el formato Excel, y cerrarla.

---

## ⚠️ REGLA DE SEGURIDAD CRÍTICA — RAMAS PROTEGIDAS

**ANTES de cualquier acción**, verifica la rama actual de git con:

```bash
git branch --show-current
```

Si la rama es `release`, `master`, `main` o cualquier variante de estas:

> 🚫 **DETENER INMEDIATAMENTE.**
> "Esta SKILL no puede ejecutarse en ramas protegidas (release / master / main).
>  Por favor cambia a tu rama de feature o desarrollo y vuelve a intentarlo."

No continuar con ningún paso siguiente hasta que la rama sea válida.

---

## PASO 1 — Verificar rama y contexto

```bash
# Obtener rama actual
RAMA=$(git branch --show-current)
echo "Rama actual: $RAMA"

# Validación de seguridad
if [[ "$RAMA" == "release" || "$RAMA" == "master" || "$RAMA" == "main" || \
      "$RAMA" == release/* || "$RAMA" == hotfix/* ]]; then
  echo "ERROR: Rama protegida. Operación cancelada."
  exit 1
fi
```

Muestra al usuario:
- Rama actual confirmada: `{RAMA}`
- Número de historia en contexto (tomado del agente DevOps padre)

---

## PASO 2 — Lanzar pipeline en Azure DevOps

**Pipeline ID:** `1173`
**Organización:** `https://dev.azure.com/SuraColombia`
**Proyecto:** `Gerencia_Tecnologia`
**URL directa:** `https://dev.azure.com/SuraColombia/Gerencia_Tecnologia/_build?definitionId=1173`

Usa el MCP oficial de Azure DevOps para disparar el pipeline:

```
Acción MCP: triggerPipeline
  - definitionId: 1173
  - sourceBranch: refs/heads/{RAMA}
  - parameters: {}
```

Informa al usuario:
> "✅ Pipeline #1173 lanzado en la rama `{RAMA}`. Esperando finalización..."

Luego **espera y monitorea** el pipeline hasta que su estado sea `completed`.
Refresca cada 30 segundos. Muestra el progreso al usuario:
- `⏳ Pipeline en progreso... ({tiempo transcurrido})`
- `✅ Pipeline completado` o `❌ Pipeline fallido`

Si el pipeline falla (resultado ≠ `succeeded`), informa el error y pregunta al
usuario si desea continuar o detener la SKILL.

Guarda el **runId** del pipeline para los siguientes pasos.

---

## PASO 3 — Leer resultados del job "CXOne"

Usando el MCP de Azure DevOps, obtén los logs y resultados del job llamado
**"CXOne"** (o "Checkmarx One") dentro del run del pipeline.

### Métricas a extraer del job CXOne

Extrae y estructura las siguientes métricas del output/log del job:

| Métrica | Descripción |
|---------|-------------|
| `sast_criticas` | Vulnerabilidades SAST de severidad Crítica |
| `sast_altas` | Vulnerabilidades SAST de severidad Alta |
| `sast_medias` | Vulnerabilidades SAST de severidad Media |
| `sast_bajas` | Vulnerabilidades SAST de severidad Baja |
| `sca_criticas` | Dependencias con CVE Crítico |
| `sca_altas` | Dependencias con CVE Alto |
| `secrets_encontrados` | Secretos/credenciales detectados |
| `iac_issues` | Problemas en infraestructura como código |
| `score_seguridad` | Score global de seguridad (0–100) si está disponible |
| `detalle_sast` | Lista de hallazgos SAST con: nombre, archivo, línea, CWE, severidad |

### ⚠️ Comparación contra línea base SAST

La línea base actual es:
- **SAST Bajas:** 1 (una brecha baja preexistente conocida)
- **SAST Medias:** 0
- **SAST Altas:** 0
- **SAST Críticas:** 0

**Reglas de alerta:**

```
SI sast_bajas > 1   → ⚠️ ALERTA: Se agregaron {sast_bajas - 1} brecha(s) SAST Baja(s) nuevas
SI sast_medias > 0  → 🔴 ALERTA ALTA: Se detectaron {sast_medias} brecha(s) SAST Media(s) nuevas
SI sast_altas > 0   → 🔴 ALERTA ALTA: Se detectaron {sast_altas} brecha(s) SAST Alta(s) nuevas
SI sast_criticas > 0→ 🚨 BLOQUEANTE: Se detectaron {sast_criticas} brecha(s) SAST Crítica(s)
```

Para alertas de nivel ALTA o BLOQUEANTE, pregunta al usuario:
> "Se encontraron vulnerabilidades SAST nuevas de alto impacto. ¿Desea continuar
>  con la gestión de la subtarea o detener para revisar primero el código?"

---

## PASO 4 — Construir el informe de análisis en texto

Genera el siguiente bloque de texto para pegar en Azure DevOps:

```
═══════════════════════════════════════════════════════
    ANÁLISIS CHECKMARX (CXOne) — {FECHA} 
    Rama: {RAMA} | Pipeline Run: #{runId}
═══════════════════════════════════════════════════════

RESUMEN EJECUTIVO
─────────────────
Score de Seguridad Global: {score_seguridad}/100

VULNERABILIDADES SAST
  🔴 Críticas : {sast_criticas}
  🟠 Altas    : {sast_altas}
  🟡 Medias   : {sast_medias}
  🔵 Bajas    : {sast_bajas}  (Línea base: 1 | Nuevas: {sast_bajas - 1})

DEPENDENCIAS (SCA)
  🔴 Críticas : {sca_criticas}
  🟠 Altas    : {sca_altas}

SECRETOS DETECTADOS : {secrets_encontrados}
PROBLEMAS IaC       : {iac_issues}

DETALLE DE HALLAZGOS SAST
──────────────────────────
{Para cada hallazgo en detalle_sast:}
  [{SEVERIDAD}] {nombre_vulnerabilidad}
    Archivo : {archivo}:{línea}
    CWE     : {cwe}
    Estado  : {estado}
    Flujo   : {source} → {sink}

COMPARACIÓN VS LÍNEA BASE
──────────────────────────
  Estado anterior : 1 SAST Baja (conocida)
  Estado actual   : {resumen_cambios}
  Veredicto       : {SIN CAMBIOS / NUEVAS BRECHAS DETECTADAS}

═══════════════════════════════════════════════════════
Generado automáticamente por el Agente DevOps
```

---

## PASO 5 — Actualizar subtarea "Pruebas de seguridad" en Azure DevOps

Usando el MCP de Azure DevOps:

1. **Busca la subtarea** con nombre "Pruebas de seguridad" dentro de la historia
   que está siendo revisada (tomada del contexto del agente padre).

2. **Pega el informe** (construido en el Paso 4) en el campo de **Descripción**
   o **Comentarios** de la subtarea.

   ```
   Acción MCP: updateWorkItem
     - id: {id_subtarea_pruebas_seguridad}
     - fields:
         System.Description: {informe_texto_completo}
   ```

   O bien agrega un comentario:
   ```
   Acción MCP: addComment
     - workItemId: {id_subtarea_pruebas_seguridad}
     - text: {informe_texto_completo}
   ```

Confirma al usuario: "✅ Análisis pegado en la subtarea 'Pruebas de seguridad' (#{id})."

---

## PASO 6 — Completar el formato Excel de pruebas de seguridad

### 6.1 — Localizar el archivo base

Busca en la carpeta `docs/` del repositorio el archivo:
`Formato pruebas de Seguridad GR Movilidad` (puede ser `.xlsx` o `.xlsm`)

```bash
find ./docs -iname "*Formato*pruebas*Seguridad*" -o -iname "*formato*seguridad*"
```

Si no se encuentra, alerta al usuario y solicita la ruta del archivo.

### 6.2 — Completar la sección "Respuesta de los criterios"

Abre el archivo Excel y localiza la hoja/sección llamada
**"Respuesta de los criterios"** (o nombre similar).

Para cada criterio listado, determina **SI** o **NO** basándote en los resultados
del análisis Checkmarx y los cambios de la rama:

**Criterios típicos y lógica de evaluación:**

| Criterio | Respuesta SI si... |
|----------|-------------------|
| ¿El desarrollo no introduce vulnerabilidades SAST Críticas? | `sast_criticas == 0` |
| ¿El desarrollo no introduce vulnerabilidades SAST Altas? | `sast_altas == 0` |
| ¿El desarrollo no introduce nuevas vulnerabilidades SAST Medias? | `sast_medias == 0` |
| ¿Se mantiene la línea base de brechas Bajas (≤ 1)? | `sast_bajas <= 1` |
| ¿No se detectaron secretos o credenciales expuestas? | `secrets_encontrados == 0` |
| ¿Las dependencias no tienen CVEs Críticos nuevos? | `sca_criticas == 0` |
| ¿No hay configuraciones inseguras en IaC? | `iac_issues == 0` |

> **Nota:** Adapta esta lógica a los criterios exactos que encuentres en el archivo.
> Si un criterio es ambiguo, márcalo con una nota y consulta al usuario.

### 6.3 — Guardar el archivo completado

Guarda el archivo Excel modificado con el nombre:
`Formato pruebas de Seguridad GR Movilidad - #{numero_historia} - {FECHA}.xlsx`

en una carpeta temporal local (ej. `/tmp/`).

### 6.4 — Adjuntar el Excel a la subtarea

Usando el MCP de Azure DevOps, sube el archivo como adjunto a la subtarea
"Pruebas de seguridad":

```
Acción MCP: addAttachment
  - workItemId: {id_subtarea_pruebas_seguridad}
  - filePath: /tmp/Formato pruebas de Seguridad GR Movilidad - #{numero_historia} - {FECHA}.xlsx
  - fileName: Formato pruebas de Seguridad GR Movilidad - #{numero_historia} - {FECHA}.xlsx
```

Confirma al usuario: "✅ Formato Excel adjuntado a la subtarea 'Pruebas de seguridad'."

---

## PASO 7 — Cerrar la subtarea "Pruebas de seguridad"

Usando el MCP de Azure DevOps, cambia el estado de la subtarea a **"Cerrado"**
(o "Done", según la configuración del proyecto):

```
Acción MCP: updateWorkItem
  - id: {id_subtarea_pruebas_seguridad}
  - fields:
      System.State: "Cerrado"
```

Confirma al usuario: "✅ Subtarea 'Pruebas de seguridad' (#{id}) cerrada exitosamente."

---

## PASO 8 — Resumen final de la SKILL

Presenta al usuario el resumen:

```
╔══════════════════════════════════════════════════════╗
║         SKILL CHECKMARX — RESUMEN FINAL              ║
╠══════════════════════════════════════════════════════╣
║ Rama analizada    : {RAMA}                           ║
║ Pipeline Run ID   : #{runId}                         ║
║ SAST (C/A/M/B)    : {C}/{A}/{M}/{B}                  ║
║ Nuevas brechas    : {SI / NO}                        ║
║ Alertas emitidas  : {lista o "Ninguna"}              ║
║ Análisis en ADO   : ✅ Pegado en subtarea #{id}      ║
║ Excel adjuntado   : ✅ Formato completado y subido   ║
║ Subtarea cerrada  : ✅ #{id} → Cerrado               ║
╚══════════════════════════════════════════════════════╝
```

---

## Reglas generales

- **NUNCA** ejecutar en ramas `release`, `master`, `main`, `hotfix/*`.
- Siempre esperar a que el pipeline complete antes de leer métricas.
- Si el pipeline tarda más de 30 minutos, alertar al usuario y preguntar si continuar esperando.
- Todos los mensajes al usuario en **español**.
- Siempre confirmar al usuario antes de cerrar la subtarea.
- Si algún paso falla (pipeline error, archivo no encontrado, MCP error), reportar
  el error con detalle y preguntar cómo proceder. No continuar automáticamente.