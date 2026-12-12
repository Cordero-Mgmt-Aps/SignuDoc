# Rollback

How to go back when a SignuDoc release is bad, and how to stop SignuDoc at once if it is hurting the shared database. Every step says who does it: **human** (Ernesto) or **agent** (the production-deployer, with read-only tools and the read commands of the `vercel` CLI).

## The rule: code goes back, the database only goes forward

- **Code** can go back in seconds: Vercel serves the previous deployment again, without a new build.
- **The database does not go back.** Migrations only go forward. After a rollback, the old code runs against the new schema. That is why every migration must work with the code production ran before it (`.claude/rules/20-database.md`).
- If a migration itself is wrong, the fix is a **new** migration, written in a bugfix spec and released like any other. Nobody edits, deletes or "un-applies" a row in `signudoc.signudoc_migrations`, and nobody runs the migrator against production by hand.

## A. The production build failed

The build fails when a migration fails (the migrator stops it before `next build`) or when `next build` fails. Either way the build never goes live, and the previous deployment keeps serving. On the first deployment there is no previous one, so nothing is served.

1. **agent** Read the build log. A migration failure looks like `[migrate] failed: ... Migration <file> failed`. Report the file and the error to the human.
2. **agent** Do not push again to retry. The same commit fails the same way.
3. **agent** Through the read-only `supabase-prod` MCP, list `select version from signudoc.signudoc_migrations order by 1`. Each migration file runs in its own transaction, so the failed file left nothing behind, but the files **before it in the same run are applied and stay applied**. Record which ones.
4. **agent** Check that `signudoc_app` holds no lock and no open transaction (`pg_stat_activity` and `pg_locks`, filtered by `usename = 'signudoc_app'`).
5. **human** Decide: open a bugfix spec for the migration (owner: backend-engineer), or wait. The site keeps serving the old code meanwhile, and the old code works with the migrations that were applied.

## B. The release is live and broken

1. **agent** Confirm the problem from evidence: `get_runtime_errors`, `get_runtime_logs` and the status of a public page and one database route (for example `/verify` and `/api/v1/openapi.json`). Name the deployment that was serving before the release (the newest READY Production entry before the release in `vercel ls signudoc` or `list_deployments`).
2. **agent** Propose the rollback to the human in plain words: "Serve deployment `<id>` (commit `<sha>`) again. The database keeps the migrations of this release: `<list>`. The old code works with them because `<reason>`." If the old code does **not** work with the new schema, say so: rolling back would then make things worse, and the way out is a quick bugfix release instead.
3. **human** Approve it in the chat.
4. **agent** `vercel rollback <deployment-url-or-id>`. The CLI asks for confirmation; **human** confirms. (On the Hobby plan Vercel only rolls back to the immediately previous production deployment; on Pro, to any earlier one.)
5. **agent** Check: the domain `docusign.corderomgmt.com` points at the old deployment (`vercel inspect`, or the alias in `get_deployment`), the two status checks from step 1 pass, and `get_runtime_errors` quiets down over a few minutes of traffic.
6. **agent** Tell the human this, every time: **after a rollback Vercel stops assigning the production domain to new builds of `main`.** A later push to `main` builds but does not go live until someone promotes a deployment. The fix release ends the rollback:
   - **human** After the fix is merged and its build is READY, promote it in the Vercel dashboard (Deployments, the fix deployment, Promote to Production), or approve the agent running `vercel promote <deployment-id>` with the human confirming. Promoting turns automatic assignment back on.
7. **agent** Write what happened in `specs/<id>/reviews/deploy-<id>-release.md`: what broke, the deployment served now, the migrations that stay applied, and the follow-up spec.

## C. Stop SignuDoc touching the shared database

Use this when SignuDoc is slowing or locking the database that Cordero CRM, The League and cal.diy share, and it cannot wait for a fix. It only changes SignuDoc's own role. SignuDoc is down until step 5.

1. **agent** Show the evidence first, from the catalogs only: sessions of `signudoc_app` in `pg_stat_activity` (state, how long, wait event), the locks they hold in `pg_locks`, and how many connections the role has. Never read another application's tables.
2. **human** In the Supabase SQL editor of the affected project:

   ```sql
   alter role signudoc_app nologin;
   select pg_terminate_backend(pid)
   from pg_stat_activity
   where usename = 'signudoc_app';
   ```

   The first line stops new SignuDoc connections; the second ends the ones that are open. Neither touches another role.

3. **human** Optional, so visitors see a clear page instead of errors: pause the Vercel project from its settings in the dashboard, or roll back as in section B if the cause is the new release.
4. **agent** Confirm the role has no sessions left and the locks are gone. Then find the cause with the human (a slow query, a migration, a job).
5. **human** When the cause is fixed: `alter role signudoc_app login;` in the SQL editor, and unpause the project if it was paused. Then run `db/platform/90-verify.sql`: every row `ok`.
6. **agent** Check that the app answers again, and that `signudoc_app` stays within its connection limit of 10.

## Not a rollback

- **Restoring the Supabase project from its own backups** turns back every application on the project, not only SignuDoc. That is never a SignuDoc decision. For SignuDoc's own data, see [restore.md](restore.md).
- **Removing a migration from `main`** does nothing to a database that already applied it, and breaks the next build. Write a new migration instead.
