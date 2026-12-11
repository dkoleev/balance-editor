import type { BalanceSheetTab, Cell, SheetTab } from "./sheet.ts";

export const snapshotTitle = "Export snapshot";
const ownRangeDescription = "Balance editor";
const grey = { red: 0.85, green: 0.85, blue: 0.85 };
// Sheets caps a cell at 50,000 characters.
const snapshotChunk = 40_000;

export interface SheetInfo {
  properties: { sheetId: number; title: string };
  protectedRanges?: { protectedRangeId: number; description?: string }[];
}

interface ValueRange {
  values?: Cell[][];
}

/** Tabs and Export snapshot from values.batchGet with valueRenderOption=FORMULA. */
export function readSpreadsheet(
  titles: string[],
  response: { valueRanges?: ValueRange[] },
): { tabs: SheetTab[]; snapshot: unknown } {
  const tabs = titles.map((title, index) => ({
    title,
    rows: response.valueRanges?.[index]?.values ?? [],
  }));
  const chunks = tabs.find((tab) => tab.title === snapshotTitle)?.rows;
  let snapshot: unknown;
  if (chunks) {
    try {
      snapshot = JSON.parse(chunks.map((row) => String(row[0] ?? "")).join(""));
    } catch {
      throw new Error(
        `The ${snapshotTitle} tab is damaged. Export to Google Sheets again.`,
      );
    }
  }
  return { tabs: tabs.filter((tab) => tab.title !== snapshotTitle), snapshot };
}

const cellData = (cell: Cell, note?: string) => ({
  ...(cell === null || cell === undefined
    ? { userEnteredFormat: { backgroundColor: grey } }
    : {
        userEnteredValue:
          typeof cell === "number"
            ? { numberValue: cell }
            : typeof cell === "boolean"
              ? { boolValue: cell }
              : { stringValue: cell },
      }),
  ...(note ? { note } : {}),
});

const protect = (range: object) => ({
  addProtectedRange: {
    protectedRange: {
      range,
      description: ownRangeDescription,
      warningOnly: true,
    },
  },
});

/** batchUpdate body replacing the balance tabs and Export snapshot. */
export function exportRequests(
  sheets: SheetInfo[],
  tabs: BalanceSheetTab[],
  snapshot: unknown,
) {
  const json = JSON.stringify(snapshot ?? null);
  const chunks: Cell[][] = [];
  for (let start = 0; start < json.length; start += snapshotChunk) {
    chunks.push([json.slice(start, start + snapshotChunk)]);
  }
  const all = [
    ...tabs,
    { title: snapshotTitle, rows: chunks, frozenColumns: 0, notes: [] },
  ];
  let nextId = Math.max(-1, ...sheets.map((s) => s.properties.sheetId)) + 1;
  const requests: object[] = sheets.flatMap((sheet) =>
    (sheet.protectedRanges ?? [])
      .filter((range) => range.description === ownRangeDescription)
      .map(({ protectedRangeId }) => ({
        deleteProtectedRange: { protectedRangeId },
      })),
  );

  for (const tab of all) {
    const isSnapshot = tab.title === snapshotTitle;
    let sheetId = sheets.find((s) => s.properties.title === tab.title)
      ?.properties.sheetId;
    if (sheetId === undefined) {
      sheetId = nextId++;
      requests.push({
        addSheet: { properties: { sheetId, title: tab.title } },
      });
    }
    requests.push(
      {
        updateSheetProperties: {
          properties: {
            sheetId,
            hidden: isSnapshot,
            gridProperties: {
              // Freezing every row is rejected, so keep one spare.
              rowCount: Math.max(tab.rows.length, 2),
              columnCount: tab.rows[0].length,
              frozenRowCount: isSnapshot ? 0 : 1,
              frozenColumnCount: tab.frozenColumns,
            },
          },
          fields:
            "hidden,gridProperties.rowCount,gridProperties.columnCount,gridProperties.frozenRowCount,gridProperties.frozenColumnCount",
        },
      },
      {
        updateCells: {
          range: { sheetId },
          rows: tab.rows.map((row, r) => ({
            values: row.map((cell, c) =>
              cellData(cell, r ? undefined : tab.notes[c]),
            ),
          })),
          fields: "userEnteredValue,userEnteredFormat.backgroundColor,note",
        },
      },
    );
    if (isSnapshot) {
      requests.push(protect({ sheetId }));
      continue;
    }
    tab.rows.forEach((row, r) => {
      let start = -1;
      row.forEach((cell, c) => {
        if (cell === null && start < 0) start = c;
        if (start >= 0 && (row[c + 1] !== null || c + 1 === row.length)) {
          requests.push(
            protect({
              sheetId,
              startRowIndex: r,
              endRowIndex: r + 1,
              startColumnIndex: start,
              endColumnIndex: c + 1,
            }),
          );
          start = -1;
        }
      });
    });
  }
  return { requests };
}

export interface GoogleSetup {
  clientId: string;
  apiKey: string;
}

export interface Spreadsheet {
  id: string;
  name: string;
}

export interface GoogleStorageOptions {
  projectId?: string;
  spreadsheet?: Spreadsheet;
}

export function googleSetupKey(projectId?: string): string {
  return projectId
    ? `balance-editor:${projectId}:google`
    : "balance-editor:google";
}

export function googleSpreadsheetKey(projectId?: string): string {
  return projectId
    ? `balance-editor:${projectId}:spreadsheet`
    : "balance-editor:spreadsheet";
}

