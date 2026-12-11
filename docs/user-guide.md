# Balance Editor: user guide

The Balance Editor changes a game's numbers: enemy health and damage, item effects, shop prices and other settings. The values live in JSON files in one data folder, usually one file per section (domain), for example `enemies.json`, `items.json` and `shop.json`. The editor shows these files as one form, validates the values and writes them back.

Your project may also embed the editor in the running game (see [Editor inside a game](#editor-inside-a-game)). The standalone editor below is the main way to work because it saves to the project files.

## Standalone editor

### Start

1. Run `npx @dkoleev/balance-editor path/to/data`, or the script your project provides for it.
2. The editor opens in your browser at `http://127.0.0.1:8081/`. If it does not, open the address the terminal prints.
3. If the terminal shows `EADDRINUSE`, the editor is already running in another terminal window. Close it, or open the address that is already running.

Keep the terminal open while you work: it is the editor's server.

### What is on screen

- **Top bar**: **Save all** and **Discard all**, JSON download, expand and collapse controls, search and filters, Google Sheets buttons.
- **Outline** (left): the tree of sections. Click an item to scroll to it. Each item shows how many changed fields and errors it contains.
- **Fields** (centre): all sections one after another. Many fields have a grey hint below them that explains the parameter.
- **JSON** (right, toggled with the **JSON** button): how the file of the section you are working in will look.
- **Bottom panel**: the **Problems** and **Changes** tabs, and on the right a status line with the result of the last action.

### Editing values

- Change numbers, pick options from lists, tick checkboxes. ↑ and ↓ in a number field change the value by one step, or by 10 steps with Shift.
- A changed field is highlighted, shows its previous value (`was 10`) and has a **Revert** button that restores it.
- An invalid value is highlighted in red, and the explanation appears under the field and in the **Problems** tab. Click a problem to jump to its field. You cannot save while there are errors.
- If the project has a validator (`validateCommand` in `balance-editor.json`), the editor also checks rules across files, for example that an item refers to an existing enemy.
- Lists have **Add item**, **Move up**, **Move down** and **Remove** buttons.
- For maps of entities (all enemies, all items), the **Form / Table** switch shows every entity in one table so you can compare them. An empty grey cell means the entity does not have that parameter. Click a nested list in the table to open it as a normal form.

### Search and filters

- **Search** looks in parameter names, their paths and values. Esc clears the search.
- **Changed** shows only changed fields, **Errors** only fields with errors.
- The section buttons show only the chosen sections.
- Filters combine: for example, **Changed** plus one section shows only the changes in that section.
- **Expand all**, **Collapse all** and **Collapse others** open and close sections. The editor remembers what was open.

### Saving

- **Save all** (or Ctrl + S) writes every changed section to its file. Before writing, the editor validates the whole config again. The status line then shows `Saved … to the project.`
- **Discard all** drops all unsaved edits.
- **Download <section>.json** downloads the file of the section you are in. You rarely need it, since Save all already writes to the project.
- If you close the tab with unsaved edits, the browser asks first.
- If a file changed on disk while the editor was open (for example, you pulled from Git), saving stops with `… changed on disk. Reload the editor before saving again.` Reload the page and make your edits again.

### Keyboard shortcuts

Open the list with the **Shortcuts** button or the `?` key.

| Keys          | Action                                   |
| ------------- | ---------------------------------------- |
| Ctrl + S      | Save all                                 |
| / or Ctrl + F | Search                                   |
| Esc           | Clear search                             |
| ↑ / ↓         | Change a number by a step, 10 with Shift |
| Alt + ←       | Collapse the current section             |
| Alt + →       | Expand the current section               |
| ?             | Keyboard shortcuts                       |

## Editor inside a game

JS games can embed the same form with `mountBalanceForm` (see the README). There, **Apply live** hands the edited values to the running game and **Reset live** returns the game to its original values while keeping your edits in the form. Nothing is saved to the project files. To keep the values, enter them in the standalone editor and click **Save all**, or download the section with **Download** and pass the file on. Your project's docs say how to open the in-game editor.

## Google Sheets

You can export the values to a shared Google spreadsheet, edit them there with your team, and import them back into the editor. The spreadsheet is for numbers only: change the structure (new entities, list items) in the editor.

### Once: connecting

One person sets up the Google Cloud project and the spreadsheet following [Google Sheets setup](google-sheets-setup.md). From them you need:

- your Google account added to the project's **Test users**, and edit access to the spreadsheet;
- the **OAuth client ID** (`1234567890-….apps.googleusercontent.com`) and the **API key** (starts with `AIza`). They are not passwords, but do not commit them.

Then:

1. Start the standalone editor and open exactly `http://127.0.0.1:8081`, not `localhost`, or Google refuses to sign you in.
2. In the top bar, paste the **OAuth client ID** and **API key** and click **Connect**. The editor remembers them in this browser. Click **Google keys** to change them.
3. Click **Spreadsheet: choose…**, sign in to Google, allow access, and pick the shared spreadsheet. If someone else created it, it is under **Shared with me**. The spreadsheet name appears on the button, and **Open in Google Sheets** next to it opens the spreadsheet in a new tab.

On first sign-in Google may warn that the app is not verified: click **Continue**. If you see `Error 403: access_denied`, your account is not in **Test users**: ask the person who set up the project.

### Export and Import

Both buttons work with the saved state of the files. While the editor has unsaved edits they are disabled: click **Save all** or **Discard all** first.

- **Export to Google Sheets** writes the saved config to the spreadsheet and overwrites its values. If the spreadsheet has someone's edits that are not in your files, the editor lists them and asks before overwriting. Click **Cancel** if you want to bring them in with Import first.
- **Import from Google Sheets** brings the spreadsheet edits into the editor. They appear as normal changed fields and in the **Changes** tab: review them and click **Save all**. Nothing is written to the files before that, and Import does not change the spreadsheet.

### How the spreadsheet is laid out

- Each map of entities and each list of objects gets its own tab, with one row per entity and one column per parameter, like the editor's table view. Single parameters of all sections are collected in the **Settings** tab.
- Hover a column header to see what the parameter means.
- Change only numbers in white cells. Do not change headers or the ID, #, Kind, Domain and Parameter columns, and do not delete rows: the editor uses them to know what goes where.
- Grey cells mean the entity does not have that parameter. Google warns if you try to edit them. Leave them empty.
- Formulas are not supported: enter a plain number.
- You can sort, filter and add your own tabs (for notes, for example); the editor leaves them alone.
- Do not touch the hidden **Export snapshot** tab: it holds the state of the last export, which Import compares the spreadsheet with.

### If Import finds problems

The editor then changes nothing and lists the problems in the **Problems** tab with the spreadsheet tab and row, for example `Settings · shop healCost: Value: blank cell.` Common cases:

- **blank cell**: the cell is empty but needs a number.
- **is not a number** or **formulas are not supported**: the cell contains text or a formula.
- **not applicable, clear the cell**: something was typed into a grey cell.
- **Missing row**, **Unknown row**, **Missing column**: a row or column was deleted or renamed.
- **conflicts with local**: the value changed both in the spreadsheet and in your files since the last export, and the editor does not know which one is right. Set the cell to the right value, or Export so the spreadsheet matches your files.

Fix the spreadsheet and click Import again.

### Recommended workflow

1. Before editing in the spreadsheet: pull the latest project, open the editor and **Export**.
2. The team edits numbers in the spreadsheet.
3. **Import** → review the edits in **Changes** → **Save all**.
4. **Export** right away, so the spreadsheet and its snapshot match the files. Otherwise editing the same cell in the spreadsheet again causes a conflict.
5. Commit the changed data files.
