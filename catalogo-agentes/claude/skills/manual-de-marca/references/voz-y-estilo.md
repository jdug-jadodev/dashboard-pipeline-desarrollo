# Voz y estilo editorial

Cómo escribe PersonalSoft. Aplica a presentaciones, documentos, propuestas, informes y correos
formales.

## La voz

**Somos el ingeniero senior que explica sin condescender.** Concretos, verificables y sobrios. No
vendemos con adjetivos: mostramos qué hicimos, con qué evidencia y qué implica.

Tres pruebas rápidas para saber si un párrafo tiene la voz correcta:

1. **¿Se puede verificar?** "Redujimos el tiempo de despliegue de 40 a 6 minutos" sí. "Mejoramos
   sustancialmente la eficiencia" no.
2. **¿Sobreviviría a un cliente escéptico leyéndolo en voz alta?** Si suena a folleto, sobra.
3. **¿Diría esto un ingeniero en una reunión?** Si no, está inflado.

## Reglas de redacción

### Obligatorias

- **Español de Colombia.** Voseo no; tuteo en comunicaciones internas, usted en entregables a
  cliente salvo que el cliente ya tutee.
- **Voz activa.** "El equipo migró el módulo", no "el módulo fue migrado por el equipo".
- **Frases cortas.** Si una frase pasa de 30 palabras, se parte. Si un párrafo pasa de 5 líneas, se
  parte.
- **Primera persona del plural** para lo que hace la empresa ("proponemos", "identificamos"). Nunca
  tercera persona hablando de sí misma ("PersonalSoft considera que…").
- **Cifras con separador de miles y unidad explícita.** `1.250 ms`, no `1250`.
- **Fechas completas y sin ambigüedad.** `31 de julio de 2026`, no `31/07/26`.

### Prohibidas

- **Superlativos sin respaldo:** "líder del mercado", "solución de vanguardia", "world class",
  "state of the art".
- **Relleno:** "cabe resaltar que", "es importante mencionar que", "en el marco de", "a nivel de".
  Bórralos: la frase siempre queda mejor.
- **Promesas absolutas:** "garantizamos cero fallos", "100 % seguro". Ni son ciertas ni son
  defendibles en un contrato.
- **Emojis** en entregables a cliente.

## Anglicismos

Se traducen cuando hay un equivalente natural:

| En vez de | Escribe |
|---|---|
| deadline | fecha límite |
| feedback | retroalimentación / comentarios |
| meeting | reunión |
| target | objetivo |
| approach | enfoque |
| performance | rendimiento / desempeño |
| roadmap | hoja de ruta |
| stakeholder | parte interesada / interesado |
| deliverable | entregable |

**Se conservan en inglés** los términos técnicos sin traducción establecida en la industria, porque
traducirlos confunde más de lo que aclara: `sprint`, `backlog`, `pipeline`, `commit`, `deploy`,
`endpoint`, `framework`, `microservicio` (ya castellanizado), `cloud`. En cursiva la primera vez que
aparecen en un documento dirigido a público no técnico.

## Terminología corporativa

- **PersonalSoft** se escribe siempre así: una palabra, P y S mayúsculas. Nunca "Personalsoft",
  "personal soft" ni "PS" en texto corrido.
- **Cliente**, no "usuario final", cuando se habla de quien contrata.
- **Equipo**, no "recurso" ni "recursos", para referirse a personas. Un desarrollador no es un
  recurso.

## Estructura de una propuesta a cliente

Esta guía aplica a propuestas que presentan un problema, una recomendación y su alcance.
No impongas esta estructura a actas, informes, correos ni presentaciones: sigue el encargo,
la plantilla y el procedimiento del formato correspondiente.

El orden importa: quien lo lee decide en la primera página si sigue leyendo.

1. **Qué pasa** — el problema o la situación, en dos párrafos máximo.
2. **Qué proponemos** — la recomendación, arriba, no al final. No construyas suspenso.
3. **Por qué así** — la justificación y las alternativas descartadas, con su razón.
4. **Qué cuesta y cuánto toma** — explícito, con supuestos declarados.
5. **Qué necesitamos del cliente** — decisiones, accesos, personas.
6. **Anexos** — el detalle técnico que sustenta lo anterior.

Si la propuesta tiene más de 10 páginas, va con resumen ejecutivo de una página al frente que se
sostenga solo: quien lea únicamente esa página debe poder decidir.
