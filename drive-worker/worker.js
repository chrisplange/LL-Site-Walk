/* Observer Drive backup helper: a Cloudflare Worker.
   It holds the long-lived Google permission (refresh token) so the app never has to sign in again, and hands the
   app short-lived access passes. Photos and survey files never pass through here: the app uploads straight to Drive.

   Settings (Workers → this worker → Settings → Variables and Secrets):
     GOOGLE_CLIENT_ID      text    the OAuth client ID (Web application) from Google Cloud
     GOOGLE_CLIENT_SECRET  secret  that client's secret
     ALLOWED_ORIGINS       text    the app's address(es), comma-separated, e.g. https://chrisplange.github.io
   Binding: a KV namespace bound as DRIVE_KV.

   Endpoints
     GET  /auth/start?pair=…   send the user to Google (pair: a random id the app made)
     GET  /auth/callback       Google comes back here; stores the permission; shows "Connected"
     POST /pair  {pair}        the app collects its device key once sign-in has finished
     POST /token               (Authorization: Bearer <device key>) → { access_token, expires_in }
     POST /revoke              (Authorization: Bearer <device key>) removes the permission at Google and here */

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const PAIR_TTL = 15 * 60;            // seconds a sign-in may take
const ID_RE = /^[A-Za-z0-9_-]{32,128}$/;

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const cors = allowed.includes(origin) ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {};
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors } });
    try {
      if (req.method === 'OPTIONS') return new Response(null, { status: cors['Access-Control-Allow-Origin'] ? 204 : 403, headers: cors });
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.DRIVE_KV) return json({ error: 'not_configured' }, 500);
      const redirect = url.origin + '/auth/callback';

      if (req.method === 'GET' && url.pathname === '/auth/start') {
        const pair = url.searchParams.get('pair') || '';
        if (!ID_RE.test(pair)) return page('That sign-in link is not valid. Go back to Observer and tap Connect again.', 400);
        const state = rand();
        await env.DRIVE_KV.put('state:' + state, pair, { expirationTtl: PAIR_TTL });
        const g = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        g.search = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: 'code', scope: SCOPE,
          access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state }).toString();
        return Response.redirect(g.toString(), 302);
      }

      if (req.method === 'GET' && url.pathname === '/auth/callback') {
        const state = url.searchParams.get('state') || '', code = url.searchParams.get('code') || '';
        const pair = ID_RE.test(state) ? await env.DRIVE_KV.get('state:' + state) : null;
        if (!pair) return page('This sign-in has expired. Go back to Observer and tap Connect again.', 400);
        await env.DRIVE_KV.delete('state:' + state);
        if (url.searchParams.get('error') || !code) {
          await env.DRIVE_KV.put('pair:' + pair, JSON.stringify({ error: url.searchParams.get('error') || 'cancelled' }), { expirationTtl: PAIR_TTL });
          return page('Drive access was not given. You can close this page.', 200);
        }
        const t = await google({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirect, grant_type: 'authorization_code' });
        if (!t.refresh_token) return page('Google did not grant lasting access. Go back to Observer and tap Connect again.', 502);
        if (!String(t.scope || '').split(' ').includes(SCOPE)) {
          await env.DRIVE_KV.put('pair:' + pair, JSON.stringify({ error: 'scope' }), { expirationTtl: PAIR_TTL });
          return page('Observer needs permission to save its files to your Drive. Go back and tap Connect again, and leave the Drive box ticked.', 200);
        }
        const key = rand(48);
        await env.DRIVE_KV.put('dev:' + await sha(key), JSON.stringify({ rt: t.refresh_token, at: Date.now() }));
        await env.DRIVE_KV.put('pair:' + pair, JSON.stringify({ key, access_token: t.access_token, expires_in: t.expires_in }), { expirationTtl: PAIR_TTL });
        return page('Connected. Go back to Observer: backups start in a moment. You can close this page.', 200, true);
      }

      if (req.method === 'POST' && url.pathname === '/pair') {
        if (!cors['Access-Control-Allow-Origin']) return json({ error: 'origin' }, 403);
        const { pair } = await req.json().catch(() => ({}));
        if (!ID_RE.test(pair || '')) return json({ error: 'bad_pair' }, 400);
        const v = await env.DRIVE_KV.get('pair:' + pair);
        if (!v) return json({ pending: true });
        await env.DRIVE_KV.delete('pair:' + pair);                         // the device key is handed out once
        const o = JSON.parse(v);
        return o.error ? json({ error: o.error }, 403) : json(o);
      }

      if (req.method === 'POST' && (url.pathname === '/token' || url.pathname === '/revoke')) {
        if (!cors['Access-Control-Allow-Origin']) return json({ error: 'origin' }, 403);
        const key = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
        if (!ID_RE.test(key)) return json({ error: 'no_key' }, 401);
        const id = 'dev:' + await sha(key), rec = await env.DRIVE_KV.get(id);
        if (!rec) return json({ error: 'unknown_key' }, 401);
        const { rt } = JSON.parse(rec);
        if (url.pathname === '/revoke') {
          await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: rt }) }).catch(() => {});
          await env.DRIVE_KV.delete(id);
          return json({ ok: true });
        }
        const t = await google({ refresh_token: rt, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, grant_type: 'refresh_token' }).catch(e => e);
        if (t instanceof Error) {
          if (t.code === 'invalid_grant') { await env.DRIVE_KV.delete(id); return json({ error: 'revoked' }, 401); } // access removed in Google Account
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
