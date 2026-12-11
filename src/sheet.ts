import { fieldLabel, valueAt as get } from "./fields.ts";
import type { DraftObject, FieldPath, FieldSchema } from "./fields.ts";
import {
  inferSchema,
  resolveSchema,
  resolveUnion,
  unwrapNullable,
} from "./schema.ts";
import { createAjvValidator, type BalanceValidator } from "./validate.ts";

export type Cell = string | number | boolean | null | undefined;

export interface SheetTab {
  title: string;
  /** Header row first; cells as read with formulas, not computed values. */
  rows: Cell[][];
}

export interface BalanceSheetTab extends SheetTab {
  /** Leading identity and read-only columns. */
  frozenColumns: number;
  /** Header notes by column. */
  notes: (string | undefined)[];
}

export interface SheetProblem {
  tab?: string;
  row?: string;
  /** Config path of a validation problem in the merged config. */
  path?: string;
  message: string;
}

export interface BalanceSheetOptions<T extends DraftObject = DraftObject> {
  schema?: FieldSchema;
  validate?: BalanceValidator<T>;
}

export type SheetMerge<T extends DraftObject = DraftObject> =
  | { config: T; problems?: undefined }
  | { config?: undefined; problems: SheetProblem[] };

interface Column {
  path: string[];
  description?: string;
}

interface LayoutRow {
  label: string;
  key: Cell[];
  fixed: Cell[];
  /** Config path per value column, undefined where the field is absent. */
  values: (FieldPath | undefined)[];
  /** Discriminator value the list item at `item` had in this config. */
  discriminator?: { item: FieldPath; property: string; value: unknown };
}

interface LayoutTab {
  title: string;
  keyHeader: string[];
  fixedHeader: string[];
  valueHeader: string[];
  valueNotes: (string | undefined)[];
  rows: LayoutRow[];
}

function set(value: unknown, path: FieldPath, next: unknown): void {
  const parent = get(value, path.slice(0, -1)) as Record<PropertyKey, unknown>;
  parent[path.at(-1)!] = next;
}

function isNumeric(field: FieldSchema): boolean {
  const { inner } = unwrapNullable(field);
  return (
    (inner.type === "number" || inner.type === "integer") &&
    inner.const === undefined &&
    !inner.enum
  );
}

function isObjectLike(field: FieldSchema): boolean {
  const { inner } = unwrapNullable(field);
  if (
    inner.type === "object" ||
    inner.properties ||
    inner.additionalProperties
  ) {
    return true;
  }
  const branches = inner.oneOf ?? inner.anyOf;
  return Boolean(branches?.length && branches.every(isObjectLike));
}

function tabularItemSchema(field: FieldSchema): FieldSchema | undefined {
  const { inner } = unwrapNullable(field);
  if (
    inner.type === "array" &&
    field["x-sheet"] !== false &&
    inner["x-sheet"] !== false &&
    inner.items &&
    typeof inner.items === "object" &&
    !Array.isArray(inner.items)
  ) {
    return inner.items;
  }
  return undefined;
}

/** Numeric leaves of an entity, plus nested object arrays that get their own tab. */
function fields(
  field: FieldSchema,
  path: string[] = [],
  columns: Column[] = [],
  lists: { title?: string; path: string[]; items: FieldSchema }[] = [],
) {
  if (field["x-sheet"] === false) return { columns, lists };
  const { inner } = unwrapNullable(field);
  if (inner["x-sheet"] === false) return { columns, lists };
  const itemSchema = tabularItemSchema(field);
  if (isNumeric(inner)) {
    const key = path.join("\0");
    if (!columns.some((column) => column.path.join("\0") === key)) {
      columns.push({
        path,
        description: field.description ?? inner.description,
      });
    }
  } else if (inner.oneOf || inner.anyOf) {
    for (const variant of (inner.oneOf ?? inner.anyOf)!) {
      fields(variant, path, columns, lists);
    }
  } else if (inner.type === "object" || inner.properties) {
    for (const [key, child] of Object.entries(inner.properties ?? {})) {
      if (key !== "$schema" && child) {
        fields(child, [...path, key], columns, lists);
      }
    }
  } else if (itemSchema) {
    const itemColumns = fields(itemSchema).columns;
    if (itemColumns.length > 0) {
      const pathKey = path.join("\0");
      if (!lists.some((list) => list.path.join("\0") === pathKey)) {
        const title =
          typeof field["x-sheet"] === "string"
            ? field["x-sheet"]
            : typeof inner["x-sheet"] === "string"
              ? inner["x-sheet"]
              : inner.title;
        lists.push({
          title,
          path,
          items: itemSchema,
        });
      }
    }
  }
  return { columns, lists };
}

