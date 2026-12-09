# Identidad visual

Reglas de color, tipografía y composición para entregables con marca PersonalSoft.

## Paleta de referencia

Los valores coinciden con la paleta de Cronos para el modo PersonalSoft.

### Marca

| Uso | Hex |
|---|---|
| Fondo oscuro / portadas | `#06203F` |
| Navy principal | `#0B1F3A` |
| Navy secundario | `#263474` |
| Color de acento principal | `#1470C0` |
| Fondo de realce suave | `#E6F1FC` |
| Acento teal para tecnología y procesos | `#0D9E7A` |
| Fondo teal suave | `#CCFBF1` |

### Texto

| Uso | Hex |
|---|---|
| Texto principal | `#111827` |
| Texto secundario, notas al pie | `#6B7280` |

### Superficies

| Uso | Hex |
|---|---|
| Fondo base | `#FFFFFF` |
| Fondo hundido, bandas alternas | `#F3F4F6` |
| Líneas y bordes | `#E5E7EB` |

### Semánticos — solo para estados, nunca decorativos

| Significado | Hex |
|---|---|
| Correcto / logrado | `#1A7A4A` |
| Fondo de éxito suave | `#EBF7F1` |
| Advertencia / en riesgo | `#B87A00` |
| Fondo de advertencia suave | `#FEF5E6` |
| Error / bloqueado | `#B91C1C` |
| Fondo de error suave | `#FEF2F2` |

**Regla:** el rojo y el verde comunican estado. Un gráfico de barras de ventas no lleva rojo porque
"combina" — el lector interpreta rojo como problema. Para series de datos sin significado de estado,
usa variaciones del azul de marca y grises.

## Tipografía

- **Familias de referencia:** `Reddit Sans` (texto) y `Space Grotesk` (títulos).
- **Respaldo para texto digital:** `'Segoe UI', system-ui, sans-serif` cuando no esté disponible
  `Reddit Sans`.
- **HTML:** usa las familias de marca y comprueba que carguen; conserva una alternativa de sistema
  para cuando no estén disponibles.
- **Word y PowerPoint editables:** usa las familias de marca si están disponibles en el equipo
  destino o pueden incrustarse en el archivo. En caso contrario, usa `Aptos` o `Calibri` y verifica
  que la sustitución conserve la composición.
- **PDF:** comprueba la incrustación o sustitución de las fuentes y revisa el resultado final.

### Jerarquía

Los tamaños siguientes son una guía para PowerPoint y documentos editables. Una plantilla
aprobada puede definir otra jerarquía. En presentaciones HTML, Cronos define los tamaños en
píxeles y la composición; no conviertas esta tabla en un mínimo global para la interfaz.

| Nivel | Tamaño PowerPoint | Tamaño documento |
|---|---|---|
| Título de portada | 40 pt | 28 pt |
| Título de sección | 30 pt | 18 pt |
| Subtítulo | 22 pt | 14 pt |
| Cuerpo | 18 pt | 11 pt |
| Nota al pie / fuente | 12 pt | 9 pt |

En PowerPoint, usa 18 pt como referencia para el cuerpo; las notas y fuentes pueden usar 12 pt.
Si el contenido no cabe con un tamaño legible, redistribúyelo en lugar de reducirlo hasta volverlo
ilegible.

## Composición

- Mantén contraste, alineación y espacios consistentes en todo el entregable.
- **Una idea por diapositiva.** El título afirma esa idea; el cuerpo la sustenta.
- **Títulos que dicen algo.** "Los tiempos de respuesta bajaron 40 %" en vez de "Resultados".
- **Guía de densidad para PowerPoint:** hasta 6 viñetas por diapositiva y 2 líneas por viñeta.
  Si el contenido no cabe, redistribúyelo. En HTML, sigue la composición de Cronos.
- **Toda cifra lleva su fuente y su corte temporal** en la nota al pie. Un número sin fecha ni
  origen no es evidencia.
- Comprueba el contraste del texto con el fondo real, incluidas transparencias e imágenes.

## Logos disponibles

Usa los archivos incluidos en `../assets/`, relativos a esta referencia:

| Archivo | Uso |
|---|---|
| `logo.png` | Logo completo sobre fondos blancos o claros |
| `icono.png` | Isotipo azul sobre fondos claros o en espacios reducidos |
| `icono-blanco.png` | Isotipo blanco sobre fondos navy u oscuros |

No recrees el logo con texto, SVG, CSS o formas. Conserva su proporción y deja espacio libre a su
alrededor. No solicites al usuario estos archivos: ya están incluidos en la skill. Si necesita
una variante diferente que no está disponible, pide únicamente ese recurso.
