import { describe, expect, it } from "vitest";

import { diffBalance } from "./diff.ts";
import type { DraftObject, FieldSchema } from "./fields.ts";
import { buildBalanceSheet, mergeBalanceSheet } from "./sheet.ts";
import type { Cell, SheetTab } from "./sheet.ts";

const gameSchema: FieldSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $defs: {
    effectItem: {
      oneOf: [
        {
          type: "object",
          properties: {
            kind: { const: "attack" },
            damage: { type: "number", minimum: 1 },
          },
          required: ["kind", "damage"],
          additionalProperties: false,
        },
        {
          type: "object",
          properties: {
            kind: { const: "shield" },
            amount: { type: "integer", minimum: 1 },
            status: {
              type: "object",
              properties: {
                stacks: { type: "integer" },
                turns: {
                  type: ["integer", "null"],
                  description: "Defaults to global turn duration.",
                },
              },
            },
          },
          required: ["kind", "amount"],
          additionalProperties: false,
        },
      ],
    },
  },
  type: "object",
  properties: {
    weapons: {
      type: "object",
      properties: {
        $schema: { type: "string" },
        rosterOrder: {
          type: "array",
          items: { type: "string" },
        },
        items: {
          type: "object",
          additionalProperties: {
            type: "object",
            properties: {
              damage: {
                type: "number",
                minimum: 1,
                description: "Base hit damage.",
              },
              critBonus: {
                type: ["number", "null"],
                description: "Optional crit multiplier.",
              },
              effects: {
                type: "array",
                title: "Weapon effects",
                items: { $ref: "#/$defs/effectItem" },
              },
            },
            required: ["damage"],
          },
        },
      },
    },
    relics: {
      type: "object",
      properties: {
        items: {
          type: "object",
          title: "Relic Catalog",
          "x-sheet": "Relics",
          propertyNames: { enum: ["ember", "frost"] },
          properties: {
            ember: {
              type: "object",
              properties: {
                params: {
                  type: "object",
                  properties: {
                    burn: { type: "number" },
                  },
                },
              },
            },
            frost: {
              type: "object",
              properties: {
                params: {
                  type: "object",
                  properties: {
                    chill: { type: "number" },
                  },
                },
              },
            },
          },
        },
      },
    },
    waves: {
      type: "array",
      items: {
        oneOf: [
          {
            type: "object",
            properties: {
              type: { const: "swarm" },
              count: { type: "integer" },
              hpScale: { type: "number" },
            },
            required: ["type", "count", "hpScale"],
          },
          {
            type: "object",
            properties: {
              type: { const: "boss" },
              hpScale: { type: "number" },
              armor: { type: "integer" },
            },
            required: ["type", "hpScale", "armor"],
          },
        ],
      },
    },
    rules: {
      type: "object",
      properties: {
        $schema: { type: "string" },
        difficulty: { type: "string", enum: ["normal", "hard"] },
        version: { type: "number", const: 2 },
        maxWaves: { type: "integer", minimum: 1 },
        shop: {
          type: "object",
          "x-sheet": false,
          properties: {
            healCost: {
              type: "integer",
              minimum: 0,
              description: "Gold the shop heal costs.",
            },
            healRatio: {
              type: "number",
              description: "Fraction of max HP restored.",
            },
          },
        },
        stages: {
          type: "array",
          prefixItems: [
            {
              type: "object",
              properties: { index: { const: 0 }, enemyHp: { type: "number" } },
            },
          ],
        },
        ignoredLogs: {
          type: "array",
          "x-sheet": false,
          items: {
            type: "object",
            properties: { code: { type: "integer" } },
          },
        },
        systems: {
          type: "object",
          properties: {
            timing: {
              type: "object",
              properties: { sweepMs: { type: "integer" } },
            },
            burn: {
              type: "object",
              properties: { decay: { type: "integer" } },
            },
          },
        },
      },
    },
  },
};

const baseConfig: DraftObject = {
  weapons: {
    $schema: "./schema.json",
    rosterOrder: ["dagger", "axe"],
    items: {
      dagger: {
        damage: 3,
        critBonus: null,
        effects: [{ kind: "attack", damage: 2 }],
      },
      axe: {
        damage: 6,
        critBonus: 1.5,
        effects: [
          { kind: "attack", damage: 5 },
          { kind: "shield", amount: 4, status: { stacks: 2, turns: 3 } },
        ],
      },
    },
  },
  relics: {
    items: {
      ember: { params: { burn: 2 } },
      frost: { params: { chill: 3 } },
    },
  },
  waves: [
    { type: "swarm", count: 5, hpScale: 1 },
    { type: "boss", hpScale: 2.5, armor: 10 },
  ],
  rules: {
    $schema: "./schema.json",
    difficulty: "normal",
    version: 2,
    maxWaves: 10,
    shop: { healCost: 8, healRatio: 0.25 },
    stages: [{ index: 0, enemyHp: 20 }],
    ignoredLogs: [{ code: 1 }],
    systems: { timing: { sweepMs: 1200 }, burn: { decay: 1 } },
  },
};

