/* Observer Drive backup helper: a Cloudflare Worker.
   It holds the long-lived Google permission (refresh token) so the app never has to sign in again, and hands the
   app short-lived access passes. Photos and survey files never pass through here: the app uploads straight to Drive.

   Settings (Workers → this worker → Settings → Variables and Secrets):
     GOOGLE_CLIENT_ID      text    the OAuth client ID (Web application) from Google Cloud
     GOOGLE_CLIENT_SECRET  secret  that client's secret
     ALLOWED_ORIGINS       text    the app's address(es), comma-separated, e.g. https://chrisplange.github.io
   Binding: a KV namespace bound as DRIVE_KV.

   How sign-in stays safe
     The app keeps a secret (the verifier) and opens /auth/start with id = sha256(verifier). After Google, the
     browser that signed in is sent back to the app's own site with a one-time code. To collect the device key, the
     app must send both the verifier and that code. So whoever started a sign-in also needs the code from the browser
     that finished it: someone who sends you a sign-in link of their own gets nothing, because the code reaches only
     you. On a computer the app picks the code up by itself; in an iPhone home-screen app you paste it in once.
     The code has 10 characters (50 bits), so it can't be guessed; wrong codes are also limited to 3 tries.

   Endpoints
     GET  /auth/start?id=…&ret=…        send the user to Google (ret: the app's sign-in-finished page)
     GET  /auth/callback                Google comes back here; holds the result; sends the browser to ret with the code
     POST /pair   {verifier, code?}     → {pending} | {ready} (code needed) | {key, access_token, expires_in} | {error}
     POST /token  (Bearer <device key>) → { access_token, expires_in }
     POST /forget (Bearer <device key>) this device stops using the permission; other devices keep theirs */

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const PAIR_TTL = 15 * 60;            // seconds a sign-in may take
const KEEP_TTL = 5 * 60;             // a collected result can be collected again for this long (a reply lost on the way)
const TRIES = 3;                     // wrong codes allowed before the sign-in is thrown away
const ID_RE = /^[A-Za-z0-9_-]{32,128}$/, CODE_RE = /^[0-9A-HJKMNP-TV-Z]{10}$/;
const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // Crockford base32: no I, L, O or U
/* 10 characters = 50 bits: far too many to guess, however many guesses get past the try counter at once. */
const normCode = c => String(c || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
const norm = s => s.trim().replace(/\/+$/, '').toLowerCase();

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = norm(req.headers.get('Origin') || '');
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(norm).filter(Boolean);
    const okOrigin = !!origin && origin !== 'null' && allowed.includes(origin);
    const cors = req.headers.get('Origin') ? { 'Access-Control-Allow-Origin': req.headers.get('Origin'), 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {};
    // Error replies carry CORS headers too, so the app can say "not set up for this site" instead of waiting.
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(okOrigin || status >= 400 ? cors : {}) } });
    try {
      if (req.method === 'OPTIONS') return new Response(null, { status: okOrigin ? 204 : 403, headers: okOrigin ? cors : {} });
      // Names only, never values: says which setting the Worker can't see, so it's quick to fix in Cloudflare.
      const missing = [['GOOGLE_CLIENT_ID', 'a Text variable'], ['GOOGLE_CLIENT_SECRET', 'a Secret'], ['DRIVE_KV', 'a KV namespace binding'], ['ALLOWED_ORIGINS', 'a Text variable']]
        .filter(([k]) => !env[k] || (typeof env[k] === 'string' && !env[k].trim()));
      if (missing.length) return url.pathname.startsWith('/auth/') ? page('The backup helper is not set up yet. In Cloudflare, this Worker → Settings is missing: ' + missing.map(([k, t]) => `${k} (${t})`).join(', ') + '. Add it, click Deploy, then reload this page.', 500) : json({ error: 'not_configured', missing: missing.map(([k]) => k) }, 500);
      const KV = env.DRIVE_KV, redirect = url.origin + '/auth/callback';

      if (req.method === 'GET' && url.pathname === '/auth/start') {
        // Writes nothing: the sign-in's details travel in a signed state, so nobody can use up storage by calling this.
        const id = url.searchParams.get('id') || '', ret = url.searchParams.get('ret') || '';
        if (!ID_RE.test(id) || !okReturn(ret, allowed)) return page('That sign-in link is not valid. Go back to Observer and tap Connect again.', 400);
        const state = await sign(env, { id, ret, exp: Date.now() + PAIR_TTL * 1000 });
        const g = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        g.search = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: 'code', scope: SCOPE,
          access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state }).toString();
        return new Response(null, { status: 302, headers: { Location: g.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
      }

      if (req.method === 'GET' && url.pathname === '/auth/callback') {
        const st = await unsign(env, url.searchParams.get('state') || '');
        if (!st || !(st.exp > Date.now()) || !ID_RE.test(st.id || '') || !okReturn(st.ret, allowed)) return page('This sign-in has expired. Go back to Observer and tap Connect again.', 400);
        const back = (o, status = 303) => { const u = new URL(st.ret); u.hash = new URLSearchParams({ id: st.id, ...o }).toString();
          return new Response(null, { status, headers: { Location: u.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } }); };
        const hold = o => KV.put('pair:' + st.id, JSON.stringify(o), { expirationTtl: PAIR_TTL });
        if (await KV.get('pair:' + st.id)) return page('This sign-in has already finished. Go back to Observer.', 400);   // an error never replaces a result
        const code = url.searchParams.get('code') || '';
        if (url.searchParams.get('error') || !code) {
          const e = url.searchParams.get('error') === 'access_denied' ? 'access_denied' : 'cancelled';
          await hold({ error: e }); return back({ error: e });
        }
        let t;
        try { t = await google({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirect, grant_type: 'authorization_code' }); }
        catch (e) {
          if (e.code === 'invalid_grant' && await KV.get('pair:' + st.id)) return page('This sign-in has already finished. Go back to Observer.', 400);
          await hold({ error: 'exchange' }); return back({ error: 'exchange' });
        }
        if (!String(t.scope || '').split(' ').includes(SCOPE)) { await hold({ error: 'scope' }); return back({ error: 'scope' }); }
        if (!t.refresh_token) { await hold({ error: 'no_refresh' }); return back({ error: 'no_refresh' }); }
        // The lasting permission waits here, short-lived, until the app collects it with the code; an abandoned sign-in expires.
        const pin = [...crypto.getRandomValues(new Uint8Array(10))].map(b => ABC[b & 31]).join('');
        await hold({ key: rand(48), rt: t.refresh_token, access_token: t.access_token, expires_in: t.expires_in, pin: await sha(pin + st.id), tries: 0 });
        return back({ code: pin });
      }

      if (req.method === 'POST' && url.pathname === '/pair') {
        if (!okOrigin) return json({ error: 'origin' }, 403);
        const { verifier, code: raw } = await req.json().catch(() => ({})), code = normCode(raw);
        if (!ID_RE.test(verifier || '')) return json({ error: 'bad_pair' }, 400);
        const id = await sha(verifier), v = await KV.get('pair:' + id);
        if (!v) return json({ pending: true });
        const o = JSON.parse(v);
        if (o.error) return json({ error: o.error }, 403);
        if (!code) return json({ ready: true });                          // finished at Google; the code is needed now
        if (!CODE_RE.test(code) || await sha(code + id) !== o.pin) {
          o.tries = (o.tries || 0) + 1;
          if (o.tries >= TRIES) { await KV.delete('pair:' + id); return json({ error: 'code_tries' }, 403); }
          await KV.put('pair:' + id, JSON.stringify(o), { expirationTtl: o.rt ? PAIR_TTL : KEEP_TTL });
          return json({ error: 'bad_code', left: TRIES - o.tries }, 403);
        }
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
      return url.pathname.startsWith('/auth/') ? page('Something went wrong on the backup helper. Go back to Observer and tap Connect again.', 500) : json({ error: 'server', message: String(e && e.message || e) }, 500);
    }
  }
};

