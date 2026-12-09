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
     POST /forget (Bearer <device key>) this device stops using the permission; other devices keep theirs

   Team backup (optional: set TEAM_OWNER_EMAIL, a Text variable, to the Google account that owns the team folder)
     Colleagues back up into "Observer Team Backups/<their name>/" in the owner's Drive without signing in to Google.
     The owner invites each one with a one-time code; the helper opens an upload slot in their folder with the owner's
     permission and the colleague's device sends the file straight to Drive. A colleague can only add to and update
     files in their own folder; they can't read anything. Each upload is one named file of a declared size (300 MB at
     most, 300 new files a day each). Removing someone stops new uploads; a link Google already gave them can't be
     withdrawn, so to be sure, bin their folder too.
     POST /team/status   (Bearer device or member key) → { enabled, role: 'owner'|'member'|'none', name? }
     POST /team/claim    (Bearer device key)  the owner's device takes the team; checked against TEAM_OWNER_EMAIL
     POST /team/invite   (owner) {name}       → { code }   one use, 7 days
     POST /team/members  (owner)              → { members: [{ id, name, at }] }
     POST /team/remove   (owner) {id}         that colleague's key stops working
     POST /team/join     {code}               → { key, name }
     POST /team/leave    (Bearer member key)
     POST /team/upload   (Bearer member key) {key, name, type} → { url }   a resumable upload URL in their folder */

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const PAIR_TTL = 15 * 60;            // seconds a sign-in may take
const KEEP_TTL = 5 * 60;             // a collected result can be collected again for this long (a reply lost on the way)
const TRIES = 3;                     // wrong codes allowed before the sign-in is thrown away
const ID_RE = /^[A-Za-z0-9_-]{32,128}$/, CODE_RE = /^[0-9A-HJKMNP-TV-Z]{10}$/;
const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // Crockford base32: no I, L, O or U
/* 10 characters = 50 bits: far too many to guess, however many guesses get past the try counter at once. */
const normCode = c => String(c || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
const norm = s => s.trim().replace(/\/+$/, '').toLowerCase();
const INVITE_TTL = 7 * 24 * 3600, TEAM_FOLDER = 'Observer Team Backups', DRIVE_API = 'https://www.googleapis.com/drive/v3/files', DRIVE_UP = 'https://www.googleapis.com/upload/drive/v3/files';
const FILE_KEY_RE = /^([A-Za-z0-9-]{8,64}):(file|pdf)$/;            // <survey id>:file or :pdf, nothing else
const MAX_UPLOAD = 300 * 1024 * 1024, NEW_FILES_PER_DAY = 300;      // Google enforces the declared size; a cap on new files a day per person
const cleanName = (s, n) => String(s || '').replace(/[\u0000-\u001f\u007f\\/]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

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


      if (req.method === 'POST' && url.pathname.startsWith('/team/')) {
        if (!okOrigin) return json({ error: 'origin' }, 403);
        const ownerEmail = String(env.TEAM_OWNER_EMAIL || '').trim().toLowerCase();
        const body = await req.json().catch(() => ({}));
        const bearer = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
        const op = url.pathname.slice(6);
        const cfg = JSON.parse(await KV.get('team:cfg') || 'null');
        const devOf = async () => ID_RE.test(bearer) && await KV.get('dev:' + await sha(bearer)) ? await sha(bearer) : null;
        const memberOf = async () => { if (!ID_RE.test(bearer)) return null; const id = await KV.get('mk:' + await sha(bearer)); const m = id && JSON.parse(await KV.get('tm:' + id) || 'null'); return m ? { id, ...m } : null; };
        const live = !!(ownerEmail && cfg && cfg.email === ownerEmail);   // changing TEAM_OWNER_EMAIL closes the old owner's team
        const isOwner = async () => { const d = await devOf(); return !!(live && d && cfg.dev === d); };

        if (op === 'status') {
          if (!ownerEmail) return json({ enabled: false, role: 'none' });
          const m = await memberOf(); if (m) return json({ enabled: true, role: 'member', name: m.name });
          return json({ enabled: true, role: await isOwner() ? 'owner' : 'none', owned: live });
        }
        if (op === 'join') {
          if (!live) return json({ error: 'no_team' }, 403);
          const code = normCode(body.code);
          if (!CODE_RE.test(code)) return json({ error: 'bad_code' }, 400);
          const ih = 'invite:' + await sha(code), inv = JSON.parse(await KV.get(ih) || 'null');
          if (!inv) return json({ error: 'bad_code' }, 403);
          await KV.delete(ih);                                                            // each invite works once
          const id = rand(12), key = rand(48), kh = await sha(key);
          await KV.put('tm:' + id, JSON.stringify({ name: inv.name, kh, at: Date.now() }));
          await KV.put('mk:' + kh, id);
          return json({ key, name: inv.name });
        }
        if (op === 'leave') {
          const m = await memberOf(); if (m) { await KV.delete('mk:' + m.kh); await KV.delete('tm:' + m.id); }
          return json({ ok: true });
        }
        if (op === 'upload') {
          const m = await memberOf(); if (!m) return json({ error: 'not_member' }, 401);
          if (!live) return json({ error: 'no_team' }, 503);
          const key = String(body.key || ''), km = FILE_KEY_RE.exec(key), size = Number(body.size);
          if (!km) return json({ error: 'bad_key' }, 400);
          if (!(size > 0 && size <= MAX_UPLOAD)) return json({ error: 'too_big' }, 413);
          // The helper names the file and sets its type from the kind, so a member can't plant "x.html" or "invoice.exe"
          const pdf = km[2] === 'pdf', type = pdf ? 'application/pdf' : 'application/octet-stream';
          const name = `${(cleanName(body.name, 200) || 'Survey').replace(/\.(sitewalk|pdf)$/i, '').replace(/ report$/, '').replace(/\.+$/, '').slice(0, 90)}${pdf ? ' report.pdf' : '.sitewalk'}`;
          const tok = await ownerToken(env, KV, cfg); if (tok.error) return json(tok, 503);
          const g = (u, o = {}) => fetch(u, { ...o, headers: { ...(o.headers || {}), Authorization: 'Bearer ' + tok.at } });
          const folderOk = async id => { if (!id) return false; const r = await g(`${DRIVE_API}/${id}?fields=trashed`); if (r.status === 404) return false; if (!r.ok) throw new Error('drive ' + r.status); return !(await r.json()).trashed; };
          const mkFolder = async (nm, parent) => { const r = await g(`${DRIVE_API}?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: nm, mimeType: 'application/vnd.google-apps.folder', ...(parent ? { parents: [parent] } : {}) }) }); if (!r.ok) throw new Error('drive ' + r.status); return (await r.json()).id; };
          // Their folder, made on first use, or again if it was deleted or binned (a binned parent bins it too).
          // Folders live in their own keys, so this never writes over the team settings or a member record.
          let folder = await KV.get('tf:' + m.id);
          if (!await folderOk(folder)) {
            let team = await KV.get('team:folder');
            if (!await folderOk(team)) { team = await mkFolder(TEAM_FOLDER); await KV.put('team:folder', team); }
            folder = await mkFolder(m.name, team);
            await KV.put('tf:' + m.id, folder);
          }
          const q = encodeURIComponent(`appProperties has { key='key' and value='${key}' } and appProperties has { key='member' and value='${m.id}' } and '${folder}' in parents and trashed=false`);
          const fr = await g(`${DRIVE_API}?q=${q}&fields=files(id)&pageSize=1`); if (!fr.ok) throw new Error('drive ' + fr.status);
          const existing = ((await fr.json()).files || [])[0]?.id;
          if (!existing) {                                                                 // a new file: count it
            const day = 'tc:' + m.id + ':' + new Date().toISOString().slice(0, 10), n = +(await KV.get(day) || 0);
            if (n >= NEW_FILES_PER_DAY) return json({ error: 'too_many' }, 429);
            await KV.put(day, String(n + 1), { expirationTtl: 2 * 86400 });
          }
          // Started here, finished by the device: Google lets the upload URL be used from the app's site because of Origin
          const init = await g(`${existing ? DRIVE_UP + '/' + existing : DRIVE_UP}?uploadType=resumable&fields=id`, {
            method: existing ? 'PATCH' : 'POST',
            headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(size), Origin: req.headers.get('Origin') },
            body: JSON.stringify(existing ? { name } : { name, parents: [folder], appProperties: { key, member: m.id } }) });
          const loc = init.ok && init.headers.get('Location');
          if (!loc) return json({ error: 'google', message: 'Drive did not accept the upload (' + init.status + ')' }, 502);
          return json({ url: loc, folder });
        }
        // Owner only from here
        if (!ownerEmail) return json({ error: 'team_off' }, 403);
        if (op === 'claim') {
          const d = await devOf(); if (!d) return json({ error: 'unknown_key' }, 401);
          const rec = JSON.parse(await KV.get('dev:' + d));
          const t = await google({ refresh_token: rec.rt, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, grant_type: 'refresh_token' }).catch(e => e);
          if (t instanceof Error) return json({ error: t.code === 'invalid_grant' ? 'revoked' : 'google' }, t.code === 'invalid_grant' ? 401 : 502);
          const ab = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', { headers: { Authorization: 'Bearer ' + t.access_token } });
          const email = String((await ab.json().catch(() => ({})))?.user?.emailAddress || '').toLowerCase();
          if (!email || email !== ownerEmail) return json({ error: 'not_owner' }, 403);
          // The owner's newest device holds the team (signing in again on a new device moves it there)
          await KV.put('team:cfg', JSON.stringify({ dev: d, email }));
          await KV.put('team:tok', JSON.stringify({ at: t.access_token, exp: Date.now() + (t.expires_in || 3600) * 1000, dev: d }), { expirationTtl: Math.max(60, (t.expires_in || 3600) - 120) });
          return json({ ok: true });
        }
        if (!await isOwner()) return json({ error: 'not_owner' }, 403);
        if (op === 'invite') {
          const name = cleanName(body.name, 60);
          if (!name) return json({ error: 'no_name' }, 400);
          const code = [...crypto.getRandomValues(new Uint8Array(10))].map(b => ABC[b & 31]).join('');
          await KV.put('invite:' + await sha(code), JSON.stringify({ name }), { expirationTtl: INVITE_TTL });
          return json({ code, name, days: INVITE_TTL / 86400 });
        }
        if (op === 'members') {
          const out = []; let cursor;
          do { const l = await KV.list({ prefix: 'tm:', cursor }); for (const k of l.keys) { const m = JSON.parse(await KV.get(k.name) || 'null'); if (m) out.push({ id: k.name.slice(3), name: m.name, at: m.at }); } cursor = l.list_complete ? null : l.cursor; } while (cursor);
          return json({ members: out.sort((a, b) => a.at - b.at) });
        }
        if (op === 'remove') {
          const id = String(body.id || ''); const m = /^[A-Za-z0-9_-]{8,32}$/.test(id) && JSON.parse(await KV.get('tm:' + id) || 'null');
          if (m) { await KV.delete('mk:' + m.kh); await KV.delete('tm:' + id); }
          return json({ ok: true });   // an upload link handed out earlier can't be withdrawn, but it only fits one file of the declared size
        }
        return json({ error: 'not_found' }, 404);
      }

      if (req.method === 'POST' && (url.pathname === '/token' || url.pathname === '/forget')) {
        if (!okOrigin) return json({ error: 'origin' }, 403);
        const key = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
        if (!ID_RE.test(key)) return json({ error: 'no_key' }, 401);
        const id = 'dev:' + await sha(key), rec = await KV.get(id);
        if (url.pathname === '/forget') { if (rec) { await KV.delete(id); await KV.delete('team:tok'); } return json({ ok: true }); }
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

/* The owner's access pass for team uploads, kept for its hour so each upload doesn't ask Google for a new one. */
async function ownerToken(env, KV, cfg) {
  const rec = JSON.parse(await KV.get('dev:' + cfg.dev) || 'null');
  if (!rec) return { error: 'team_owner' };                     // the owner disconnected that device: stop at once, cached pass or not
  const c = JSON.parse(await KV.get('team:tok') || 'null');
  if (c && c.dev === cfg.dev && c.exp - 120e3 > Date.now()) return c;
  const t = await google({ refresh_token: rec.rt, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, grant_type: 'refresh_token' }).catch(e => e);
  if (t instanceof Error) { if (t.code === 'invalid_grant') await KV.delete('dev:' + cfg.dev); return { error: t.code === 'invalid_grant' ? 'team_owner' : 'google' }; }
  const o = { at: t.access_token, exp: Date.now() + (t.expires_in || 3600) * 1000, dev: cfg.dev };
  await KV.put('team:tok', JSON.stringify(o), { expirationTtl: Math.max(60, (t.expires_in || 3600) - 120) });
  return o;
}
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
