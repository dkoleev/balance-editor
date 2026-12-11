// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BalanceSaveError, mountBalanceForm } from "./form.ts";
import type { DraftObject } from "./schema.ts";

const handles: { destroy(): void }[] = [];

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
  if (typeof HTMLDialogElement !== "undefined") {
    HTMLDialogElement.prototype.showModal ??= function () {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close ??= function () {
      this.removeAttribute("open");
    };
  }
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  while (handles.length) handles.pop()!.destroy();
  localStorage.clear();
  document.body.innerHTML = "";
});

describe("mountBalanceForm (generic & decoupled)", () => {
  it("mounts plain JSON without schema or validate, edits values, and applies changes", () => {
    const initial: DraftObject = {
      combat: {
        baseDamage: 10,
        critEnabled: true,
      },
    };
    const applied: DraftObject[] = [];
    const handle = mountBalanceForm(initial, initial, {
      openOnLoad: true,
      apply(next) {
        applied.push(structuredClone(next));
      },
      reset() {},
    });
    handles.push(handle);

    const dmgInput = document.querySelector<HTMLInputElement>(
      'input[type="number"]',
    )!;
    expect(dmgInput.value).toBe("10");
    dmgInput.value = "25";
    dmgInput.dispatchEvent(new Event("input"));

    const applyBtn = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Apply live",
    )!;
    applyBtn.click();

    expect(applied).toEqual([
      { combat: { baseDamage: 25, critEnabled: true } },
    ]);
  });

  it("namespaces localStorage keys by projectId", () => {
    const dataA: DraftObject = { stats: { hp: 10 } };
    const dataB: DraftObject = { stats: { hp: 20 } };

    const handleA = mountBalanceForm(dataA, dataA, {
      projectId: "proj-a",
      save: async () => {},
    });
    handles.push(handleA);
    const jsonBtnA = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent === "JSON",
    )!;
    jsonBtnA.click();
    expect(localStorage.getItem("balance-editor:proj-a:json")).toBe("true");
    handleA.destroy();

    const handleB = mountBalanceForm(dataB, dataB, {
      projectId: "proj-b",
      save: async () => {},
    });
    handles.push(handleB);
    const previewB = document.querySelector<HTMLElement>(".balance-json")!;
    expect(previewB.hidden).toBe(true);
    expect(localStorage.getItem("balance-editor:proj-b:json")).toBeNull();
  });

  it("surfaces custom validate callback issues in Problems and aria-invalid", async () => {
    const data: DraftObject = { shop: { healCost: -5 } };
    const saveSpy = vi.fn(async () => {});
    const handle = mountBalanceForm(data, data, {
      schema: {
        type: "object",
        properties: {
          shop: {
            type: "object",
            properties: {
              healCost: { type: "number" },
            },
            required: ["healCost"],
          },
        },
      },
      validate(draft) {
        const shop = draft.shop as DraftObject;
        if (Number(shop.healCost) < 0) {
          return {
            success: false,
            issues: [
              {
                path: ["shop", "healCost"],
                message: "Must be non-negative",
              },
            ],
          };
        }
        return { success: true, data: draft };
      },
      save: saveSpy,
    });
    handles.push(handle);

    const input = document.querySelector<HTMLInputElement>(
      'input[type="number"]',
    )!;
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.querySelector(".balance-issues")?.textContent).toContain(
      "Must be non-negative",
    );

    const saveBtn = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Save all",
    ) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
  });

  it("supports adding, rejecting duplicate, renaming, and removing dynamic dictionary keys", () => {
    const applied: DraftObject[] = [];
    const data: DraftObject = {
      weights: { sword: 10 },
    };
    const handle = mountBalanceForm(data, data, {
      openOnLoad: true,
      schema: {
        type: "object",
        properties: {
          weights: {
            type: "object",
            additionalProperties: { type: "number", minimum: 1 },
          },
        },
      },
      apply(next) {
        applied.push(structuredClone(next));
      },
      reset() {},
    });
    handles.push(handle);

    const addInput = document.querySelector<HTMLInputElement>(
      ".balance-dict-add input",
    )!;
    const addBtn = document.querySelector<HTMLButtonElement>(
      ".balance-dict-add button",
    )!;

    // Reject duplicate key
    addInput.value = "sword";
    addBtn.click();
    const addErr = document.querySelector<HTMLElement>(
      ".balance-dict-add .balance-inline-error",
    )!;
    expect(addErr.hidden).toBe(false);
    expect(addErr.textContent).toContain("already exists");

    // Add new key
    addInput.value = "shield";
    addBtn.click();
    expect(document.querySelectorAll(".balance-dict-entry input").length).toBe(
      2,
    );

    // Rename "sword" -> "axe"
    const renameInput = document.querySelector<HTMLInputElement>(
      'input[aria-label="Rename key sword"]',
    )!;
    renameInput.value = "axe";
    const renameBtn = renameInput.nextElementSibling as HTMLButtonElement;
    renameBtn.click();
    expect(
      document.querySelector('input[aria-label="Rename key axe"]'),
    ).not.toBeNull();

    // Remove "shield"
    const shieldRename = document.querySelector<HTMLInputElement>(
      'input[aria-label="Rename key shield"]',
    )!;
    const removeBtn = shieldRename.parentElement!.querySelectorAll("button")[1];
    removeBtn.click();

    const applyBtn = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Apply live",
    )!;
    applyBtn.click();
    expect(applied).toEqual([{ weights: { axe: 10 } }]);
  });

  it("toggles Table view for both object maps and arrays of objects", () => {
    const applied: DraftObject[] = [];
    const data: DraftObject = {
      items: {
        potion: { cost: 5 },
      },
      waves: [{ count: 3, boss: false }],
    };
    const handle = mountBalanceForm(data, data, {
      openOnLoad: true,
      schema: {
        type: "object",
        properties: {
          items: {
            type: "object",
            properties: {
              potion: {
                type: "object",
                properties: { cost: { type: "number" } },
                required: ["cost"],
              },
            },
          },
          waves: {
            type: "array",
            items: {
              type: "object",
              properties: {
                count: { type: "integer" },
                boss: { type: "boolean" },
              },
              required: ["count", "boss"],
            },
          },
        },
      },
      apply(next) {
        applied.push(structuredClone(next));
      },
      reset() {},
    });
    handles.push(handle);

    const tableButtons = [...document.querySelectorAll("button")].filter(
      (btn) => btn.textContent === "Table",
    );
    expect(tableButtons.length).toBe(2);
    tableButtons[0].click();
    // Re-query after re-render for the second toggle
    const updatedTableButtons = [...document.querySelectorAll("button")].filter(
      (btn) => btn.textContent === "Table",
    );
    updatedTableButtons[1].click();

    const tables = document.querySelectorAll("table.balance-table");
    expect(tables.length).toBe(2);

    // Edit cell in array table
    const countInput = tables[1].querySelector<HTMLInputElement>(
      'input[type="number"]',
    )!;
    countInput.value = "7";
    countInput.dispatchEvent(new Event("input"));

    // Add item in array table
    const addItemBtn = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Add item",
    )!;
    addItemBtn.click();
    expect(
      document
        .querySelectorAll("table.balance-table")[1]
        .querySelectorAll("tbody tr").length,
    ).toBe(2);

    const applyBtn = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Apply live",
    )!;
    applyBtn.click();
    expect(applied[0]).toEqual({
      items: { potion: { cost: 5 } },
      waves: [
        { count: 7, boss: false },
        { count: 0, boss: false },
      ],
    });
  });

  it("switches non-kind discriminator variants preserving shared fields and reverts whole variant", () => {
    const applied: DraftObject[] = [];
    const data: DraftObject = {
      effect: {
        effectType: "burn",
        power: 10,
        turns: 2,
      },
    };
    const handle = mountBalanceForm(data, data, {
      openOnLoad: true,
      schema: {
        type: "object",
        properties: {
          effect: {
            discriminator: { propertyName: "effectType" },
            oneOf: [
              {
                type: "object",
                properties: {
                  effectType: { const: "burn" },
                  power: { type: "number" },
                  turns: { type: "integer" },
                },
                required: ["effectType", "power", "turns"],
              },
              {
                type: "object",
                properties: {
                  effectType: { const: "poison" },
                  power: { type: "number" },
                  decay: { type: "number" },
                },
                required: ["effectType", "power", "decay"],
              },
            ],
          },
        },
      },
      apply(next) {
        applied.push(structuredClone(next));
      },
      reset() {},
    });
    handles.push(handle);

    const select = document.querySelector<HTMLSelectElement>("select")!;
    select.value = "poison";
    select.dispatchEvent(new Event("change"));

    const applyBtn = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Apply live",
    )!;
    applyBtn.click();
    expect(applied[0]).toEqual({
      effect: { effectType: "poison", power: 10, decay: 0 },
    });

    // Revert discriminator should restore whole original variant
    const revertBtn = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Revert Effect / Effect Type"]',
    )!;
    revertBtn.click();
    applyBtn.click();
    expect(applied[1]).toEqual({
      effect: { effectType: "burn", power: 10, turns: 2 },
    });
  });

  it("toggles nullable fields between null and value, and adds/removes optional properties", () => {
    const applied: DraftObject[] = [];
    const data: DraftObject = {
      hero: {
        name: "Imp",
        cap: null,
      },
    };
    const handle = mountBalanceForm(data, data, {
      openOnLoad: true,
      schema: {
        type: "object",
        properties: {
          hero: {
            type: "object",
            properties: {
              name: { type: "string" },
              cap: { type: ["integer", "null"], minimum: 5 },
              subtitle: { type: "string" },
            },
            required: ["name", "cap"],
          },
        },
      },
      apply(next) {
        applied.push(structuredClone(next));
      },
      reset() {},
    });
    handles.push(handle);

    // Nullable: Set value
    const setValBtn = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Set value",
    )!;
    setValBtn.click();

    // Optional: + Subtitle
    const addOptBtn = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent === "+ Subtitle",
    )!;
    addOptBtn.click();

    const applyBtn = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Apply live",
    )!;
    applyBtn.click();
    expect(applied[0]).toEqual({
      hero: { name: "Imp", cap: 5, subtitle: "" },
    });

    // Now Set null and Remove Subtitle
    const setNullBtn = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Set null",
    )!;
    setNullBtn.click();
    const removeOptBtn = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove Subtitle"]',
    )!;
    removeOptBtn.click();

    applyBtn.click();
    expect(applied[1]).toEqual({
      hero: { name: "Imp", cap: null },
    });
  });

  it("runs Ajv real-time validation automatically when schema is provided without validate", () => {
    const data: DraftObject = {
      shop: { rerollCost: 5 },
    };
    const handle = mountBalanceForm(data, data, {
      schema: {
        type: "object",
        properties: {
          shop: {
            type: "object",
            required: ["rerollCost"],
            properties: {
              rerollCost: { type: "integer", minimum: 1 },
            },
          },
        },
      },
      save: async () => {},
    });
    handles.push(handle);

    const input = document.querySelector<HTMLInputElement>(
      'input[type="number"]',
    )!;
    input.value = "0";
    input.dispatchEvent(new Event("input"));

    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.querySelector(".balance-issues")?.textContent).toContain(
      "Reroll Cost",
    );
    const saveBtn = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Save all",
    ) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    input.value = "3";
    input.dispatchEvent(new Event("input"));
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(saveBtn.disabled).toBe(false);
  });

  it("maps BalanceSaveError issues onto fields and Problems panel and clears on edit", async () => {
    const data: DraftObject = {
      run: { reelCount: 3 },
    };
    const handle = mountBalanceForm(data, data, {
      schema: {
        type: "object",
        properties: {
          run: {
            type: "object",
            properties: {
              reelCount: { type: "integer", minimum: 1 },
            },
          },
        },
      },
      async save() {
        throw new BalanceSaveError("External validation failed.", [
          { path: ["run", "reelCount"], message: "Cross-file check failed" },
        ]);
      },
    });
    handles.push(handle);

    const input = document.querySelector<HTMLInputElement>(
      'input[type="number"]',
    )!;
    input.value = "4";
    input.dispatchEvent(new Event("input"));

    const saveBtn = [...document.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Save all",
    ) as HTMLButtonElement;
    saveBtn.click();

    await vi.waitFor(() => {
      expect(input.getAttribute("aria-invalid")).toBe("true");
    });
    expect(document.querySelector(".balance-issues")?.textContent).toContain(
      "Cross-file check failed",
    );

    // Clearing on next edit
    input.value = "5";
    input.dispatchEvent(new Event("input"));
    expect(input.getAttribute("aria-invalid")).toBeNull();
    expect(document.querySelector(".balance-issues")?.textContent).toBe("");

    // Re-trigger save error and verify per-field Revert also clears it
    saveBtn.click();
    await vi.waitFor(() => {
      expect(input.getAttribute("aria-invalid")).toBe("true");
    });
    const revertBtn = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Revert Run / Reel Count"]',
    )!;
    revertBtn.click();
    expect(
      document
        .querySelector<HTMLInputElement>('input[type="number"]')
        ?.getAttribute("aria-invalid"),
    ).toBeNull();
    expect(document.querySelector(".balance-issues")?.textContent).toBe("");
  });
});
