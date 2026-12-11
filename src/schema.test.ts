import { describe, expect, it } from "vitest";

import {
  choices,
  inferSchema,
  initialValue,
  resolveSchema,
  resolveUnion,
  unwrapNullable,
  type FieldSchema,
} from "./schema.ts";

describe("resolveSchema", () => {
  it("dereferences internal $defs/$ref and merges sibling keywords without mutating input", () => {
    const input: FieldSchema = {
      $defs: {
        Stat: {
          type: "number",
          minimum: 0,
          description: "Base stat",
        },
        Enemy: {
          type: "object",
          properties: {
            hp: { $ref: "#/$defs/Stat", title: "Health" },
          },
          required: ["hp"],
        },
      },
      type: "object",
      properties: {
        boss: { $ref: "#/$defs/Enemy", description: "Boss enemy" },
      },
    };
    const snapshot = structuredClone(input);

    const resolved = resolveSchema(input);

    expect(input).toEqual(snapshot);
    expect(resolved.properties?.boss).toEqual({
      type: "object",
      description: "Boss enemy",
      required: ["hp"],
      properties: {
        hp: {
          type: "number",
          minimum: 0,
          description: "Base stat",
          title: "Health",
        },
      },
    });
  });

  it("handles RFC 6901 escaped JSON pointers (~1 and ~0) and definitions", () => {
    const input: FieldSchema = {
      definitions: {
        "a/b~c": { type: "integer", minimum: 1 },
      },
      type: "object",
      properties: {
        val: { $ref: "#/definitions/a~1b~0c" },
      },
    };

    const resolved = resolveSchema(input);

    expect(resolved.properties?.val).toEqual({ type: "integer", minimum: 1 });
  });

  it("breaks circular $ref chains safely without infinite recursion", () => {
    const input: FieldSchema = {
      $defs: {
        Node: {
          type: "object",
          properties: {
            name: { type: "string" },
            next: { $ref: "#/$defs/Node" },
          },
        },
      },
      $ref: "#/$defs/Node",
    };

    const resolved = resolveSchema(input);

    expect(resolved.type).toBe("object");
    expect(resolved.properties?.name).toEqual({ type: "string" });
    expect(resolved.properties?.next).toBeDefined();
  });
});

describe("inferSchema", () => {
  it("infers scalar types, null, and objects excluding $schema", () => {
    expect(
      inferSchema({
        $schema: "./schema.json",
        count: 3,
        rate: 0.5,
        enabled: true,
        name: "sword",
        note: null,
      }),
    ).toEqual({
      type: "object",
      properties: {
        count: { type: "integer" },
        rate: { type: "number" },
        enabled: { type: "boolean" },
        name: { type: "string" },
        note: { type: "null" },
      },
      required: ["count", "rate", "enabled", "name", "note"],
    });
  });

  it("merges array element schemas: widens integer+number, T+null, and computes required vs optional object keys", () => {
    expect(
      inferSchema({
        empty: [],
        nums: [1, 2.5],
        nullableTags: ["a", null],
        items: [
          { id: "a", dmg: 5 },
          { id: "b", dmg: 6.5, bonus: null },
        ],
      }),
    ).toEqual({
      type: "object",
      properties: {
        empty: { type: "array", items: {} },
        nums: { type: "array", items: { type: "number" } },
        nullableTags: { type: "array", items: { type: ["string", "null"] } },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              dmg: { type: "number" },
              bonus: { type: "null" },
            },
            required: ["id", "dmg"],
          },
        },
      },
      required: ["empty", "nums", "nullableTags", "items"],
    });
  });
});

describe("unwrapNullable", () => {
  it("handles type arrays, nullable: true, and anyOf/oneOf with null while preserving outer metadata", () => {
    expect(
      unwrapNullable({
        type: ["number", "null"],
        title: "Crit",
        minimum: 0,
      }),
    ).toEqual({
      nullable: true,
      inner: { type: "number", title: "Crit", minimum: 0 },
    });

    expect(
      unwrapNullable({
        type: "string",
        nullable: true,
        description: "Optional tag",
      }),
    ).toEqual({
      nullable: true,
      inner: { type: "string", description: "Optional tag" },
    });

    expect(
      unwrapNullable({
        title: "Target",
        anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }],
      }),
    ).toEqual({
      nullable: true,
      inner: { type: "integer", minimum: 1, title: "Target" },
    });

    expect(unwrapNullable({ type: "boolean" })).toEqual({
      nullable: false,
      inner: { type: "boolean" },
    });
  });
});

