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

## Migration rehearsal (T-010)

- Project: development, `vtuafbtzybztozoucajw`. Production was not touched.
- Date: 2026-12-14. Branch `chore/001-foundation` at `c111d7c`; `db/platform` unchanged since that commit.
- `90-verify.sql` and `91-inventory.sql` were run through the `supabase-dev` MCP `execute_sql` as the whole committed files, unchanged. All other queries were catalog reads on `pg_constraint`, `pg_class`, `pg_stat_activity` and `pg_locks`, plus `signudoc` only. No neighbour's rows were read.
- The migrator ran as `signudoc_app` through `npm run db:migrate`, after `db target` reported OK.

### Steps

| Order | Step | Result |
| --- | --- | --- |
| 1 | `90-verify.sql` (before) | 30 checks, all `ok = true`; the 5 record rows are the same as at provisioning (below) |
| 2 | Constraint-name check (row 60) | `none`: none of `user_role_check`, `signers_signature_meaning_check`, `envelopes_signature_level_check` exists outside `signudoc` |
| 3 | `91-inventory.sql` (before) | 60 rows with `ours = false`; `signudoc`: 0 applied migrations, no objects |
| 4 | `node .claude/harness/harness.mjs db target` | `Target: development (from DATABASE_URL); DATABASE_SCHEMA=signudoc`, `OK` |
| 5 | `npm run db:migrate` | 44 lines `[migrate] applied <file>`, then `done: applied 44 of 44 migration(s) using DATABASE_URL in schema signudoc.` |
| 6 | `npm run db:migrate` again | `done: database is up to date (44 migration(s), DATABASE_URL) in schema signudoc.`, exit 0 |
| 7 | `91-inventory.sql` (after) | identical outside `signudoc` (below) |

The login worked the first time, and the migrator printed no error and no connection string.

### 90-verify.sql (before the migration)

Every row matches the table in "90-verify.sql (after provisioning)" above, row for row: 30 checks true. The record rows are `postgres` can act as the role; `extensions.pg_stat_statements` and `pg_stat_statements_info` are reachable only without schema `USAGE`; `USAGE` on `public`; `TEMP` true; `rolconfig` = `statement_timeout=60s, lock_timeout=10s, idle_in_transaction_session_timeout=60s, search_path=signudoc`.

### Inventory outside signudoc, before and after the migration

| | Before | After |
| --- | --- | --- |
| Rows with `ours = false` | 60 | 60 |
| Every row identical (schema, kind, count, md5) | | yes (`diff` empty) |
| sha256 of those rows (first 16 hex) | `804767dbf48f01a1` | `804767dbf48f01a1` |

How the hash is made: one line per row with `ours = false`, `schema<TAB>kind<TAB>objects<TAB>md5`, in the query's order, then sha256 of the file. This is a different serialization from the provisioning section's `5b58ac34ca700a00`, so the two hashes cannot be compared with each other. Both runs have the same 60 rows: the 7 event triggers and 8 extensions, plus the schemas `auth`, `calcom`, `extensions`, `graphql_public`, `pgbouncer`, `private`, `public`, `realtime`, `storage` and `vault`. No extension, event trigger, policy or object in another schema changed.

### signudoc after the migration

| Kind | Objects |
| --- | --- |
| relation table | 31 |
| relation index | 85 |
| constraint | 134 |
| type | 62 |
| function | 2 |
| trigger | 2 |
| applied migrations | 44 |

- Applied versions: the 44 versions in `signudoc.signudoc_migrations` equal the 44 file names in `db/migrations` (`diff` of the two sorted lists is empty). The first is `20260325160428_init` and the last is `20261207200000_saved_signatures`.
- Objects owned by a role other than `signudoc_app`: none (31 of 31 tables owned by the role; `90-verify.sql` row 46 was `none` before the run, and the table check after the run found 0).
- The three constraints exist in `signudoc`: `envelopes.envelopes_signature_level_check`, `signers.signers_signature_meaning_check`, `user.user_role_check`, each with the expected `CHECK` definition. The name-only lookups in the upstream migrations therefore did not skip them.
- Row level security: `relrowsecurity` is false on all 31 tables (forced: 0). No event trigger of the project enabled RLS on SignuDoc's new tables, which is what we expect: SignuDoc checks access in `src/lib`, and the schema is not exposed to the Data API.
- Sessions after the run: one `signudoc_app` backend, `idle`, `application_name = Supavisor`. This is the session pooler's pooled server connection, not a leftover transaction. `idle in transaction`: 0. Locks on `signudoc` relations: 0.
- Duration: on an empty schema the whole run took about 11 seconds (start of the pooler backend to its last state change). The migrations touched no table outside `signudoc`, so no neighbour's table was locked.

### Advisors (development), findings in `signudoc` only