const options = { schema: gameSchema };

const tab = (title: string, config = baseConfig, opts = options) =>
  buildBalanceSheet(config, opts).find((sheet) => sheet.title === title)!;

const exportSheet = (config = baseConfig, opts = options): SheetTab[] =>
  buildBalanceSheet(config, opts).map(({ title, rows }) => ({
    title,
    rows: rows.map((row) => [...row]),
  }));

function setCell(
  sheet: SheetTab[],
  title: string,
  key: Cell[],
  column: string,
  value: Cell,
) {
  const { rows } = sheet.find((candidate) => candidate.title === title)!;
  const row = rows.find((cells) => key.every((cell, i) => cells[i] === cell))!;
  row[rows[0].indexOf(column)] = value;
}

describe("buildBalanceSheet", () => {
  it("infers entity maps, array tabs, x-sheet overrides, and Settings from generic schemas", () => {
    expect(
      buildBalanceSheet(baseConfig, options).map((sheet) => sheet.title),
    ).toEqual([
      "Items",
      "Weapon effects",
      "Relics",
      "Waves",
      "Settings",
    ]);
  });

  it("gives entities one row each with null for absent/nullable fields and header notes", () => {
    const items = tab("Items");
    expect(items.rows[0]).toEqual(["ID", "damage", "critBonus"]);
    expect(items.rows[1]).toEqual(["dagger", 3, null]);
    expect(items.rows[2]).toEqual(["axe", 6, 1.5]);
    expect(items.notes).toEqual([
      undefined,
      "Base hit damage.",
      "Optional crit multiplier.",
    ]);
    expect(items.frozenColumns).toBe(1);
  });

  it("builds nested and top-level array tabs with auto-detected discriminators", () => {
    const effects = tab("Weapon effects");
    expect(effects.frozenColumns).toBe(3);
    expect(effects.rows[0]).toEqual([
      "ID",
      "#",
      "Kind",
      "damage",
      "amount",
      "status.stacks",
      "status.turns",
    ]);
    expect(effects.rows).toContainEqual([
      "axe",
      2,
      "shield",
      null,
      4,
      2,
      3,
    ]);
    expect(effects.notes[6]).toBe("Defaults to global turn duration.");

    const waves = tab("Waves");
    expect(waves.frozenColumns).toBe(2);
    expect(waves.rows).toEqual([
      ["#", "Type", "count", "hpScale", "armor"],
      [1, "swarm", 5, 1, null],
      [2, "boss", null, 2.5, 10],
    ]);
  });

  it("puts remaining numeric scalars in Settings and respects x-sheet: false and non-entity objects", () => {
    const settings = tab("Settings");
    expect(settings.rows[0]).toEqual([
      "Domain",
      "Parameter",
      "Description",
      "Value",
    ]);
    expect(settings.rows).toContainEqual([
      "rules",
      "shop.healCost",
      "Gold the shop heal costs.",
      8,
    ]);
    expect(settings.rows).toContainEqual([
      "rules",
      "systems.timing.sweepMs",
      "",
      1200,
    ]);
    expect(settings.rows).toContainEqual([
      "rules",
      "systems.burn.decay",
      "",
      1,
    ]);
    const parameters = settings.rows.map((row) => row[1]);
    expect(parameters).not.toContain("$schema");
    expect(parameters).not.toContain("difficulty");
    expect(parameters).not.toContain("version");
    expect(parameters).not.toContain("stages");
  });

  it("infers tabs from raw JSON data when no schema is provided", () => {
    const plainConfig: DraftObject = {
      heroes: {
        knight: { hp: 30, speed: 4 },
        rogue: { hp: 20, speed: 7 },
      },
      drops: [
        { gold: 5, weight: 10 },
        { gold: 15, weight: 2 },
      ],
      global: { taxRate: 0.1 },
    };
    const sheets = buildBalanceSheet(plainConfig);
    expect(sheets.map((s) => s.title)).toEqual([
      "Heroes",
      "Drops",
      "Settings",
    ]);
    expect(sheets[0].rows).toEqual([
      ["ID", "hp", "speed"],
      ["knight", 30, 4],
      ["rogue", 20, 7],
    ]);
    expect(sheets[1].rows).toEqual([
      ["#", "gold", "weight"],
      [1, 5, 10],
      [2, 15, 2],
    ]);
    expect(sheets[2].rows).toContainEqual(["global", "taxRate", "", 0.1]);
  });

  it("keeps titled scalar-group objects in Settings, respects x-sheet: false on scalars, and deduplicates tab titles", () => {
    const schema: FieldSchema = {
      type: "object",
      properties: {
        first: {
          type: "object",
          title: "Items",
          additionalProperties: {
            type: "object",
            properties: {
              power: { type: "number" },
              effects: {
                type: "array",
                items: { type: "object", properties: { val: { type: "number" } } },
              },
            },
          },
        },
        second: {
          type: "object",
          title: "Items",
          additionalProperties: {
            type: "object",
            properties: {
              power: { type: "number" },
              effects: {
                type: "array",
                items: { type: "object", properties: { val: { type: "number" } } },
              },
            },
          },
        },
        shop: {
          type: "object",
          title: "Shop Config",
          properties: {
            healCost: { type: "integer" },
            internalSeed: { type: "integer", "x-sheet": false },
          },
        },
      },
    };
    const cfg: DraftObject = {
      first: { a: { power: 1, effects: [{ val: 2 }] } },
      second: { b: { power: 3, effects: [{ val: 4 }] } },
      shop: { healCost: 10, internalSeed: 999 },
    };
    const sheets = buildBalanceSheet(cfg, { schema });
    expect(sheets.map((s) => s.title)).toEqual([
      "Items",
      "Effects",
      "Items (2)",
      "Effects (2)",
      "Settings",
    ]);
    const settings = sheets.find((s) => s.title === "Settings")!;
    expect(settings.rows).toEqual([
      ["Domain", "Parameter", "Description", "Value"],
      ["shop", "healCost", "", 10],
    ]);
  });
});

