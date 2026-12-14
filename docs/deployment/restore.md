# Restore

How to bring SignuDoc's data back from its daily backup, on the Supabase project it shares with Cordero CRM, The League and cal.diy. The general steps are in `docs/backup-and-restore.md`, written for an install with its own database. This page says what is different here. Every step says who does it: **human** (Ernesto) or **agent** (the production-deployer).

A restore needs the backup store's token and a database password. Both stay with the human, so the restore itself is a human step. The agent prepares, checks before and after, and never sees a value.

## Two kinds of backup, only one of them is ours

- **SignuDoc's own daily backup** (`/api/internal/backup`, 08:00 UTC) writes `database/<time>.ndjson.gz` and `files/...` to the private store `signudoc-backups`, kept 30 days. It holds only SignuDoc's schema and files. **This is the one we restore from.**
- **Supabase's backups of the whole project** hold every application's data. Restoring one turns back Cordero CRM, The League and cal.diy too. That is never a SignuDoc decision, and never a way to fix SignuDoc alone.

## After a Supabase project restore

Supabase's daily backups do not keep the passwords of custom roles ([Database Backups](https://supabase.com/docs/guides/platform/backups), checked 2026-12-14; see the rehearsal report, `specs/001-foundation/reviews/deploy-001-rehearsal.md`). After a restore of the whole project, `signudoc_app`, its settings, the schema and the data come back, but the role cannot log in: SignuDoc fails with `password authentication failed`. This applies whoever ordered the restore, and on each project restored (development or production).

