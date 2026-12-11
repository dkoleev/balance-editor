import { describe, expect, it } from "vitest";

import { diffBalance } from "./diff.ts";

describe("diffBalance", () => {
  it("reports nothing for equal configs", () => {
    expect(diffBalance({ a: { b: [1, 2] } }, { a: { b: [1, 2] } })).toEqual([]);
  });

  it("reports changed leaves with their paths and numeric array indices", () => {
    expect(
      diffBalance(
        { shop: { healCost: 10, tags: ["a", "b"] }, run: { hp: 30 } },
        { shop: { healCost: 19, tags: ["a", "c"] }, run: { hp: 30 } },
      ),
    ).toEqual([
      { path: ["shop", "healCost"], before: 10, after: 19 },
      { path: ["shop", "tags", 1], before: "b", after: "c" },
    ]);
  });

  it("reports added and removed array items and keys as whole values", () => {
    expect(
      diffBalance(
        { list: [{ id: 1 }, { id: 2 }], gone: true },
        { list: [{ id: 1 }], added: { x: 1 } },
      ),
    ).toEqual([
      { path: ["list", 1], before: { id: 2 }, after: undefined },
      { path: ["gone"], before: true, after: undefined },
      { path: ["added"], before: undefined, after: { x: 1 } },
    ]);
  });

  it("reports a type change at the changed node", () => {
    expect(diffBalance({ a: [1] }, { a: { 0: 1 } })).toEqual([
      { path: ["a"], before: [1], after: { 0: 1 } },
    ]);
  });
});
