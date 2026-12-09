/* Observer: Settings to edit per deployment: version, Drive helper, report branding. */

const APP_VERSION = '2.14.0';
/* Report header/footer text. Set `site` to a web address to show it in the footer. */
/* Google Drive backup (see README → Google Drive backup). Empty = feature off.
   DRIVE_WORKER: the Cloudflare Worker's address (sign in once, never expires). Or, without a worker,
   DRIVE_CLIENT_ID: the OAuth client ID alone (sign in again each hour). The worker wins if both are set. */
const DRIVE_WORKER = 'https://observer-drive.chrisplange.workers.dev';
const DRIVE_CLIENT_ID = '';
const BRAND = { name: 'Observer', tagline: 'Site survey report', site: '', logo: 'brand/ll-logo.svg' };

export { APP_VERSION, BRAND, DRIVE_CLIENT_ID, DRIVE_WORKER };
