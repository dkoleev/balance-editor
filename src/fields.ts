import {
  choices,
  initialValue,
  resolveUnion,
  unwrapNullable,
  type DraftObject,
  type FieldPath,
  type FieldSchema,
  type LabelOverrides,
  type Scalar,
  type UnionInfo,
  type Value,
} from "./schema.ts";

export type {
  DraftObject,
  FieldPath,
  FieldSchema,
  LabelOverrides,
  Scalar,
  Value,
};

export const pathKey = (path: FieldPath) => path.join("/");

export function valueAt(root: unknown, path: FieldPath): unknown {
  return path.reduce<unknown>(
    (value, key) => (value as Record<PropertyKey, unknown> | undefined)?.[key],
    root,
  );
}

export function fieldLabel(name: string, overrides?: LabelOverrides): string {
  const formatted = name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]/g, " ")
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase())
    .replace(/\bIds?\b/g, (word) => word.replace("Id", "ID"));
  if (!overrides) return formatted;
  if (typeof overrides === "function") return overrides(name, formatted);
  return overrides[name] ?? formatted;
}

export function isDynamicObjectSchema(
  schema: FieldSchema,
): FieldSchema | undefined {
  if (schema.propertyNames?.enum) return undefined;
  if (schema.additionalProperties === true) return {};
  if (
    schema.additionalProperties &&
    typeof schema.additionalProperties === "object"
  ) {
    return schema.additionalProperties;
  }
  return undefined;
}

export type KeyEditResult =
  | { ok: true; key: string }
  | { ok: false; error: string };

function validateDictionaryKey(
  target: DraftObject,
  rawKey: string,
  oldKey?: string,
): KeyEditResult {
  const key = rawKey.trim();
  if (!key) return { ok: false, error: "Key cannot be empty." };
  if (key === "$schema") return { ok: false, error: "$schema is reserved." };
  if (oldKey !== undefined && key === oldKey) {
    return { ok: false, error: "New key matches current key." };
  }
  if (Object.hasOwn(target, key)) {
    return { ok: false, error: `Key "${key}" already exists.` };
  }
  return { ok: true, key };
}

export function addDictionaryEntry(
  target: DraftObject,
  rawKey: string,
  entrySchema: FieldSchema,
): KeyEditResult {
  const check = validateDictionaryKey(target, rawKey);
  if (!check.ok) return check;
  target[check.key] = initialValue(entrySchema);
  return check;
}

export function renameDictionaryEntry(
  target: DraftObject,
  oldKey: string,
  rawNewKey: string,
): KeyEditResult {
  const check = validateDictionaryKey(target, rawNewKey, oldKey);
  if (!check.ok) return check;
  const entries = Object.entries(target);
  for (const key of Object.keys(target)) delete target[key];
  for (const [key, val] of entries) {
    target[key === oldKey ? check.key : key] = val;
  }
  return check;
}

export function removeDictionaryEntry(target: DraftObject, key: string): void {
  delete target[key];
}

export function optionalPropertyKeys(
  schema: FieldSchema,
  value: DraftObject,
): { present: Set<string>; absent: string[] } {
  if (!schema.properties) {
    return { present: new Set(), absent: [] };
  }
  const required = new Set(schema.required ?? []);
  const present = new Set<string>();
  const absent: string[] = [];
  for (const key of Object.keys(schema.properties)) {
    if (key === "$schema" || required.has(key)) continue;
    if (Object.hasOwn(value, key) && value[key] !== undefined) {
      present.add(key);
    } else {
      absent.push(key);
    }
  }
  return { present, absent };
}

export function switchUnionVariant(
  current: Value,
  union: UnionInfo,
  nextIndex: number,
): Value {
  const variant = union.variants[nextIndex];
  const base = initialValue(variant.schema);
  if (
    current &&
    typeof current === "object" &&
    !Array.isArray(current) &&
    base &&
    typeof base === "object" &&
    !Array.isArray(base) &&
    variant.schema.properties
  ) {
    const shared = Object.fromEntries(
      Object.entries(current).filter(([key]) =>
        Object.hasOwn(variant.schema.properties!, key),
      ),
    );
    const merged: DraftObject = { ...base, ...shared };
    if (union.discriminator) {
      merged[union.discriminator] = variant.rawValue ?? variant.value;
    }
    return merged;
  }
  return base;
}