const healCost = ["rules", "shop.healCost"];

describe("mergeBalanceSheet", () => {
  it("merges an unedited sheet into no changes", () => {
    const result = mergeBalanceSheet(
      baseConfig,
      exportSheet(),
      baseConfig,
      options,
    );
    expect(result.problems).toBeUndefined();
    expect(diffBalance(baseConfig, result.config)).toEqual([]);
  });

  it("applies sheet-only edits from sorted rows and keeps local-only edits", () => {
    const sheet = exportSheet();
    setCell(sheet, "Settings", healCost, "Value", 12);
    setCell(sheet, "Items", ["dagger"], "damage", 9);
    setCell(sheet, "Weapon effects", ["axe", 2], "amount", 7);
    setCell(sheet, "Relics", ["ember"], "params.burn", 5);
    setCell(sheet, "Waves", [1], "count", 8);
    sheet[0].rows = [sheet[0].rows[0], ...sheet[0].rows.slice(1).reverse()];

    const disk = structuredClone(baseConfig);
    ((disk.rules as DraftObject).maxWaves as number) = 99;

    const result = mergeBalanceSheet(baseConfig, sheet, disk, options);

    expect(result.problems).toBeUndefined();
    expect(diffBalance(disk, result.config)).toEqual([
      { path: ["weapons", "items", "dagger", "damage"], before: 3, after: 9 },
      {
        path: ["weapons", "items", "axe", "effects", 1, "amount"],
        before: 4,
        after: 7,
      },
      {
        path: ["relics", "items", "ember", "params", "burn"],
        before: 2,
        after: 5,
      },
      { path: ["waves", 0, "count"], before: 5, after: 8 },
      { path: ["rules", "shop", "healCost"], before: 8, after: 12 },
    ]);
    expect((result.config!.rules as DraftObject).maxWaves).toBe(99);
  });

  it("treats identical sheet and local edits as a no-op", () => {
    const sheet = exportSheet();
    setCell(sheet, "Settings", healCost, "Value", 10);
    const disk = structuredClone(baseConfig);
    ((disk.rules as DraftObject).shop as DraftObject).healCost = 10;
    const result = mergeBalanceSheet(baseConfig, sheet, disk, options);
    expect(diffBalance(disk, result.config)).toEqual([]);
  });

  it("reports differing sheet and local edits as a conflict showing both", () => {
    const sheet = exportSheet();
    setCell(sheet, "Settings", healCost, "Value", 10);
    const disk = structuredClone(baseConfig);
    ((disk.rules as DraftObject).shop as DraftObject).healCost = 12;
    expect(mergeBalanceSheet(baseConfig, sheet, disk, options)).toEqual({
      problems: [
        {
          tab: "Settings",
          row: "rules shop.healCost",
          message: "Value: sheet 10 conflicts with local 12 (exported 8).",
        },
      ],
    });
  });

  it("applies the same sheet again as no changes", () => {
    const sheet = exportSheet();
    setCell(sheet, "Settings", healCost, "Value", 10);
    const first = mergeBalanceSheet(baseConfig, sheet, baseConfig, options);
    const second = mergeBalanceSheet(
      baseConfig,
      sheet,
      first.config!,
      options,
    );
    expect(diffBalance(first.config, second.config)).toEqual([]);
  });

  it.each([
    ["blank", "", "Value: blank cell."],
    ["missing", undefined, "Value: blank cell."],
    ["formula", "=4*2", "Value: formulas are not supported, enter a number."],
    ["non-numeric", "ten", 'Value: "ten" is not a number.'],
  ])("reports a %s cell and merges nothing", (_, value, message) => {
    const sheet = exportSheet();
    setCell(sheet, "Settings", healCost, "Value", value);
    setCell(sheet, "Items", ["dagger"], "damage", 20);
    expect(mergeBalanceSheet(baseConfig, sheet, baseConfig, options)).toEqual({
      problems: [{ tab: "Settings", row: "rules shop.healCost", message }],
    });
  });

  it("reports missing tabs, columns, rows and duplicate or unknown rows", () => {
    const sheet = exportSheet().filter((candidate) => candidate.title !== "Relics");
    const items = sheet.find((candidate) => candidate.title === "Items")!;
    items.rows = items.rows.filter((row) => row[0] !== "dagger");
    items.rows.push([...items.rows[1]], ["spear", 4, 1]);
    const waves = sheet.find((candidate) => candidate.title === "Waves")!;
    waves.rows = waves.rows.map((row) => row.filter((_, i) => i !== 2));
    sheet.push({ title: "Notes", rows: [["anything"]] });

    expect(
      mergeBalanceSheet(baseConfig, sheet, baseConfig, options).problems,
    ).toEqual([
      {
        tab: "Items",
        row: "axe",
        message: "Duplicate rows 2 and 3.",
      },
      { tab: "Items", row: "spear", message: "Unknown row 4." },
      { tab: "Items", row: "dagger", message: "Missing row." },
      { tab: "Relics", message: "Missing tab." },
      { tab: "Waves", message: "Missing column count." },
    ]);
  });

  it("matches the # column when Sheets returns it as text", () => {
    const sheet = exportSheet();
    const effects = sheet.find(
      (candidate) => candidate.title === "Weapon effects",
    )!;
    for (const row of effects.rows.slice(1)) row[1] = String(row[1]);
    setCell(sheet, "Weapon effects", ["axe", "2"], "amount", 9);
    const { config } = mergeBalanceSheet(
      baseConfig,
      sheet,
      baseConfig,
      options,
    );
    const axe = ((config!.weapons as DraftObject).items as DraftObject)
      .axe as DraftObject;
    expect((axe.effects as DraftObject[])[1]).toMatchObject({ amount: 9 });
  });

  it("reports a value typed into a not applicable cell", () => {
    const sheet = exportSheet();
    setCell(sheet, "Items", ["dagger"], "critBonus", 3);
    expect(
      mergeBalanceSheet(baseConfig, sheet, baseConfig, options).problems,
    ).toEqual([
      {
        tab: "Items",
        row: "dagger",
        message: "critBonus: not applicable, clear the cell.",
      },
    ]);
  });

  it("reports a list row whose discriminator no longer matches the export as ambiguous", () => {
    const disk = structuredClone(baseConfig);
    (disk.waves as DraftObject[])[0] = { type: "boss", hpScale: 3, armor: 15 };
    expect(
      mergeBalanceSheet(baseConfig, exportSheet(), disk, options).problems,
    ).toEqual([
      {
        tab: "Waves",
        row: "#1",
        message: 'Ambiguous: local item is now "boss", exported "swarm".',
      },
    ]);
  });

  it("validates the merged config with Ajv by default when schema is given", () => {
    const sheet = exportSheet();
    setCell(sheet, "Items", ["dagger"], "damage", 0);
    const { problems } = mergeBalanceSheet(
      baseConfig,
      sheet,
      baseConfig,
      options,
    );
    expect(problems).toEqual([
      {
        path: "weapons.items.dagger.damage",
        message: expect.stringContaining(">= 1"),
      },
    ]);
  });

  it("supports a custom cross-domain validate callback", () => {
    const sheet = exportSheet();
    setCell(sheet, "Settings", ["rules", "maxWaves"], "Value", 1);
    const { problems } = mergeBalanceSheet(baseConfig, sheet, baseConfig, {
      schema: gameSchema,
      validate(draft) {
        const waves = draft.waves as unknown[];
        const maxWaves = (draft.rules as DraftObject).maxWaves as number;
        if (maxWaves < waves.length) {
          return {
            success: false,
            issues: [
              {
                path: ["rules", "maxWaves"],
                message: `maxWaves (${maxWaves}) must be >= wave count (${waves.length}).`,
              },
            ],
          };
        }
        return { success: true, data: draft };
      },
    });
    expect(problems).toEqual([
      {
        path: "rules.maxWaves",
        message: "maxWaves (1) must be >= wave count (2).",
      },
    ]);
  });
});