function isEntityMap(field: FieldSchema): boolean {
  const { inner } = unwrapNullable(field);
  if (field["x-sheet"] === false || inner["x-sheet"] === false) return false;
  if (
    inner.type !== "object" &&
    !inner.properties &&
    !inner.additionalProperties
  ) {
    return false;
  }
  if (
    inner.additionalProperties &&
    typeof inner.additionalProperties === "object"
  ) {
    const { columns, lists } = fields(inner.additionalProperties);
    if (columns.length > 0 || lists.length > 0) return true;
  }
  const entries = Object.entries(inner.properties ?? {}).filter(
    (entry): entry is [string, FieldSchema] =>
      entry[0] !== "$schema" && Boolean(entry[1]),
  );
  if (inner.propertyNames?.enum) {
    return entries.some(([, child]) => {
      const { columns, lists } = fields(child);
      return columns.length > 0 || lists.length > 0;
    });
  }
  if (
    entries.length === 0 ||
    !entries.every(([, child]) => isObjectLike(child))
  ) {
    return false;
  }
  if (
    typeof field["x-sheet"] === "string" ||
    typeof inner["x-sheet"] === "string" ||
    Boolean(inner.title)
  ) {
    return true;
  }
  if (entries.length < 2) return false;
  const columnCounts = new Map<string, number>();
  for (const [, child] of entries) {
    for (const column of fields(child).columns) {
      const key = column.path.join("\0");
      columnCounts.set(key, (columnCounts.get(key) ?? 0) + 1);
    }
  }
  return [...columnCounts.values()].some((count) => count === entries.length);
}

