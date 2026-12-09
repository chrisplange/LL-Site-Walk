# Observer — offline site survey app

Drop pins on a site plan, add photos and notes at each pin, and share a PDF report. After the first install it runs with no internet at all. Surveys save on the device and, on Cloudflare hosting with sync, follow each person's sign-in.

**Using the app?** A how-to guide with pictures is built in: ⚙ on the Surveys screen → **How to use**. It works with no signal.

## 1. Host it once (you, about 10 minutes)

The app is a folder of static files. It needs to live at an **https://** address, because phones only allow offline mode on secure sites. It needs no server and no database: surveys are stored on each phone. Survey data only leaves the phone when someone shares a report or a survey file, or turns on one of the optional extras below (sync, Google Drive backup).

**Team sign-in and sync (Cloudflare):** the app can also be hosted on Cloudflare behind a team sign-in, with a sync server. That setup needs two files that aren't in this repository: the sync server (`_worker.js`) and its setup guide (`CLOUDFLARE-SETUP.md`). See **Sync and sharing** below. The options here give you the app on its own, which works fully on each device.

**Option A — Netlify (easiest)**
1. Unzip this folder.
2. Sign up for a free account at netlify.com, then open **Add new site → Deploy manually**.
3. Drag the unzipped folder (the one with `index.html` directly inside it) onto the page.
4. Netlify gives you an address like `https://something.netlify.app`. You can rename the site under Site settings.

**Option B — GitHub Pages**
1. Create a repository (it can be private if your GitHub plan supports private Pages), and upload the *contents* of this folder.
2. Go to Settings → Pages → Deploy from branch → `main` / root.
3. Your address is `https://<account>.github.io/<repo>/`.

**Option C — any other web host**
Any web server that serves static files over HTTPS works. Copy the folder contents to it.

## 2. Install on each phone (each person, 1 minute, needs a signal)

**iPhone:** Open the address in **Safari**, tap **Share**, then **Add to Home Screen**. Always open the app from that icon.
**Android:** Open the address in **Chrome** and tap **Install app**, or use the ⋮ menu → **Add to Home screen**.

**Which phones:** iPhones need **iOS 16.4 or later** (iPhone 8, iPhone X, iPhone SE 2nd generation and newer, once updated). Check under Settings → General → About → iOS Version. On older iOS the app still opens, but PDF plans won't load: the PDF reader (pdf.js) needs iOS 16.4. Image plans and surveys without a plan still work. On Android, keep Chrome up to date.

Wait until the label at the top right says **Ready**. From then on it works with no signal.

## 3. On site

1. **+ New survey** → name the site → choose **I have a plan** or **No plan**.
   - **With a plan:** **Load plan** (a PDF or an image). For a multi-page PDF, tap every sheet your walk covers, then **Add**. Then tap **+ Drop pin** (the big button at the bottom of the screen) and tap where you're standing on the plan.
   - **Several sheets:** tabs above the plan switch between sheets, and each pin goes on the sheet you're looking at. **+ Sheet** adds another sheet any time. Rename or remove sheets under Survey settings → Plan sheets. Pin numbers run continuously across all sheets, and tapping a pin in the list jumps to its sheet.
   - **Zooming in:** pinch or use **+**. Sheets loaded from a PDF stay sharp all the way to 32×: once you zoom past the stored picture, the part of the plan on screen is redrawn from the PDF (it sharpens a moment after you stop moving). Sheets from an image, or loaded before v2.2.0, zoom to 8×. To make an older PDF sheet sharp, use **Survey settings → Replace this sheet** with the same PDF; its pins stay where they are.
   - **No plan:** there's no plan window. Tap **+ New pin** (bottom of the screen) at each spot and type the location name.
