import { readFileSync } from "node:fs";

interface JsonSchema {
  $defs?: Record<string, JsonSchema>;
  $ref?: string;
  const?: unknown;
  type?: string | string[];
  required?: string[];
  additionalProperties?: boolean;
  properties?: Record<string, JsonSchema>;
  patternProperties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  minItems?: number;
  minLength?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
}

const schemaPath = new URL("./pension-products.schema.json", import.meta.url);
const ROOT_SCHEMA = JSON.parse(readFileSync(schemaPath, "utf8")) as JsonSchema;

function matchesType(value: unknown, expected: string): boolean {
  switch (expected) {
    case "null":
      return value === null;
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "array":
      return Array.isArray(value);
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    default:
      return false;
  }
}

function resolveRef(root: JsonSchema, ref: string): JsonSchema {
  const prefix = "#/$defs/";
  if (!ref.startsWith(prefix)) {
    throw new Error(`Unsupported $ref: ${ref}`);
  }
  const key = ref.slice(prefix.length);
  const resolved = root.$defs?.[key];
  if (!resolved) {
    throw new Error(`Unresolved $ref: ${ref}`);
  }
  return resolved;
}

function validateNode(value: unknown, schema: JsonSchema, root: JsonSchema, path: string, errors: string[]): void {
  if (schema.$ref) {
    validateNode(value, resolveRef(root, schema.$ref), root, path, errors);
    return;
  }

  if ("const" in schema && value !== schema.const) {
    errors.push(`${path}: expected const ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`);
    return;
  }

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.some((t) => matchesType(value, t))) {
      errors.push(`${path}: expected type ${allowed.join("|")}, got ${value === null ? "null" : typeof value}`);
      return;
    }
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path}: ${value} < minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${path}: ${value} > maximum ${schema.maximum}`);
    }
  }

  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: length ${value.length} < minLength ${schema.minLength}`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path}: "${value}" does not match pattern ${schema.pattern}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${path}: array length ${value.length} < minItems ${schema.minItems}`);
    }
    if (schema.items) {
      for (let i = 0; i < value.length; i++) {
        validateNode(value[i], schema.items, root, `${path}[${i}]`, errors);
      }
    }
  }

  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if (schema.required) {
      for (const reqKey of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(obj, reqKey)) {
          errors.push(`${path}: missing required property "${reqKey}"`);
        }
      }
    }

    const patternEntries = schema.patternProperties
      ? Object.entries(schema.patternProperties).map(([pat, sub]) => [new RegExp(pat), sub] as const)
      : [];

    for (const [key, propValue] of Object.entries(obj)) {
      let matched = false;
      if (schema.properties && Object.prototype.hasOwnProperty.call(schema.properties, key)) {
        matched = true;
        validateNode(propValue, schema.properties[key], root, `${path}.${key}`, errors);
      }
      for (const [regex, subSchema] of patternEntries) {
        if (regex.test(key)) {
          matched = true;
          validateNode(propValue, subSchema, root, `${path}.${key}`, errors);
        }
      }
      if (!matched && schema.additionalProperties === false) {
        errors.push(`${path}: unexpected additional property "${key}"`);
      }
    }
  }
}

export function validateAgainstPensionSchema(value: unknown): string[] {
  const errors: string[] = [];
  validateNode(value, ROOT_SCHEMA, ROOT_SCHEMA, "$", errors);
  return errors;
}