function layout(
  config: unknown,
  options?: BalanceSheetOptions<DraftObject>,
): LayoutTab[] {
  const root = options?.schema
    ? resolveSchema(options.schema)
    : inferSchema(config);
  const tabs: LayoutTab[] = [];
  const usedTitles = new Set<string>(["Settings"]);
  const settings: LayoutTab = {
    title: "Settings",
    keyHeader: ["Domain", "Parameter"],
    fixedHeader: ["Description"],
    valueHeader: ["Value"],
    valueNotes: [undefined],
    rows: [],
  };
  const numberAt = (path: FieldPath) =>
    typeof get(config, path) === "number" ? path : undefined;
  const header = (columns: Column[]) =>
    columns.map((column) => column.path.join("."));

  function claimTitle(
    explicit: string | undefined,
    path: string[],
    fallback: string,
  ): string {
    const base = explicit ?? fieldLabel(path.at(-1) ?? fallback);
    if (!usedTitles.has(base)) {
      usedTitles.add(base);
      return base;
    }
    let suffix = 2;
    while (usedTitles.has(`${base} (${suffix})`)) suffix++;
    const unique = `${base} (${suffix})`;
    usedTitles.add(unique);
    return unique;
  }

  function listRowsFor(
    items: unknown[],
    listPath: FieldPath,
    itemColumns: Column[],
    discriminator: string | undefined,
    prefixKey: Cell[],
    labelPrefix: string,
  ): LayoutRow[] {
    return items.map((item, index) => {
      const itemPath = [...listPath, index];
      const discValue = discriminator
        ? (item as Record<string, unknown> | undefined)?.[discriminator]
        : undefined;
      return {
        label: labelPrefix ? `${labelPrefix} #${index + 1}` : `#${index + 1}`,
        key: [...prefixKey, index + 1],
        fixed: discriminator ? [discValue as Cell] : [],
        values: itemColumns.map((column) =>
          numberAt([...itemPath, ...column.path]),
        ),
        discriminator: discriminator
          ? { item: itemPath, property: discriminator, value: discValue }
          : undefined,
      };
    });
  }

  function entityTable(field: FieldSchema, path: string[]) {
    const { inner } = unwrapNullable(field);
    const propKeys =
      inner.propertyNames?.enum ??
      Object.keys(inner.properties ?? {}).filter((key) => key !== "$schema");
    const childSchemas: FieldSchema[] = [];
    for (const key of propKeys) {
      const child = inner.properties?.[key];
      if (child) childSchemas.push(child);
    }
    if (
      inner.additionalProperties &&
      typeof inner.additionalProperties === "object"
    ) {
      childSchemas.push(inner.additionalProperties);
    }
    const { columns, lists } = fields({ oneOf: childSchemas });
    const ids = Object.keys((get(config, path) as object | undefined) ?? {});
    const explicitTitle =
      typeof field["x-sheet"] === "string"
        ? field["x-sheet"]
        : typeof inner["x-sheet"] === "string"
          ? inner["x-sheet"]
          : inner.title;
    tabs.push({
      title: claimTitle(explicitTitle, path, "Entities"),
      keyHeader: ["ID"],
      fixedHeader: [],
      valueHeader: header(columns),
      valueNotes: columns.map((column) => column.description),
      rows: ids.map((id) => ({
        label: id,
        key: [id],
        fixed: [],
        values: columns.map((column) =>
          numberAt([...path, id, ...column.path]),
        ),
      })),
    });
    for (const list of lists) {
      const itemColumns = fields(list.items).columns;
      const discriminator = resolveUnion(
        unwrapNullable(list.items).inner,
      )?.discriminator;
      tabs.push({
        title: claimTitle(list.title, list.path, "Items"),
        keyHeader: ["ID", "#"],
        fixedHeader: discriminator ? [fieldLabel(discriminator)] : [],
        valueHeader: header(itemColumns),
        valueNotes: itemColumns.map((column) => column.description),
        rows: ids.flatMap((id) => {
          const listPath = [...path, id, ...list.path];
          const items = (get(config, listPath) as unknown[] | undefined) ?? [];
          return listRowsFor(
            items,
            listPath,
            itemColumns,
            discriminator,
            [id],
            id,
          );
        }),
      });
    }
  }

  function arrayTable(
    field: FieldSchema,
    itemSchema: FieldSchema,
    path: string[],
  ) {
    const { inner } = unwrapNullable(field);
    const itemColumns = fields(itemSchema).columns;
    const discriminator = resolveUnion(
      unwrapNullable(itemSchema).inner,
    )?.discriminator;
    const explicitTitle =
      typeof field["x-sheet"] === "string"
        ? field["x-sheet"]
        : typeof inner["x-sheet"] === "string"
          ? inner["x-sheet"]
          : inner.title;
    const items = (get(config, path) as unknown[] | undefined) ?? [];
    tabs.push({
      title: claimTitle(explicitTitle, path, "Items"),
      keyHeader: ["#"],
      fixedHeader: discriminator ? [fieldLabel(discriminator)] : [],
      valueHeader: header(itemColumns),
      valueNotes: itemColumns.map((column) => column.description),
      rows: listRowsFor(items, path, itemColumns, discriminator, [], ""),
    });
  }

  function walk(field: FieldSchema, path: string[]) {
    const { inner } = unwrapNullable(field);
    if (isEntityMap(field)) {
      entityTable(field, path);
      return;
    }
    if (field["x-sheet"] === false || inner["x-sheet"] === false) {
      if (inner.type === "object" || inner.properties) {
        for (const [key, child] of Object.entries(inner.properties ?? {})) {
          if (key !== "$schema" && child) walk(child, [...path, key]);
        }
      }
      return;
    }
    const itemSchema = tabularItemSchema(field);
    if (itemSchema) {
      if (fields(itemSchema).columns.length > 0) {
        arrayTable(field, itemSchema, path);
      }
    } else if (isNumeric(field)) {
      const value = numberAt(path);
      if (!value) return;
      const [domain, ...parameter] = path;
      const paramLabel = parameter.join(".");
      settings.rows.push({
        label: paramLabel ? `${domain} ${paramLabel}` : domain,
        key: [domain, paramLabel],
        fixed: [field.description ?? inner.description ?? ""],
        values: [value],
      });
    } else if (inner.type === "object" || inner.properties) {
      for (const [key, child] of Object.entries(inner.properties ?? {})) {
        if (key !== "$schema" && child) walk(child, [...path, key]);
      }
    }
  }

  for (const [domain, field] of Object.entries(root.properties ?? {})) {
    if (domain !== "$schema" && field) walk(field, [domain]);
  }
  return settings.rows.length > 0 || tabs.length === 0
    ? [...tabs, settings]
    : tabs;
}

