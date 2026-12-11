import { describe, expect, it } from "vitest";

import {
  BalanceSaveError,
  createAjvValidator,
  createDomainAjvValidator,
} from "./validate.ts";

describe("createAjvValidator", () => {
  it("validates Draft-07 scalar, number, enum, required, and additionalProperties", () => {
    const validate = createAjvValidator({
      type: "object",
      required: ["name", "count"],
      additionalProperties: false,
      properties: {
        name: { type: "string", minLength: 2 },
        count: { type: "integer", minimum: 1 },
        mode: { type: "string", enum: ["fast", "slow"] },
      } as Record<string, unknown>,
    });

    expect(validate({ name: "ok", count: 2, mode: "fast" })).toEqual({
      success: true,
      data: { name: "ok", count: 2, mode: "fast" },
    });

    const invalid = validate({
      name: "a",
      mode: "turbo",
      extra: 123,
    });
    expect(invalid.success).toBe(false);
    if (invalid.success) return;

    expect(invalid.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ["name"] }),
        expect.objectContaining({ path: ["count"] }),
        expect.objectContaining({ path: ["mode"] }),
        expect.objectContaining({ path: ["extra"] }),
      ]),
    );
  });

  it("supports Draft 2020-12 $defs, $ref, and prefixItems", () => {
    const schema = {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      $defs: {
        stat: { type: "number", minimum: 0 },
      },
      properties: {
        hp: { $ref: "#/$defs/stat" },
        pair: {
          type: "array",
          prefixItems: [{ type: "string" }, { type: "integer", minimum: 1 }],
        },
      },
    };

    const validate = createAjvValidator(schema as never);
    expect(validate({ hp: 10, pair: ["hero", 3] }).success).toBe(true);

    const invalid = validate({ hp: -5, pair: ["hero", 0] });
    expect(invalid.success).toBe(false);
    if (invalid.success) return;

    expect(invalid.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ["hp"] }),
        expect.objectContaining({ path: ["pair", 1] }),
      ]),
    );
  });

  it("distinguishes array index numbers from numeric object keys and unescapes JSON pointers", () => {
    const validate = createAjvValidator({
      type: "object",
      properties: {
        items: {
          type: "array",
          items: { type: "integer", minimum: 1 },
        },
        byId: {
          type: "object",
          additionalProperties: { type: "integer", minimum: 1 },
        },
        "a/b~c": { type: "string", minLength: 2 },
      } as Record<string, unknown>,
    });

    const invalid = validate({
      items: [1, -2],
      byId: { "0": -5 },
      "a/b~c": "x",
    });
    expect(invalid.success).toBe(false);
    if (invalid.success) return;

    expect(invalid.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ["items", 1] }),
        expect.objectContaining({ path: ["byId", "0"] }),
        expect.objectContaining({ path: ["a/b~c"] }),
      ]),
    );
    const byIdIssue = invalid.issues.find((i) => i.path[0] === "byId");
    expect(typeof byIdIssue?.path[1]).toBe("string");
  });

  it("filters redundant anyOf/oneOf wrapper errors when deeper leaf errors exist", () => {
    const validate = createAjvValidator({
      type: "object",
      properties: {
        intent: {
          oneOf: [
            {
              type: "object",
              required: ["kind", "damage"],
              properties: {
                kind: { const: "attack" },
                damage: { type: "integer", minimum: 1 },
              },
            },
            {
              type: "object",
              required: ["kind", "heal"],
              properties: {
                kind: { const: "heal" },
                heal: { type: "integer", minimum: 1 },
              },
            },
          ],
        },
      },
    });

    const invalid = validate({ intent: { kind: "attack", damage: 0 } });
    expect(invalid.success).toBe(false);
    if (invalid.success) return;

    expect(
      invalid.issues.some((i) => i.path.join(".") === "intent.damage"),
    ).toBe(true);
    expect(invalid.issues.some((i) => i.path.join(".") === "intent")).toBe(
      false,
    );
  });
});

describe("createDomainAjvValidator", () => {
  it("validates each domain independently and prefixes issue paths", () => {
    const validate = createDomainAjvValidator({
      run: {
        type: "object",
        required: ["reelCount"],
        properties: {
          reelCount: { type: "integer", minimum: 1 },
        },
      },
      shop: {
        type: "object",
        properties: {
          rerollCost: { type: "integer", minimum: 0 },
        },
      },
    });

    expect(
      validate({ run: { reelCount: 3 }, shop: { rerollCost: 5 } }).success,
    ).toBe(true);

    const invalid = validate({
      run: { reelCount: 0 },
      shop: { rerollCost: -1 },
    });
    expect(invalid.success).toBe(false);
    if (invalid.success) return;

    expect(invalid.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ["run", "reelCount"] }),
        expect.objectContaining({ path: ["shop", "rerollCost"] }),
      ]),
    );
  });

  it("validates array-rooted domains without coercing to object", () => {
    const validate = createDomainAjvValidator({
      waves: {
        type: "array",
        items: {
          type: "object",
          required: ["count"],
          properties: {
            count: { type: "integer", minimum: 1 },
          },
        },
      },
    });

    expect(validate({ waves: [{ count: 2 }] } as never).success).toBe(true);
    const invalid = validate({ waves: [{ count: 0 }] } as never);
    expect(invalid.success).toBe(false);
    if (invalid.success) return;
    expect(invalid.issues).toEqual([
      expect.objectContaining({ path: ["waves", 0, "count"] }),
    ]);
  });
});

describe("BalanceSaveError", () => {
  it("stores issues on the error instance", () => {
    const issues = [{ path: ["run", "reelCount"], message: "must be >= 1" }];
    const error = new BalanceSaveError("Save failed", issues);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("Save failed");
    expect(error.issues).toEqual(issues);
  });
});
