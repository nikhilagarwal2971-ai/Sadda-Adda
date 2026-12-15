# Deployment

## Requirements

- Node.js 20+ and a PostgreSQL 15+ database (Supabase recommended).
- Environment variables: see `.env.example`. Only `DATABASE_URL` and `AUTH_SECRET` are required.

## Steps

1. `npm ci`
2. `DATABASE_URL=… npm run db:migrate` (idempotent; applies pending migrations only).
   On Supabase run it with the connection string of the `postgres` role; the auth shim is skipped
   because `auth.users` already exists.
3. `npm run build && npm start` (or deploy to Vercel / any Node host).
4. Schedule automation once a day (e.g. 00:30 in the users' timezone), either:
   - `POST /api/cron` with header `Authorization: Bearer $CRON_SECRET` (Vercel Cron, GitHub Actions,
     cron-job.org …), or
   - `npm run automation:run` from a server cron.
   Re-running is safe: every job is keyed per user and day/month and never posts twice.

## What needs external credentials

| Feature | Without credentials | With credentials |
|---|---|---|
| Authentication | Local provider (scrypt hashes in `auth.users`) | Supabase Auth (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`) |
| Document storage | Local disk under `STORAGE_DIR` (needs a persistent volume) | Supabase Storage bucket `documents` (`SUPABASE_SERVICE_ROLE_KEY`) |
| Email notifications | Not sent; recorded as not delivered | Resend (`RESEND_API_KEY`, `NOTIFY_FROM_EMAIL`) |
| Push notifications | Not sent; recorded as not delivered | Your relay at `PUSH_WEBHOOK_URL` |
| Scheduled automation | Run manually from Settings or the CLI | `/api/cron` with `CRON_SECRET` |

The Supabase, Resend and push integrations are implemented against their documented interfaces but
were **not exercised against live services** during development (no credentials were available).
In-app notifications, local auth, local storage and the cron endpoint were tested.

## Security checklist

- Set a long random `AUTH_SECRET`; the app refuses to start in production without one.
- Serve over HTTPS (session cookie is `Secure` in production).
- Use a database role that owns the schema only for migrations; the app sets `role authenticated`
  per request so RLS applies to every user query.
- Back up the database; journal lines and audit logs are append-only by design.

## Rollback

See `supabase/rollback/README.md`. Roll back the newest migration first; each down script drops only
what its migration created.
