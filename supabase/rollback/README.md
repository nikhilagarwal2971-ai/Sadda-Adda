# Rollback & recovery

Migrations are forward-only in production. To roll back:

1. **Before every production migration** take a backup: `pg_dump --format=custom "$DATABASE_URL" > nexus-$(date +%F).dump`
   (Supabase: also enable PITR).
2. Apply the rollback script(s) for the migrations to undo, newest first:
   `psql "$DATABASE_URL" -f supabase/rollback/<migration>.down.sql`
3. Recover data from the dump if needed: `pg_restore --data-only -t <table> nexus-YYYY-MM-DD.dump`.

`down` scripts drop objects created by the matching migration. Ledger data destroyed by a rollback can only be
restored from backups; never roll back `0002_ledger` on a database with real postings without a dump.

Local development: `npm run db:reset` drops and recreates the `public` schema and re-applies everything.