export function buildBalanceSheet<T extends DraftObject = DraftObject>(
  config: T,
  options?: BalanceSheetOptions<T>,
): BalanceSheetTab[] {
  return layout(config, options as BalanceSheetOptions<DraftObject>).map(
    (tab) => ({
      title: tab.title,
      frozenColumns: tab.keyHeader.length + tab.fixedHeader.length,
      notes: [
        ...[...tab.keyHeader, ...tab.fixedHeader].map(() => undefined),
        ...tab.valueNotes,
      ],
      rows: [
        [...tab.keyHeader, ...tab.fixedHeader, ...tab.valueHeader],
        ...tab.rows.map((row) => [
          ...row.key,
          ...row.fixed,
          ...row.values.map((path) =>
            path ? (get(config, path) as Cell) : null,
          ),
        ]),
      ],
    }),
  );
}

const blank = (cell: Cell) =>
  cell === undefined || cell === null || cell === "";
// Sheets may return the # column as text.
const keyOf = (cells: Cell[]) => JSON.stringify(cells.map(String));

/** Three-way merge of sheet values into disk, based on the Export snapshot. */
export function mergeBalanceSheet<T extends DraftObject = DraftObject>(
  snapshot: unknown,
  sheet: SheetTab[],
  disk: T,
  options?: BalanceSheetOptions<T>,
): SheetMerge<T> {
  const merged = structuredClone(disk);
  const problems: SheetProblem[] = [];

  for (const tab of layout(
    snapshot,
    options as BalanceSheetOptions<DraftObject>,
  )) {
    const report = (message: string, row?: string) =>
      problems.push({ tab: tab.title, row, message });
    const rows = sheet.find((candidate) => candidate.title === tab.title)?.rows;
    if (!rows) {
      report("Missing tab.");
      continue;
    }
    const header = rows[0] ?? [];
    const columnOf = new Map(header.map((name, index) => [name, index]));
    const keyColumns = tab.keyHeader.map((name) => columnOf.get(name));
    const valueColumns = tab.valueHeader.map((name) => columnOf.get(name));
    const missing = [...tab.keyHeader, ...tab.valueHeader].filter(
      (name) => !columnOf.has(name),
    );
    for (const name of missing) report(`Missing column ${name}.`);
    if (missing.length) continue;

    const expected = new Map(tab.rows.map((row) => [keyOf(row.key), row]));
    const found = new Map<string, { cells: Cell[]; number: number }>();
    rows.slice(1).forEach((cells, index) => {
      if (cells.every(blank)) return;
      const number = index + 2;
      const key = keyColumns.map((column) => cells[column!]);
      const label = key.join(" ");
      const first = found.get(keyOf(key));
      if (first) {
        report(`Duplicate rows ${first.number} and ${number}.`, label);
      } else if (!expected.has(keyOf(key))) {
        report(`Unknown row ${number}.`, label);
      } else {
        found.set(keyOf(key), { cells, number });
      }
    });

    for (const row of tab.rows) {
      const cells = found.get(keyOf(row.key))?.cells;
      if (!cells) {
        report("Missing row.", row.label);
        continue;
      }
      if (row.discriminator) {
        const local = get(disk, [
          ...row.discriminator.item,
          row.discriminator.property,
        ]);
        if (local !== row.discriminator.value) {
          report(
            `Ambiguous: local item is now ${JSON.stringify(local ?? null)}, exported ${JSON.stringify(row.discriminator.value)}.`,
            row.label,
          );
          continue;
        }
      }
      row.values.forEach((path, index) => {
        const name = tab.valueHeader[index];
        const cell = cells[valueColumns[index]!];
        if (!path) {
          if (!blank(cell))
            report(`${name}: not applicable, clear the cell.`, row.label);
          return;
        }
        if (blank(cell)) return report(`${name}: blank cell.`, row.label);
        if (typeof cell === "string" && cell.startsWith("=")) {
          return report(
            `${name}: formulas are not supported, enter a number.`,
            row.label,
          );
        }
        if (typeof cell !== "number" || !Number.isFinite(cell)) {
          return report(
            `${name}: ${JSON.stringify(cell)} is not a number.`,
            row.label,
          );
        }
        const base = get(snapshot, path);
        const local = get(disk, path);
        if (cell === base || cell === local) return;
        if (local === base) {
          set(merged, path, cell);
        } else {
          report(
            `${name}: sheet ${cell} conflicts with local ${JSON.stringify(local ?? null)} (exported ${base}).`,
            row.label,
          );
        }
      });
    }
  }
  if (problems.length) return { problems };

  const validate =
    options?.validate ??
    (options?.schema ? createAjvValidator<T>(options.schema) : undefined);
  if (validate) {
    const result = validate(merged);
    if (!result.success) {
      return {
        problems: result.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      };
    }
  }
  return { config: merged };
}
