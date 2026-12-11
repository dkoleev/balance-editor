import { describe, expect, it } from "vitest";

import { jsonLines } from "./json.ts";

describe("jsonLines", () => {
  it("prints formatted JSON with each line tagged by its field path", () => {
    const lines = jsonLines(
      { healCost: 8, tags: ["a", "b"], empty: {}, gone: undefined, nan: NaN },
      ["shop"],
    );
    expect(lines).toEqual([
      { path: ["shop"], text: "{" },
      { path: ["shop", "healCost"], text: '  "healCost": 8,' },
      { path: ["shop", "tags"], text: '  "tags": [' },
      { path: ["shop", "tags", 0], text: '    "a",' },
      { path: ["shop", "tags", 1], text: '    "b"' },
      { path: ["shop", "tags"], text: "  ]," },
      { path: ["shop", "empty"], text: '  "empty": {},' },
      { path: ["shop", "nan"], text: '  "nan": null' },
      { path: ["shop"], text: "}" },
    ]);
  });

  it("matches JSON.stringify for arrays holding missing values", () => {
    const value = { items: [1, undefined, { a: [] }] };
    expect(
      jsonLines(value, [])
        .map(({ text }) => text)
        .join("\n"),
    ).toBe(JSON.stringify(value, null, 2));
  });
});