2. **Take photo** / **Add from library**, then fill in the location and notes. Everything saves as you type. Each new pin starts with a blank location; locations you've already used appear as quick-pick buttons.
   After **Take photo**, the new photo opens with a name box under it. Type a name (or leave it blank) and tap **Close**. To name or rename a photo later, tap it and use the same box (for example "Rack front"). The name shows on the thumbnail and under the photo in the report.
   To point something out in a photo, open it and tap **Markup**. Drag from where an arrow should start to the thing it points at (or just tap for a quick arrow); **+ Text** adds a label, and the round button picks a colour (red, yellow, green, blue, white or black). Tap an arrow or label to move it, drag its dots to resize it, or **Delete** it; ↶ and ↷ undo and redo. Tap **Done** to finish. Arrows and labels show in the report; the original photo is never altered. On a computer: ⌘Z / Ctrl+Z undoes, Backspace deletes, and with the photo selected (Tab) **[** and **]** pick a mark, the arrow keys move it, Option/Alt+arrows turn an arrow, **+** and **−** resize, **A** adds an arrow and **T** a label.
   **Room dimensions** (optional): open **Room dimensions** under Notes for Width, Depth and Ceiling height boxes. Dimensions are in feet: type a plain number such as `24`, or feet and inches such as `24' 6"`. Filled-in dimensions show in the pin list, the report's pin summary (a Room column appears when any pin has them), the Issues list and each pin's details.
   **Pin in the wrong spot?** Open the pin and tap **Move pin** (bottom of its details), then tap the right spot on the plan. Photos, notes and everything else stay with the pin. To move it to another sheet, switch sheets with the tabs before you tap. **Cancel moving** at the bottom of the screen leaves it where it was. A pin that isn't on the plan yet (for example one added before the plan was loaded) shows **Place on plan** instead.
3. Tick **Issue** (next to **Add from library**) on any pin that's a problem. Its pin turns red, and the report lists it under **Issues**.
   On an iPad (or any large screen) held in landscape, the plan and **+ Drop pin** sit on the left and the list of pins on the right.
4. GPS is off by default. Turn on **Record GPS with each new pin** in Survey settings to save a location fix with each new pin (works offline too).
5. The **share** button (top right, beside the survey name) makes the PDF report; the message at the bottom shows how far it has got. Each pin that has photos starts on a new page. Every placed pin includes a close-up of the plan around its pin (adjust `SNIP_FRACTION` in `js/report.js` to show more or less of the sheet). Then tap **Share…** to send it to Mail, Teams, Files or AirDrop. If you're offline, save it to Files and send it later.
6. Once the report is shared, delete the survey (Survey settings → Delete survey) to free up space.

## Sync and sharing (Cloudflare hosting with sync turned on)

**The sync server isn't in this repository.** The app has the sync code (`js/sync.js`), but it needs a server (`_worker.js`, run on Cloudflare Pages) and setup steps (`CLOUDFLARE-SETUP.md`) that were never added here. Without that server, sync stays switched off and none of this section applies. If you have those files, add them to the repository and this section describes what you get.

When the app is hosted on Cloudflare with sync set up, surveys follow your sign-in:

- **Your surveys on all your devices.** Everything still saves on the device first and works with no signal. Changes upload when there's a signal: when the app opens, when you go back to the Surveys list, and a few seconds after an edit. The line under **Surveys** shows the state (**Synced 10:41 AM**, **2 changes waiting to sync**, **Offline**). **Sync now** forces it.
- **Private by default.** Only you see your surveys.
- **Public.** In **Survey settings**, tick **Public** to share a survey with the whole team, read-only. It appears for them under **Team surveys**. They can look through it and build the report but can't change it. Untick it to make it private again.
- **Same survey changed on two devices before they synced:** nothing is lost. The first device to sync keeps the survey, and the other device's version is saved as "… (copy from this device)".
- **Deleting** a synced survey deletes it on all your devices and in your account.
- **Automatic clean-up.** A survey is deleted everywhere 30 days after its last change. In the final week the Surveys screen shows a warning with **Keep 30 more days**, and the survey shows **Deletes in N days**. Build the report or export the survey file first if you need to keep it longer.

Hosted anywhere else (GitHub Pages, Netlify), the app works on the device only, as below.

