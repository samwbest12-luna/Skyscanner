// Cloud log server logic against a real (in-memory) Postgres, with Neon Auth faked.
// Needs @electric-sql/pglite (npm i --no-save @electric-sql/pglite); skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { core, sessionTokenFrom } from '../relay/sync-core.js';

let PGlite = null;
try { ({ PGlite } = await import('@electric-sql/pglite')); } catch {}

const APP = 'https://sky-delta-gold.vercel.app';
const cookieOf = (res) => (res.r.headers.get('Set-Cookie') || '').match(/__Host-sky_session=([^;]*)/)?.[1];
const U1 = '11111111-1111-4111-8111-111111111111', U2 = '22222222-2222-4222-8222-222222222222';

function fakeAuth() {
  const users = new Map(), sessions = new Map(), resets = new Map();
  const calls = [], sent = [];
  const fetch = async (url, opts) => {
    const path = url.replace('https://auth.test/', '');
    calls.push({ path, origin: opts.headers.Origin });
    const body = opts.body ? JSON.parse(opts.body) : null;
    const cookie = opts.headers.Cookie?.split('=')[1];
    const res = (status, obj, setCookie) => {
      const h = new Headers({ 'Content-Type': 'application/json' });
      if (setCookie) h.append('Set-Cookie', setCookie);
      return new Response(JSON.stringify(obj), { status, headers: h });
    };
    if (path === 'sign-up/email') {
      if (users.has(body.email)) return res(422, { message: 'User already exists' });
      users.set(body.email, { id: `user-${users.size + 1}`, email: body.email, password: body.password });
    }
    if (path === 'sign-up/email' || path === 'sign-in/email') {
      const u = users.get(body.email);
      if (!u || u.password !== body.password) return res(401, { message: 'Invalid email or password' });
      const tok = `tok${sessions.size + 1}.sig%3D`;
      sessions.set(tok, u);
      return res(200, { user: u, token: 'x' }, `__Secure-neon-auth.session_token=${tok}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`);
    }
    if (path === 'get-session') return res(200, sessions.has(cookie) ? { session: {}, user: sessions.get(cookie) } : null);
    if (path === 'sign-out') { sessions.delete(cookie); return res(200, { success: true }); }
    if (path === 'request-password-reset') {
      const u = users.get(body.email);
      if (u) resets.set(`rt${resets.size + 1}`, u);
      sent.push(body);
      return res(200, { status: true });
    }
    if (path === 'reset-password') {
      const u = resets.get(body.token);
      if (!u) return res(400, { code: 'INVALID_TOKEN', message: 'Invalid token' });
      resets.delete(body.token);
      u.password = body.newPassword;
      return res(200, { status: true });
    }
    return res(404, {});
  };
  return { fetch, calls, sent };
}

test('sessionTokenFrom picks the session cookie out of several', () => {
  const h = new Headers();
  h.append('Set-Cookie', '__Secure-neon-auth.session_challange=abc; Path=/');
  h.append('Set-Cookie', '__Secure-neon-auth.session_token=tok.sig%3D; Path=/; HttpOnly');
  assert.equal(sessionTokenFrom(h), 'tok.sig%3D');
  assert.equal(sessionTokenFrom(new Headers()), null);
});