export function button(label: string, action: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.addEventListener("click", action);
  return element;
}

function entitySchemas(
  schema: FieldSchema,
  keys: string[],
): [string, FieldSchema][] | undefined {
  const entities = keys.map((key) => {
    const child = schema.properties?.[key] ?? schema.additionalProperties;
    const resolved =
      typeof child === "object" ? unwrapNullable(child).inner : {};
    return [key, resolved] as [string, FieldSchema];
  });
  return entities.length &&
    entities.every(
      ([, child]) =>
        (child.type === "object" || Boolean(child.properties)) &&
        !resolveUnion(child),
    )
    ? entities
    : undefined;
}

function objectKeysFor(schema: FieldSchema, value: DraftObject): string[] {
  if (schema.propertyNames?.enum) return schema.propertyNames.enum;
  const fixed = Object.keys(schema.properties ?? {}).filter(
    (k) => k !== "$schema",
  );
  if (!isDynamicObjectSchema(schema)) return fixed;
  const runtime = Object.keys(value ?? {}).filter(
    (k) => k !== "$schema" && !fixed.includes(k),
  );
  return [...fixed, ...runtime];
}

function isSimpleTableCell(schema: FieldSchema): boolean {
  const { inner } = unwrapNullable(schema);
  return (
    !resolveUnion(inner) &&
    inner.type !== "object" &&
    inner.type !== "array" &&
    !inner.properties
  );
}

type ChangeValue = (value: Value) => void;

export interface BalanceGroup {
  path: FieldPath;
  name: string;
  details: HTMLDetailsElement;
  summary: HTMLElement;
}

export interface RenderedField {
  path: FieldPath;
  error: HTMLElement;
  control?: HTMLInputElement | HTMLSelectElement;
  discriminator?: boolean;
}