## Google Drive backup (optional)

Once it's set up, **⚙ → Google Drive** in the app saves every survey to an **Observer Backups** folder in your Google Drive. It runs whenever the app is open and something changed: after a short pause in editing, and at least every 3 minutes during a long walk. There's one `.sitewalk` file per survey, updated in place and renamed when the survey is. To restore a survey, download its file from Drive and tap **Import** in the app. You can also turn on **Also save the PDF report of the open survey**.

- Backups only run while the app is open, because the surveys live on the device.
- The app asks only for access to files it creates (`drive.file`). It can't see anything else in your Drive.
- If a backup file is deleted or binned in Drive, the app makes a fresh one. Using a second device, or disconnecting and reconnecting, reuses the existing files instead of making duplicates.
- **Disconnect** stops backups on that device. Other devices signed in to the same Google account carry on. Files already in Drive stay there, and deleting a survey in the app doesn't delete its backup. To remove the app's access everywhere, use **Security → Third-party connections** in your Google Account.

There are two ways to run it. **With the small Cloudflare helper (recommended)** you sign in once on each device and it keeps working. **Without it**, Google's sign-in for a browser app lasts an hour, so the app shows **Drive backup is paused · Sign in** and needs a tap to carry on. The helper is a free Cloudflare Worker (`drive-worker/worker.js` in this repo): it keeps the lasting Google permission and hands the app short passes. Photos and survey files go straight from the device to Drive, never through it.

### Step 1: Google Cloud (about 10 minutes)

1. Go to [console.cloud.google.com](https://console.cloud.google.com), sign in with the Google account that should hold the backups, and create a project (for example `Observer`).
2. Under **APIs & Services → Library**, find **Google Drive API** and click **Enable**.
3. Open **Google Auth Platform** (it may be labelled **OAuth consent screen**):
   - **Branding:** app name `Observer` and your email.
   - **Audience:** choose **External**, then click **Publish app**. Publishing the `drive.file` scope doesn't need Google's review. Leave it in **Testing** only if you must; Google then signs the helper out every 7 days, and only accounts listed under **Test users** can connect.
   - **Data access:** add the scope `https://www.googleapis.com/auth/drive.file`.
4. Under **Clients**, click **Create client**, then:
   - **Application type:** Web application.
   - **Authorized JavaScript origins:** the site's address without a path, for example `https://chrisplange.github.io`.
   - **Authorized redirect URIs** (helper only): `https://YOUR-WORKER.workers.dev/auth/callback`. You'll know the exact address after Step 2; come back and add it then.
5. Keep the **Client ID** (ends in `.apps.googleusercontent.com`) and, for the helper, the **Client secret**.

### Step 2: The Cloudflare helper (about 10 minutes, free)

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), go to **Workers & Pages → Create → Create Worker**, name it (for example `observer-drive`) and click **Deploy**. Note its address, like `https://observer-drive.YOUR-NAME.workers.dev`.
2. Click **Edit code**, replace everything with the contents of `drive-worker/worker.js`, and click **Deploy**.
3. Go to **Storage & Databases → KV → Create**, and name it `observer-drive`.
4. Back in the Worker, go to **Settings → Bindings → Add → KV namespace**: variable name `DRIVE_KV`, namespace `observer-drive`.
5. In **Settings → Variables and Secrets**, add:
   - `GOOGLE_CLIENT_ID` (Text): the client ID from Step 1.
   - `GOOGLE_CLIENT_SECRET` (Secret): the client secret from Step 1.
   - `ALLOWED_ORIGINS` (Text): the app's address, for example `https://chrisplange.github.io`. Separate several with commas.
6. Add `https://YOUR-WORKER.workers.dev/auth/callback` to the client's **Authorized redirect URIs** in Google Cloud (Step 1.4).

The free plan allows 100,000 requests and 1,000 stored writes a day. Each backup uses a request or two, and each sign-in uses about five writes.

