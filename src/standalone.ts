import "./editor.css";
import { button } from "./fields.ts";
import { BalanceSaveError, mountBalanceForm } from "./form.ts";
import {
  connectGoogleSheets,
  googleSetup,
  saveGoogleSetup,
  spreadsheetUrl,
} from "./google.ts";
import type { DraftObject, FieldSchema } from "./schema.ts";
import { buildBalanceSheet, mergeBalanceSheet } from "./sheet.ts";

const endpoint = "/api/balance";
const loading = document.getElementById("balance-loading")!;

try {
  const response = await fetch(endpoint);
  if (!response.ok) throw new Error("Could not load project balance files.");
  const {
    config,
    revisions,
    schema,
    projectId,
    labels,
  }: {
    config: DraftObject;
    revisions: Record<string, string>;
    schema: FieldSchema;
    projectId?: string;
    labels: Record<string, string>;
  } = await response.json();

  const sheetOptions = { schema };
  const saved = googleSetup(projectId);
  let google = saved && connectGoogleSheets(saved, { projectId: projectId });
  const chooseLabel = () =>
    google
      ? `Spreadsheet: ${google.spreadsheet()?.name ?? "choose…"}`
      : "Spreadsheet: enter Google keys first";
  const choose = button(chooseLabel(), async () => {
    try {
      await google?.pickSpreadsheet();
      refreshChoice();
    } catch (error) {
      refreshChoice(error);
    }
  });
  const sheetsLink = document.createElement("a");
  sheetsLink.className = "balance-link-button";
  sheetsLink.textContent = "Open in Google Sheets";
  sheetsLink.target = "_blank";
  sheetsLink.rel = "noopener";
  const refreshChoice = (error?: unknown) => {
    choose.textContent = chooseLabel();
    if (error) {
      choose.textContent += ` (${error instanceof Error ? error.message : error})`;
    }
    const id = google?.spreadsheet()?.id;
    sheetsLink.hidden = !id;
    if (id) sheetsLink.href = spreadsheetUrl(id);
  };
  refreshChoice();
  choose.disabled = !google;
  const requireGoogle = () => {
    if (!google) throw new Error("Enter Google keys first.");
    return google;
  };

  const input = (label: string, value = "", pattern?: string) => {
    const element = document.createElement("input");
    element.ariaLabel = label;
    element.placeholder = label;
    element.value = value;
    element.required = true;
    element.spellcheck = false;
    if (pattern) element.pattern = pattern;
    return element;
  };
  const clientId = input(
    "OAuth client ID",
    saved?.clientId,
    String.raw`\d+-\S+\.apps\.googleusercontent\.com`,
  );
  const apiKey = input("API key", saved?.apiKey);
  const connect = document.createElement("button");
  connect.textContent = "Connect";
  const keysForm = document.createElement("form");
  keysForm.className = "balance-actions";
  keysForm.ariaLabel = "Google Sheets keys";
  keysForm.hidden = Boolean(google);
  keysForm.append(clientId, apiKey, connect);
  keysForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const setup = {
      clientId: clientId.value.trim(),
      apiKey: apiKey.value.trim(),
    };
    saveGoogleSetup(setup, projectId);
    google = connectGoogleSheets(setup, {
      projectId: projectId,
    });
    keysForm.hidden = true;
    choose.disabled = false;
    refreshChoice();
  });
  const keys = button("Google keys", () => {
    keysForm.hidden = !keysForm.hidden;
  });
  keys.title =
    "OAuth client ID and API key: see docs/google-sheets-setup.md in @dkoleev/balance-editor.";

  mountBalanceForm(config, config, {
    schema,
    projectId,
    labels,
    actions: [keys, keysForm, choose, sheetsLink],
    sheets: {
      read: () => requireGoogle().read(),
      write: (tabs, snapshot) => requireGoogle().write(tabs, snapshot),
      build: (target) => buildBalanceSheet(target, sheetOptions),
      merge: (snapshot, tabs, local) =>
        mergeBalanceSheet(snapshot, tabs, local, sheetOptions),
    },
    async save(domains, draft) {
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          files: domains.map((domain) => ({
            domain,
            revision: revisions[domain],
            data: draft[domain],
          })),
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (Array.isArray(result.issues)) {
          throw new BalanceSaveError(result.error, result.issues);
        }
        throw new Error(result.error);
      }
      Object.assign(revisions, result.revisions);
    },
  });
  loading.remove();
} catch {
  loading.textContent =
    "Could not load project balance files. Start the editor with npx @dkoleev/balance-editor <data directory>.";
}
