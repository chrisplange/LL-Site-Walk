/* Observer Drive backup helper: a Cloudflare Worker.
   It holds the long-lived Google permission (refresh token) so the app never has to sign in again, and hands the
   app short-lived access passes. Photos and survey files never pass through here: the app uploads straight to Drive.

   Settings (Workers → this worker → Settings → Variables and Secrets):
     GOOGLE_CLIENT_ID      text    the OAuth client ID (Web application) from Google Cloud
     GOOGLE_CLIENT_SECRET  secret  that client's secret
     ALLOWED_ORIGINS       text    the app's address(es), comma-separated, e.g. https://chrisplange.github.io
   Binding: a KV namespace bound as DRIVE_KV.

   Sign-in
     The app makes a secret (the verifier) and keeps it. It opens Google by POSTing a form to /auth/start with
     id = sha256(verifier). Browsers always say which site sent a form POST, so only the app's own page can start a
     sign-in: a link or another website cannot. Each id is used once. When Google comes back, the result is held under
     that id, and /pair gives it out only to whoever sends the verifier itself, which never leaves the device.

   Endpoints
     POST /auth/start  (form: id)       send the user to Google; only from the app's page
     GET  /auth/callback                Google comes back here; holds the result; shows "Connected" or what went wrong
     POST /pair   {verifier}            the app collects its device key once sign-in has finished
     POST /token  (Bearer <device key>) → { access_token, expires_in }
     POST /forget (Bearer <device key>) this device stops using the permission; other devices keep theirs */

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const PAIR_TTL = 15 * 60;            // seconds a sign-in may take
const KEEP_TTL = 5 * 60;             // a collected result can be collected again for this long (a reply lost on the way)
const ID_RE = /^[A-Za-z0-9_-]{32,128}$/;
const norm = s => s.trim().replace(/\/+$/, '').toLowerCase();

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = norm(req.headers.get('Origin') || '');
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(norm).filter(Boolean);
    const okOrigin = !!origin && origin !== 'null' && allowed.includes(origin);
    const cors = req.headers.get('Origin') ? { 'Access-Control-Allow-Origin': req.headers.get('Origin'), 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {};
    // Error replies carry CORS headers too, so the app can say "not set up for this site" instead of waiting.
    // Successful replies only ever go to an allowed site.
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(okOrigin || status >= 400 ? cors : {}) } });
    try {
      if (req.method === 'OPTIONS') return new Response(null, { status: okOrigin ? 204 : 403, headers: okOrigin ? cors : {} });
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.DRIVE_KV) return url.pathname.startsWith('/auth/') ? page('The backup helper is not set up yet (its Google settings or storage are missing).', 500) : json({ error: 'not_configured' }, 500);
      const KV = env.DRIVE_KV, redirect = url.origin + '/auth/callback';
      const hold = (id, o) => KV.put('pair:' + id, JSON.stringify(o), { expirationTtl: PAIR_TTL });

      if (url.pathname === '/auth/start') {
        if (req.method !== 'POST' || !okOrigin) return page('Open Observer and start from ⚙ → Google Drive → Connect.', 403);
        const id = String((await req.formData().catch(() => null))?.get('id') || '');
        if (!ID_RE.test(id)) return page('That sign-in request is not valid. Go back to Observer and tap Connect again.', 400);
        if (await KV.get('used:' + id)) return page('This sign-in was already started. Go back to Observer and tap Connect again.', 400);
        const state = rand();
        await KV.put('used:' + id, '1', { expirationTtl: PAIR_TTL });
        await KV.put('state:' + state, id, { expirationTtl: PAIR_TTL });
        const g = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        g.search = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: 'code', scope: SCOPE,
          access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state }).toString();
        return new Response(null, { status: 303, headers: { Location: g.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
      }

      if (req.method === 'GET' && url.pathname === '/auth/callback') {
        const state = url.searchParams.get('state') || '', code = url.searchParams.get('code') || '';
        const id = ID_RE.test(state) ? await KV.get('state:' + state) : null;
        if (!id) return page('This sign-in has expired. Go back to Observer and tap Connect again.', 400);
        await KV.delete('state:' + state);
        if (await KV.get('pair:' + id)) return page('This sign-in has already finished. Go back to Observer.', 400);
        if (url.searchParams.get('error') || !code) {
          await hold(id, { error: url.searchParams.get('error') === 'access_denied' ? 'access_denied' : 'cancelled' });
          return page('Drive access was not given. You can close this page.', 200);
        }
        let t;
        try { t = await google({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirect, grant_type: 'authorization_code' }); }
        catch (e) { await hold(id, { error: 'exchange' }); return page('Google could not finish the sign-in. Go back to Observer and tap Connect again.', 502); }
        if (!String(t.scope || '').split(' ').includes(SCOPE)) {
          await hold(id, { error: 'scope' });
          return page('Observer needs permission to save its files to your Drive. Go back and tap Connect again, and leave the Drive box ticked.', 200);
        }
        if (!t.refresh_token) { await hold(id, { error: 'no_refresh' }); return page('Google did not grant lasting access. Go back to Observer and tap Connect again.', 502); }
        // The lasting permission waits here, short-lived, until the app collects it; an abandoned sign-in simply expires.
        await hold(id, { key: rand(48), rt: t.refresh_token, access_token: t.access_token, expires_in: t.expires_in });
        return page('Connected. Go back to Observer: backups start in a moment. You can close this page.', 200, true);
      }

      if (req.method === 'POST' && url.pathname === '/pair') {
        if (!okOrigin) return json({ error: 'origin' }, 403);
        const { verifier } = await req.json().catch(() => ({}));
        if (!ID_RE.test(verifier || '')) return json({ error: 'bad_pair' }, 400);
        const id = await sha(verifier), v = await KV.get('pair:' + id);
        if (!v) return json({ pending: true });
        const o = JSON.parse(v);
        if (o.error) return json({ error: o.error }, 403);
        if (o.rt) {                                                        // first collection: the device key starts working
          await KV.put('dev:' + await sha(o.key), JSON.stringify({ rt: o.rt, at: Date.now() }));
          delete o.rt; await KV.put('pair:' + id, JSON.stringify(o), { expirationTtl: KEEP_TTL });
        }
        return json({ key: o.key, access_token: o.access_token, expires_in: o.expires_in });
      }

      if (req.method === 'POST' && (url.pathname === '/token' || url.pathname === '/forget')) {
        if (!okOrigin) return json({ error: 'origin' }, 403);
        const key = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
        if (!ID_RE.test(key)) return json({ error: 'no_key' }, 401);
        const id = 'dev:' + await sha(key), rec = await KV.get(id);
        if (url.pathname === '/forget') { if (rec) await KV.delete(id); return json({ ok: true }); }
        if (!rec) return json({ error: 'unknown_key' }, 401);
        const t = await google({ refresh_token: JSON.parse(rec).rt, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, grant_type: 'refresh_token' }).catch(e => e);
        if (t instanceof Error) {
          if (t.code === 'invalid_grant') { await KV.delete(id); return json({ error: 'revoked' }, 401); } // access removed in Google Account
          return json({ error: 'google', message: t.message }, 502);
        }
        return json({ access_token: t.access_token, expires_in: t.expires_in });
      }
      return json({ error: 'not_found' }, 404);
    } catch (e) {
      return json({ error: 'server', message: String(e && e.message || e) }, 500);
    }
  }
};

async function google(params) {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  const o = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(o.error_description || o.error || 'Google said ' + r.status); e.code = o.error; throw e; }
  return o;
}
function rand(n = 32) { const b = new Uint8Array(n); crypto.getRandomValues(b); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
async function sha(s) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join(''); }
function page(msg, status, ok) {
  const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Observer · Google Drive</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f4f1;color:#2b2927;font:17px/1.45 -apple-system,system-ui,sans-serif">
<main style="max-width:420px;padding:28px;text-align:center"><p style="font-size:34px;margin:0 0 8px">${ok ? '✓' : '!'}</p><p>${esc(msg)}</p></main>
${ok ? '<script>setTimeout(function(){try{window.close()}catch(e){}},1200)</script>' : ''}`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' } });
}