function okReturn(ret, allowed) {                   // the sign-in-finished page must be on the app's own site
  try { const u = new URL(ret); return u.protocol === 'https:' || u.hostname === 'localhost' ? allowed.includes(norm(u.origin)) && !u.username && !u.password : false; } catch (_) { return false; }
}
async function google(params) {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  const o = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(o.error_description || o.error || 'Google said ' + r.status); e.code = o.error; throw e; }
  return o;
}
const b64u = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
function rand(n = 32) { const b = new Uint8Array(n); crypto.getRandomValues(b); return b64u(b); }
async function sha(s) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function hmacKey(env) { return crypto.subtle.importKey('raw', new TextEncoder().encode('observer-drive-state|' + env.GOOGLE_CLIENT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']); }
async function sign(env, o) {
  const body = b64u(new TextEncoder().encode(JSON.stringify(o)));
  return body + '.' + b64u(new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(env), new TextEncoder().encode(body))));
}
async function unsign(env, s) {
  const [body, mac] = String(s).split('.');
  if (!body || !mac) return null;
  try { if (!await crypto.subtle.verify('HMAC', await hmacKey(env), unb64u(mac), new TextEncoder().encode(body))) return null; return JSON.parse(new TextDecoder().decode(unb64u(body))); }
  catch (_) { return null; }
}
function page(msg, status, ok) {
  const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Observer · Google Drive</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f4f1;color:#2b2927;font:17px/1.45 -apple-system,system-ui,sans-serif">
<main style="max-width:420px;padding:28px;text-align:center"><p style="font-size:34px;margin:0 0 8px">${ok ? '✓' : '!'}</p><p>${esc(msg)}</p></main>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' } });
}
