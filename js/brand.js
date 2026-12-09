/* Brand: the app's name, report branding, the names its data is saved under, and the Google Drive helper.
   The one module that differs between brands: tools/build-brand.mjs swaps in brands/<brand>/brand.js, and sets the
   brand's name, theme key and cache name in index.html, manifest.webmanifest and sw.js (see README → Brands). */

const BRAND = {
  name: 'Observer',
  /* Report header/footer text. Set `site` to a web address to show it in the footer. */
  tagline: 'Site survey report', site: '', logo: 'brand/ll-logo.svg',
  /* Where surveys and settings are saved on the device. Never change these once people use the app:
     their surveys stay under the old names and the app would open empty. */
  db: 'sitewalk',      // IndexedDB database
  lsPrefix: ''         // put before every localStorage key (the theme key is in index.html)
};
/* Google Drive backup (see README → Google Drive backup). Empty = feature off.
   DRIVE_WORKER: the Cloudflare Worker's address (sign in once, never expires). Or, without a worker,
   DRIVE_CLIENT_ID: the OAuth client ID alone (sign in again each hour). The worker wins if both are set. */
const DRIVE_WORKER = 'https://observer-drive.chrisplange.workers.dev';
const DRIVE_CLIENT_ID = '';

export { BRAND, DRIVE_CLIENT_ID, DRIVE_WORKER };
