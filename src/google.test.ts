// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DraftObject, FieldSchema } from "./fields.ts";
import {
  connectGoogleSheets,
  exportRequests,
  googleSetup,
  googleSetupKey,
  googleSpreadsheetKey,
  readSpreadsheet,
  saveGoogleSetup,
  snapshotTitle,
  spreadsheetUrl,
} from "./google.ts";
import { buildBalanceSheet } from "./sheet.ts";

const fixtureSchema: FieldSchema = {
  type: "object",
  properties: {
    weapons: {
      type: "object",
      title: "Weapons",
      additionalProperties: {
        type: "object",
        properties: {
          damage: { type: "number" },
          critBonus: {
            type: ["number", "null"],
            description: "Optional crit multiplier.",
          },
        },
      },
    },
    shop: {
      type: "object",
      properties: {
        healCost: { type: "integer", description: "Gold the shop heal costs." },
      },
    },
  },
};

const fixtureConfig: DraftObject = {
  weapons: {
    dagger: { damage: 3, critBonus: null },
    axe: { damage: 6, critBonus: 1.5 },
  },
  shop: { healCost: 8 },
};

// Recorded from values.batchGet with valueRenderOption=FORMULA: trailing
// blanks are dropped, empty sheets have no values, formulas come back as text.
const batchGet = {
  spreadsheetId: "sheet-1",
  valueRanges: [
    {
      range: "Settings!A1:Z1000",
      majorDimension: "ROWS",
      values: [
        ["Domain", "Parameter", "Description", "Value"],
        ["shop", "healCost", "Gold the shop heal costs.", 10],
        ["shop", "healRatio", "", "=0.25*2"],
        ["shop", "symbolCost", "", "12"],
      ],
    },
    { range: "Notes!A1:Z1000", majorDimension: "ROWS" },
    {
      range: "'Export snapshot'!A1:A1000",
      majorDimension: "ROWS",
      values: [['{"shop":{"heal'], ['Cost":8}}']],
    },
  ],
};

describe("readSpreadsheet", () => {
  it("reads tabs in request order, telling formulas apart from numbers", () => {
    const { tabs, snapshot } = readSpreadsheet(
      ["Settings", "Notes", snapshotTitle],
      batchGet,
    );
    expect(tabs).toEqual([
      {
        title: "Settings",
        rows: [
          ["Domain", "Parameter", "Description", "Value"],
          ["shop", "healCost", "Gold the shop heal costs.", 10],
          ["shop", "healRatio", "", "=0.25*2"],
          ["shop", "symbolCost", "", "12"],
        ],
      },
      { title: "Notes", rows: [] },
    ]);
    expect(snapshot).toEqual({ shop: { healCost: 8 } });
  });

  it("returns no snapshot when the sheet was never exported", () => {
    expect(
      readSpreadsheet(["Settings"], {
        valueRanges: batchGet.valueRanges.slice(0, 1),
      }).snapshot,
    ).toBeUndefined();
  });
});

interface Range {
  sheetId: number;
  startRowIndex: number;
  endRowIndex: number;
  startColumnIndex: number;
  endColumnIndex: number;
}

const sheetOf = (request: object) =>
  (request as { updateCells?: { range: { sheetId: number } } }).updateCells
    ?.range.sheetId;

