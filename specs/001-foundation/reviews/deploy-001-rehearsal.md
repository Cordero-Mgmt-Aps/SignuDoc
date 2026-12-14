# Deployment rehearsal: 001-foundation

## Provisioning (development)

- Project: development, `vtuafbtzybztozoucajw`. Production was not touched (no `provision production` yet).
- Date: 2026-12-14. Run by the production-deployer through the `supabase-dev` MCP `execute_sql`, one committed file per call, whole and unchanged (scripts as of commit `280351a`, working tree clean for `db/platform`).
- After this run, the header comments of the `db/platform/*.sql` scripts were reworded to say who runs them (the production-deployer through the MCP, production only after `provision production`). No SQL statement changed; `git diff` of the scripts shows comment lines only.
- Task: H-1, SQL part. The password, the Exposed schemas check and `.env.local` remain with the human (see "Left for the human").

### Pre-state (read-only catalog queries)

| Check                                        | Result                       |
| -------------------------------------------- | ---------------------------- |
| `pg_roles` where `rolname = 'signudoc_app'`  | no row: the role did not exist |
| `pg_namespace` where `nspname = 'signudoc'`  | no row: the schema did not exist |

A clean first run, which `01` handles. `90-verify.sql` was not run before provisioning: its `has_*_privilege('signudoc_app', ...)` calls raise an error when the role does not exist, and the two queries above already establish the state it would report.

### Scripts

| Order | File                         | Result                         |
| ----- | ---------------------------- | ------------------------------ |
| 1     | `91-inventory.sql` (before)  | 61 rows, saved for comparison  |
| 2     | `01-role-and-schema.sql`     | completed, no error, no notice |
| 3     | `02-limits.sql`              | completed, no error            |
| 4     | `03-grants.sql`              | completed, no error            |
| 5     | `90-verify.sql`              | every `ok` row true (below)    |
| 6     | `91-inventory.sql` (after)   | identical outside `signudoc`   |

### 90-verify.sql (after provisioning)

| Check | Expected | Actual | ok |
| --- | --- | --- | --- |
| role signudoc_app exists and can log in | true | true | true |
| role is not a superuser | false | false | true |
| role has no createrole | false | false | true |
| role has no createdb | false | false | true |
| role has no bypassrls | false | false | true |
| role has no replication | false | false | true |
| role does not inherit (noinherit) | false | false | true |
| role is a member of anon | false | false | true |
| role is a member of authenticated | false | false | true |
| role is a member of postgres | false | false | true |
| role is a member of service_role | false | false | true |
| role is a member of any role at all | none | none | true |
| roles that can act as signudoc_app (record) | postgres on Supabase | postgres | (record) |
| connection limit | 10 | 10 | true |
| statement_timeout | 60s | 60s | true |
| lock_timeout | 10s | 10s | true |
| idle_in_transaction_session_timeout | 60s | 60s | true |
| search_path | signudoc | signudoc | true |
| no per-database setting overrides the role settings | none | none | true |
| rolconfig (record) | | statement_timeout=60s, lock_timeout=10s, idle_in_transaction_session_timeout=60s, search_path=signudoc | (record) |
| schema signudoc exists, owned by signudoc_app | signudoc_app | signudoc_app | true |
| grants on schema signudoc and its objects to anyone but signudoc_app | none | none | true |
| API roles with a privilege on schema signudoc | none | none | true |
| API roles with a privilege on a table or sequence in signudoc | none | none | true |
| new functions of signudoc_app: no EXECUTE for PUBLIC by default | true | true | true |
| default privileges that give others access to new objects in signudoc | none | none | true |
| objects in signudoc owned by another role | none | none | true |
| tables, views, sequences outside signudoc it can reach | none | none | true |
| privileges outside signudoc without schema USAGE (record) | | extensions.pg_stat_statements, extensions.pg_stat_statements_info | (record) |
| SECURITY DEFINER routines outside signudoc it can call | none | none | true |
| schemas other than signudoc where it can CREATE | none | none | true |
| CREATE on the database (new schemas) | false | false | true |
| schemas other than signudoc it has USAGE on (record) | | public | (record) |
| TEMP on the database (record; PUBLIC default, session-private) | | true | (record) |
| constraint names of SignuDoc migrations found outside signudoc | none | none | true |

30 checks, all true. None of them depends on the password: a role with no password simply cannot log in yet, and no row tests a login. The five record rows match what `db/platform/README.md` predicts:

- `postgres` can act as `signudoc_app` (granted by `01`, needed on Supabase; `signudoc_app` gains nothing).
- `pg_stat_statements` views: Supabase grants them to `PUBLIC`, but the role has no `USAGE` on `extensions`, so it cannot reach them.
- `USAGE` on `public` and `TEMP` on the database: `PUBLIC` defaults of the project. They let the role see names, not read or change rows (row 50 is `none`). Removing them would change the project for every application, so that stays a human decision.

The constraint-name risk from `tasks.md` (row 60) is clear on development: none of `user_role_check`, `signers_signature_meaning_check`, `envelopes_signature_level_check` exists outside `signudoc`.

### Inventory outside signudoc, before and after

| | Before | After |
| --- | --- | --- |
| Rows with `ours = false` | 60 | 60 |
| Every row identical (schema, kind, count, md5) | | yes |
| sha256 of those rows (first 16 hex) | `5b58ac34ca700a00` | `5b58ac34ca700a00` |
| Applied migrations in `signudoc` | 0 | 0 |

Covered by the inventory: `(database)` event triggers (7) and extensions (8), and the schemas `auth`, `calcom`, `extensions`, `graphql_public`, `pgbouncer`, `private`, `public`, `realtime`, `storage` and `vault`. No extension and no event trigger was added or changed. The schema `signudoc` is still empty, so it has no rows of its own yet.

The changes outside the inventory's scope are exactly the ones the scripts intend: the new role `signudoc_app` with its role settings, `postgres` made a member of `signudoc_app`, the new schema, and the role's global default privileges (which only affect objects `signudoc_app` creates).

### Left for the human (H-1)

1. **Password.** In a terminal in this repository run `node db/platform/scram-verifier.mjs`, then paste the single `alter role signudoc_app password 'SCRAM-SHA-256$...'` line it prints into the SQL editor of the **development** project and run it. Store the password in the password manager as `SignuDoc signudoc_app (development)`. Details: `db/platform/README.md`, "Setting the password".
2. **Exposed schemas.** Supabase dashboard, development project, Project Settings, Data API, Exposed schemas: `signudoc` must not be listed. Do not add it. This is project configuration, not a catalog fact, so it was not verified here. Rows 42 and 43 show that the API roles could not use the schema even if it were listed.
3. **`.env.local`.** Write the Development list of `docs/deployment/environment-variables.md`: `DATABASE_URL` and `DATABASE_URL_UNPOOLED` (both the **Session pooler** string from the development project's Connect dialog, port 5432, user `signudoc_app.vtuafbtzybztozoucajw`, the development password, `?sslmode=require`), `DATABASE_SCHEMA=signudoc`, `DATABASE_POOL_MAX=3`, `APP_URL=http://localhost:3003`, `EMAIL_DRIVER=capture`.
4. Then `node .claude/harness/harness.mjs db target` must report OK before T-010.
