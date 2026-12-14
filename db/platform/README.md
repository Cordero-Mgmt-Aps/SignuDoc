# Provisioning SignuDoc on a shared Supabase project

These scripts give SignuDoc its own login role, `signudoc_app`, and its own schema, `signudoc`, inside a Supabase project that other applications also use. They touch nothing else: no other schema, no project-wide setting, no extension. The rules they implement are in [`docs/harness/shared-supabase.md`](../../docs/harness/shared-supabase.md). The numbers come from `specs/001-foundation/tasks.md`.

The production-deployer runs them through the Supabase MCP server, which connects as the project's `postgres` role. A hook lets a script through only when the query is the whole committed file, unchanged, one file per call; no other agent may run them, and nobody sends a hand-written statement instead. The **development** project (`vtuafbtzybztozoucajw`) comes first, and there the production-deployer runs them without asking. On **production** (`lumdcicucgjwtccycxtk`) it runs them only after the rehearsal on development has passed and the human has typed `provision production` in the chat. That approval lasts 24 hours and ends early if a script changes, comments included. Three steps stay with the human: the role's password, the Exposed schemas check, and the environment file. The full first-deployment order is in `docs/deployment/first-deployment.md`.

| Order | File                     | What it does                                                                                                                                                              | Changes anything |
| ----- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| 1     | `01-role-and-schema.sql` | Creates the role `signudoc_app` (login, no password, no special rights) and the schema `signudoc` owned by it. On Supabase it also makes `postgres` a member of the role. | yes              |
| 2     | `02-limits.sql`          | Connection limit 10; `statement_timeout` 60s, `lock_timeout` 10s, `idle_in_transaction_session_timeout` 60s; `search_path` `signudoc`.                                    | yes              |
| 3     | `03-grants.sql`          | Takes every right on the schema away from `PUBLIC`, `anon`, `authenticated` and `service_role`. New functions get no `EXECUTE` for `PUBLIC`. Grants nothing.              | yes              |
| 4     | `90-verify.sql`          | One table of checks. Every row with a value in `ok` must be `true`.                                                                                                       | no               |
| -     | `91-inventory.sql`       | Counts and fingerprints every schema's objects. The production-deployer uses it before and after migrations.                                                              | no               |
| -     | `scram-verifier.mjs`     | Turns the role's password into the form Postgres stores, on your own computer.                                                                                            | no               |

Each script is safe to run again: a second run changes nothing. Run `03-grants.sql` again whenever `90-verify.sql` reports a grant it does not expect.

## Steps, per project

1. **production-deployer** Runs `91-inventory.sql` and saves the result (the "before"). On production it first checks that the human has typed `provision production`.
2. **production-deployer** Runs `01-role-and-schema.sql`, then `02-limits.sql`, then `03-grants.sql`, each as the whole committed file. Each must finish without an error. If one stops with an error, it stops there and reports the error; a script that needs a change is edited here, committed and reviewed before it runs again.
3. **production-deployer** Runs `90-verify.sql` and `91-inventory.sql` again. Every row with a value in `ok` must be `true`; rows with an empty `ok` are written down for the record. The inventory must be identical outside `signudoc`. A `false` row or a difference means stop: the human does not set the password yet. The results go into the spec's rehearsal or release report.
4. **human** Settings, API, Exposed schemas: `signudoc` must **not** be listed. Do not add it.
5. **human** Set the password (next section).

## Setting the password

The password never goes into a file, a command line, the chat, or the SQL editor. The editor keeps a query history, and Postgres can log statements. What goes there instead is a SCRAM verifier: a salted hash that Postgres accepts in place of the password, and that cannot be turned back into it.

1. Create a new password in the password manager. The script accepts printable ASCII of at least 16 characters; use 32 random characters, letters and digits only, because anything else must be URL-encoded in a connection string. Use a different password for each project.
2. In a terminal, in this repository, run:

   ```bash
   node db/platform/scram-verifier.mjs
   ```

   It asks for the password twice and shows nothing while you type. It prints one line that starts with `alter role signudoc_app password 'SCRAM-SHA-256$4096:`.

3. Paste that line into the SQL editor of the **same** project and run it.
4. Store the password in the password manager, one entry per project, named `SignuDoc development database` or `SignuDoc production database`.

To change the password later, repeat these steps. Then update both connection strings in the local environment file or in Vercel, and redeploy. `docs/deployment/secret-rotation.md` has the full steps.

## Connecting as signudoc_app

Supabase's connection pooler (Supavisor) identifies the project by the user name, so through the pooler the user is `signudoc_app.<project-ref>`:

| Project     | Pooler user name                    |
| ----------- | ----------------------------------- |
| Development | `signudoc_app.vtuafbtzybztozoucajw` |
| Production  | `signudoc_app.lumdcicucgjwtccycxtk` |

Copy the host and ports from the project's Connect dialog. The runtime uses the transaction pooler and the migrator the session pooler. Which variable gets which is listed in `docs/deployment/environment-variables.md`. Never paste a connection string into the chat or a file in this repository.

## Why the scripts look the way they do

- **No password in `01`.** The role is created without one, so the script can live in git and run twice. The password is set afterwards, as a verifier.
- **`postgres` becomes a member of `signudoc_app`, never the reverse.** On Supabase, `postgres` is not a superuser. To create a schema owned by another role, and to revoke rights on that role's objects, it must be able to act as that role. This gives `signudoc_app` nothing. It also lets `postgres` rename or drop the schema `signudoc` in the SQL editor, which the restore steps rely on. On a plain Postgres run as a superuser, the grant is skipped.
- **Role-level settings.** Settings on the role apply to every connection that logs in as `signudoc_app`, including the ones the pooler opens. They take effect for new connections only.
- **Default privileges in `03` are global for the role, not per schema.** Postgres gives `PUBLIC` the right to execute every new function. A per-schema default can only add rights, never remove that built-in one. The global default affects only objects `signudoc_app` creates, and it can create objects only in `signudoc`.
- **`90` and `91` read the catalogs only.** They read names, owners and permissions, never a row of another application's tables. The only table data they read is `signudoc.signudoc_migrations`.
- **What `90` cannot remove.** `PUBLIC`'s default `USAGE` on schema `public` and `TEMP` on the database are shown for the record. They let the role see names and create session-private temporary tables. They do not let it read or change other applications' tables, which the AC-007 rows check. Removing them would change the project for every application, so that is a decision for the human, not part of these scripts.
- **A `SECURITY DEFINER` function outside `signudoc` that `signudoc_app` can call fails `90`.** Such a function runs with its owner's rights. If one appears, it belongs to another application or to Supabase. Whether to revoke `EXECUTE` from `PUBLIC` on it is a decision for the human with that application's owner. These scripts never change it.
