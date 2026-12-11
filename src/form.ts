import { diffBalance, type BalanceChange } from "./diff.ts";
import {
  button,
  fieldLabel,
  pathKey,
  renderBalanceFields,
  valueAt,
} from "./fields.ts";
import type {
  BalanceGroup,
  DraftObject,
  FieldPath,
  FieldSchema,
  LabelOverrides,
} from "./fields.ts";
import { jsonLines } from "./json.ts";
import { inferSchema, resolveSchema } from "./schema.ts";
import type { BalanceSheetTab, SheetProblem, SheetTab } from "./sheet.ts";
import {
  BalanceSaveError,
  createAjvValidator,
  pathStartsWith,
  type BalanceIssue,
  type BalanceValidationResult,
  type BalanceValidator,
} from "./validate.ts";

export {
  BalanceSaveError,
  type BalanceIssue,
  type BalanceValidationResult,
  type BalanceValidator,
};

export interface BalanceSheetsAdapter<T extends DraftObject = DraftObject> {
  read: () => Promise<{ tabs: SheetTab[]; snapshot?: unknown }>;
  write: (tabs: BalanceSheetTab[], snapshot: T) => Promise<void>;
  build: (config: T) => BalanceSheetTab[];
  merge: (
    snapshot: unknown,
    tabs: SheetTab[],
    local: T,
  ) =>
    | { config: T; problems?: undefined }
    | { config?: undefined; problems: SheetProblem[] };
}

export interface BalanceFormCommonOptions<T extends DraftObject = DraftObject> {
  schema?: FieldSchema;
  validate?: BalanceValidator<T>;
  projectId?: string;
  labels?: LabelOverrides;
  title?: string;
  container?: HTMLElement;
}

export type BalanceFormOptions<T extends DraftObject = DraftObject> =
  BalanceFormCommonOptions<T> &
    (
      | {
          openOnLoad: boolean;
          apply: (config: T) => void;
          reset: () => void;
        }
      | {
          save: (domains: string[], config: T) => Promise<void>;
          actions?: HTMLElement[];
          sheets?: BalanceSheetsAdapter<T>;
        }
    );

const shortcuts = [
  ["Alt + ←", "Collapse current branch"],
  ["Alt + →", "Expand current branch"],
  ["↑ / ↓", "Change number by step, Shift × 10"],
  ["Ctrl + S", "Save all / Apply live"],
  ["/ or Ctrl + F", "Search fields"],
  ["?", "Show this cheat sheet"],
  ["Esc", "Clear search / close dialog"],
];

const openByDefault = (path: FieldPath) => path.length <= 3;

function formatValue(value: unknown): string {
  if (value === undefined) return "(none)";
  if (Array.isArray(value)) return "[…]";
  if (typeof value === "object" && value) return "{…}";
  return JSON.stringify(value);
}

function openTo(element: Element): void {
  for (
    let details = element.closest("details");
    details;
    details = details.parentElement!.closest("details")
  ) {
    details.open = true;
  }
}

// Not scrollIntoView: it would also scroll the overflow-hidden editor.
function scrollWithin(box: Element, element: Element): void {
  const rect = element.getBoundingClientRect();
  const bounds = box.getBoundingClientRect();
  if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
    box.scrollTop += rect.top - bounds.top - bounds.height / 2;
  }
}

function readStored<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

function problemText({ tab, row, path, message }: SheetProblem): string {
  const where = path ?? [tab, row].filter(Boolean).join(" · ");
  return where ? `${where}: ${message}` : message;
}