describe("choices", () => {
  it("extracts non-null scalar choices and ignores object-variant anyOf", () => {
    expect(choices({ const: "attack" })).toEqual(["attack"]);
    expect(choices({ enum: ["a", null, "b"] })).toEqual(["a", "b"]);
    expect(choices({ anyOf: [{ const: "low" }, { const: "high" }] })).toEqual([
      "low",
      "high",
    ]);
    expect(
      choices({
        anyOf: [
          { type: "object", properties: { kind: { const: "a" } } },
          { type: "object", properties: { kind: { const: "b" } } },
        ],
      }),
    ).toEqual([]);
  });
});

describe("resolveUnion", () => {
  it("uses explicit discriminator.propertyName when provided", () => {
    const union = resolveUnion({
      discriminator: { propertyName: "effectType" },
      oneOf: [
        {
          type: "object",
          properties: {
            effectType: { const: "heal" },
            amount: { type: "number" },
          },
          required: ["effectType", "amount"],
        },
        {
          type: "object",
          properties: {
            effectType: { const: "shield" },
            value: { type: "number" },
          },
          required: ["effectType", "value"],
        },
      ],
    });

    expect(union?.discriminator).toBe("effectType");
    expect(union?.variants.map((v) => v.value)).toEqual(["heal", "shield"]);
    expect(union?.matchVariant({ effectType: "shield", value: 5 })).toBe(1);
  });

  it("auto-detects disjoint discriminator preferring kind, then type, else first match", () => {
    const byType = resolveUnion({
      anyOf: [
        {
          type: "object",
          properties: { type: { const: "melee" }, dmg: { type: "number" } },
        },
        {
          type: "object",
          properties: { type: { const: "ranged" }, range: { type: "number" } },
        },
      ],
    });
    expect(byType?.discriminator).toBe("type");
    expect(byType?.matchVariant({ type: "ranged", range: 3 })).toBe(1);

    const byCustom = resolveUnion({
      oneOf: [
        {
          type: "object",
          properties: { mode: { const: "flat" }, amount: { type: "number" } },
        },
        {
          type: "object",
          properties: { mode: { const: "percent" }, ratio: { type: "number" } },
        },
      ],
    });
    expect(byCustom?.discriminator).toBe("mode");
  });

  it("falls back to non-discriminated variants and matches best-fit object", () => {
    const union = resolveUnion({
      oneOf: [
        {
          title: "Scalar",
          type: "object",
          properties: { amount: { type: "number" } },
          required: ["amount"],
        },
        {
          type: "object",
          properties: { min: { type: "number" }, max: { type: "number" } },
          required: ["min", "max"],
        },
      ],
    });
    expect(union?.discriminator).toBeUndefined();
    expect(union?.variants.map((v) => v.label)).toEqual([
      "Scalar",
      "Variant 2",
    ]);
    expect(union?.matchVariant({ min: 1, max: 3 })).toBe(1);
  });

  it("returns undefined for pure scalar anyOf", () => {
    expect(
      resolveUnion({ anyOf: [{ const: "a" }, { const: "b" }] }),
    ).toBeUndefined();
  });
});

describe("initialValue", () => {
  it("respects default, null, nullable, unions, numbers, booleans, arrays, and required object fields", () => {
    expect(initialValue({ type: "number", default: 42 })).toBe(42);
    expect(initialValue({ type: "null" })).toBeNull();
    expect(initialValue({ type: ["string", "null"] })).toBe("");
    expect(
      initialValue({
        oneOf: [
          {
            type: "object",
            properties: {
              type: { const: "burn" },
              stacks: { type: "integer", minimum: 1 },
            },
            required: ["type", "stacks"],
          },
        ],
      }),
    ).toEqual({ type: "burn", stacks: 1 });
    expect(initialValue({ type: "number", exclusiveMinimum: 0 })).toBe(1);
    expect(initialValue({ type: "boolean" })).toBe(false);
    expect(initialValue({ type: "array", items: { type: "string" } })).toEqual(
      [],
    );
  });
});
