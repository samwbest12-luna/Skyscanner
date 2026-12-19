// Accounts and the cloud copy of the sighting log. Vercel function; vercel.json rewrites /account/* and /catches* here.
//
// Login is Neon Auth (managed Better Auth). This function signs in with Neon Auth on the app's behalf and keeps
// the Neon session token in an HttpOnly cookie on this site (same site as the app, so Safari keeps it).
// Each request checks it with Neon Auth's /get-session, so it's only as good as the Neon Auth session behind it.
// "Authorization: Bearer <token>" also works, for scripts and tests.
//
// Routes:
//   POST /account/sign-up   {email, password, name?}  -> {user} + session cookie
//   POST /account/sign-in   {email, password}         -> {user} + session cookie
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