- Security, WARN `function_search_path_mutable`: `signudoc.clear_bulk_send_row_reason` and `signudoc.signudoc_fields_not_for_approvers`, both created by upstream migrations. Risk is low here. Only `signudoc_app` can execute them (no `EXECUTE` for `PUBLIC`, row 44), the role's `search_path` is pinned to `signudoc`, and nobody else can create objects in the schema. They are trigger functions, so they run in the writer's session, and that writer is always `signudoc_app`. No action for this spec. If it is wanted, a SignuDoc-only migration with `alter function ... set search_path` is a backend-engineer follow-up, and an upstream proposal would be better.
- Performance, INFO `unindexed_foreign_keys` (5): `bulk_send_batches_template_id_fkey`, `embed_allowed_origins_created_by_fkey`, `recipient_download_tokens_signer_envelope_fk`, `signers_embed_api_key_id_fkey`, `webhook_endpoints_created_by_fkey`. These come from upstream and are not a risk at our data size.
- Performance, INFO `unused_index` (40 in `signudoc`): expected on tables created minutes ago.
- The other advisor findings are all in the neighbours' schemas (`public`, `private`, `calcom`) or in Supabase Auth settings. They are not SignuDoc's, and nothing here changed them.

### Recorded for the runbooks

- `show max_connections` on development: **60**. The role limit of 10 is one sixth, within the rule in T-012.
- Pooler host and region: **not verified by the deployer**. The host name exists only in `.env.local`, which the deployer may not read, and no harness command prints it. The human reads it from the development project's Connect dialog (Session pooler, the `aws-N-<region>.pooler.supabase.com` part only) and records the region in `docs/deployment/first-deployment.md`. The expected region is `eu-central-1` (Frankfurt), next to Vercel `fra1`.
- Backup and restore of custom roles (Supabase docs, searched 2026-12-14):
  - [Database Backups](https://supabase.com/docs/guides/platform/backups): "For security purposes, daily backups do not store passwords for custom roles, and you will not find them in downloadable files. If you restore from a daily backup and use custom roles, you will need to reset their passwords after the restoration completes."
  - [Upgrading](https://supabase.com/docs/guides/platform/upgrading) says the same for restores during upgrades, and adds that custom roles with `md5` passwords must be moved to `scram-sha-256` by hand. Ours is already SCRAM (`db/platform/scram-verifier.mjs`).
  - [Backup and Restore using the CLI](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore) and [Restore a Platform Project to Self-Hosted](https://supabase.com/docs/guides/self-hosting/restore-from-platform): `supabase db dump --role-only` exports the roles, and their section "Custom roles require passwords" calls for setting them again after a restore.
  - What this means for us: after a project restore, the role `signudoc_app`, its settings, the schema and the data come back, but the role cannot log in until the human sets a new verifier with `node db/platform/scram-verifier.mjs` in the SQL editor, then updates `DATABASE_URL` and `DATABASE_URL_UNPOOLED` in Vercel and redeploys. Then `90-verify.sql` must show all `ok` again. This belongs in the restore section of the runbook (T-008).

### Verdict

`approve` for T-010. AC-003, AC-008 (development) and the database half of AC-006 and AC-007 hold on development, with the evidence above. One item is still open: the pooler region, which the human reads.

## Blob stores (H-2)

Done by the deployer on 2026-12-14 at the human's request ("Can you do the blob stores in vercel while I am doing the rest?"). Team `cordero-management`, project `signudoc`.

### What was done

- Before: `vercel blob list-stores --all` showed no stores in the team, so nothing was skipped.
- Created with the Vercel MCP (`create_storage_stores_blob`, no `projectId`, so not connected):

  | Store | Id | Access | Region | Connected |
  |---|---|---|---|---|
  | `signudoc-files` | `store_FWRwDQ6bk1O2veNc` | private | `fra1` | no |
  | `signudoc-dev-files` | `store_sNzXMkGblavcdnOz` | private | `fra1` | no |
  | `signudoc-backups` | `store_Y8gL3z0O56J2yVZA` | private | `fra1` | no (and must stay so) |

- After: `vercel blob list-stores --all` lists the three, all `fra1`, status `available`, no projects. The create responses show `access: private`. The project's environment variables (names only, no decryption): none, so nothing was added.

### Why the connections were not made

The runbook wants each connection limited to some environments and with no read-write token variable. Neither tool can do that exactly:

- The MCP create tool, given a `projectId`, connects the store and creates its variables with no choice of environment and no token option.
- The installed Vercel CLI (54.6.1) has no `vercel storage connect` (current docs show it with `--environment` and OIDC by default), and `vercel blob create-store --yes` connects every environment.

So the connections are left to the human; approximating them could add `BLOB_READ_WRITE_TOKEN` or connect the wrong environment.

### Left for the human

1. Vercel, team `cordero-management`, Storage, `signudoc-files`, Projects (Connect Project): project `signudoc`, environments **Production** only, "Add a read-write token env var" **unticked**.
2. Storage, `signudoc-dev-files`, Connect Project: project `signudoc`, **Preview** and **Development** only, token box **unticked**.
3. Do not connect `signudoc-backups`. Open its settings, copy its read-write token and enter it as `BACKUP_BLOB_READ_WRITE_TOKEN` (Production, Sensitive) in step 5 of the runbook. It is a secret: it stays with you. The runbook's advice to put the backup store in another team cannot apply here: the account has only one team, so it lives beside the install.
4. Check that Settings, Security, OIDC Federation stays on (the app uses `VERCEL_OIDC_TOKEN` with `BLOB_STORE_ID`).
5. Then tell the deployer: it checks by name that `BLOB_STORE_ID` exists for Production and for Preview/Development and that no `BLOB_READ_WRITE_TOKEN` appeared.