export function spreadsheetUrl(id: string): string {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;
}

export function googleSetup(projectId?: string): GoogleSetup | undefined {
  return (
    JSON.parse(localStorage.getItem(googleSetupKey(projectId)) ?? "null") ??
    undefined
  );
}

export function saveGoogleSetup(setup: GoogleSetup, projectId?: string): void {
  localStorage.setItem(googleSetupKey(projectId), JSON.stringify(setup));
}

interface GoogleGlobals {
  google: {
    accounts: {
      oauth2: {
        initTokenClient(config: {
          client_id: string;
          scope: string;
          callback: (response: {
            access_token: string;
            expires_in: number;
            error?: string;
            error_description?: string;
          }) => void;
          error_callback: (error: { message: string }) => void;
        }): { requestAccessToken(): void };
      };
    };
    picker: {
      PickerBuilder: new () => PickerBuilder;
      ViewId: { SPREADSHEETS: unknown };
    };
  };
  gapi: { load(name: string, callback: () => void): void };
}

interface PickerBuilder {
  addView(view: unknown): PickerBuilder;
  setOAuthToken(token: string): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setAppId(id: string): PickerBuilder;
  setCallback(
    callback: (data: { action: string; docs?: Spreadsheet[] }) => void,
  ): PickerBuilder;
  build(): { setVisible(visible: boolean): void };
}

const scope = "https://www.googleapis.com/auth/drive.file";

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Could not load ${src}.`));
    document.head.append(script);
  });
}

const globals = () => window as unknown as GoogleGlobals;
let scripts: Promise<unknown> | undefined;

/** Signs in with drive.file and reads or writes the chosen spreadsheet. */
export function connectGoogleSheets(
  { clientId, apiKey }: GoogleSetup,
  options?: GoogleStorageOptions,
) {
  const spreadsheetKey = googleSpreadsheetKey(options?.projectId);
  // Loaded up front so sign-in opens its popup within the click.
  const ready = (scripts ??= Promise.all([
    loadScript("https://accounts.google.com/gsi/client"),
    loadScript("https://apis.google.com/js/api.js").then(
      () =>
        new Promise<void>((resolve) => globals().gapi.load("picker", resolve)),
    ),
  ]));
  // Retry on the next connect; sign-in reports the error when it awaits ready.
  ready.catch(() => {
    if (scripts === ready) scripts = undefined;
  });
  let token: { value: string; expires: number } | undefined;

  async function accessToken(): Promise<string> {
    if (token && token.expires > Date.now()) return token.value;
    await ready;
    return new Promise((resolve, reject) => {
      globals()
        .google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope,
          callback(response) {
            if (response.error) {
              return reject(
                new Error(response.error_description ?? response.error),
              );
            }
            token = {
              value: response.access_token,
              expires: Date.now() + (response.expires_in - 60) * 1000,
            };
            resolve(token.value);
          },
          error_callback: (error) => reject(new Error(error.message)),
        })
        .requestAccessToken();
    });
  }

  function rememberedSpreadsheet(): Spreadsheet | undefined {
    return (
      JSON.parse(localStorage.getItem(spreadsheetKey) ?? "null") ??
      options?.spreadsheet
    );
  }

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const id = rememberedSpreadsheet()?.id;
    if (!id) throw new Error("Choose a spreadsheet first.");
    const response = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}${path}`,
      {
        ...init,
        headers: {
          Authorization: `Bearer ${await accessToken()}`,
          "Content-Type": "application/json",
        },
      },
    );
    const body = await response.json();
    if (!response.ok) {
      throw new Error(
        body.error?.message ?? `Google Sheets failed (${response.status}).`,
      );
    }
    return body;
  }

  const sheetInfo = async () =>
    (
      await request<{ sheets?: SheetInfo[] }>(
        "?fields=sheets(properties(sheetId,title),protectedRanges(protectedRangeId,description))",
      )
    ).sheets ?? [];

  return {
    spreadsheet: rememberedSpreadsheet,

    async pickSpreadsheet(): Promise<Spreadsheet | undefined> {
      const oauthToken = await accessToken();
      const { google } = globals();
      return new Promise((resolve) => {
        new google.picker.PickerBuilder()
          .addView(google.picker.ViewId.SPREADSHEETS)
          .setOAuthToken(oauthToken)
          .setDeveloperKey(apiKey)
          // drive.file grants the picked file to this Cloud project only.
          .setAppId(clientId.split("-")[0])
          .setCallback(({ action, docs }) => {
            if (action === "cancel" || (action === "picked" && !docs?.[0]))
              resolve(undefined);
            if (action !== "picked" || !docs?.[0]) return;
            const { id, name } = docs[0];
            localStorage.setItem(spreadsheetKey, JSON.stringify({ id, name }));
            resolve({ id, name });
          })
          .build()
          .setVisible(true);
      });
    },

    async write(tabs: BalanceSheetTab[], snapshot: unknown) {
      await request(":batchUpdate", {
        method: "POST",
        body: JSON.stringify(exportRequests(await sheetInfo(), tabs, snapshot)),
      });
    },

    async read() {
      const titles = (await sheetInfo()).map((sheet) => sheet.properties.title);
      const query = new URLSearchParams({ valueRenderOption: "FORMULA" });
      for (const title of titles) {
        query.append("ranges", `'${title.replaceAll("'", "''")}'`);
      }
      return readSpreadsheet(
        titles,
        await request(`/values:batchGet?${query}`),
      );
    },
  };
}