test('sign up, push, pull, photos, deletes, users kept apart', { skip: !PGlite && 'pglite not installed' }, async () => {
  const db = new PGlite();
  const sql = async (strings, ...vals) => {
    const text = strings.reduce((a, s, i) => a + `$${i}` + s);
    return (await db.query(text, vals)).rows;
  };
  const auth = fakeAuth();
  const handle = core({ sql, authUrl: 'https://auth.test', fetch: auth.fetch });
  const call = async (method, path, { token, cookie, body, raw } = {}) => {
    const [p, q] = path.split('?');
    const route = { '/account/sign-up': 'sign-up', '/account/sign-in': 'sign-in', '/account/me': 'me', '/account/sign-out': 'sign-out', '/catches': 'catches', '/catches/photo': 'photo', '/league': 'league', '/account/profile': 'profile', '/account/forgot-password': 'forgot-password', '/account/reset-password': 'reset-password' }[p];
    const url = `https://sky.vercel.app/api/sync?route=${route}${q ? `&${q}` : ''}`;
    const headers = { Origin: APP };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (cookie) headers.Cookie = `__Host-sky_session=${cookie}`;
    if (body) headers['Content-Type'] = 'application/json';
    const r = await handle(new Request(url, { method, headers, body: raw ?? (body ? JSON.stringify(body) : undefined) }));
    return { status: r.status, r, body: r.headers.get('Content-Type') === 'application/json' ? await r.json() : null };
  };

  assert.equal((await call('GET', '/catches')).status, 401);
  const jon = await call('POST', '/account/sign-up', { body: { email: 'Jon@Example.com', password: 'hunter2hunter2' } });
  assert.equal(jon.status, 200);
  assert.equal(jon.body.user.email, 'jon@example.com');
  assert.ok(auth.calls.every((c) => c.origin === APP), 'app origin passed to Neon Auth');
  const t = cookieOf(jon);
  assert.ok(t, 'session cookie set');
  assert.match(jon.r.headers.get('Set-Cookie'), /HttpOnly; Secure; SameSite=Lax/);
  assert.equal(jon.body.token, undefined, 'token not handed to page scripts');
  assert.equal((await call('GET', '/account/me', { cookie: t })).body.user.email, 'jon@example.com');
  assert.equal((await call('POST', '/account/sign-in', { body: { email: 'jon@example.com', password: 'nope' } })).status, 401);
  assert.equal((await call('GET', '/account/me', { token: t })).body.user.id, 'user-1');

  const push = await call('POST', '/catches', { token: t, body: { items: [
    { uid: U1, data: { reg: 'G-EUPT', seenAt: '2026-12-18T18:16:00Z', photo: 'should be dropped' } },
    { uid: U2, data: { reg: 'G-XLEA', seenAt: '2026-12-18T19:00:00Z' } },
    { uid: 'not-a-uuid', data: {} },
  ] } });
  assert.deepEqual(push.body.saved, [U1, U2]);

  let pull = await call('GET', '/catches', { token: t });
  assert.equal(pull.body.items.length, 2);
  assert.equal(pull.body.items[0].data.photo, undefined);
  const cursor = pull.body.cursor;
  assert.equal((await call('GET', `/catches?since=${encodeURIComponent(cursor)}`, { token: t })).body.items.length, 0);

  // photo round trip
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3, 0, 255]);
  assert.equal((await call('PUT', `/catches/photo?uid=${U1}`, { token: t, raw: jpeg })).status, 200);
  pull = await call('GET', `/catches?since=${encodeURIComponent(cursor)}`, { token: t });
  assert.equal(pull.body.items.length, 1);
  assert.equal(pull.body.items[0].hasPhoto, true);
  const ph = await call('GET', `/catches/photo?uid=${U1}`, { token: t });
  assert.deepEqual(new Uint8Array(await ph.r.arrayBuffer()), jpeg);

  // another user sees nothing of Jon's
  const amy = await call('POST', '/account/sign-up', { body: { email: 'amy@example.com', password: 'longpassword' } });
  assert.equal((await call('GET', '/catches', { token: cookieOf(amy) })).body.items.length, 0);
  assert.equal((await call('GET', `/catches/photo?uid=${U1}`, { token: cookieOf(amy) })).status, 404);
  assert.equal((await call('PUT', `/catches/photo?uid=${U1}`, { token: cookieOf(amy), raw: jpeg })).status, 409);

  // league: both users listed (Amy with nothing yet), callsigns, no emails, unique callsigns
  let lg = await call('GET', '/league?fresh=1', { token: t });
  assert.equal(lg.status, 200);
  assert.equal(lg.body.rows.length, 2);
  const me = lg.body.rows.find((r) => r.you);
  assert.equal(me.airframes, 2, 'G-EUPT and G-XLEA');
  assert.ok(me.xp > 0);
  assert.ok(!JSON.stringify(lg.body).includes('example.com'), 'no emails in the league');
  assert.match(me.callsign, /^Cadet [0-9A-F]{4}$/);
  assert.equal((await call('POST', '/account/profile', { token: t, body: { callsign: 'Skyhawk' } })).status, 200);
  assert.equal((await call('POST', '/account/profile', { token: cookieOf(amy), body: { callsign: 'skyhawk' } })).status, 409);
  assert.equal((await call('POST', '/account/profile', { token: cookieOf(amy), body: { callsign: '<script>' } })).status, 400);
  assert.equal((await call('GET', '/account/profile', { token: t })).body.callsign, 'Skyhawk');
  lg = await call('GET', '/league', { token: cookieOf(amy) });
  assert.equal(lg.body.rows.find((r) => !r.you).callsign, 'Skyhawk');
  assert.equal(lg.body.rows.find((r) => r.you).xp, 0);

  // delete goes down as a marker, photo goes
  const c2 = pull.body.cursor;
  await call('POST', '/catches', { token: t, body: { items: [{ uid: U1, deleted: true, data: { reg: 'G-EUPT' } }] } });
  pull = await call('GET', `/catches?since=${encodeURIComponent(c2)}`, { token: t });
  assert.equal(pull.body.items[0].deleted, true);
  assert.equal((await call('GET', `/catches/photo?uid=${U1}`, { token: t })).status, 404);

  // sign out kills the token
  await call('POST', '/account/sign-out', { token: t, body: {} });
  const fresh = core({ sql, authUrl: 'https://auth.test', fetch: auth.fetch }); // no warm cache
  const r = await fresh(new Request('https://sky.vercel.app/api/sync?route=me', { headers: { Origin: APP, Authorization: `Bearer ${t}` } }));
  assert.equal(r.status, 401);
  assert.match(r.headers.get('Set-Cookie'), /Max-Age=0/, 'dead cookie cleared');

  // CORS: preflight from the app works, unknown sites don't get their origin echoed
  const pre = await handle(new Request('https://sky.vercel.app/api/sync?route=catches', { method: 'OPTIONS', headers: { Origin: APP } }));
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), APP);
  assert.match(pre.headers.get('Access-Control-Allow-Headers'), /Authorization/);
  const evil = await handle(new Request('https://sky.vercel.app/api/sync?route=me', { headers: { Origin: 'https://evil.example' } }));
  assert.equal(evil.headers.get('Access-Control-Allow-Origin'), APP);
});