function downloadDomain(config: DraftObject, domain: string): void {
  const json = JSON.stringify(config[domain], null, 2) + "\n";
  const url = URL.createObjectURL(
    new Blob([json], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `${domain}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function div(className: string, ...children: Node[]): HTMLDivElement {
  const element = document.createElement("div");
  element.className = className;
  element.append(...children);
  return element;
}

function helpDialog(): HTMLDialogElement {
  const help = document.createElement("dialog");
  help.className = "balance-help";
  help.setAttribute("aria-label", "Keyboard shortcuts");
  const heading = document.createElement("h2");
  heading.textContent = "Keyboard shortcuts";
  const list = document.createElement("dl");
  for (const [keys, action] of shortcuts) {
    const term = document.createElement("dt");
    term.append(document.createElement("kbd"));
    term.firstChild!.textContent = keys;
    const description = document.createElement("dd");
    description.textContent = action;
    list.append(term, description);
  }
  help.append(
    heading,
    list,
    button("Close", () => help.close()),
  );
  return help;
}

export function mountBalanceForm<T extends DraftObject = DraftObject>(
  initial: T,
  baselineConfig: T,
  options: BalanceFormOptions<T>,
): { destroy(): void } {
  const rootSchema = resolveSchema(options.schema ?? inferSchema(initial));
  const labelOf = (name: string) => fieldLabel(name, options.labels);
  const pathLabel = (path: FieldPath) =>
    path
      .map((part) =>
        typeof part === "number" ? `Item ${part + 1}` : labelOf(String(part)),
      )
      .join(" / ");
  const domains = [
    ...new Set([
      ...Object.keys(rootSchema.properties ?? {}),
      ...Object.keys(initial),
    ]),
  ].filter((key) => key !== "$schema");
  const keyPrefix = options.projectId
    ? `balance-editor:${options.projectId}:`
    : "balance-editor:";
  const openStateKey = `${keyPrefix}open`;
  const tableViewsKey = `${keyPrefix}tables`;
  const jsonOpenKey = `${keyPrefix}json`;
  const validateDraft: BalanceValidator<T> =
    options.validate ??
    (options.schema
      ? createAjvValidator<T>(options.schema)
      : (value) => ({ success: true, data: value as T }));

  const dialog =
    "apply" in options ? document.createElement("dialog") : undefined;
  const editor = dialog ?? document.createElement("main");
  editor.className = "balance-editor";
  editor.setAttribute("aria-labelledby", "balance-editor-title");

  const toolbar = document.createElement("header");
  toolbar.className = "balance-toolbar";
  const title = document.createElement("h1");
  title.id = "balance-editor-title";
  title.textContent = options.title ?? "Balance Config";

  const status = document.createElement("p");
  status.className = "balance-status";
  status.setAttribute("role", "status");
  let saving = false;
  const primary =
    "save" in options
      ? button("Save all", async () => {
          if (!validDraft || saving || !changes.length) return;
          const changed = [
            ...new Set(changes.map(({ path }) => String(path[0]))),
          ];
          const files = changed.map((domain) => `${domain}.json`).join(", ");
          const snapshot = structuredClone(draft);
          saving = true;
          validate();
          status.textContent = `Saving ${files}…`;
          try {
            await options.save(changed, validDraft);
            baseline = snapshot;
            sheetProblems.length = 0;
            saveIssues = [];
            status.textContent = `Saved ${files} to the project.`;
          } catch (error) {
            if (error instanceof BalanceSaveError) {
              saveIssues = error.issues;
              tabs[0].click();
            }
            status.textContent =
              error instanceof Error ? error.message : "Save failed.";
          } finally {
            saving = false;
            validate();
            applyFilter();
          }
        })
      : button("Apply live", () => {
          if (!validDraft) return;
          options.apply(validDraft);
          status.textContent = "Applied to the running game.";
        });
  primary.classList.add("balance-primary");
  const discard = button("Discard all", () => {
    for (const key of Object.keys(draft)) delete draft[key];
    Object.assign(draft, structuredClone(baseline));
    sheetProblems.length = 0;
    saveIssues = [];
    render();
    status.textContent = "Discarded all changes.";
  });
  const actions = div("balance-actions", primary, discard);
  if ("reset" in options) {
    actions.append(
      button("Reset live", () => {
        options.reset();
        status.textContent = "Default balance restored. Draft kept.";
      }),
    );
  }
  const sheetProblems: SheetProblem[] = [];
  let syncing = false;
  const sheets = "sheets" in options ? options.sheets : undefined;
  const sync =
    (run: (sheets: BalanceSheetsAdapter<T>) => Promise<string>) => async () => {
      if (!sheets || syncing || saving || changes.length) return;
      syncing = true;
      sheetProblems.length = 0;
      validate();
      status.textContent = "Contacting Google Sheets…";
      try {
        status.textContent = await run(sheets);
      } catch (error) {
        status.textContent =
          error instanceof Error ? error.message : "Google Sheets failed.";
      } finally {
        syncing = false;
        validate();
      }
    };
  const sheetButtons = sheets
    ? [
        button("Export to Google Sheets", sync(exportSheets)),
        button("Import from Google Sheets", sync(importSheets)),
      ]
    : [];

  async function exportSheets(
    sheets: BalanceSheetsAdapter<T>,
  ): Promise<string> {
    const saved = baseline as T;
    const { tabs: sheetTabs, snapshot } = await sheets.read();
    if (snapshot !== undefined) {
      // The snapshot as the local side yields exactly the sheet's own edits.
      const merge = sheets.merge(snapshot, sheetTabs, snapshot as T);
      const lines = merge.config
        ? diffBalance(snapshot, merge.config)
            .filter(
              ({ path, after }) => !Object.is(valueAt(saved, path), after),
            )
            .map(
              ({ path, after }) =>
                `${pathLabel(path)}: sheet ${formatValue(after)}, export ${formatValue(valueAt(saved, path))}`,
            )
        : (merge.problems ?? []).map(problemText);
      const shown = lines.slice(0, 20);
      if (lines.length > shown.length) {
        shown.push(`…and ${lines.length - shown.length} more`);
      }
      const intro = merge.config
        ? `Export overwrites ${plural(lines.length, "spreadsheet edit")} that are not in the saved config:`
        : "The spreadsheet could not be read as balance values. Export replaces it:";
      if (lines.length && !confirm(`${intro}\n\n${shown.join("\n")}`)) {
        return "Export canceled.";
      }
    }
    await sheets.write(sheets.build(saved), saved);
    return "Exported the saved config to Google Sheets.";
  }

  async function importSheets(
    sheets: BalanceSheetsAdapter<T>,
  ): Promise<string> {
    const { tabs: sheetTabs, snapshot } = await sheets.read();
    if (snapshot === undefined) {
      throw new Error(
        "The spreadsheet has no Export snapshot. Export to Google Sheets first.",
      );
    }
    const merge = sheets.merge(snapshot, sheetTabs, baseline as T);
    const problems = merge.problems;
    if (problems) {
      sheetProblems.push(...problems);
      tabs[0].click();
      return `Import found ${plural(problems.length, "problem")}. The draft is unchanged.`;
    }
    if (diffBalance(baseline, draft).length) {
      return "The draft changed during import. Import again.";
    }
    for (const key of Object.keys(draft)) delete draft[key];
    Object.assign(draft, merge.config);
    render();
    const count = changes.length;
    return count
      ? `Imported ${plural(count, "change")} from Google Sheets. Review and Save all.`
      : "The spreadsheet matches the saved config.";
  }

  const download = button("", () => {
    const domain = currentDomain();
    if (validDraft && domain) downloadDomain(validDraft, domain);
  });
  actions.append(download);

  const help = helpDialog();
  const preview = document.createElement("aside");
  preview.className = "balance-json";
  preview.setAttribute("aria-label", "JSON preview");
  const invalidNote = document.createElement("p");
  invalidNote.className = "balance-json-note";
  invalidNote.textContent = "Invalid draft: will not save.";
  const previewText = document.createElement("pre");
  preview.append(invalidNote, previewText);
  preview.hidden = !readStored(jsonOpenKey, false);
  const jsonToggle = button("JSON", () => {
    preview.hidden = !preview.hidden;
    jsonToggle.setAttribute("aria-pressed", String(!preview.hidden));
    localStorage.setItem(jsonOpenKey, JSON.stringify(!preview.hidden));
    renderJson();
  });
  jsonToggle.setAttribute("aria-pressed", String(!preview.hidden));
  const view = div(
    "balance-actions",
    button("Expand all", () => setAllOpen(true)),
    button("Collapse all", () => setAllOpen(false)),
    button("Collapse others", collapseOthers),
    button("Shortcuts", () => help.showModal()),
    jsonToggle,
  );
  const search = document.createElement("input");
  search.type = "search";
  search.placeholder = "Search /";
  search.setAttribute("aria-label", "Search fields");
  search.addEventListener("input", applyFilter);
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !search.value) return;
    // Also keeps Esc from closing the in-game dialog.
    event.preventDefault();
    search.value = "";
    applyFilter();
  });
  const pressed = (chip: HTMLElement) =>
    chip.getAttribute("aria-pressed") === "true";
  const chip = (label: string) => {
    const element = button(label, () => {
      element.setAttribute("aria-pressed", String(!pressed(element)));
      applyFilter();
    });
    element.setAttribute("aria-pressed", "false");
    return element;
  };
  const changedChip = chip("Changed");
  const errorsChip = chip("Errors");
  const domainChips = domains.map((domain) => chip(labelOf(domain)));
  const domainFilter = div("balance-actions", ...domainChips);
  domainFilter.setAttribute("role", "group");
  domainFilter.setAttribute("aria-label", "Domain filter");
  const filters = div(
    "balance-actions balance-filters",
    search,
    changedChip,
    errorsChip,
    domainFilter,
  );
  toolbar.append(title, actions, view, filters);
  if ("save" in options && (options.actions || sheetButtons.length)) {
    toolbar.append(
      div("balance-actions", ...(options.actions ?? []), ...sheetButtons),
    );
  }
  if (dialog) toolbar.append(button("Back to game", () => dialog.close()));

  const outline = document.createElement("nav");
  outline.className = "balance-outline";
  outline.setAttribute("aria-label", "Outline");

  const feed = document.createElement("section");
  feed.className = "balance-feed";
  feed.setAttribute("aria-label", "Config");

  const footer = document.createElement("footer");
  footer.className = "balance-statusbar";
  const errors = document.createElement("ul");
  errors.className = "balance-panel balance-issues";
  errors.setAttribute("aria-label", "Validation errors");
  const changeList = document.createElement("ul");
  changeList.className = "balance-panel";
  changeList.setAttribute("aria-label", "Changes");
  const panels = [errors, changeList];
  const tabs = ["Problems", "Changes"].map((name, index) => {
    const tab = button(name, () => {
      tabs.forEach((other, otherIndex) => {
        other.setAttribute("aria-selected", String(otherIndex === index));
        panels[otherIndex].hidden = otherIndex !== index;
      });
    });
    tab.setAttribute("role", "tab");
    return tab;
  });
  const tabList = div("balance-tabs", ...tabs);
  tabList.setAttribute("role", "tablist");
  tabList.setAttribute("aria-label", "Panels");
  footer.append(tabList, ...panels, status);
  tabs[0].click();

  const draft = structuredClone(initial) as DraftObject;
  let baseline = structuredClone(baselineConfig) as DraftObject;
  let changes: BalanceChange[] = [];
  let issuePaths: FieldPath[] = [];
  let saveIssues: BalanceIssue[] = [];
  let filtering = false;
  let marks: {
    path: FieldPath;
    row: HTMLElement;
    was: HTMLElement;
    revert: HTMLButtonElement;
  }[] = [];
  const openState = readStored<Record<string, boolean>>(openStateKey, {});
  const tables = new Set(readStored<string[]>(tableViewsKey, []));
  let validDraft: T | undefined;
  let current: FieldPath = domains[0] ? [domains[0]] : [];
  let jsonDomain: string | undefined = domains[0];
  let jsonHighlight: FieldPath | undefined;
  let shownDomain: string | undefined;
  let rendered: ReturnType<typeof renderBalanceFields>;
  let nodes: {
    group: BalanceGroup;
    link: HTMLButtonElement;
    item: HTMLElement;
    count: HTMLElement;
    changed: HTMLElement;
  }[] = [];
  let spied: (typeof nodes)[number] | undefined;

  const currentDomain = () =>
    current[0] !== undefined ? String(current[0]) : domains[0];
  const groupFor = (path: FieldPath) =>
    rendered.groups.filter((group) => pathStartsWith(path, group.path)).at(-1);

  function setCurrent(path: FieldPath): void {
    current = path;
    const domain = currentDomain();
    download.textContent = domain ? `Download ${domain}.json` : "Download";
  }

  function setAllOpen(open: boolean): void {
    for (const { details } of rendered.groups) details.open = open;
  }

  function collapseOthers(): void {
    const keep = groupFor(current)?.details;
    if (!keep) return;
    for (const { details } of rendered.groups) {
      if (details.contains(keep)) details.open = true;
      else if (!keep.contains(details)) details.open = false;
    }
  }

  function renderOutline(): void {
    const root = document.createElement("ul");
    const stack = [{ path: [] as FieldPath, list: root }];
    nodes = rendered.groups.map((group) => {
      while (!pathStartsWith(group.path, stack.at(-1)!.path)) stack.pop();
      const label =
        group.path.length === 1
          ? `${group.name} · ${String(group.path[0])}.json`
          : group.name;
      const link = button(label, () => {
        openTo(group.details);
        setCurrent(group.path);
        group.details.scrollIntoView({ block: "start" });
      });
      const count = document.createElement("span");
      count.className = "balance-count";
      count.hidden = true;
      const changed = document.createElement("span");
      changed.className = "balance-count balance-changed";
      changed.hidden = true;
      const children = document.createElement("ul");
      children.hidden = !group.details.open;
      group.details.addEventListener("toggle", () => {
        children.hidden = !group.details.open;
        scheduleSpy();
        if (filtering) return;
        const key = pathKey(group.path);
        if (group.details.open === openByDefault(group.path)) {
          delete openState[key];
        } else {
          openState[key] = group.details.open;
        }
        localStorage.setItem(openStateKey, JSON.stringify(openState));
      });
      const item = document.createElement("li");
      item.append(div("balance-outline-row", link, changed, count), children);
      stack.at(-1)!.list.append(item);
      stack.push({ path: group.path, list: children });
      return { group, link, item, count, changed };
    });
    spied = undefined;
    outline.replaceChildren(root);
  }

  function spy(): void {
    if (!nodes.length) return;
    const top = feed.getBoundingClientRect().top + 8;
    let inView = nodes[0];
    for (const node of nodes) {
      const rect = node.group.summary.getClientRects()[0];
      if (!rect) continue;
      if (rect.top > top) break;
      inView = node;
    }
    if (!inView || inView === spied) return;
    spied?.link.removeAttribute("aria-current");
    inView.link.setAttribute("aria-current", "location");
    scrollWithin(outline, inView.link);
    spied = inView;
    const domain = String(inView.group.path[0]);
    if (domain !== jsonDomain) {
      jsonDomain = domain;
      jsonHighlight = undefined;
      renderJson();
    }
  }

  function renderJson(): void {
    if (preview.hidden || !jsonDomain) return;
    if (jsonDomain !== shownDomain) preview.scrollTop = 0;
    shownDomain = jsonDomain;
    // Saves write the parsed draft, whose key order can differ from the draft's.
    const source = (validDraft ?? draft) as DraftObject;
    invalidNote.hidden = Boolean(validDraft);
    previewText.replaceChildren(
      ...jsonLines(source[jsonDomain], [jsonDomain]).map(({ path, text }) => {
        const line = document.createElement("span");
        line.textContent = text;
        if (jsonHighlight && pathStartsWith(path, jsonHighlight)) {
          line.className = "balance-json-hit";
        }
        return line;
      }),
    );
    const hit = previewText.querySelector(".balance-json-hit");
    if (hit) scrollWithin(preview, hit);
  }

  function setTable(path: FieldPath, table: boolean): void {
    if (table) tables.add(pathKey(path));
    else tables.delete(pathKey(path));
    localStorage.setItem(tableViewsKey, JSON.stringify([...tables]));
  }

  function render(focus?: FieldPath): void {
    const scrollTop = feed.scrollTop;
    feed.replaceChildren();
    rendered = renderBalanceFields(
      feed,
      rootSchema,
      draft,
      [],
      domains,
      () => {
        status.textContent = "";
        saveIssues = [];
        validate();
      },
      (path) => {
        status.textContent = "";
        saveIssues = [];
        render(path);
      },
      tables,
      (path, table, focus) => {
        setTable(path, table);
        render(focus);
      },
      options.labels,
    );
    for (const { path, details, summary } of rendered.groups) {
      details.open = openState[pathKey(path)] ?? openByDefault(path);
      if (path.length === 1) {
        const file = document.createElement("span");
        file.className = "balance-file";
        file.textContent = ` · ${String(path[0])}.json`;
        summary.append(file);
      }
    }
    marks = rendered.fields.flatMap(({ path, control, discriminator }) => {
      const row = control?.closest<HTMLElement>(".balance-field");
      if (!row) return [];
      const was = document.createElement("span");
      was.className = "balance-was";
      const revert = button("Revert", () => {
        // A variant's other fields depend on its discriminator, so it reverts the whole variant.
        const target = discriminator ? path.slice(0, -1) : path;
        const parent = valueAt(draft, target.slice(0, -1)) as Record<
          PropertyKey,
          unknown
        >;
        const key = target.at(-1)!;
        const baselineVal = valueAt(baseline, target);
        if (baselineVal === undefined) {
          delete parent[key];
        } else {
          parent[key] = structuredClone(baselineVal);
        }
        status.textContent = "";
        saveIssues = [];
        render(path);
      });
      revert.className = "balance-revert";
      revert.setAttribute("aria-label", `Revert ${pathLabel(path)}`);
      row.querySelector("label")!.after(was, revert);
      return [{ path, row, was, revert }];
    });
    renderOutline();
    feed.scrollTop = scrollTop;
    validate();
    applyFilter();
    if (focus) focusPath(focus);
    spy();
  }

  function applyFilter(): void {
    const tokens = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const picked = domains.filter((_, index) => pressed(domainChips[index]));
    const onlyChanged = pressed(changedChip);
    const onlyErrors = pressed(errorsChip);
    filtering = Boolean(
      tokens.length || picked.length || onlyChanged || onlyErrors,
    );
    const touches = (paths: FieldPath[], path: FieldPath) =>
      paths.some(
        (other) => pathStartsWith(other, path) || pathStartsWith(path, other),
      );
    const changedPaths = changes.map(({ path }) => path);
    const matched = new Set(
      rendered.fields.filter(({ path }) => {
        const value = valueAt(draft, path);
        const text = [
          path.join("."),
          pathLabel(path),
          typeof value === "object" ? "" : String(value ?? ""),
        ]
          .join(" ")
          .toLowerCase();
        return (
          (!picked.length || picked.includes(String(path[0]))) &&
          (!onlyChanged || touches(changedPaths, path)) &&
          (!onlyErrors || touches(issuePaths, path)) &&
          tokens.every((token) => text.includes(token))
        );
      }),
    );
    for (const field of rendered.fields) {
      const row = field.control?.closest<HTMLElement>(".balance-field");
      if (!row) continue;
      row.hidden = filtering && !matched.has(field);
      row.classList.toggle(
        "balance-match",
        tokens.length > 0 && matched.has(field),
      );
    }
    for (const { group, item } of nodes) {
      const hit = [...matched].some(({ path }) =>
        pathStartsWith(path, group.path),
      );
      group.details.hidden = item.hidden = filtering && !hit;
      if (!filtering) {
        group.details.open =
          openState[pathKey(group.path)] ?? openByDefault(group.path);
      } else if (hit) {
        group.details.open = true;
      }
    }
    for (const item of feed.querySelectorAll<HTMLElement>(
      ".balance-list > li",
    )) {
      item.hidden = (item.firstElementChild as HTMLElement).hidden;
    }
    for (const row of feed.querySelectorAll<HTMLElement>(
      ".balance-table tbody tr",
    )) {
      row.hidden =
        filtering && !row.querySelector(".balance-field:not([hidden])");
    }
    scheduleSpy();
  }

  function focusPath(focus: FieldPath): void {
    // Paths below a table cell only render in Form.
    const key = pathKey(focus);
    const table = [...tables].find((path) => key.startsWith(path + "/"));
    if (
      table &&
      !rendered.fields.some(({ path }) => pathStartsWith(path, focus))
    ) {
      setTable(focus.slice(0, table.split("/").length), false);
      render(focus);
      return;
    }
    while (
      focus.length &&
      !rendered.fields.some(({ path }) => pathStartsWith(path, focus))
    ) {
      focus = focus.slice(0, -1);
    }
    const exact = rendered.fields.find(
      ({ path }) => path.length === focus.length && pathStartsWith(path, focus),
    );
    const child = rendered.fields.find(
      ({ path, control }) => control && pathStartsWith(path, focus),
    );
    const target =
      exact?.control ??
      child?.control ??
      exact?.error.closest("details")?.querySelector("summary");
    if (!target) return;
    openTo(target);
    target.focus();
    target.scrollIntoView({ block: "nearest" });
  }

  function validate(): void {
    const result = validateDraft(draft);
    validDraft = result.success ? result.data : undefined;
    changes = diffBalance(baseline, draft);
    primary.disabled =
      saving || !result.success || ("save" in options && !changes.length);
    discard.disabled = saving || !changes.length;
    download.disabled = !result.success;
    for (const sheetButton of sheetButtons) {
      sheetButton.disabled = saving || syncing || changes.length > 0;
      sheetButton.title = changes.length
        ? "Save all or Discard all first: Google Sheets exchanges only the saved config."
        : "";
    }
    errors.replaceChildren();
    for (const { error, control } of rendered.fields) {
      error.hidden = true;
      error.textContent = "";
      control?.removeAttribute("aria-invalid");
    }
    const schemaIssues = result.success ? [] : result.issues;
    const issues = [...schemaIssues, ...saveIssues];
    issuePaths = issues.map(({ path }) => path);
    tabs[0].textContent = `Problems ${issues.length + sheetProblems.length}`;
    tabs[1].textContent = `Changes ${changes.length}`;
    for (const { group, count, changed } of nodes) {
      const total = issues.filter((issue) =>
        pathStartsWith(issue.path, group.path),
      ).length;
      count.textContent = total ? String(total) : "";
      count.hidden = !total;
      const edits = changes.filter((change) =>
        pathStartsWith(change.path, group.path),
      ).length;
      changed.textContent = edits ? String(edits) : "";
      changed.title = `${edits} changed`;
      changed.hidden = !edits;
    }
    for (const { path, row, was, revert } of marks) {
      const before = valueAt(baseline, path);
      const dirty = !Object.is(before, valueAt(draft, path));
      row.classList.toggle("balance-dirty", dirty);
      was.textContent = dirty ? `was ${formatValue(before)}` : "";
      was.hidden = !dirty;
      revert.hidden = !dirty || before === undefined;
    }
    changeList.replaceChildren(
      ...changes.map(({ path, before, after }) => {
        const item = document.createElement("li");
        item.append(
          button(
            `${pathLabel(path)}: ${formatValue(before)} → ${formatValue(after)}`,
            () => focusPath(path),
          ),
        );
        return item;
      }),
    );
    for (const issue of issues) {
      const target = rendered.fields.find(
        ({ path }) =>
          path.length === issue.path.length && pathStartsWith(path, issue.path),
      );
      if (target) {
        target.error.textContent = [target.error.textContent, issue.message]
          .filter(Boolean)
          .join(" ");
        target.error.hidden = false;
        target.control?.setAttribute("aria-invalid", "true");
      }
      const item = document.createElement("li");
      item.append(
        button(`${pathLabel(issue.path)} — ${issue.message}`, () =>
          focusPath(issue.path),
        ),
      );
      errors.append(item);
    }
    for (const problem of sheetProblems) {
      const item = document.createElement("li");
      item.textContent = problemText(problem);
      errors.append(item);
    }
    renderJson();
  }

  let spyFrame = 0;
  function scheduleSpy(): void {
    cancelAnimationFrame(spyFrame);
    spyFrame = requestAnimationFrame(spy);
  }
  feed.addEventListener("scroll", scheduleSpy);
  feed.addEventListener("focusin", ({ target }) => {
    const path =
      rendered.fields.find(({ control }) => control === target)?.path ??
      rendered.groups.find(({ summary }) => summary === target)?.path;
    if (!path) return;
    setCurrent(path);
    jsonDomain = String(path[0]);
    jsonHighlight = path;
    renderJson();
  });
  // Standalone listens on document so Alt+Left never falls through to browser Back.
  const keyTarget = dialog ?? document;
  const onKeyDown = (event: Event) => {
    if (!(event instanceof KeyboardEvent)) return;
    const target = event.target as HTMLElement;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      primary.click();
    } else if (
      event.altKey &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight")
    ) {
      const branch = feed.contains(target)
        ? target.closest("details")
        : groupFor(current)?.details;
      if (!branch) return;
      event.preventDefault();
      if (event.key === "ArrowLeft") {
        branch.querySelector("summary")!.focus();
        branch.open = false;
      } else {
        branch.open = true;
        branch.querySelectorAll("details").forEach((child) => {
          child.open = true;
        });
      }
    } else if (
      !help.open &&
      (((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") ||
        (event.key === "/" && !target.matches("input, select, textarea")))
    ) {
      event.preventDefault();
      search.focus();
      search.select();
    } else if (
      event.key === "?" &&
      !help.open &&
      !target.matches("input, select, textarea")
    ) {
      event.preventDefault();
      help.showModal();
    }
  };
  keyTarget.addEventListener("keydown", onKeyDown);

  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (changes.length) event.preventDefault();
  };
  if ("save" in options) {
    window.addEventListener("beforeunload", onBeforeUnload);
  }

  const mountTarget = options.container ?? document.body;
  editor.append(toolbar, outline, feed, preview, footer, help);
  let launch: HTMLButtonElement | undefined;
  if (dialog && "openOnLoad" in options) {
    launch = button(options.title ?? "Balance Config", () =>
      dialog.showModal(),
    );
    launch.className = "balance-launch";
    mountTarget.append(launch, dialog);
    if (options.openOnLoad) launch.click();
  } else {
    mountTarget.append(editor);
  }
  setCurrent(current);
  render();

  return {
    destroy() {
      cancelAnimationFrame(spyFrame);
      keyTarget.removeEventListener("keydown", onKeyDown);
      if ("save" in options) {
        window.removeEventListener("beforeunload", onBeforeUnload);
      }
      launch?.remove();
      editor.remove();
    },
  };
}
