// Mensajes de error del esquema, en español y cortos: le llegan al agente para que corrija su bloque.
// La aceptación la decide el validador generado (Ajv); este recorrido solo explica el porqué.
// También valida el `dataSchema` de un output-contract.json, que no está compilado (subconjunto de palabras clave).
import { equal, isObject, unicodeNonspace } from "./helpers.mjs";
import { uriSchema } from "./schema/result.validate.mjs";

// Escenario: el valor rechazado puede ser un objeto enorme; el mensaje solo nombra su tipo.
function brief(value) {
  if (Array.isArray(value)) {
    return "una lista";
  }
  if (isObject(value)) {
    return "un objeto";
  }
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}
const TYPE_NAMES = { object: "objeto", array: "lista", string: "texto", null: "null", boolean: "booleano", integer: "entero", number: "número" };
const matches = (value, type) =>
  ({
    object: isObject(value),
    array: Array.isArray(value),
    string: typeof value === "string",
    null: value === null,
    boolean: typeof value === "boolean",
    integer: Number.isInteger(value),
    number: typeof value === "number" && Number.isFinite(value),
  })[type];
const child = (at, key) => `${at}${/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`}`;

// Escenario: el agente inventa o olvida campos de un elemento de lista (p. ej. un pendiente con "id"). Decir
// "campo no admitido" no basta; se le muestra la forma exacta con un ejemplo mínimo para que corrija a la primera.
const ITEM_FORMS = {
  pending: ["Cada pendiente lleva solo description y owner", { description: "…", owner: "Usuario" }],
  artifacts: ["Cada artefacto lleva id, kind y una ubicación (path o uri)", { id: "plan", kind: "test_plan", path: "resources/qa/plan.md" }],
  checks: ["Cada verificación lleva solo id, passed y evidence", { id: "cobertura", passed: true, evidence: "…" }],
};
const SAMPLE_BY_TYPE = { boolean: true, array: [], object: {}, integer: 0, number: 0 };
function formHint(schema, at) {
  const match = /\.(\w+)\[\d+\]$/.exec(at);
  if (!match || schema.additionalProperties !== false || !Array.isArray(schema.required)) {
    return "";
  }
  const known = ITEM_FORMS[match[1]];
  if (known) {
    return `. ${known[0]}: ${JSON.stringify(known[1])}`;
  }
  // Otros elementos de forma fija: se arma el ejemplo con los campos obligatorios.
  const sample = Object.fromEntries(schema.required.map((field) => {
    const rule = schema.properties?.[field] ?? {};
    const type = Array.isArray(rule.type) ? rule.type[0] : rule.type;
    return [field, rule.enum?.[0] ?? SAMPLE_BY_TYPE[type] ?? "…"];
  }));
  return `. Forma esperada: ${JSON.stringify(sample)}`;
}

export function schemaErrors(schema, value, root = schema, at = "$") {
  const errors = [];
  const add = (message) => errors.push({ path: at, message });
  // La forma esperada se muestra una sola vez por objeto: los mensajes se recortan, y repetirla ahoga el resto.
  let hinted = false;
  const addShaped = (message) => {
    add(hinted ? message : message + formHint(schema, at));
    hinted = true;
  };
  for (const [key, rule] of Object.entries(schema)) {
    if (key === "$ref") {
      const target = rule.slice(2).split("/").reduce((node, segment) => node[segment], root);
      errors.push(...schemaErrors(target, value, root, at));
    }
    if (key === "type" && !(Array.isArray(rule) ? rule : [rule]).some((type) => matches(value, type))) {
      add(`se esperaba ${(Array.isArray(rule) ? rule : [rule]).map((type) => TYPE_NAMES[type] ?? type).join(" o ")} y llegó ${brief(value)}`);
    }
    if (key === "const" && !equal(value, rule)) {
      add(`se esperaba ${JSON.stringify(rule)}`);
    }
    if (key === "enum" && !rule.some((option) => equal(option, value))) {
      add(`${brief(value)} no es uno de ${rule.map((option) => JSON.stringify(option)).join(", ")}`);
    }
    if (key === "required" && isObject(value)) {
      for (const field of rule) {
        if (!Object.hasOwn(value, field)) {
          addShaped(`falta el campo ${JSON.stringify(field)}`);
        }
      }
    }
    if (key === "additionalProperties" && isObject(value)) {
      const extras = Object.keys(value).filter((field) => !Object.hasOwn(schema.properties ?? {}, field)).sort();
      if (rule === false && extras.length) {
        // Escenario: el agente pega el contenido del archivo en el artefacto; solo se admite la ubicación (path o uri).
        const hint = extras.includes("content") && Object.hasOwn(schema.properties ?? {}, "kind") ? ". Un artefacto lleva solo path o uri, nunca su contenido: guarda el contenido en un archivo y declara su path" : "";
        addShaped(`campo${extras.length === 1 ? "" : "s"} no admitido${extras.length === 1 ? "" : "s"}: ${extras.join(", ")}${hint}`);
      } else if (isObject(rule)) {
        for (const field of extras) errors.push(...schemaErrors(rule, value[field], root, child(at, field)));
      }
    }
    if (key === "propertyNames" && isObject(value)) {
      for (const field of Object.keys(value)) {
        if (schemaErrors(rule, field, root, at).length) {
          add(`nombre de campo inválido: ${JSON.stringify(field)}`);
        }
      }
    }
    if (key === "properties" && isObject(value)) {
      for (const [field, sub] of Object.entries(rule)) {
        if (Object.hasOwn(value, field)) {
          errors.push(...schemaErrors(sub, value[field], root, child(at, field)));
        }
      }
    }
    if (key === "items" && Array.isArray(value)) {
      value.forEach((item, i) => errors.push(...schemaErrors(rule, item, root, `${at}[${i}]`)));
    }
    if (key === "minLength" && typeof value === "string" && [...value].length < rule) {
      add(value === "" ? "texto vacío" : `texto demasiado corto (mínimo ${rule})`);
    }
    if (key === "maxLength" && typeof value === "string" && [...value].length > rule) {
      add(`texto demasiado largo (${[...value].length} caracteres; máximo ${rule})`);
    }
    if (key === "minItems" && Array.isArray(value) && value.length < rule) {
      add(`se esperaban al menos ${rule} elementos`);
    }
    if (key === "maxItems" && Array.isArray(value) && value.length > rule) {
      add(`demasiados elementos (${value.length}; máximo ${rule})`);
    }
    if (key === "pattern" && typeof value === "string" && !new RegExp(rule.replaceAll("\\S", unicodeNonspace), "u").test(value)) {
      add(rule === "\\S" ? "texto sin contenido" : `${brief(value)} no cumple el formato ${rule}`);
    }
    if (key === "minimum" && typeof value === "number" && value < rule) {
      add(`${value} es menor que el mínimo ${rule}`);
    }
    if (key === "maximum" && typeof value === "number" && value > rule) {
      add(`${value} es mayor que el máximo ${rule}`);
    }
    if (key === "uniqueItems" && rule && Array.isArray(value) && value.some((item, i) => value.slice(0, i).some((earlier) => equal(earlier, item)))) {
      add("la lista tiene elementos repetidos");
    }
    if (key === "dependentRequired" && isObject(value)) {
      for (const [field, dependencies] of Object.entries(rule)) {
        if (Object.hasOwn(value, field)) {
          for (const dependency of dependencies) {
            if (!Object.hasOwn(value, dependency)) {
              add(`${JSON.stringify(field)} requiere ${JSON.stringify(dependency)}`);
            }
          }
        }
      }
    }
    if (key === "allOf") {
      for (const sub of rule) errors.push(...schemaErrors(sub, value, root, at));
    }
    if (key === "not" && !schemaErrors(rule, value, root, at).length) {
      const fields = Array.isArray(rule.required) ? rule.required.join(" y ") : null;
      add(fields ? `no se pueden usar juntos ${fields}` : "no debe cumplir la forma excluida");
    }
    if (key === "if") {
      const branch = !schemaErrors(rule, value, root, at).length ? schema.then : schema.else;
      if (branch) {
        errors.push(...schemaErrors(branch, value, root, at));
      }
    }
    if (key === "format" && rule === "uri" && typeof value === "string" && !uriSchema(value)) {
      add(`${brief(value)} no es una URI válida`);
    }
    if (key === "oneOf") {
      const valid = rule.filter((sub) => !schemaErrors(sub, value, root, at).length);
      const fields = rule.every((sub) => Object.keys(sub).join() === "required" && sub.required.length === 1) ? rule.map((sub) => sub.required[0]) : null;
      if (valid.length !== 1) {
        add(fields ? `debe tener exactamente uno de: ${fields.join(", ")}` : `debe cumplir exactamente una de ${rule.length} formas (cumple ${valid.length})`);
      }
    }
  }
  return errors;
}
export function diagnostic(schema, value, withPath = true) {
  return schemaErrors(schema, value)
    .slice(0, 20)
    .map((error) => (withPath ? `${error.path}: ${error.message}` : error.message))
    .join("; ");
}