test('forgotten password: email link, reset, straight back in', { skip: !PGlite && 'pglite not installed' }, async () => {
  const db = new PGlite();
  const sql = async (strings, ...vals) => (await db.query(strings.reduce((a, s, i) => a + `$${i}` + s), vals)).rows;
  const auth = fakeAuth();
  const handle = core({ sql, authUrl: 'https://auth.test', fetch: auth.fetch });
  const post = async (route, body) => {
    const r = await handle(new Request(`https://sky.vercel.app/api/sync?route=${route}`, { method: 'POST', headers: { Origin: APP, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    return { status: r.status, r, body: await r.json() };
  };
  assert.equal((await post('sign-up', { email: 'jon@example.com', password: 'oldpassword' })).status, 200);
  assert.equal((await post('forgot-password', { email: 'nope' })).status, 400);
  const f = await post('forgot-password', { email: ' Jon@Example.com ' });
  assert.deepEqual(f.body, { ok: true });
  assert.deepEqual(auth.sent[0], { email: 'jon@example.com', redirectTo: `${APP}/?reset=1` });
  // unknown email gets the same answer (no account fishing)
  assert.deepEqual((await post('forgot-password', { email: 'ghost@example.com' })).body, { ok: true });
  assert.equal((await post('reset-password', { token: 'rt1', password: 'short' })).status, 400);
  assert.match((await post('reset-password', { token: 'bogus', password: 'newpassword1' })).body.error, /expired/);
  const r = await post('reset-password', { token: 'rt1', password: 'newpassword1', email: 'jon@example.com' });
  assert.equal(r.status, 200);
  assert.equal(r.body.signedIn, true);
  assert.ok(cookieOf(r), 'signed in with a session cookie');
  assert.match((await post('reset-password', { token: 'rt1', password: 'newpassword1' })).body.error, /already used/);
  assert.equal((await post('sign-in', { email: 'jon@example.com', password: 'oldpassword' })).status, 401);
  assert.equal((await post('sign-in', { email: 'jon@example.com', password: 'newpassword1' })).status, 200);
});

test('airframe facts route: looks up once, then serves the cache', { skip: !PGlite && 'pglite not installed' }, async () => {
  const db = new PGlite();
  const sql = async (strings, ...vals) => (await db.query(strings.reduce((a, s, i) => a + `$${i}` + s), vals)).rows;
  let calls = 0;
  const fetch = async (url) => {
    if (!url.includes('generativelanguage')) return new Response('{}', { status: 404 });
    calls++;
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '- First flew in 2019.' }] }, groundingMetadata: { webSearchQueries: ['x'], groundingChunks: [{ web: { uri: 'https://example.org/a', title: 'example.org' } }], groundingSupports: [{ segment: { text: 'First flew in 2019.' }, groundingChunkIndices: [0] }] } }] }), { status: 200 });
  };
  const handle = core({ sql, authUrl: 'https://auth.test', fetch, env: { GEMINI_API_KEY: 'k' } });
  const get = async (q) => { const r = await handle(new Request(`https://sky.vercel.app/api/sync?route=airframe&${q}`, { headers: { Origin: APP } })); return { status: r.status, body: await r.json() }; };
  assert.equal((await get('reg=not%20a%20reg')).status, 400);
  const a = await get('reg=a6-evs&type=A380');
  assert.equal(a.status, 200);
  assert.equal(a.body.cached, false);
  assert.equal(a.body.facts[0].text, 'First flew in 2019.');
  const b = await get('reg=A6-EVS');
  assert.equal(b.body.cached, true);
  assert.equal(b.body.facts.length, 1);
  assert.equal(calls, 1, 'one Gemini call per registration');
});

test('airframe facts route: hard monthly cap on Tavily searches', { skip: !PGlite && 'pglite not installed' }, async () => {
  const db = new PGlite();
  const sql = async (strings, ...vals) => (await db.query(strings.reduce((a, s, i) => a + `$${i}` + s), vals)).rows;
  let tavily = 0;
  const fetch = async (url) => {
    if (url.includes('tavily')) { tavily++; return new Response(JSON.stringify({ results: [] }), { status: 200 }); }
    return new Response('{}', { status: 404 });
  };
  const handle = core({ sql, authUrl: 'https://auth.test', fetch, env: { GEMINI_API_KEY: 'k', TAVILY_API_KEY: 't' } });
  const get = async (q) => { const r = await handle(new Request(`https://sky.vercel.app/api/sync?route=airframe&${q}`, { headers: { Origin: APP } })); return { status: r.status, body: await r.json() }; };
  await get('reg=G-EUPT');
  assert.equal(tavily, 1);
  await sql`update api_usage set n = 800`;
  const r = await get('reg=G-EUPA&fresh=1');
  assert.equal(r.status, 429);
  assert.equal(tavily, 1, 'no Tavily call past the cap');
});
