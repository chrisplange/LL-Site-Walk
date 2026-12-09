# LikeNew — offline site survey app

Drop pins on a site plan, add photos and notes at each pin, and share a PDF report. After the first install it runs with no internet at all. Surveys save on the device and, on Cloudflare hosting with sync, follow each person's sign-in.

**Using the app?** The [how-to guide](https://chrisplange.github.io/likenew/guide.html), with pictures, is also in the app: ⚙ on the Surveys screen → **How to use**. It works with no signal.

## 1. Host it once (you, about 10 minutes)

The app is a folder of static files. It needs to live at an **https://** address, because phones only allow offline mode on secure sites. It needs no server and no database: surveys are stored on each phone. Survey data only leaves the phone when someone shares a report or a survey file, or turns on sync (below).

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
   - **Zooming in:** pinch or use **+**. Sheets loaded from a PDF stay sharp all the way to 32×: once you zoom past the stored picture, the part of the plan on screen is redrawn from the PDF (it sharpens a moment after you stop moving). Sheets from an image zoom to 8×.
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

## Moving a survey to another device

1. On the device that has the survey, open it and go to **Survey settings → Export survey file**. This packs the plan sheets, pins, photos, arrows and labels, dimensions and notes into one `.sitewalk` file.
2. Tap **Share…** and AirDrop it, save it to Files, or email it. (**Save / open** saves it without the share sheet.)
3. On the other device, open LikeNew, tap **Import** on the Surveys screen and pick the file.
   - If that survey isn't on the device yet, it's added.
   - If it is, you choose **Replace** (the file overwrites the copy on this device) or **Keep both** (the file comes in as "… (copy)").

**Many surveys at once:** on the Surveys screen, **Export all surveys** packs every survey into its own `.sitewalk` file and hands them over in batches (up to 10 surveys or about 100 MB at a time; tap **Next batch** for the rest). Save them to Files, then on the other device tap **Import** and select all the files together. Surveys already on that device are skipped.

Without sync, finish a survey on one device before carrying on with it on the other. Otherwise edits made on both sides won't merge. A `.sitewalk` file can be imported any number of times, so it also works as a backup.

## Good to know

- **Data lives only on that phone** unless sync is on. If the app is deleted from the Home Screen, its surveys go with it. Share the report or export the survey file before you remove the app or switch phones.
- **Use the Home Screen icon, not a Safari tab.** iPhone can clear data for websites that haven't been opened in a while, but it doesn't do that for installed Home Screen apps.
- **Updating the app:** phones check for updates whenever the app is opened or brought back to the screen with a signal, and switch to the new version on their own (after you close any pin or photo you have open). Existing surveys are kept. The version number is shown at the bottom of the Surveys screen.

## Where the code comes from

LikeNew is built from the same code as Lumber & Light's other survey app, with its own name, and it keeps its surveys and settings apart from it. The files here are the build: they're replaced in full each time, so make changes in the shared code and build again (its README, under **Brands**, has the steps). Surveys saved by LikeNew 1.4.1 open unchanged in this version.