**Signing in on an iPhone home-screen app.** After Google, the sign-in page shows a 10-character code with a **Copy code** button. Paste it into Observer to finish, once per device. On a computer the app picks the code up by itself. The code is what keeps a sign-in link someone else made from giving them access: it reaches only the browser that signed in. The code is too long to guess, and wrong codes are limited to 3 tries.

If you change the helper's code, paste the new `drive-worker/worker.js` into **Edit code** and click **Deploy** again.

### Step 3: Turn it on in the app

Put the Worker's address in `DRIVE_WORKER` (Observer uses `https://observer-drive.chrisplange.workers.dev`) in `js/brand.js`, then change `VERSION` in `sw.js` and publish. Without the helper, put the client ID in `DRIVE_CLIENT_ID` instead. Neither value is a secret. Until one of them is filled in, the Google Drive option doesn't appear in the app.

To remove the app's access later from Google's side, use **Security → Third-party connections** in your Google Account; the app then shows **Reconnect**.

### Team backup (optional, needs the helper)

Colleagues can back up into a folder in **your** Google Drive, without signing in to Google themselves. Each person gets their own folder inside **Observer Team Backups**, named after them. They can only add files to their own folder; they can't see your Drive or each other's files.

1. In Cloudflare, open the helper: **Settings → Variables and Secrets → Add**. Type **Text**, name `TEAM_OWNER_EMAIL`, value: the Google address that owns the team folder. Click **Deploy**.
2. In the app, connect Google Drive with that account, then **⚙ → Google Drive → Team backup… → Set up the team folder**.
3. Type a colleague's name and tap **Create invite**. Send them the code (it works once, for 7 days).
4. On their phone they install Observer and tap **⚙ → Google Drive → Join a team with an invite code**.

Good to know:
- Keep Google Drive connected on at least one of your devices. If you disconnect everywhere, team backups pause until you connect again; colleagues stay in the team.
- **Remove** in the team screen stops a person's backups. An upload Google had already started for them can still finish, so to be sure, also bin their folder in Drive.
- Each upload is one survey file or report, at most 300 MB, and each person can add at most 300 new files a day.
- Changing `TEAM_OWNER_EMAIL` closes the current team. Colleagues then need new invites.
- To restore a colleague's survey, download its file from their folder and send it to them to **Import**.

## Moving a survey to another device

1. On the device that has the survey, open it and go to **Survey settings → Export survey file**. This packs the plan sheets, pins, photos, arrows and labels, dimensions and notes into one `.sitewalk` file.
2. Tap **Share…** and AirDrop it, save it to Files, or email it. (**Save / open** saves it without the share sheet.)
3. On the other device, open Observer, tap **Import** on the Surveys screen and pick the file.
   - If that survey isn't on the device yet, it's added.
   - If it is, you choose **Replace** (the file overwrites the copy on this device) or **Keep both** (the file comes in as "… (copy)").

**Many surveys at once:** on the Surveys screen, **Export all surveys** packs every survey into its own `.sitewalk` file and hands them over in batches (up to 10 surveys or about 100 MB at a time; tap **Next batch** for the rest). Save them to Files, then on the other device tap **Import** and select all the files together. Surveys already on that device are skipped.

Without sync, finish a survey on one device before carrying on with it on the other. Otherwise edits made on both sides won't merge. A `.sitewalk` file can be imported any number of times, so it also works as a backup.

## Good to know

- **Data lives only on that phone** unless Google Drive backup (or sync) is on. If the app is deleted from the Home Screen, its surveys go with it. Share the report or export the survey file before you remove the app or switch phones.
- **Use the Home Screen icon, not a Safari tab.** iPhone can clear data for websites that haven't been opened in a while, but it doesn't do that for installed Home Screen apps.
- **Report header/footer:** Set by `BRAND` in `js/brand.js` (name, tagline and an optional web address). Edit them there.
- **Updating the app:** Replace the files on the host, then change `VERSION` at the top of `sw.js` (for example `observer-2.15.1`) and `APP_VERSION` in `js/config.js` to match (a test checks they agree). `APP_VERSION` is the number shown at the bottom of the Surveys screen. From v1.7.3 on, phones check for updates whenever the app is opened or brought back to the screen with a signal, and switch to the new version on their own (after you close any pin or photo you have open). Existing surveys are kept.

