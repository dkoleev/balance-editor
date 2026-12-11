# @dkoleev/balance-editor

Engine-agnostic web editor for JSON balance and config files. It works with Unity, Defold, PixiJS, or any project that keeps its data in JSON.

## CLI

```sh
npx @dkoleev/balance-editor path/to/data --port 8081
```

It opens `http://127.0.0.1:8081/` in your browser; pass `--no-open` to skip that, `--port` or `--host` to change the address. The editor finds `*.json` files in the directory, follows their `$schema` references (or infers a schema from the values), validates edits with Ajv, and saves with atomic writes and revision checks.

How to use the editor, including Google Sheets: [docs/user-guide.md](docs/user-guide.md).

## `balance-editor.json`

Optional manifest in the data directory:

```json
{
  "projectId": "my-game",
  "files": ["*.json"],
  "schemas": { "enemies.json": "../schemas/enemies.schema.json" },
  "labels": { "maxHp": "Max HP" },
  "validateCommand": "node scripts/validate-balance.js",
  "postSave": [
    { "command": "echo saved" },
    { "webhook": "http://127.0.0.1:9000/reload" }
  ]
}
```

`validateCommand` runs in the data directory, receives the whole draft on stdin, and prints a JSON array of `{ "path": [...], "message": "..." }` issues. `postSave` hooks run one after another after every successful save; a hook still running after 15s (`postSaveTimeoutMs` server option) is aborted and the next one runs.

## JavaScript API

```ts
import "@dkoleev/balance-editor/editor.css"; // styles for mountBalanceForm
import { mountBalanceForm } from "@dkoleev/balance-editor"; // browser, in-game overlay
import {
  createBalanceRequestHandler,
  startBalanceEditor,
} from "@dkoleev/balance-editor/node";
```

## Google Sheets

The toolbar can export the saved values to a shared Google spreadsheet and import edits back. One-time Google Cloud setup: [docs/google-sheets-setup.md](docs/google-sheets-setup.md).

## Development

```sh
npm install
npm test
npm run build   # dist/ (library) and dist/ui/ (prebuilt editor)
npm start -- path/to/data
```
