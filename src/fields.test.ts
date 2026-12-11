import { describe, expect, it } from "vitest";

import {
  addDictionaryEntry,
  fieldLabel,
  isDynamicObjectSchema,
  optionalPropertyKeys,
  removeDictionaryEntry,
  renameDictionaryEntry,
  switchUnionVariant,
} from "./fields.ts";
import { resolveUnion, type DraftObject, type FieldSchema } from "./schema.ts";

describe("fieldLabel", () => {
  it("formats camelCase, kebab-case, snake_case, and Id/Ids generically without game-specific overrides", () => {
    expect(fieldLabel("baseDamage")).toBe("Base Damage");
    expect(fieldLabel("blood-vial")).toBe("Blood Vial");
    expect(fieldLabel("max_hp_bonus")).toBe("Max Hp Bonus");
    expect(fieldLabel("starterSymbolIds")).toBe("Starter Symbol IDs");
    expect(fieldLabel("devilsDiceWeight")).toBe("Devils Dice Weight");
  });

  it("applies record and function label overrides", () => {
    expect(fieldLabel("maxHp", { maxHp: "Max HP" })).toBe("Max HP");
    expect(
      fieldLabel("devilsDice", (_name, label) =>
        label.replace(/\bDevils (Dice|Bargain)\b/g, "Devil's $1"),
      ),
    ).toBe("Devil's Dice");
  });
});

describe("dictionary helpers", () => {
  it("detects dynamic object schemas via additionalProperties", () => {
    expect(
      isDynamicObjectSchema({
        type: "object",
        additionalProperties: { type: "number" },
      }),
    ).toEqual({ type: "number" });
    expect(
      isDynamicObjectSchema({
        type: "object",
        additionalProperties: true,
      }),
    ).toEqual({});
    expect(
      isDynamicObjectSchema({
        type: "object",
        propertyNames: { enum: ["a", "b"] },
        additionalProperties: { type: "number" },
      }),
    ).toBeUndefined();
    expect(
      isDynamicObjectSchema({
        type: "object",
        additionalProperties: false,
      }),
    ).toBeUndefined();
  });

  it("adds, renames (preserving order), and removes dictionary entries with validation", () => {
    const target: DraftObject = { first: 1, second: 2 };
    const entrySchema: FieldSchema = { type: "integer", minimum: 5 };

    expect(addDictionaryEntry(target, "  third ", entrySchema)).toEqual({
      ok: true,
      key: "third",
    });
    expect(target.third).toBe(5);
    expect(addDictionaryEntry(target, "third", entrySchema).ok).toBe(false);
    expect(addDictionaryEntry(target, " ", entrySchema).ok).toBe(false);
    expect(addDictionaryEntry(target, "$schema", entrySchema).ok).toBe(false);

    expect(renameDictionaryEntry(target, "first", "alpha")).toEqual({
      ok: true,
      key: "alpha",
    });
    expect(Object.keys(target)).toEqual(["alpha", "second", "third"]);
    expect(target.alpha).toBe(1);
    expect(renameDictionaryEntry(target, "alpha", "second").ok).toBe(false);
    expect(renameDictionaryEntry(target, "alpha", "alpha").ok).toBe(false);
    expect(renameDictionaryEntry(target, "alpha", "$schema").ok).toBe(false);

    removeDictionaryEntry(target, "second");
    expect(Object.keys(target)).toEqual(["alpha", "third"]);
  });
});

describe("optionalPropertyKeys", () => {
  it("splits optional properties (excluding $schema) into present and absent", () => {
    const schema: FieldSchema = {
      type: "object",
      properties: {
        $schema: { type: "string" },
        id: { type: "string" },
        crit: { type: "number" },
        note: { type: "string" },
      },
      required: ["id"],
    };
    const value: DraftObject = { id: "a", crit: 0.2 };

    expect(optionalPropertyKeys(schema, value)).toEqual({
      present: new Set(["crit"]),
      absent: ["note"],
    });
  });

  it("treats all properties as optional when required is omitted", () => {
    const schema: FieldSchema = {
      type: "object",
      properties: {
        a: { type: "number" },
        b: { type: "string" },
      },
    };
    expect(optionalPropertyKeys(schema, { a: 1 })).toEqual({
      present: new Set(["a"]),
      absent: ["b"],
    });
  });
});

describe("switchUnionVariant", () => {
  it("switches discriminator variants while preserving shared properties", () => {
    const union = resolveUnion({
      discriminator: { propertyName: "type" },
      oneOf: [
        {
          type: "object",
          properties: {
            type: { const: "attack" },
            power: { type: "number" },
            cost: { type: "integer" },
          },
          required: ["type", "power", "cost"],
        },
        {
          type: "object",
          properties: {
            type: { const: "heal" },
            power: { type: "number" },
            target: { type: "string" },
          },
          required: ["type", "power", "target"],
        },
      ],
    })!;

    const next = switchUnionVariant(
      { type: "attack", power: 12, cost: 3 },
      union,
      1,
    );

    expect(next).toEqual({ type: "heal", power: 12, target: "" });
  });

  it("preserves non-string discriminator types when switching variants", () => {
    const union = resolveUnion({
      discriminator: { propertyName: "tier" },
      oneOf: [
        {
          type: "object",
          properties: { tier: { const: 1 }, name: { type: "string" } },
          required: ["tier", "name"],
        },
        {
          type: "object",
          properties: { tier: { const: 2 }, bonus: { type: "number" } },
          required: ["tier", "bonus"],
        },
      ],
    })!;

    expect(switchUnionVariant({ tier: 1, name: "a" }, union, 1)).toEqual({
      tier: 2,
      bonus: 0,
    });
  });
});
