/* Brand: the app's name, report branding, the names its data is saved under, and the Google Drive helper.
   The one module that differs between brands: tools/build-brand.mjs swaps in brands/<brand>/brand.js, and sets the
   brand's name, theme key and cache name in index.html, manifest.webmanifest and sw.js (see the shared code's README → Brands). */

const BRAND = {
  name: 'LikeNew',
  /* Report header/footer text. Set `site` to a web address to show it in the footer. */
  tagline: 'Site survey report', site: '', logo: 'brand/ll-logo.svg',
  /* Where surveys and settings are saved on the device. Never change these once people use the app:
     their surveys stay under the old names and the app would open empty. */
  db: 'likenew',       // IndexedDB database
  lsPrefix: 'likenew.' // put before every localStorage key (the theme key is in index.html)
};
/* Google Drive backup: off for LikeNew. */
const DRIVE_WORKER = '';
const DRIVE_CLIENT_ID = '';

export { BRAND, DRIVE_CLIENT_ID, DRIVE_WORKER };