describe("exportRequests", () => {
  const tabs = buildBalanceSheet(fixtureConfig, { schema: fixtureSchema });
  const ofKind = (requests: object[], key: string) =>
    requests.filter((request) => key in request);

  it("adds missing tabs, hides the snapshot and drops old protections", () => {
    const { requests } = exportRequests(
      [
        {
          properties: { sheetId: 7, title: "Settings" },
          protectedRanges: [
            { protectedRangeId: 3, description: "Balance editor" },
            { protectedRangeId: 4, description: "Someone else's" },
          ],
        },
      ],
      tabs,
      fixtureConfig,
    );
    expect(ofKind(requests, "deleteProtectedRange")).toEqual([
      { deleteProtectedRange: { protectedRangeId: 3 } },
    ]);
    const added = ofKind(requests, "addSheet").map(
      (request) =>
        (request as { addSheet: { properties: object } }).addSheet.properties,
    );
    expect(added).toEqual([
      { sheetId: 8, title: "Weapons" },
      { sheetId: 9, title: snapshotTitle },
    ]);
    expect(requests).toContainEqual({
      updateSheetProperties: {
        properties: {
          sheetId: 9,
          hidden: true,
          gridProperties: {
            rowCount: 2,
            columnCount: 1,
            frozenRowCount: 0,
            frozenColumnCount: 0,
          },
        },
        fields:
          "hidden,gridProperties.rowCount,gridProperties.columnCount,gridProperties.frozenRowCount,gridProperties.frozenColumnCount",
      },
    });
  });

  it("writes values, header notes and grey protected not-applicable cells", () => {
    const { requests } = exportRequests([], tabs, fixtureConfig);
    const weapons = tabs[0];
    const write = requests.find((request) => sheetOf(request) === 0) as {
      updateCells: {
        rows: { values: Record<string, unknown>[] }[];
        fields: string;
      };
    };
    const header = weapons.rows[0];
    const column = header.indexOf("critBonus");
    const dagger = write.updateCells.rows[1].values;
    expect(write.updateCells.rows[0].values[column]).toEqual({
      userEnteredValue: { stringValue: "critBonus" },
      note: weapons.notes[column],
    });
    expect(dagger[0]).toEqual({ userEnteredValue: { stringValue: "dagger" } });
    expect(dagger[1]).toEqual({
      userEnteredValue: { numberValue: weapons.rows[1][1] },
    });
    expect(dagger[column]).toEqual({
      userEnteredFormat: {
        backgroundColor: { red: 0.85, green: 0.85, blue: 0.85 },
      },
    });
    expect(write.updateCells.fields).toBe(
      "userEnteredValue,userEnteredFormat.backgroundColor,note",
    );
    const protectedCells = ofKind(requests, "addProtectedRange").flatMap(
      (request) => {
        const { range } = (
          request as { addProtectedRange: { protectedRange: { range: Range } } }
        ).addProtectedRange.protectedRange;
        const cells: string[] = [];
        for (let r = range.startRowIndex; r < range.endRowIndex; r++) {
          for (let c = range.startColumnIndex; c < range.endColumnIndex; c++) {
            if (range.sheetId === 0) cells.push(`${r}:${c}`);
          }
        }
        return cells;
      },
    );
    const nullCells = weapons.rows.flatMap((row, r) =>
      row.flatMap((cell, c) => (cell === null ? [`${r}:${c}`] : [])),
    );
    expect(protectedCells).toContain(`1:${column}`);
    expect(protectedCells.sort()).toEqual(nullCells.sort());
  });

  it("stores the snapshot in a protected tab that reads back as the config", () => {
    const { requests } = exportRequests([], tabs, fixtureConfig);
    const snapshotId = tabs.length;
    const write = requests.find(
      (request) => sheetOf(request) === snapshotId,
    ) as {
      updateCells: {
        rows: { values: { userEnteredValue: { stringValue: string } }[] }[];
      };
    };
    const values = write.updateCells.rows.map((row) => [
      row.values[0].userEnteredValue.stringValue,
    ]);
    expect(
      readSpreadsheet([snapshotTitle], { valueRanges: [{ values }] }).snapshot,
    ).toEqual(fixtureConfig);
    expect(requests).toContainEqual({
      addProtectedRange: {
        protectedRange: {
          range: { sheetId: snapshotId },
          description: "Balance editor",
          warningOnly: true,
        },
      },
    });
  });

  it("handles undefined snapshot without throwing", () => {
    const { requests } = exportRequests([], [], undefined);
    expect(requests.length).toBeGreaterThan(0);
  });
});

describe("project-scoped Google storage", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(document.head, "append").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("scopes setup and spreadsheet keys by projectId", () => {
    expect(googleSetupKey()).toBe("balance-editor:google");
    expect(googleSpreadsheetKey()).toBe("balance-editor:spreadsheet");
    expect(googleSetupKey("project-a")).toBe("balance-editor:project-a:google");
    expect(googleSpreadsheetKey("project-a")).toBe(
      "balance-editor:project-a:spreadsheet",
    );

    saveGoogleSetup(
      { clientId: "1-a.apps.googleusercontent.com", apiKey: "k1" },
      "project-a",
    );
    saveGoogleSetup(
      { clientId: "2-b.apps.googleusercontent.com", apiKey: "k2" },
      "project-b",
    );

    expect(googleSetup("project-a")?.apiKey).toBe("k1");
    expect(googleSetup("project-b")?.apiKey).toBe("k2");
    expect(googleSetup()).toBeUndefined();
  });

  it("isolates remembered spreadsheet per project and falls back to configured default", () => {
    localStorage.setItem(
      googleSpreadsheetKey("project-a"),
      JSON.stringify({ id: "sheet-a", name: "Project A" }),
    );
    const clientA = connectGoogleSheets(
      { clientId: "1-a.apps.googleusercontent.com", apiKey: "k1" },
      { projectId: "project-a" },
    );
    const clientB = connectGoogleSheets(
      { clientId: "2-b.apps.googleusercontent.com", apiKey: "k2" },
      {
        projectId: "project-b",
        spreadsheet: { id: "default-b", name: "Default B" },
      },
    );
    const clientC = connectGoogleSheets(
      { clientId: "3-c.apps.googleusercontent.com", apiKey: "k3" },
      { projectId: "project-c" },
    );

    expect(clientA.spreadsheet()).toEqual({ id: "sheet-a", name: "Project A" });
    expect(clientB.spreadsheet()).toEqual({
      id: "default-b",
      name: "Default B",
    });
    expect(clientC.spreadsheet()).toBeUndefined();
  });
});

describe("spreadsheetUrl", () => {
  it("opens the spreadsheet in the Google Sheets editor", () => {
    expect(spreadsheetUrl("1AbC-d_E")).toBe(
      "https://docs.google.com/spreadsheets/d/1AbC-d_E/edit",
    );
  });
});
