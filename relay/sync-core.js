// Logic behind api/sync.js, kept free of Vercel and the Neon driver so it can be unit tested.
// deps: { sql: tagged-template Postgres query fn (Neon serverless), authUrl: Neon Auth base URL, fetch }
import { computeGame } from '../game.js';
import { lookupAirframe, REG_RX } from './airframe.js';

const DAILY_LOOKUPS = 150; // new airframe look-ups a day, well inside Gemini's free grounded-search allowance
// Tavily's free plan is 1,000 searches a calendar month (UTC). Jon's account has a card on it, so this is a HARD stop
// well below that: beyond it we never call Tavily, so pay-as-you-go can't be reached from this app.
const TAVILY_MONTHLY = 800;
const APP_ORIGIN = 'https://sky-delta-gold.vercel.app';
const VERCEL = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.vercel\.app$/i; // preview deploys too
const SESSION_COOKIE = '__Secure-neon-auth.session_token';
const MAX_ITEMS = 200, MAX_PHOTO = 4 * 1024 * 1024;
const OUR_COOKIE = '__Host-sky_session';
const sessionCookie = (token, maxAge) => `${OUR_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const cookieValue = (req, name) => {
  for (const part of (req.headers.get('Cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Pull the session token cookie value out of Neon Auth's Set-Cookie headers. */
export function sessionTokenFrom(headers) {
  const list = headers.getSetCookie?.() ?? (headers.get('set-cookie') ? [headers.get('set-cookie')] : []);
  for (const line of list) {
    for (const part of line.split(/,(?=\s*[^;,=\s]+=)/)) {
      const m = part.trim().match(/^([^=;]+)=([^;]*)/);
      if (m && m[1] === SESSION_COOKIE) return m[2] || null;
    }
  }
  return null;
}

const CALLSIGN = /^[A-Za-z0-9][A-Za-z0-9 ._-]{1,18}[A-Za-z0-9.]$/;
/** "Cadet 3F2A": a stable stand-in until someone picks a callsign. */
export function defaultCallsign(userId) {
  let h = 2166136261;
  for (const ch of String(userId)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return `Cadet ${((h >>> 0) % 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
}
const publicUser = (u) => u && { id: u.id, email: u.email, name: u.name || null };

export function core({ sql, authUrl, fetch, env = {} }) {
  let schemaReady = null;
  const sessions = new Map(); // token -> { user, until } while the function stays warm

  function ensureSchema() {
    return (schemaReady ??= (async () => {
      await sql`create table if not exists catches (
        user_id text not null,
        uid uuid not null,
        data jsonb not null,
        seen_at timestamptz,
        deleted boolean not null default false,
        has_photo boolean not null default false,
        updated_at timestamptz not null default clock_timestamp(),
        primary key (user_id, uid))`;
      await sql`create index if not exists catches_changed on catches (user_id, updated_at)`;
      await sql`create table if not exists catch_photos (
        user_id text not null,
        uid uuid not null,
        jpeg bytea not null,
        primary key (user_id, uid))`;
      // League: everyone who has signed in gets a row; callsign is what the league table shows (never the email).
      await sql`create table if not exists profiles (
        user_id text primary key,
        callsign text,
        created_at timestamptz not null default now())`;
      await sql`create table if not exists api_usage (
        k text primary key,
        n int not null default 0)`;
      await sql`create unique index if not exists profiles_callsign on profiles (lower(callsign))`;
      // Web-sourced airframe facts (Geek corner), one row per registration, shared by everyone.
      await sql`create table if not exists airframe_facts (
        reg text primary key,
        data jsonb not null,
        created_at timestamptz not null default now())`;
    })().catch((e) => { schemaReady = null; throw e; }));
  }

  // Neon Auth checks the Origin header against its trusted domains; pass the app's own origin through.
  const authFetch = (path, { origin, token, body } = {}) => fetch(`${authUrl}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Origin: origin,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Cookie: `${SESSION_COOKIE}=${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  async function userFor(token, origin) {
    if (!token) return null;
    const hit = sessions.get(token);
    if (hit && hit.until > Date.now()) return hit.user;
    const r = await authFetch('get-session', { origin, token });
    const body = r.ok ? await r.json().catch(() => null) : null;
    const user = body?.user ? publicUser(body.user) : null;
    if (user) sessions.set(token, { user, until: Date.now() + 60_000 });
    else sessions.delete(token);
    return user;
  }

  const joined = async (userId) => { await ensureSchema(); await sql`insert into profiles (user_id) values (${userId}) on conflict do nothing`; };
  let league = null; // { at, rows } cached for a minute while the function stays warm

  async function leagueRows() {
    if (league && Date.now() - league.at < 60_000) return league.rows;
    const [people, rows] = await Promise.all([
      sql`select user_id, callsign from profiles`,
      sql`select user_id, uid, data, has_photo from catches where not deleted`,
    ]);
    const by = new Map(people.map((p) => [p.user_id, { callsign: p.callsign, catches: [] }]));
    for (const r of rows) {
      if (!by.has(r.user_id)) by.set(r.user_id, { callsign: null, catches: [] });
      const d = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
      by.get(r.user_id).catches.push({ ...d, uid: r.uid, hasPhoto: r.has_photo });
    }
    const out = [];
    for (const [userId, p] of by) {
      const g = computeGame(p.catches);
      out.push({
        userId, callsign: p.callsign || defaultCallsign(userId), xp: g.xp, weekXp: g.weekXp,
        rank: { i: g.rank.i, name: g.rank.name, short: g.rank.short }, catches: g.catches, airframes: g.stats.airframes,
        types: g.stats.types, countries: g.stats.countries, dexTypes: g.stats.dexTypes, dexAirlines: g.stats.dexAirlines, medals: g.medals, streak: g.streak.current,
      });
    }
    league = { at: Date.now(), rows: out };
    return out;
  }

  return async function handle(req) {
    const url = new URL(req.url);
    const reqOrigin = req.headers.get('Origin') || '';
    const okOrigin = reqOrigin === APP_ORIGIN || VERCEL.test(reqOrigin);
    const cors = {
      'Access-Control-Allow-Origin': okOrigin ? reqOrigin : APP_ORIGIN,
      'Access-Control-Allow-Methods': 'GET, POST, PUT',
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '86400',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', ...extra } });
    const route = url.searchParams.get('route') || '';
    const authOrigin = okOrigin ? reqOrigin : APP_ORIGIN;

    if (route === 'health') {
      let db = 'not set';
      if (sql) { try { await ensureSchema(); db = 'ok'; } catch (e) { db = `error: ${e.message}`; } }
      let auth = 'not set';
      if (authUrl) { try { const r = await authFetch('get-session', { origin: authOrigin }); auth = `HTTP ${r.status}`; } catch (e) { auth = `error: ${e.message}`; } }
      return json({ db, auth });
    }
    // ----- airframe facts: public, cached for good per registration -----
    if (route === 'airframe') {
      const reg = String(url.searchParams.get('reg') || '').trim().toUpperCase();
      if (!REG_RX.test(reg)) return json({ error: 'Registration, please (e.g. G-EUPT).' }, 400);
      const fresh = url.searchParams.get('fresh') === '1';
      if (sql) {
        await ensureSchema();
        const [row] = await sql`select data, created_at from airframe_facts where reg = ${reg}`;
        // Empty answers are retried after a week (the web may know more by then); real ones are kept.
        const stale = row && !row.data.facts?.length && Date.now() - new Date(row.created_at).getTime() > 7 * 86400000;
        if (row && !stale && !fresh) return json({ reg, cached: true, ...row.data });
        // Stay well inside the free daily allowance of grounded searches.
        const [{ n }] = await sql`select count(*)::int as n from airframe_facts where created_at > now() - interval '1 day'`;
        if (n >= DAILY_LOOKUPS) return json({ reg, facts: [], error: 'Daily lookup limit reached, try tomorrow.' }, 429);
      }
      if (!env.GEMINI_API_KEY) return json({ reg, facts: [], error: 'No Gemini key on the server.' }, 503);
      let lookEnv = env;
      if (env.TAVILY_API_KEY) {
        // No database = no way to count searches = no Tavily.
        if (!sql) lookEnv = { ...env, TAVILY_API_KEY: '' };
        else {
          const k = 'tavily:' + new Date().toISOString().slice(0, 7);
          const [{ n }] = await sql`insert into api_usage (k, n) values (${k}, 1)
            on conflict (k) do update set n = api_usage.n + 1 returning n`;
          if (n > TAVILY_MONTHLY) return json({ reg, facts: [], error: 'Monthly free search allowance used up, back next month.' }, 429);
        }
      }
      try {
        const out = await lookupAirframe(reg, { type: url.searchParams.get('type'), operator: url.searchParams.get('op') }, lookEnv, fetch);
        const data = { facts: out.facts, model: out.model, at: new Date().toISOString() };
        if (sql) await sql`insert into airframe_facts (reg, data) values (${reg}, ${JSON.stringify(data)}::jsonb)
          on conflict (reg) do update set data = excluded.data, created_at = now()`;
        return json({ reg, cached: false, ...data, tried: out.tried });
      } catch (e) { return json({ reg, facts: [], error: e.message }, e.status || 500); }
    }
    if (!sql || !authUrl) return json({ error: 'Cloud log is not set up yet (database or Neon Auth missing on the server).' }, 503);

    try {
      // ----- accounts -----
      if (route === 'sign-in' || route === 'sign-up') {
        if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
        const b = await req.json().catch(() => ({}));
        const email = String(b.email || '').trim().toLowerCase(), password = String(b.password || '');
        if (!email || !password) return json({ error: 'Email and password, please.' }, 400);
        const body = route === 'sign-up' ? { email, password, name: String(b.name || email.split('@')[0]) } : { email, password };
        const r = await authFetch(route === 'sign-up' ? 'sign-up/email' : 'sign-in/email', { origin: authOrigin, body });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) return json({ error: out.message || out.code || `Sign-in failed (HTTP ${r.status})` }, r.status >= 500 ? 502 : 401);
        const token = sessionTokenFrom(r.headers);
        if (!token) return json({ error: 'Account made, but no session came back. Is email verification switched on in Neon Auth? Turn it off.' }, 502);
        const user = publicUser(out.user);
        sessions.set(token, { user, until: Date.now() + 60_000 });
        await joined(user.id).catch(() => {});
        // Kept in an HttpOnly cookie on this site, so page scripts never see it.
        return json({ user }, 200, { 'Set-Cookie': sessionCookie(token, 60 * 60 * 24 * 30) });
      }

      // ----- forgotten password: Neon Auth emails a link that lands back on /?reset=1&token=... -----
      if (route === 'forgot-password') {
        if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
        const b = await req.json().catch(() => ({}));
        const email = String(b.email || '').trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'That doesn\'t look like an email address.' }, 400);
        const redirectTo = `${authOrigin}/?reset=1`;
        let r = await authFetch('request-password-reset', { origin: authOrigin, body: { email, redirectTo } });
        if (r.status === 404) r = await authFetch('forget-password', { origin: authOrigin, body: { email, redirectTo } }); // older Better Auth
        if (r.status === 429) return json({ error: 'Too many reset emails. Wait a few minutes and try again.' }, 429);
        if (r.status >= 500) return json({ error: `Neon Auth couldn't send the email (HTTP ${r.status}). Try again shortly.` }, 502);
        // Same answer whether or not the account exists, so nobody can fish for emails.
        return json({ ok: true });
      }
      if (route === 'reset-password') {
        if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
        const b = await req.json().catch(() => ({}));
        const resetToken = String(b.token || ''), password = String(b.password || ''), email = String(b.email || '').trim().toLowerCase();
        if (!resetToken) return json({ error: 'The reset link is missing its token. Ask for a new email.' }, 400);
        if (password.length < 8) return json({ error: 'Use at least 8 characters.' }, 400);
        const r = await authFetch('reset-password', { origin: authOrigin, body: { newPassword: password, token: resetToken } });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) {
          const bad = /INVALID_TOKEN|invalid token|expired/i.test(`${out.code} ${out.message}`);
          return json({ error: bad ? 'That reset link has expired or was already used. Ask for a new one.' : (out.message || `Reset failed (HTTP ${r.status})`) }, r.status >= 500 ? 502 : 400);
        }
        if (!email) return json({ ok: true, signedIn: false });
        // Sign straight back in with the new password when we know the email.
        const s = await authFetch('sign-in/email', { origin: authOrigin, body: { email, password } });
        const so = await s.json().catch(() => ({}));
        const tok = s.ok && sessionTokenFrom(s.headers);
        if (!tok) return json({ ok: true, signedIn: false });
        const user = publicUser(so.user);
        sessions.set(tok, { user, until: Date.now() + 60_000 });
        await joined(user.id).catch(() => {});
        return json({ ok: true, signedIn: true, user }, 200, { 'Set-Cookie': sessionCookie(tok, 60 * 60 * 24 * 30) });
      }

      const token = cookieValue(req, OUR_COOKIE) || (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
      const user = await userFor(token, authOrigin);
      if (!user) return json({ error: 'Not signed in (or the session expired). Sign in again.' }, 401, token ? { 'Set-Cookie': sessionCookie('', 0) } : {});

      if (route === 'sign-out') {
        sessions.delete(token);
        await authFetch('sign-out', { origin: authOrigin, token, body: {} }).catch(() => {});
        return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
      }
      if (route === 'me') return json({ user });

      await ensureSchema();

      // ----- league -----
      if (route === 'profile' && req.method === 'GET') {
        await joined(user.id);
        const [p] = await sql`select callsign from profiles where user_id = ${user.id}`;
        return json({ callsign: p?.callsign ?? null, suggested: defaultCallsign(user.id) });
      }
      if (route === 'profile' && req.method === 'POST') {
        const b = await req.json().catch(() => ({}));
        const cs = String(b.callsign ?? '').trim().replace(/\s+/g, ' ');
        if (!CALLSIGN.test(cs)) return json({ error: 'Callsign: 3 to 20 letters, numbers, spaces, dots, dashes or underscores.' }, 400);
        await joined(user.id);
        const [taken] = await sql`select user_id from profiles where lower(callsign) = lower(${cs}) and user_id <> ${user.id}`;
        if (taken) return json({ error: `"${cs}" is taken. Try another.` }, 409);
        await sql`update profiles set callsign = ${cs} where user_id = ${user.id}`;
        league = null;
        return json({ callsign: cs });
      }
      if (route === 'league') {
        await joined(user.id);
        if (url.searchParams.get('fresh')) league = null;
        const rows = (await leagueRows()).map(({ userId, ...r }) => ({ ...r, you: userId === user.id }));
        return json({ rows, at: new Date(league?.at ?? Date.now()).toISOString() });
      }

      // ----- catches -----
      if (route === 'catches' && req.method === 'GET') {
        const since = url.searchParams.get('since');
        const from = since && !Number.isNaN(Date.parse(since)) ? since : '1970-01-01T00:00:00Z';
        const rows = await sql`select uid, data, deleted, has_photo, updated_at from catches
          where user_id = ${user.id} and updated_at > ${from}::timestamptz order by updated_at limit 1000`;
        const items = rows.map((r) => ({ uid: r.uid, data: r.data, deleted: r.deleted, hasPhoto: r.has_photo, updatedAt: new Date(r.updated_at).toISOString() }));
        return json({ items, cursor: items.length ? items[items.length - 1].updatedAt : (since || null), more: rows.length === 1000 });
      }
      if (route === 'catches' && req.method === 'POST') {
        const b = await req.json().catch(() => ({}));
        const items = Array.isArray(b.items) ? b.items : [];
        if (items.length > MAX_ITEMS) return json({ error: `At most ${MAX_ITEMS} at a time` }, 400);
        const saved = [];
        for (const it of items) {
          if (!UUID.test(String(it.uid))) continue;
          const data = it.data && typeof it.data === 'object' ? it.data : {};
          delete data.photo;
          const seen = data.seenAt && !Number.isNaN(Date.parse(data.seenAt)) ? data.seenAt : null;
          await sql`insert into catches (user_id, uid, data, seen_at, deleted, updated_at)
            values (${user.id}, ${it.uid}, ${JSON.stringify(data)}::jsonb, ${seen}, ${!!it.deleted}, clock_timestamp())
            on conflict (user_id, uid) do update set data = excluded.data, seen_at = excluded.seen_at,
              deleted = excluded.deleted, updated_at = clock_timestamp()`;
          if (it.deleted) await sql`delete from catch_photos where user_id = ${user.id} and uid = ${it.uid}`;
          saved.push(it.uid);
        }
        if (saved.length) league = null;
        return json({ saved });
      }
      if (route === 'photo') {
        const uid = url.searchParams.get('uid') || '';
        if (!UUID.test(uid)) return json({ error: 'bad uid' }, 400);
        if (req.method === 'PUT') {
          const buf = new Uint8Array(await req.arrayBuffer());
          if (!buf.length || buf.length > MAX_PHOTO) return json({ error: 'Photo missing or too big' }, 400);
          const [row] = await sql`select deleted from catches where user_id = ${user.id} and uid = ${uid}`;
          if (!row) return json({ error: 'Upload the sighting first' }, 409);
          const hex = Buffer.from(buf).toString('hex');
          await sql`insert into catch_photos (user_id, uid, jpeg) values (${user.id}, ${uid}, decode(${hex}, 'hex'))
            on conflict (user_id, uid) do update set jpeg = excluded.jpeg`;
          await sql`update catches set has_photo = true, updated_at = clock_timestamp() where user_id = ${user.id} and uid = ${uid}`;
          return json({ ok: true });
        }
        const [row] = await sql`select encode(jpeg, 'base64') as b64 from catch_photos where user_id = ${user.id} and uid = ${uid}`;
        if (!row) return json({ error: 'No photo' }, 404);
        return new Response(Buffer.from(row.b64.replace(/\s/g, ''), 'base64'), { headers: { ...cors, 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000' } });
      }
      return json({ error: 'Unknown route' }, 404);
    } catch (e) {
      return json({ error: `Server error: ${e.message}` }, 500);
    }
  };
}
