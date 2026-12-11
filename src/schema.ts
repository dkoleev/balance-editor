export type Scalar = string | number | boolean;
export type NullableScalar = Scalar | null;
export type Value = NullableScalar | DraftObject | Value[] | undefined;
export type DraftObject = { [key: string]: Value };
export type FieldPath = readonly PropertyKey[];

export type LabelOverrides =
  | Record<string, string>
  | ((name: string, defaultLabel: string) => string);

export interface FieldSchema {
  $schema?: string;
  $ref?: string;
  $defs?: Record<string, FieldSchema>;
  definitions?: Record<string, FieldSchema>;
  type?: string | string[];
  nullable?: boolean;
  title?: string;
  "x-sheet"?: string | false;
  description?: string;
  default?: Value;
  properties?: Record<string, FieldSchema | undefined>;
  required?: string[];
  propertyNames?: { enum: string[] };
  additionalProperties?: FieldSchema | boolean;
  items?: FieldSchema | FieldSchema[];
  prefixItems?: FieldSchema[];
  minItems?: number;
  minimum?: number;
  exclusiveMinimum?: number;
  const?: NullableScalar;
  enum?: NullableScalar[];
  anyOf?: FieldSchema[];
  oneOf?: FieldSchema[];
  discriminator?: { propertyName: string };
}

export interface UnionVariant {
  label: string;
  value: string;
  rawValue?: Scalar;
  schema: FieldSchema;
}

export interface UnionInfo {
  discriminator?: string;
  variants: UnionVariant[];
  matchVariant: (value: Value) => number;
}