export function renderBalanceFields(
  root: HTMLElement,
  schema: FieldSchema,
  draft: DraftObject,
  path: FieldPath,
  keys: string[],
  onInput: () => void,
  onStructureChange: (focus: FieldPath) => void,
  tables: ReadonlySet<string>,
  onViewChange: (path: FieldPath, table: boolean, focus: FieldPath) => void,
  labels?: LabelOverrides,
) {
  const fields: RenderedField[] = [];
  const groups: BalanceGroup[] = [];
  const labelOf = (name: string) => fieldLabel(name, labels);

  function addError(
    parent: HTMLElement,
    fieldPath: FieldPath,
    control?: HTMLInputElement | HTMLSelectElement,
    discriminator?: boolean,
  ) {
    const error = document.createElement("span");
    error.className = "balance-error";
    error.id = `balance-field-error-${fields.length}`;
    error.hidden = true;
    const hint = control?.getAttribute("aria-describedby");
    control?.setAttribute(
      "aria-describedby",
      hint ? `${hint} ${error.id}` : error.id,
    );
    parent.append(error);
    fields.push({ path: fieldPath, error, control, discriminator });
  }

  function group(parent: HTMLElement, name: string, groupPath: FieldPath) {
    const details = document.createElement("details");
    details.className = "balance-group";
    details.setAttribute("aria-label", name);
    const summary = document.createElement("summary");
    summary.textContent = name;
    const body = document.createElement("div");
    body.className = "balance-children";
    details.append(summary, body);
    addError(body, groupPath);
    parent.append(details);
    groups.push({ path: groupPath, name, details, summary });
    return body;
  }

  function addControl(
    parent: HTMLElement,
    name: string,
    fieldPath: FieldPath,
    control: HTMLInputElement | HTMLSelectElement,
    description?: string,
    extraActions?: HTMLElement[],
    discriminator?: boolean,
  ) {
    const label = document.createElement("label");
    const caption = document.createElement("span");
    caption.textContent = name;
    if (description) {
      const hint = document.createElement("small");
      hint.className = "balance-hint";
      hint.id = `balance-field-hint-${fields.length}`;
      hint.textContent = description;
      caption.append(hint);
      control.setAttribute("aria-label", name);
      control.setAttribute("aria-describedby", hint.id);
    }
    label.append(caption, control);
    const row = document.createElement("div");
    row.className = "balance-field";
    row.append(label);
    if (extraActions?.length) row.append(...extraActions);
    addError(row, fieldPath, control, discriminator);
    parent.append(row);
    return row;
  }

  function select(values: { label: string; value: string }[], current: string) {
    const control = document.createElement("select");
    for (const option of values) {
      const opt = document.createElement("option");
      opt.textContent = option.label;
      opt.value = option.value;
      control.add(opt);
    }
    control.value = current;
    return control;
  }

  function appendOptionalActions(
    parent: HTMLElement,
    target: DraftObject,
    key: string,
    objectPath: FieldPath,
  ) {
    const row = parent.lastElementChild;
    const remove = button("Remove", () => {
      delete target[key];
      onStructureChange(objectPath);
    });
    remove.className = "balance-optional-remove";
    remove.setAttribute("aria-label", `Remove ${labelOf(key)}`);
    if (row?.classList.contains("balance-field")) {
      const error = row.querySelector(".balance-error");
      if (error) row.insertBefore(remove, error);
      else row.append(remove);
    } else {
      parent.append(remove);
    }
  }

  function renderDictEntryControls(
    parent: HTMLElement,
    target: DraftObject,
    key: string,
    objectPath: FieldPath,
  ): HTMLElement {
    const bar = document.createElement("div");
    bar.className = "balance-actions balance-dict-entry";
    const keyInput = document.createElement("input");
    keyInput.type = "text";
    keyInput.value = key;
    keyInput.setAttribute("aria-label", `Rename key ${key}`);
    const error = document.createElement("span");
    error.className = "balance-inline-error";
    error.hidden = true;
    const rename = button("Rename", () => {
      const result = renameDictionaryEntry(target, key, keyInput.value);
      if (!result.ok) {
        error.textContent = result.error;
        error.hidden = false;
        return;
      }
      onStructureChange([...objectPath, result.key]);
    });
    const remove = button("Remove", () => {
      removeDictionaryEntry(target, key);
      onStructureChange(objectPath);
    });
    bar.append(keyInput, rename, remove, error);
    parent.append(bar);
    return bar;
  }

  function renderDictAddBar(
    parent: HTMLElement,
    target: DraftObject,
    entrySchema: FieldSchema,
    objectPath: FieldPath,
  ) {
    const bar = document.createElement("div");
    bar.className = "balance-actions balance-dict-add";
    const keyInput = document.createElement("input");
    keyInput.type = "text";
    keyInput.placeholder = "New key";
    keyInput.setAttribute("aria-label", "New key");
    const error = document.createElement("span");
    error.className = "balance-inline-error";
    error.hidden = true;
    const add = button("Add entry", () => {
      const result = addDictionaryEntry(target, keyInput.value, entrySchema);
      if (!result.ok) {
        error.textContent = result.error;
        error.hidden = false;
        return;
      }
      onStructureChange([...objectPath, result.key]);
    });
    bar.append(keyInput, add, error);
    parent.append(bar);
  }

  function renderObject(
    parent: HTMLElement,
    objSchema: FieldSchema,
    value: DraftObject,
    objPath: FieldPath,
    objKeys: string[],
  ) {
    const dynamicSchema = isDynamicObjectSchema(objSchema);
    const { present, absent } =
      objPath.length > 0
        ? optionalPropertyKeys(objSchema, value)
        : { present: new Set<string>(), absent: [] as string[] };
    const fixedKeys = new Set(Object.keys(objSchema.properties ?? {}));

    for (const key of objKeys) {
      if (key === "$schema") continue;
      if (absent.includes(key)) continue;
      const property =
        objSchema.properties?.[key] ??
        (typeof objSchema.additionalProperties === "object"
          ? objSchema.additionalProperties
          : objSchema.additionalProperties === true
            ? {}
            : undefined);
      if (typeof property !== "object") continue;

      const isDynamicKey = Boolean(dynamicSchema && !fixedKeys.has(key));
      const entryContainer = isDynamicKey
        ? (() => {
            const box = document.createElement("div");
            box.className = "balance-dict-item";
            parent.append(box);
            return box;
          })()
        : parent;

      render(
        entryContainer,
        property,
        value[key],
        [...objPath, key],
        labelOf(key),
        (next) => {
          value[key] = next;
        },
      );

      if (present.has(key)) {
        appendOptionalActions(entryContainer, value, key, objPath);
      }
      if (isDynamicKey) {
        renderDictEntryControls(entryContainer, value, key, objPath);
      }
    }

    if (absent.length) {
      const bar = document.createElement("div");
      bar.className = "balance-actions balance-optional-add";
      for (const key of absent) {
        bar.append(
          button(`+ ${labelOf(key)}`, () => {
            const prop = objSchema.properties?.[key];
            if (prop) value[key] = initialValue(prop);
            onStructureChange([...objPath, key]);
          }),
        );
      }
      parent.append(bar);
    }

    if (dynamicSchema) {
      renderDictAddBar(parent, value, dynamicSchema, objPath);
    }
  }

  function viewToggle(
    parent: HTMLElement,
    viewPath: FieldPath,
    table: boolean,
  ) {
    const toggle = document.createElement("div");
    toggle.className = "balance-actions balance-view";
    toggle.setAttribute("role", "group");
    toggle.setAttribute("aria-label", "View");
    for (const [label, on] of [
      ["Form", false],
      ["Table", true],
    ] as const) {
      const element = button(label, () => onViewChange(viewPath, on, viewPath));
      element.setAttribute("aria-pressed", String(on === table));
      toggle.append(element);
    }
    parent.append(toggle);
  }

  function renderTable(
    parent: HTMLElement,
    objSchema: FieldSchema,
    entities: [string, FieldSchema][],
    value: DraftObject,
    tablePath: FieldPath,
  ) {
    const dynamicSchema = isDynamicObjectSchema(objSchema);
    const fixedKeys = new Set(Object.keys(objSchema.properties ?? {}));
    const columns = [
      ...new Set(
        entities.flatMap(([, entity]) => Object.keys(entity.properties ?? {})),
      ),
    ];
    const table = document.createElement("table");
    table.className = "balance-table";
    const head = table.createTHead().insertRow();
    for (const column of ["", ...columns]) {
      const header = document.createElement("th");
      header.scope = "col";
      header.textContent = column && labelOf(column);
      const description = entities
        .map(([, entity]) => entity.properties?.[column]?.description)
        .find(Boolean);
      if (description) header.title = description;
      head.append(header);
    }
    if (dynamicSchema) {
      const actionHead = document.createElement("th");
      actionHead.scope = "col";
      actionHead.textContent = "Actions";
      head.append(actionHead);
    }
    const body = table.createTBody();
    for (const [key, entitySchema] of entities) {
      const entity = labelOf(key);
      const entry = (value[key] ?? {}) as DraftObject;
      const row = body.insertRow();
      const header = document.createElement("th");
      header.scope = "row";
      header.textContent = entity;
      row.append(header);
      for (const column of columns) {
        const cell = row.insertCell();
        const property = entitySchema.properties?.[column];
        const cellPath = [...tablePath, key, column];
        if (!property) {
          cell.className = "balance-missing";
          cell.title = `${entity} has no ${labelOf(column)}`;
        } else if (!isSimpleTableCell(property)) {
          const nested = entry[column] as DraftObject | Value[] | undefined;
          const text = `${Object.keys(nested ?? {}).length} ${labelOf(column).toLowerCase()}`;
          const open = button(text, () =>
            onViewChange(tablePath, false, cellPath),
          );
          open.setAttribute(
            "aria-label",
            `${entity} ${labelOf(column)}: ${text}`,
          );
          cell.append(open);
        } else {
          render(
            cell,
            property,
            entry[column],
            cellPath,
            `${entity} ${labelOf(column)}`,
            (next) => {
              entry[column] = next;
            },
          );
        }
      }
      if (dynamicSchema) {
        const cell = row.insertCell();
        if (!fixedKeys.has(key)) {
          renderDictEntryControls(cell, value, key, tablePath);
        }
      }
    }
    parent.append(table);
    if (dynamicSchema) {
      renderDictAddBar(parent, value, dynamicSchema, tablePath);
    }
  }

  function renderArrayTable(
    parent: HTMLElement,
    arraySchema: FieldSchema,
    itemSchema: FieldSchema,
    value: Value[],
    arrayPath: FieldPath,
  ) {
    const propCols = Object.keys(itemSchema.properties ?? {}).filter(
      (k) => k !== "$schema",
    );
    const runtimeCols = isDynamicObjectSchema(itemSchema)
      ? [
          ...new Set(
            value.flatMap((item) =>
              item && typeof item === "object" && !Array.isArray(item)
                ? Object.keys(item).filter((k) => !propCols.includes(k))
                : [],
            ),
          ),
        ]
      : [];
    const columns = [...propCols, ...runtimeCols];

    const table = document.createElement("table");
    table.className = "balance-table";
    const head = table.createTHead().insertRow();
    for (const column of ["#", ...columns, "Actions"]) {
      const header = document.createElement("th");
      header.scope = "col";
      header.textContent =
        column === "#" || column === "Actions" ? column : labelOf(column);
      const description = itemSchema.properties?.[column]?.description;
      if (description) header.title = description;
      head.append(header);
    }
    const body = table.createTBody();
    value.forEach((item, index) => {
      const entry = (item ?? {}) as DraftObject;
      const row = body.insertRow();
      const header = document.createElement("th");
      header.scope = "row";
      header.textContent = String(index + 1);
      row.append(header);
      for (const column of columns) {
        const cell = row.insertCell();
        const property =
          itemSchema.properties?.[column] ??
          (typeof itemSchema.additionalProperties === "object"
            ? itemSchema.additionalProperties
            : itemSchema.additionalProperties === true
              ? {}
              : undefined);
        const cellPath = [...arrayPath, index, column];
        if (!property) {
          cell.className = "balance-missing";
        } else if (!isSimpleTableCell(property)) {
          const nested = entry[column] as DraftObject | Value[] | undefined;
          const text = `${Object.keys(nested ?? {}).length} ${labelOf(column).toLowerCase()}`;
          const open = button(text, () =>
            onViewChange(arrayPath, false, cellPath),
          );
          cell.append(open);
        } else {
          render(
            cell,
            property,
            entry[column],
            cellPath,
            `Item ${index + 1} ${labelOf(column)}`,
            (next) => {
              entry[column] = next;
            },
          );
        }
      }
      const actionCell = row.insertCell();
      const actions = document.createElement("div");
      actions.className = "balance-actions";
      const move = (offset: number) => {
        const target = index + offset;
        [value[target], value[index]] = [value[index], value[target]];
        onStructureChange([...arrayPath, target]);
      };
      const up = button("Move up", () => move(-1));
      up.disabled = index === 0;
      const down = button("Move down", () => move(1));
      down.disabled = index === value.length - 1;
      const remove = button("Remove", () => {
        value.splice(index, 1);
        onStructureChange([
          ...arrayPath,
          Math.max(0, Math.min(index, value.length - 1)),
        ]);
      });
      remove.disabled = value.length <= (arraySchema.minItems ?? 0);
      actions.append(up, down, remove);
      actionCell.append(actions);
    });
    parent.append(table);
    parent.append(
      button("Add item", () => {
        const index = value.push(initialValue(itemSchema)) - 1;
        onStructureChange([...arrayPath, index]);
      }),
    );
  }

  function renderArray(
    parent: HTMLElement,
    arraySchema: FieldSchema,
    value: Value[],
    arrayPath: FieldPath,
    name: string,
  ) {
    const body = group(parent, name, arrayPath);
    const items = arraySchema.items ?? {};
    const singleItem = !Array.isArray(items)
      ? unwrapNullable(items).inner
      : undefined;
    const tableCapable = Boolean(
      singleItem &&
      (singleItem.type === "object" || singleItem.properties) &&
      !resolveUnion(singleItem),
    );
    if (tableCapable && singleItem) {
      const table = tables.has(pathKey(arrayPath));
      viewToggle(body, arrayPath, table);
      if (table) {
        renderArrayTable(body, arraySchema, singleItem, value, arrayPath);
        return body;
      }
    }

    const list = document.createElement("ol");
    list.className = "balance-list";
    value.forEach((item, index) => {
      const row = document.createElement("li");
      const itemPath = [...arrayPath, index];
      render(
        row,
        Array.isArray(items) ? (items[index] ?? {}) : items,
        item,
        itemPath,
        `Item ${index + 1}`,
        (next) => {
          value[index] = next;
        },
      );
      if (!Array.isArray(items)) {
        const actions = document.createElement("div");
        actions.className = "balance-actions";
        function move(offset: number) {
          const target = index + offset;
          [value[target], value[index]] = [value[index], value[target]];
          onStructureChange([...arrayPath, target]);
        }
        const up = button("Move up", () => move(-1));
        up.disabled = index === 0;
        const down = button("Move down", () => move(1));
        down.disabled = index === value.length - 1;
        const remove = button("Remove", () => {
          value.splice(index, 1);
          onStructureChange([
            ...arrayPath,
            Math.max(0, Math.min(index, value.length - 1)),
          ]);
        });
        remove.disabled = value.length <= (arraySchema.minItems ?? 0);
        actions.append(up, down, remove);
        row.append(actions);
      }
      list.append(row);
    });
    body.append(list);
    if (!Array.isArray(items)) {
      body.append(
        button("Add item", () => {
          const index = value.push(initialValue(items)) - 1;
          onStructureChange([...arrayPath, index]);
        }),
      );
    }
    return body;
  }

  function render(
    parent: HTMLElement,
    fieldSchema: FieldSchema,
    value: Value,
    fieldPath: FieldPath,
    name: string,
    change: ChangeValue,
  ) {
    const { inner, nullable } = unwrapNullable(fieldSchema);

    if (inner.type === "null") {
      const row = document.createElement("div");
      row.className = "balance-field balance-nullable-null";
      const label = document.createElement("label");
      const caption = document.createElement("span");
      caption.textContent = name;
      const badge = document.createElement("span");
      badge.className = "balance-null-badge";
      badge.textContent = "null";
      label.append(caption, badge);
      row.append(label);
      addError(row, fieldPath);
      parent.append(row);
      return;
    }

    if (nullable && value === null) {
      const row = document.createElement("div");
      row.className = "balance-field balance-nullable-null";
      const label = document.createElement("label");
      const caption = document.createElement("span");
      caption.textContent = name;
      const badge = document.createElement("span");
      badge.className = "balance-null-badge";
      badge.textContent = "null";
      label.append(caption, badge);
      const setBtn = button("Set value", () => {
        change(initialValue(inner));
        onStructureChange(fieldPath);
      });
      row.append(label, setBtn);
      addError(row, fieldPath);
      parent.append(row);
      return;
    }

    const setNullBtn = nullable
      ? button("Set null", () => {
          change(null);
          onStructureChange(fieldPath);
        })
      : undefined;

    const union = resolveUnion(inner);
    if (union) {
      const body = group(parent, name, fieldPath);
      if (setNullBtn) body.append(setNullBtn);
      const currentIdx = union.matchVariant(value);
      const variant = union.variants[currentIdx];
      const discPath = union.discriminator
        ? [...fieldPath, union.discriminator]
        : fieldPath;
      const selector = select(
        union.variants.map((v, i) => ({
          label: labelOf(v.label),
          value: union.discriminator ? v.value : String(i),
        })),
        union.discriminator ? variant.value : String(currentIdx),
      );
      selector.addEventListener("change", () => {
        const nextIdx = union.discriminator
          ? union.variants.findIndex((v) => v.value === selector.value)
          : Number(selector.value);
        change(switchUnionVariant(value, union, Math.max(0, nextIdx)));
        onStructureChange(discPath);
      });
      addControl(
        body,
        union.discriminator ? labelOf(union.discriminator) : "Variant",
        discPath,
        selector,
        undefined,
        undefined,
        true,
      );
      if (
        (variant.schema.type === "object" || variant.schema.properties) &&
        value &&
        typeof value === "object" &&
        !Array.isArray(value)
      ) {
        const entry = value as DraftObject;
        const variantKeys = objectKeysFor(variant.schema, entry).filter(
          (k) => k !== union.discriminator,
        );
        renderObject(body, variant.schema, entry, fieldPath, variantKeys);
      } else if (!variant.schema.properties) {
        render(
          body,
          variant.schema,
          value,
          fieldPath,
          labelOf(variant.label),
          change,
        );
      }
      return;
    }

    if (
      inner.type === "object" ||
      inner.properties ||
      isDynamicObjectSchema(inner)
    ) {
      const body = group(parent, name, fieldPath);
      if (setNullBtn) body.append(setNullBtn);
      const objValue = (value ?? {}) as DraftObject;
      const objKeys = objectKeysFor(inner, objValue);
      const entities = entitySchemas(inner, objKeys);
      if (entities) {
        const table = tables.has(pathKey(fieldPath));
        viewToggle(body, fieldPath, table);
        if (table) {
          renderTable(body, inner, entities, objValue, fieldPath);
          return;
        }
      }
      renderObject(body, inner, objValue, fieldPath, objKeys);
      return;
    }

    if (inner.type === "array") {
      const body = renderArray(
        parent,
        inner,
        Array.isArray(value) ? value : [],
        fieldPath,
        name,
      );
      if (setNullBtn) body.append(setNullBtn);
      return;
    }

    const options = choices(inner);
    if (options.length > 1) {
      const control = select(
        options.map((opt) => ({
          label: labelOf(String(opt)),
          value: String(opt),
        })),
        String(value),
      );
      control.addEventListener("change", () => {
        change(options[control.selectedIndex]);
        onInput();
      });
      addControl(
        parent,
        name,
        fieldPath,
        control,
        inner.description,
        setNullBtn ? [setNullBtn] : undefined,
      );
      return;
    }

    const control = document.createElement("input");
    const numeric = inner.type === "number" || inner.type === "integer";
    control.type =
      inner.type === "boolean" ? "checkbox" : numeric ? "number" : "text";
    control.step = inner.type === "integer" ? "1" : "any";
    control.readOnly = options.length === 1;
    control.checked = value === true;
    control.value = String(value ?? "");
    if (numeric) {
      control.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        const step =
          (inner.type === "integer" ? 1 : 0.1) *
          (event.shiftKey ? 10 : 1) *
          (event.key === "ArrowUp" ? 1 : -1);
        const next = (control.valueAsNumber || 0) + step;
        // Rounding drops float noise such as 0.35 - 0.1 = 0.24999999999999997.
        control.value = String(Math.round(next * 1e6) / 1e6);
        control.dispatchEvent(new Event("input"));
      });
    }
    control.addEventListener("input", () => {
      if (control.type === "checkbox") {
        change(control.checked);
      } else if (numeric) {
        change(
          control.validity.badInput || control.value !== ""
            ? control.valueAsNumber
            : undefined,
        );
      } else {
        change(control.value);
      }
      onInput();
    });
    addControl(
      parent,
      name,
      fieldPath,
      control,
      inner.description,
      setNullBtn ? [setNullBtn] : undefined,
    );
  }

  renderObject(root, schema, draft, path, keys);
  return { fields, groups };
}