Do these steps in order. Steps 1 to 3 are the database password rotation in [secret-rotation.md](secret-rotation.md#the-signudoc_app-database-password), with one difference: the old password no longer works, so there is no old one to keep, and the site stays down until step 3 is done.

1. **human** Make a new `signudoc_app` password in the password manager. Run `node db/platform/scram-verifier.mjs`, type it at the hidden prompt, and in the SQL editor of the restored project run `alter role signudoc_app password '<the printed SCRAM-SHA-256 line>';`. Do not reuse the old password.
2. **human** Put the new password in both database URLs. Production: `DATABASE_URL` and `DATABASE_URL_UNPOOLED` in Vercel, Production. Development: `DATABASE_URL` in Vercel, Preview, and `DATABASE_URL` and `DATABASE_URL_UNPOOLED` in `.env.local`.
3. **human** Redeploy: the current Production deployment (Vercel, Deployments, Redeploy), or the newest preview for development. A variable change reaches only deployments built after it.
4. **agent** Run `db/platform/90-verify.sql`, whole and unchanged, through the Supabase MCP (on production only after the human typed `provision production`; otherwise the human runs it in the SQL editor and sends the agent the rows). Every row must be `ok`. If one is not, `01-role-and-schema.sql`, `02-limits.sql` and `03-grants.sql` run again, in that order, then `90-verify.sql`.
5. **agent** Check the deployment as in the rules of [secret-rotation.md](secret-rotation.md#rules-for-every-rotation): READY, `/verify` and `/api/v1/openapi.json` answer 200, `get_runtime_errors` is quiet. On the restored project, `signudoc_app` has sessions again and none are idle in a transaction, and `signudoc.signudoc_migrations` lists the versions of the deployed release. For development, `node .claude/harness/harness.mjs db target` is OK.
6. **human** Delete the old password from the password manager, and record the restore and the new password (date, why) with the incident.

## Before any restore

- **The secret.** The database backup holds two-step sign-in keys, webhook secrets and the seal key, all encrypted with the `BETTER_AUTH_SECRET` in use when the backup was made. Keep that value. If it was rotated since the backup ([secret-rotation.md](secret-rotation.md) keeps the old value for 30 days), choose with the agent: put the old value back in Production (only if it did not leak), or keep the new one and clear two-step sign-in after the restore, as the rotation page describes.
- **The connection.** The restore script runs the migrator first, which takes a session lock. So its `DATABASE_URL` is the **Session pooler** string (port 5432), user `signudoc_app.<project-ref>`, the same as `DATABASE_URL_UNPOOLED` in Vercel.
- **The schema.** `DATABASE_SCHEMA=signudoc` must be set in the shell that runs the script. Without it the script would try to restore into `public`, where the role has no rights, and fail.
- **The variables never go on a command line.** In the terminal, type `read -rs NAME`, paste the value, press Enter, then `export NAME`. It does not show and is not kept in shell history. Close the terminal when you are done.

## A. Restore production's database

Use this when SignuDoc's data in production is lost or damaged and the files in `signudoc-files` are fine. SignuDoc is offline from step 3 to step 9.

1. **agent** Confirm what is wrong from evidence (runtime errors, catalog counts for `signudoc`), and list the backups' names with the human (step 5 shows them). Propose which backup to restore and say what will be lost: everything since that backup ran.
2. **human** Decide, in the chat.
3. **human** Pause the Vercel project from its settings in the dashboard, so nobody writes while the data is set aside.
4. **human** In the Supabase **production** SQL editor, set the damaged schema aside (do not drop it yet), and make a new empty one:

   ```sql
   alter schema signudoc rename to signudoc_before_restore_YYYYMMDD;
   ```

   Then run `db/platform/01-role-and-schema.sql`, `02-limits.sql` and `03-grants.sql` again: `01` creates a new, empty `signudoc` owned by `signudoc_app`. Run `90-verify.sql`: every row is `ok` except the one that says `signudoc_app` can create objects in a schema other than `signudoc`. That row names the set-aside schema and is expected until step 10. If the editor refuses the rename (`must be owner of schema`), stop and tell the agent.

5. **human** In a terminal in the repository, at the same version as production (`git switch main && git pull --ff-only`, then `npm ci`):

   ```sh
   read -rs DATABASE_URL                 # production Session pooler string, signudoc_app
   read -rs BACKUP_BLOB_READ_WRITE_TOKEN # from the password manager or the store's settings
   export DATABASE_URL BACKUP_BLOB_READ_WRITE_TOKEN
   export DATABASE_SCHEMA=signudoc
   npm run restore-backup -- --list                                        # the database backups
   npm run restore-backup -- --skip-files                                  # the newest one
   # or: npm run restore-backup -- --skip-files --backup database/<name>  # an older one
   ```

   The script applies the migrations into the empty `signudoc`, loads the backup in one transaction (a failed restore leaves nothing half done), and refuses a schema that already has accounts. It prints the rows per table and the sign-ins and links it ended. Send the agent only the table counts.

6. **human** Unpause the Vercel project. No redeploy is needed: the variables did not change.
7. **agent** Through `supabase-prod` (read-only): `91-inventory.sql` shows no change outside `signudoc` and the set-aside schema; `signudoc.signudoc_migrations` lists the versions of the deployed release; `signudoc_app` has no session idle in a transaction. The site answers, `/verify` and `/api/v1/openapi.json` return 200, and `get_runtime_errors` is quiet.
8. **human** Sign in. Open a finished document: its audit trail shows, its download works, the verify page says valid.
9. **human** For each envelope still out for signature, send a reminder from its page: the restore ended every signing link, and the reminder emails a new one. Everyone signs in again. Passwords changed and API keys revoked after the backup was made are back as they were: change or revoke them again.
10. **human** Once you are sure (within a week: the set-aside schema holds personal data and nothing else protects it), drop it in the SQL editor:

    ```sql
    drop schema signudoc_before_restore_YYYYMMDD cascade;
    ```

    Then `90-verify.sql`: every row `ok`.

11. **agent** Write the incident in `specs/<id>/reviews/` (a bugfix or chore spec): which backup, what was lost, the counts, the checks.

## B. The files are lost too

If `signudoc-files` was deleted or damaged, the files come back from the backup store into a **new** store. Do section A with these changes:

1. **human** Before step 5: create a new **private** Blob store in Frankfurt (for example `signudoc-files-restored`). Copy its read-write token from the store's settings. Do not connect it yet.
2. **human** In step 5, also `read -rs BLOB_READ_WRITE_TOKEN` (the new store's token), export it, and run without `--skip-files`. If the copy stops part way, run `npm run restore-backup -- --files-only` to finish; files already copied are skipped.
3. **human** Disconnect the old store from Production, connect the new one for **Production** only with the read-write token box unticked (OIDC, as in [first-deployment.md](first-deployment.md), section 3). Then revoke the store's read-write token on its Projects tab, so the token used for the restore no longer works. Redeploy Production: the store connection is a variable change.
4. **agent** Check that a document opens and downloads, that `vercel env ls production` shows `BLOB_STORE_ID` and no `BLOB_READ_WRITE_TOKEN`, and that a stored file cannot be fetched without going through the app.

## C. Restore test, every few months

A backup that was never restored is a hope. Test one without touching either shared Supabase project: into a throwaway database in the local Docker Postgres.

The test puts production's personal data on the laptop for a short time. Use a laptop with an encrypted disk, and drop the database the same day.

1. **human** In the repository:

   ```sh
   docker compose up -d --wait db
   docker compose exec db createdb -U signudoc signudoc_restore_test
   docker compose exec db psql -U signudoc -d signudoc_restore_test -c 'create schema signudoc'
   export DATABASE_URL=postgres://signudoc:signudoc@127.0.0.1:5432/signudoc_restore_test
   export DATABASE_SCHEMA=signudoc
   read -rs BACKUP_BLOB_READ_WRITE_TOKEN
   export BACKUP_BLOB_READ_WRITE_TOKEN
   npm run restore-backup -- --list
   npm run restore-backup -- --skip-files
   ```

   (The local database's address and password are the public development defaults from `.env.example`, not a secret.)

2. **human** It finishes with the row counts. Send the agent the counts and the backup's name.
3. **human** `docker compose exec db dropdb -U signudoc signudoc_restore_test`, and close the terminal.
4. **agent** Compare the counts with production's row estimates for the same tables (`pg_class.reltuples` for schema `signudoc` on `supabase-prod`, catalogs only). Large gaps mean the backup is incomplete: report it.
5. **agent** Note the date and result in the latest release report. The files part (`files/`) is tested by section B's `--files-only` the next time a new store is made, or by listing `files/` in the backup store (names only).
