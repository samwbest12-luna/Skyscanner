// Accounts and the cloud copy of the sighting log. Vercel function; vercel.json rewrites /account/* and /catches* here.
//
// Login is Neon Auth (managed Better Auth). Neon Auth keeps the session in a cookie, but Safari won't keep a
// cookie for another site (the app is on github.io), so this function signs in on the phone's behalf and hands
// the session token back. The app keeps it and sends it as "Authorization: Bearer ...". Each request checks it
// with Neon Auth's /get-session, so a token is only as good as the Neon Auth session behind it.
//
// Routes:
//   POST /account/sign-up   {email, password, name?}  -> {token, user}
//   POST /account/sign-in   {email, password}         -> {token, user}
//   POST /account/sign-out
//   GET  /account/me                                  -> {user}
//   GET  /account/health                              -> which settings are present (no secrets)
//   GET  /catches?since=ISO                           -> {items, cursor}   rows changed after `since`
//   POST /catches           {items:[{uid, data, deleted}]} -> {saved}
//   PUT  /catches/photo?uid=...   body: image/jpeg
//   GET  /catches/photo?uid=...   -> image/jpeg
import { neon } from '@neondatabase/serverless';
import { core } from '../relay/sync-core.js';

const env = process.env;
const dbUrl = env.DATABASE_URL || env.POSTGRES_URL || env.NEON_DATABASE_URL || '';
const authUrl = (env.NEON_AUTH_BASE_URL || env.NEON_AUTH_URL || env.NEXT_PUBLIC_NEON_AUTH_URL || env.VITE_NEON_AUTH_URL || '').replace(/\/+$/, '');
const sql = dbUrl ? neon(dbUrl) : null;

const handle = core({ sql, authUrl, fetch: (...a) => fetch(...a) });
export { handle as GET, handle as POST, handle as PUT, handle as OPTIONS };