## Files

| File | Purpose |
|---|---|
| `index.html` | App screens and styling |
| `js/` | App logic, one file per part of the app (see **Working on the code**) |
| `sw.js` | Offline support (caches the app on the phone) |
| `manifest.webmanifest`, `icons/` | Home Screen name and icon |
| `drive-worker/worker.js` | The Google Drive helper (a Cloudflare Worker, set up separately; see **Google Drive backup**) |
| `drive-done.html` | The page Google sign-in returns to when connecting Drive through the helper |
| `brand/`, `fonts/` | Logo and fonts, for the app and the PDF report |
| `brands/`, `tools/build-brand.mjs` | Other brands of the app, such as LikeNew, and the script that builds them (see **Brands**) |
| `vendor/` | PDF reader (pdf.js, in `vendor/pdfjs/`, which has its own README), PDF writer (jsPDF) and PDF page extractor (pdf-lib, for sharp zoom), bundled so nothing loads from the internet |

## Working on the code

There's no build step: the browser loads the files in `js/` as they are, as standard JavaScript modules (`<script type="module">`). Edit a file, refresh the page and you see the change. To try the app on your computer, run `node tests/serve.js` and open http://localhost:8080. Opening `index.html` as a file doesn't work, because browsers don't load modules from `file://`.

| File | What's in it |
|---|---|
| `js/main.js` | Entry point: starts each part of the app, then opens the Surveys screen |
| `js/config.js`, `js/brand.js` | The version; the brand: name, report branding, where data is saved, Google Drive helper |
| `js/util.js`, `js/dims.js` | Small shared helpers; room dimensions |
| `js/db.js`, `js/state.js` | Storage on the device (IndexedDB); the open survey and saving it |
| `js/list.js`, `js/survey.js` | Surveys screen; opening a survey and its long-press menu |
| `js/sheets.js`, `js/zoom.js`, `js/plan.js` | Survey screen and plan sheets; zooming (sharp zoom for PDF sheets); placing and moving pins |
| `js/stops.js`, `js/photos.js` | The pin editor; photos, photo names and markup |
| `js/settings.js`, `js/planfile.js`, `js/pdfjs.js` | Survey settings; loading a plan from a PDF or image; opening PDFs with pdf.js (loaded the first time it's needed) |
| `js/report.js`, `js/files.js` | PDF report; sharing it, and exporting and importing `.sitewalk` files |
| `js/drive.js`, `js/team.js` | Google Drive backup; team backup with invite codes |
| `js/sync.js`, `js/shell.js` | Sync server; connection status, install prompt, service worker updates |

- **Loading order.** When a module loads, it only defines things. Its event handlers are set up in its `start()` function, and `main.js` calls each module's `start()`. Modules use each other's functions freely in both directions, and this rule keeps that safe. Put new start-up code in the module's `start()`, not at the top level.
- **New files** must also be added to the `ASSETS` list in `sw.js`, or the app won't open offline.
- **Checking for mistakes.** `jsconfig.json` turns on type checking in VS Code, which underlines misspelled names, missing imports and wrong arguments. Nothing is compiled. `js/globals.d.ts` describes the libraries in `vendor/` for the checker; the browser never loads it.

### Brands

The same app also runs as **LikeNew** (chrisplange/likenew, published at chrisplange.github.io/likenew/). LikeNew isn't edited by hand: it's built from this repo, so it gets every fix and feature.

- **What differs** is in `brands/likenew/`: `brand.js` replaces `js/brand.js` (name, storage names, no Google Drive), `brand.json` holds what's read before any code runs (the offline cache name, the theme key, the Home Screen name), and `README.md` is the guide that goes with it.
- **Building:** `npm run build:likenew -- ../likenew` writes the complete LikeNew site into a checkout of the likenew repo, replacing its files (it refuses to clear a folder that isn't a LikeNew site). Commit there and open a pull request; GitHub Pages publishes `main`. Build after changing `VERSION`, so phones pick up the update.
- **The build checks itself.** It builds in a temporary folder and only replaces the likenew files once everything checks out: each name it changes must appear exactly once in `index.html` and `sw.js`, no file name or text file may mention Observer (pictures and fonts aren't read), and the version numbers must agree. It keeps `.git`, `.github` and `CNAME`, and refuses to publish changed files under the version the likenew folder already has. If you reword the parts of `index.html` it changes (title, wordmark, theme key), update the build script too; it says what it couldn't find.
- **Never change a brand's storage names** (`db`, `lsPrefix`, the theme key) once people use it: their surveys stay under the old names and the app would open empty. LikeNew uses `likenew` and `likenew.`, Observer `sitewalk` and none. Keep the database at version 1 too; then an older copy of the app can always still open it.
- **Both apps share a web address** (chrisplange.github.io), so they share the browser's storage. Each keeps its own database, settings and offline cache, reads files only from its own cache, and clears only its own old caches. Versions before Observer 2.15.0 and LikeNew 2.15.0 cleared every cache on the address when they updated, which left the other app needing a signal to open again.
- **Going back:** to undo a release, build a new, higher version from the older code. Don't put back LikeNew 1.4.1's own files: its service worker clears every cache on the address, Observer's included.
- **Google Drive** is Observer-only for now: its sign-in page (`drive-done.html`) doesn't use a brand's storage prefix, so the build refuses a brand with Drive turned on.

### Tests

The tests drive the app in real browsers through Playwright, in Chromium (Chrome's engine) and WebKit (Safari's engine, as on iPhone and iPad), for both brands: Observer from this folder, and LikeNew built fresh into `.build/likenew-site` at the start of each run. They check the things that matter most on site:

| File | What it checks |
|---|---|
| `tests/app.spec.js` | The app opens; every file is listed in `sw.js` and saved for offline use; it opens again once the site can't be reached (the test stops its own copy of the server); it carries its brand's name, one version number, and the Drive menu only where the brand has Drive |
| `tests/survey.spec.js` | Plan and no-plan surveys; dropping pins where you tap; photos; multi-page PDF plans with pins on each sheet; scanned PDF plans (JPEG 2000 and fax images), also with no signal; zooming past 8× on PDF sheets; everything still there after closing the app |
| `tests/report.spec.js` | The PDF report contains the survey, its pins, notes, room dimensions and the Issues list |
| `tests/storage.spec.js` | Each brand saves and finds surveys and settings under its own storage names; Observer and LikeNew side by side on one web address keep apart and leave each other's offline copy alone; files are never served from another or an older cache |
| `tests/upgrade-likenew.spec.js` | LikeNew 1.4.1 (in `tests/fixtures/`) updating itself to the current build, with a pin open: every survey, pin, photo, PDF plan and setting comes through, and it opens offline |
| `tests/files.spec.js` | Exporting a `.sitewalk` file and importing it back with photos intact; importing a survey that's already there; refusing a file that isn't a survey |

Any uncaught error in the app also fails a test.

To run them (needs Node.js 20 or newer):

```bash
npm install
npx playwright install chromium webkit
npm test
```

To run in one browser only, use `npm test -- --project=chromium` (or `webkit`, `likenew-chromium`, `likenew-webkit`). WebKit here is Safari's engine on Linux or macOS, not an iPhone, so a quick check on a real phone is still worthwhile for anything touch- or camera-related.

`npm run check` runs the type check over every file and prints nothing when all is well. Both run on GitHub for every push (`.github/workflows/test.yml`). When a test fails there, the run keeps a report under **Artifacts** with a step-by-step trace of what the browser saw.

`package.json`, `tests/`, `tools/` and `brands/` are for development only. The app doesn't use them, and they can be left out when copying the app to a host.
