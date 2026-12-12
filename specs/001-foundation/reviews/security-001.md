# Security quick check: spec 001-foundation, T-009

Scope: working-tree diff of db/migrate.mjs, src/lib/db/connection.ts, scripts/restore-backup.ts, src/lib/db/test-database.ts, e2e/global-setup.ts, .env.example; new db/database-schema.mjs, src/lib/db/database-schema.ts, db/platform/*.sql, scram-verifier.mjs, README.md, docs/deployment/*.md (secrets and unsafe instructions only). No connection to any Supabase project was made.

Verdict: approve. No high or critical findings.

## What was checked

- Schema name: `readDatabaseSchema` accepts only `^[a-z_][a-z0-9_]{0,62}$`, rejects `pg_*` and `information_schema`, and throws otherwise. Every place that splices the name into SQL gets it from that function: the migrator (`set search_path`), `createMappedSchema`, the `SchemaClient` `set search_path`, and e2e/global-setup.ts (`drop/create schema "${schema}"`). The e2e wipe is still guarded by `assertDisposableDatabase`, which requires "e2e" in the database name.
- `SchemaClient` (database-schema.ts): it overrides only `query` and `connect`. Values and parameters are passed through untouched. For object configs it copies (`{...config, text}`), so the caller's object is not mutated. Other forms (submittables, no `text`) pass through unchanged.
- Rewrite (`mapSchemaSql`): it changes only the text of the statement, replacing `public.<ident>` and the literal `'public'`. User values travel as `$n` parameters and never reach the rewrite. The replacement is the validated name, so it cannot create an identifier from a value.
- db/platform: nothing is granted. 03 only revokes from PUBLIC, anon, authenticated and service_role inside `signudoc`. The role-global `alter default privileges ... revoke ... from public` runs as `signudoc_app` (`set role`), so it affects only objects that role creates, and that role can create only in `signudoc`. It is safe, and 90-verify check 44 and 45 verify it. 01 creates the role as login, noinherit, no superuser, createdb, createrole, bypassrls or replication, with no password. It aborts if an existing role has unsafe attributes. `grant signudoc_app to postgres` is one way (postgres can act as the app role, never the reverse), and the README explains it.
- 90-verify and 91-inventory read only catalogs (`pg_*`, `has_*_privilege`) and the object names and migration versions in `signudoc.signudoc_migrations` through `query_xml`. Neighbours' rows are never read, only counts and name hashes.
- scram-verifier.mjs: it requires a TTY and a hidden prompt, takes no argument or environment variable, and prints only the verifier. The password is never logged or stored.
- Secrets: none found in docs/deployment, db/platform or the changed files. `.env.example` has only commented placeholders.

## Observations (below high, no action required)

- `mapSchemaSql` also rewrites `public.` inside SQL string literals in statement text. This is harmless today because values are parameters. A future query that concatenates user data into SQL text would be a bug on its own, mapped or not.
- Supabase's transaction-mode pooler does not preserve a session `set search_path`. The role-level `search_path = signudoc` in 02-limits.sql covers this. Keep both.

## Follow-ups

none
