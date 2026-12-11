# Google Sheets setup

The standalone Balance Editor exchanges values with one shared Google spreadsheet; see [the user guide](user-guide.md#google-sheets) for how to use it. Every collaborator signs in with their own Google account. The editor requests only the `drive.file` scope, which reaches only the spreadsheet picked in Google Picker.

## One-time project setup

Someone with access to the [Google Cloud console](https://console.cloud.google.com/) does this once. Menu paths below match the console as of December 2026. If a menu item is missing, type its name into the console search bar at the top.

### 1. Project

1. Open the project picker at the top of the console, next to the Google Cloud logo.
2. Click **New project**, enter a name such as `my-game-balance`, and click **Create**. Or select an existing project.
3. Make sure the selected project is shown at the top before you continue. Everything below happens inside it.

### 2. APIs

1. Go to **Menu ☰ → APIs & Services → Library**.
2. Search for **Google Sheets API**, open it, and click **Enable**.
3. Go back to the library, search for **Google Picker API**, open it, and click **Enable**.

The Drive API is not needed.

### 3. Consent screen (Google Auth Platform)

1. Go to **Menu ☰ → Google Auth Platform → Branding**.
2. If you see **Google Auth Platform not configured yet**, click **Get started** and walk through the wizard:
   1. **App information.** Set **App name**, for example `My Game Balance editor`, and choose your email as **User support email**. Click **Next**.
   2. **Audience.** Choose **External**. Pick **Internal** only if every collaborator is in the same Google Workspace organisation as the project; personal Gmail accounts need **External**. Click **Next**.
   3. **Contact information.** Enter your email. Click **Next**.
   4. **Finish.** Agree to the Google API Services User Data Policy, click **Continue**, then **Create**.
3. Go to **Google Auth Platform → Data Access → Add or remove scopes**.
   1. Find `https://www.googleapis.com/auth/drive.file` in the list ("See, edit, create, and delete only the specific Google Drive files you use with this app"), or paste it under **Manually add scopes** and click **Add to table**.
   2. Click **Update**, then **Save** on the Data Access page.
4. If the audience is **External**: go to **Google Auth Platform → Audience**. Leave **Publishing status** at **Testing**. Under **Test users**, click **Add users**, enter the Google account of every collaborator, including your own, and click **Save**. Only these accounts can sign in; add new collaborators here later.

`drive.file` is a non-sensitive scope, so the app does not need Google verification. In testing mode, Google shows an "app is not verified" warning on first sign-in; click **Continue**.

### 4. OAuth client

1. Go to **Google Auth Platform → Clients** and click **Create client**.
2. Set **Application type** to **Web application** and **Name** to, for example, `Balance editor`.
3. Under **Authorized JavaScript origins**, click **Add URI** and enter exactly `http://127.0.0.1:8081`, with no trailing slash and no path. Google compares the host and port, and `localhost` is not the same as `127.0.0.1`. That is why the editor fails with `EADDRINUSE` instead of moving to another port when 8081 is busy. If you start it with `--port`, use that port here and in step 5.
4. Leave **Authorized redirect URIs** empty, and leave the AI agent option off.
5. Click **Create**, then copy the **Client ID** (`123456789012-….apps.googleusercontent.com`). The editor does not use the client secret.

Changes to origins can take a few minutes to take effect.

### 5. API key for Google Picker

1. Go to **Menu ☰ → APIs & Services → Credentials**.
2. Click **Create credentials → API key**. Copy the key (`AIza…`) from the dialog, then open the key to edit it, using **Edit API key** or the key's name in the list.
3. Under **Application restrictions**, choose **Websites** and add the referrer `http://127.0.0.1:8081/*`.
4. Under **API restrictions**, choose **Restrict key** and tick only **Google Picker API**.
5. Click **Save**.

The editor passes the project number to the Picker, which is the numeric part of the client ID before the first `-`, so that `drive.file` grants the picked file to this app. The client ID and API key must therefore come from the same Cloud project.

### 6. Spreadsheet

1. In [Google Sheets](https://sheets.google.com/), create an empty spreadsheet, for example `My Game balance`.
2. Click **Share** and add every collaborator as **Editor**.
3. Send each collaborator the client ID and API key from steps 4 and 5. They are not secret in the way passwords are, since they only work from `http://127.0.0.1:8081` and only reach files the user picks, but don't commit them.

## Each collaborator

1. Start the standalone editor and open the editor at `http://127.0.0.1:8081`, not `localhost`.
2. In the toolbar, enter the **OAuth client ID** and **API key** from steps 4 and 5, and click **Connect**. The editor keeps them in this browser; click **Google keys** to change them.
3. Click **Spreadsheet: choose…**, sign in, allow access, and pick the shared spreadsheet. It is under **Shared with me** if someone else created it. The editor remembers the choice in this browser; click the button again to pick a different file.

If sign-in fails:

- **Error 400: origin_mismatch**: the page is not at exactly `http://127.0.0.1:8081`, or the origin in step 4 has a typo or hasn't taken effect yet.
- **Error 403: access_denied**: your account is not in **Test users** (step 3.4); the screen says the app "has not completed the Google verification process". Owners need to be added too.
- **The Picker says the API key is invalid, or shows nothing**: the Picker API is not enabled (step 2), or the key restrictions in step 5 don't match.

## Export and Import

Both buttons work with the saved config, so they are disabled until you **Save all** or **Discard all**.

- **Export to Google Sheets** writes the saved config to the spreadsheet. If someone edited values in the sheet that are not in your saved config, the editor lists them and asks before overwriting.
- **Import from Google Sheets** merges the sheet edits into the draft. They show up as changed fields and in **Changes**; review them and click **Save all** to write the JSON files. Nothing reaches disk before that, and the spreadsheet is not changed.
- If a sheet value conflicts with a local change made since the last export, or a cell is not a plain number, Import lists the problems under **Problems** by tab and row and leaves the draft as it was. Fix the cells, or Export to replace the sheet with the saved config.
- Export after **Save all** to share your saved values with the sheet and avoid conflicts on later imports.

## What the editor writes

- One tab per map of entities or list of objects, plus **Settings** for single parameters. Header cells carry the field descriptions as notes.
- Grey cells are fields an entity does not have. They have a warning-only protection, and import rejects values typed into them.
- A hidden **Export snapshot** tab holds the exported config, which import uses as the base of its merge. Do not edit it.
- Warning-only protection lets every collaborator export, sort and filter. Sheets shows a warning before anyone edits a protected cell.
- Other tabs, such as notes, are left alone.
