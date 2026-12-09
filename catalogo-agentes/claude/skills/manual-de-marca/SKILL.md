---
name: manual-de-marca
metadata:
  display-name: "Guardián de marca"
  capability: "Identidad de marca"
  capability-summary: "Define y verifica el estilo visual y editorial de entregables con la identidad PersonalSoft."
description: Manual de identidad visual y estilo editorial de PersonalSoft. Usa esta skill al redactar, generar o revisar presentaciones, documentos, propuestas, informes, correos o interfaces con la identidad PersonalSoft, y al auditar entregables contra sus reglas visuales o editoriales. No impone la marca cuando el usuario solicita otra identidad o un estilo libre.
---

# Manual de marca y estilo editorial — PersonalSoft

Esta **no es una skill-agente**: no tiene tarjeta en la aplicación y nadie la invoca directamente
desde el chat. Es una norma que otras skills cargan antes de producir un entregable — el mismo rol
que cumplen `documentation-standards` o `commit-es` para el código, pero para lo que sale de la
empresa hacia afuera.

Define identidad y estilo; no decide el contenido ni sustituye la skill que produce el formato.

Aplica sus reglas de marca cuando el entregable use la identidad PersonalSoft. Si el usuario
solicita otra identidad o un estilo libre, respeta esa elección.

## Cómo se usa

1. Lee este archivo completo.
2. Lee `references/identidad-visual.md` si el entregable tiene formato visual (presentación,
   documento con portada, gráfico).
3. Lee `references/voz-y-estilo.md` siempre que haya texto redactado.
4. Usa los activos originales de `assets/`.
5. Si existe una plantilla corporativa aprobada para el formato, prevalece en sus decisiones
   específicas; este manual completa lo que no esté definido allí.
6. Antes de entregar, corre el checklist del final. Si algo no cumple, corrígelo antes de mostrar
   el resultado — no entregues con la salvedad "esto no cumple X".

## Reglas para entregables con identidad PersonalSoft

1. **Un entregable no se genera sin saber a quién va dirigido.** Cliente externo, comité interno y
   equipo técnico no toleran el mismo nivel de detalle ni el mismo tono. Si no está claro,
   pregúntalo antes de escribir — no lo asumas.
2. **Nunca inventes datos para rellenar una plantilla.** Si falta una cifra, un nombre o una fecha,
   déjala marcada como `[PENDIENTE: qué falta]` y repórtalo al final, o elimínala del diseño si no
   es necesaria para completar el encargo. Una cifra inventada en una
   propuesta a cliente es un daño real, no un detalle de formato.
3. **Español de Colombia, sin anglicismos evitables.** Ver `references/voz-y-estilo.md`.
4. **Ningún color fuera de la paleta.** Ver `references/identidad-visual.md`.

## Checklist antes de entregar

- [ ] El destinatario está identificado y el tono corresponde a ese destinatario.
- [ ] No hay ningún dato inventado; los datos faltantes necesarios quedaron como `[PENDIENTE: …]`
  y reportados, y los que no eran necesarios se omitieron.
- [ ] Todos los colores usados están en la paleta.
- [ ] Los logos usados son los activos originales y conservan proporción y contraste.
- [ ] En Word y PowerPoint editables, las fuentes están disponibles o hay una alternativa compatible;
  en HTML y PDF, se comprobó su carga o incrustación.
- [ ] No hay anglicismos con equivalente natural en español.
- [ ] Los títulos dicen algo, no son etiquetas genéricas ("Resultados", "Contexto" a secas).
- [ ] El archivo final fue revisado en su formato real.