function resolvePointer(root: unknown, ref: string): FieldSchema | undefined {
  if (!ref.startsWith("#")) return undefined;
  const fragment = ref.slice(1);
  if (!fragment || fragment === "/") return root as FieldSchema;
  const segments = fragment
    .replace(/^\//, "")
    .split("/")
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current: unknown = root;
  for (const segment of segments) {
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current && typeof current === "object"
    ? (current as FieldSchema)
    : undefined;
}

function resolveNode(
  node: FieldSchema,
  root: FieldSchema,
  activeRefs: Set<string>,
): FieldSchema {
  let merged: FieldSchema = node;
  if (node.$ref) {
    if (activeRefs.has(node.$ref)) {
      const { $ref: _ignored, ...rest } = node;
      return rest;
    }
    const target = resolvePointer(root, node.$ref);
    if (target) {
      const nextActive = new Set(activeRefs);
      nextActive.add(node.$ref);
      const resolvedTarget = resolveNode(target, root, nextActive);
      const { $ref: _ignored, ...siblings } = node;
      merged = { ...resolvedTarget, ...siblings };
    }
  }

  const out: FieldSchema = { ...merged };
  delete out.$defs;
  delete out.definitions;

  if (merged.properties) {
    const nextProps: Record<string, FieldSchema | undefined> = {};
    for (const [key, prop] of Object.entries(merged.properties)) {
      nextProps[key] = prop ? resolveNode(prop, root, activeRefs) : undefined;
    }
    out.properties = nextProps;
  }

  if (
    merged.additionalProperties &&
    typeof merged.additionalProperties === "object"
  ) {
    out.additionalProperties = resolveNode(
      merged.additionalProperties,
      root,
      activeRefs,
    );
  }

  if (merged.items) {
    out.items = Array.isArray(merged.items)
      ? merged.items.map((item) => resolveNode(item, root, activeRefs))
      : resolveNode(merged.items, root, activeRefs);
  }

  if (merged.anyOf) {
    out.anyOf = merged.anyOf.map((branch) =>
      resolveNode(branch, root, activeRefs),
    );
  }

  if (merged.oneOf) {
    out.oneOf = merged.oneOf.map((branch) =>
      resolveNode(branch, root, activeRefs),
    );
  }

  return out;
}

/** Dereferences internal JSON Pointer $ref values and merges sibling keywords without mutating the input. */
export function resolveSchema(schema: FieldSchema): FieldSchema {
  return resolveNode(schema, schema, new Set());
}

function mergeTypes(
  a: string | string[] | undefined,
  b: string | string[] | undefined,
): string | string[] | undefined {
  if (!a) return b;
  if (!b) return a;
  const set = new Set([
    ...(Array.isArray(a) ? a : [a]),
    ...(Array.isArray(b) ? b : [b]),
  ]);
  if (set.has("integer") && set.has("number")) set.delete("integer");
  const list = [...set];
  return list.length === 1 ? list[0] : list;
}

function mergeSchemas(a: FieldSchema, b: FieldSchema): FieldSchema {
  if (a.type === "null" && b.type && b.type !== "null") {
    return { ...b, type: mergeTypes(b.type, "null") };
  }
  if (b.type === "null" && a.type && a.type !== "null") {
    return { ...a, type: mergeTypes(a.type, "null") };
  }
  if (a.type === "object" && b.type === "object") {
    const propsA = a.properties ?? {};
    const propsB = b.properties ?? {};
    const allKeys = new Set([...Object.keys(propsA), ...Object.keys(propsB)]);
    const properties: Record<string, FieldSchema> = {};
    for (const key of allKeys) {
      const propA = propsA[key];
      const propB = propsB[key];
      if (propA && propB) properties[key] = mergeSchemas(propA, propB);
      else properties[key] = (propA ?? propB)!;
    }
    const reqA = new Set(a.required ?? []);
    const reqB = new Set(b.required ?? []);
    const required = [...reqA].filter((key) => reqB.has(key));
    return { type: "object", properties, required };
  }
  if (a.type === "array" && b.type === "array") {
    const itemsA = Array.isArray(a.items) ? a.items[0] : a.items;
    const itemsB = Array.isArray(b.items) ? b.items[0] : b.items;
    return {
      type: "array",
      items:
        itemsA && itemsB
          ? mergeSchemas(itemsA, itemsB)
          : (itemsA ?? itemsB ?? {}),
    };
  }
  const mergedType = mergeTypes(a.type, b.type);
  return mergedType ? { type: mergedType } : {};
}

/** Infers a FieldSchema from raw JSON values. */
export function inferSchema(value: unknown): FieldSchema {
  if (value === null) return { type: "null" };
  if (Array.isArray(value)) {
    if (!value.length) return { type: "array", items: {} };
    const itemSchema = value
      .map((item) => inferSchema(item))
      .reduce((acc, next) => mergeSchemas(acc, next));
    return { type: "array", items: itemSchema };
  }
  if (typeof value === "object") {
    const properties: Record<string, FieldSchema> = {};
    const required: string[] = [];
    for (const [key, entry] of Object.entries(value)) {
      if (key === "$schema" || entry === undefined) continue;
      properties[key] = inferSchema(entry);
      required.push(key);
    }
    return { type: "object", properties, required };
  }
  if (typeof value === "boolean") return { type: "boolean" };
  if (typeof value === "number") {
    return { type: Number.isInteger(value) ? "integer" : "number" };
  }
  return { type: "string" };
}

function isNullSchema(schema: FieldSchema): boolean {
  return schema.type === "null" || schema.const === null;
}

/** Detects nullable encodings (`type: [T, "null"]`, `nullable: true`, or `anyOf`/`oneOf` with `null`) and returns the non-null inner schema. */
export function unwrapNullable(schema: FieldSchema): {
  inner: FieldSchema;
  nullable: boolean;
} {
  if (Array.isArray(schema.type)) {
    const nonNull = schema.type.filter((item) => item !== "null");
    if (nonNull.length < schema.type.length && nonNull.length > 0) {
      return {
        nullable: true,
        inner: {
          ...schema,
          type: nonNull.length === 1 ? nonNull[0] : nonNull,
        },
      };
    }
  }

  if (schema.nullable) {
    const { nullable: _ignored, ...rest } = schema;
    return { nullable: true, inner: rest };
  }

  const unionKey = schema.anyOf ? "anyOf" : schema.oneOf ? "oneOf" : undefined;
  if (unionKey) {
    const branches = schema[unionKey]!;
    const nonNull = branches.filter((branch) => !isNullSchema(branch));
    if (nonNull.length < branches.length && nonNull.length > 0) {
      const { [unionKey]: _ignored, ...outer } = schema;
      if (nonNull.length === 1) {
        return { nullable: true, inner: { ...nonNull[0], ...outer } };
      }
      return {
        nullable: true,
        inner: { ...outer, [unionKey]: nonNull },
      };
    }
  }

  return { nullable: false, inner: schema };
}

/** Extracts non-null scalar choices from `const`, `enum`, or pure-scalar `anyOf`. */
export function choices(schema: FieldSchema): Scalar[] {
  if (schema.const !== undefined) {
    return schema.const === null ? [] : [schema.const];
  }
  if (schema.enum) {
    return schema.enum.filter((item): item is Scalar => item !== null);
  }
  if (
    schema.anyOf &&
    schema.anyOf.every(
      (branch) =>
        branch.const !== undefined ||
        branch.enum !== undefined ||
        isNullSchema(branch),
    )
  ) {
    return schema.anyOf.flatMap(choices);
  }
  return [];
}

function detectDiscriminator(branches: FieldSchema[]): string | undefined {
  if (!branches.length || !branches.every((b) => b.properties)) {
    return undefined;
  }
  const firstProps = Object.keys(branches[0].properties!);
  const candidates = firstProps.filter((prop) => {
    const seen = new Set<string>();
    for (const branch of branches) {
      const propSchema = branch.properties?.[prop];
      if (!propSchema) return false;
      const vals = choices(propSchema);
      if (vals.length === 0) return false;
      for (const val of vals) {
        const key = String(val);
        if (seen.has(key)) return false;
        seen.add(key);
      }
    }
    return true;
  });
  if (!candidates.length) return undefined;
  if (candidates.includes("kind")) return "kind";
  if (candidates.includes("type")) return "type";
  return candidates[0];
}

function scoreVariant(value: Value, variant: FieldSchema): number {
  if (value === null) return variant.type === "null" ? 10 : -1;
  if (Array.isArray(value)) return variant.type === "array" ? 5 : -1;
  if (typeof value === "object") {
    if (variant.type !== "object" && !variant.properties) return -1;
    const props = variant.properties ?? {};
    const required = variant.required ?? [];
    let score = 0;
    for (const key of Object.keys(value)) {
      if (key in props) score += 2;
      else score -= 1;
    }
    for (const req of required) {
      if (req in value) score += 3;
      else score -= 3;
    }
    return score;
  }
  const expected = variant.type;
  if (expected === typeof value) return 5;
  if (expected === "integer" && typeof value === "number" && Number.isInteger(value)) {
    return 6;
  }
  return -1;
}

/** Resolves `oneOf` / `anyOf` unions into variants with an optional discriminator. */
export function resolveUnion(schema: FieldSchema): UnionInfo | undefined {
  const branches = schema.oneOf ?? schema.anyOf;
  if (!branches || !branches.length) return undefined;
  if (!schema.oneOf && choices(schema).length > 0) return undefined;

  const discriminator =
    schema.discriminator?.propertyName ?? detectDiscriminator(branches);

  if (discriminator) {
    const variants: UnionVariant[] = [];
    for (const branch of branches) {
      const discSchema = branch.properties?.[discriminator];
      const vals = discSchema ? choices(discSchema) : [];
      if (vals.length > 0) {
        for (const val of vals) {
          variants.push({
            label: branch.title ?? String(val),
            value: String(val),
            rawValue: val,
            schema: branch,
          });
        }
      } else {
        const idx = variants.length;
        variants.push({
          label: branch.title ?? `Variant ${idx + 1}`,
          value: String(idx),
          schema: branch,
        });
      }
    }
    return {
      discriminator,
      variants,
      matchVariant(value: Value): number {
        if (value && typeof value === "object" && !Array.isArray(value)) {
          const discValue = String(
            (value as DraftObject)[discriminator] ?? "",
          );
          const idx = variants.findIndex((v) => v.value === discValue);
          if (idx >= 0) return idx;
        }
        return 0;
      },
    };
  }

  const variants: UnionVariant[] = branches.map((branch, index) => ({
    label: branch.title ?? `Variant ${index + 1}`,
    value: String(index),
    schema: branch,
  }));
  return {
    variants,
    matchVariant(value: Value): number {
      let bestIndex = 0;
      let bestScore = -Infinity;
      for (let i = 0; i < variants.length; i++) {
        const score = scoreVariant(value, variants[i].schema);
        if (score > bestScore) {
          bestScore = score;
          bestIndex = i;
        }
      }
      return bestIndex;
    },
  };
}

/** Produces a valid initial value for a FieldSchema. */
export function initialValue(schema: FieldSchema): Value {
  if (schema.default !== undefined) return structuredClone(schema.default);
  if (schema.type === "null" || schema.const === null) return null;

  const { inner } = unwrapNullable(schema);
  const union = resolveUnion(inner);
  if (union) {
    const first = union.variants[0];
    const base = initialValue(first.schema);
    if (
      union.discriminator &&
      base &&
      typeof base === "object" &&
      !Array.isArray(base)
    ) {
      return { ...base, [union.discriminator]: first.rawValue ?? first.value };
    }
    return base;
  }

  const [choice] = choices(inner);
  if (choice !== undefined) return choice;

  const type = Array.isArray(inner.type) ? inner.type[0] : inner.type;
  if (type === "null") return null;
  if (type === "object" || inner.properties) {
    const obj: DraftObject = {};
    for (const key of inner.required ?? []) {
      const prop = inner.properties?.[key];
      if (prop) obj[key] = initialValue(prop);
    }
    return obj;
  }
  if (type === "array") return [];
  if (type === "boolean") return false;
  if (type === "number" || type === "integer") {
    return inner.minimum ?? (inner.exclusiveMinimum ?? -1) + 1;
  }
  return "";
}
