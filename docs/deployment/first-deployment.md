# First deployment

How SignuDoc goes live for the first time at https://docusign.corderomgmt.com, on the Supabase projects it shares with Cordero CRM, The League and cal.diy. Development first, production last. Every step says who does it:

- **human**: Ernesto, in a dashboard, the Supabase SQL editor, the DNS provider or the chat. Anything with a password, key or connection string is a human step.
- **agent**: the production-deployer, with read-only tools, the committed provisioning scripts of `db/platform` run through the Supabase MCP (production only after `provision production`), `npm run db:migrate` against development, and the merge and push to `main` after `send to production`.

Background: [the isolation contract](../harness/shared-supabase.md), [the variable list](environment-variables.md), the provisioning scripts in `db/platform/` (start with its `README.md`), and the plan in `specs/001-foundation/tasks.md`.

## Before you start

- The code tasks of spec 001 (T-001 to T-006) are done and green, and the provisioning scripts exist: `01-role-and-schema.sql`, `02-limits.sql`, `03-grants.sql`, `90-verify.sql`, `91-inventory.sql` and `scram-verifier.mjs` (task T-007).
- You have a password manager entry ready for each of: the development `signudoc_app` password, the production `signudoc_app` password, the two `BETTER_AUTH_SECRET`s, the two `CRON_SECRET`s, the two `SETUP_TOKEN`s, and the two Resend keys.

## 1. Provision the development project (H-1)

1. **agent** On the Supabase **development** project (`vtuafbtzybztozoucajw`), through the `supabase-dev` MCP: `db/platform/91-inventory.sql` (the "before"), then `01-role-and-schema.sql`, `02-limits.sql`, `03-grants.sql`, one at a time and in this order, each as the whole committed file, unchanged. Each is safe to run twice. No approval is needed on development.
2. **agent** `90-verify.sql` and `91-inventory.sql` again. Every row with a value in `ok` must be `true`, and the inventory must be identical outside `signudoc`. If not, the agent stops and reports; you do not go on to the password. The results go into `specs/001-foundation/reviews/deploy-001-rehearsal.md`.
3. **human** Make a password for `signudoc_app` in the password manager: 32 random characters, letters and digits only (the script accepts any printable ASCII of at least 16 characters, but anything else must be URL-encoded in a connection string). Save it as "SignuDoc development database".
4. **human** On your computer, in the repository: `node db/platform/scram-verifier.mjs`. It asks for the password twice without showing it and prints one line that starts with `alter role signudoc_app password 'SCRAM-SHA-256$`. The quoted part is a one-way fingerprint of the password, not the password.
5. **human** Open the development project's SQL editor, paste that line and run it. Supabase's query history then holds the fingerprint only.
6. **human** Settings, API (Data API), Exposed schemas: check that `signudoc` is **not** in the list. Do not add it.
7. **human** Write `.env.local` from the Development table in [environment-variables.md](environment-variables.md).
8. **agent** `node .claude/harness/harness.mjs db target` must say the target is development, schema `signudoc`, role `signudoc_app`. If not, the agent names what to fix in `.env.local`.

## 2. Rehearse the migrations on development (T-010)

1. **agent** Through the read-only `supabase-dev` MCP: run `90-verify.sql` and `91-inventory.sql` and save the result (the "before" inventory). Check that none of the constraint names `user_role_check`, `signers_signature_meaning_check`, `envelopes_signature_level_check` exists outside `signudoc`; if one does, stop (see the Risks in the plan).
2. **agent** `npm run db:migrate`. Every migration is reported as applied `in schema signudoc`. Run it again: `database is up to date`.
3. **agent** Inventory again (the "after"): identical for every schema except `signudoc`; the applied versions equal the files in `db/migrations`; no `signudoc_app` session left idle in a transaction.
4. **agent** Record `show max_connections`, the pooler region (from the host name), and what a Supabase backup and restore does with a custom role and its password, in `specs/001-foundation/reviews/deploy-001-rehearsal.md`.

## 3. Vercel, Blob, Resend and the domain (H-2)

1. **human** Vercel, project `signudoc`, team `cordero-management`: Settings, Functions, region **Frankfurt (`fra1`)**. Settings, Git: production branch `main`. Settings, Deployment Protection: keep Vercel Authentication on for previews.
2. **human** Storage, Create, Blob, three **private** stores, all in Frankfurt:
   - `signudoc-files`: connect it to the project for **Production** only.
   - `signudoc-dev-files`: connect it for **Preview** and **Development** only.
   - For both connections leave "Add a read-write token env var" **unticked**. Vercel then adds `BLOB_STORE_ID` and the app reaches the store with short-lived OIDC credentials, so there is no long-lived store token to leak.
   - `signudoc-backups`: do **not** connect it. Copy its read-write token from the store's settings for `BACKUP_BLOB_READ_WRITE_TOKEN` (entered in step 5). If you can, make it in another Vercel team, so losing this team does not take the backups with it (`docs/backup-and-restore.md`).
3. **human** Resend, region **EU (Ireland, eu-west-1)**: add the sending domain (recommended: a subdomain of corderomgmt.com, so the main domain's existing mail records are untouched). Add the SPF, DKIM and, if the domain has none, DMARC records it shows at one.com. Wait until Resend says "Verified". Create two **sending access** API keys for that domain: one named for production, one for preview.
4. **human** Vercel, Settings, Domains: add `docusign.corderomgmt.com`. Add the CNAME record Vercel shows at one.com. Wait until Vercel shows the certificate as issued.
5. **human** Enter the **Preview** variables from [environment-variables.md](environment-variables.md). Not the Production ones yet.
6. **agent** `vercel env ls preview` (names only): every Preview name is there, and none of the "never set" names.

## 4. Check a preview (T-011)

1. **agent** Push the feature branch (`chore/001-foundation`). Vercel builds a preview.
2. **agent** The build log shows `[migrate] skipped: not a production build`.
3. **agent** The Vercel MCP (names and targets only) shows no `DATABASE_URL_UNPOOLED` in Preview and no Production-only value there.
4. **human** Open the preview URL (Vercel asks you to sign in to Vercel first). Setup asks for the **preview** `SETUP_TOKEN`; create an account; create one envelope.
5. **agent** `91-inventory.sql` on development: only `signudoc` changed. Findings go into the rehearsal report.

## 5. Provision production and enter its variables (H-3)

1. **human** Type `provision production` in the chat. It allows the agent to run the provisioning scripts on production for 24 hours, and it ends early if a script changes.
2. **agent** Section 1, steps 1 and 2, on the Supabase **production** project (`lumdcicucgjwtccycxtk`) through the `supabase-prod` MCP. If the hook refuses a script, the agent stops and reports the reason. The results go into `specs/001-foundation/reviews/deploy-001-release.md`.
3. **human** Section 1, steps 3 to 6, on the production project, with a **new** password ("SignuDoc production database"), never the development one.
4. **human** Enter the **Production** variables from [environment-variables.md](environment-variables.md). Check that the Resend domain and the Vercel domain still show as verified.
5. **human** Tell the agent you are done. Do not paste anything.

## 6. Production preflight (T-012)

1. **agent** The usual preflight from `docs/harness/deployment.md`: typecheck, lint, tests, build; every migration rehearsed on development.
2. **agent** Through the read-only `supabase-prod` MCP: `90-verify.sql` all `ok`; the constraint-name check from section 2; `91-inventory.sql` saved as "before"; `show max_connections`. If it is below 60, stop and ask the human: the role's limit of 10 must stay at most one sixth of it.
3. **agent** Every Production variable name is present (`vercel env ls production`).
4. **agent** Writes the preflight section of `specs/001-foundation/reviews/deploy-001-release.md` and reports `Verdict: approve` or what is missing.

## 7. Release (T-013)

1. **human** Type `send to production` in the chat.
2. **agent** Merge `chore/001-foundation` into `main` and push. Nothing else deploys production.
3. **agent** Watch the production build: the migrator prints `[migrate] applied <file>` for each migration and ends with `[migrate] done: applied <n> of <n> migration(s) using DATABASE_URL_UNPOOLED in schema signudoc.`, then `next build` runs. Any other variable name in that line (for example `DATABASE_URL`) means the session connection is missing: report it. If a migration fails, the build fails and nothing is served (there is no earlier deployment). The failed file is rolled back, but the files before it in the same run stay applied; the next build continues from there. The agent reports it and does not push again; see [rollback.md](rollback.md).
4. **agent** After the build: `91-inventory.sql` identical outside `signudoc`; the applied versions equal the released set; `https://docusign.corderomgmt.com` answers with a valid certificate; `/api/internal/backup` without a bearer token answers 401 or 403.

## 8. Set up and sign for real (H-4)

1. **human** Open https://docusign.corderomgmt.com. Setup asks for the **production** `SETUP_TOKEN`. Create the administrator.
2. **human** Settings, Organization: "Who can sign up" = nobody.
3. **human** Send a test envelope to a real mailbox you control. In the received message's headers, check that SPF and DKIM pass and that the links use `docusign.corderomgmt.com`. Sign it. Download the sealed PDF and the audit certificate. The verify page says the document is valid.
4. **human** Give the agent the envelope id (not a link with a token in it).
5. **agent** Check that a stored file of that envelope cannot be fetched from the Blob store without going through the app.
6. **human** Leave `SETUP_TOKEN` in Production and its copy in the password manager. Setup is closed for good once an administrator exists; the token is only asked for again if the install ever has accounts but no administrator.

## 9. The day after (T-014)

1. **agent** In the Vercel logs, the three daily crons (retention 09:00, backup 08:00, webhooks 09:30 UTC) answered 200.
2. **agent** A `database/` object exists in `signudoc-backups` (names only).
3. **agent** No runtime errors; `signudoc_app` never above 10 connections in the Supabase connection report.
4. **agent** Closes the release report; the spec moves to `released`.

## If something goes wrong

- A step fails before section 7: nothing is live. Fix it and repeat the step.
- The production build fails: [rollback.md](rollback.md).
- SignuDoc slows the shared database: [rollback.md](rollback.md), "Stop SignuDoc touching the database".
- A secret leaks: [secret-rotation.md](secret-rotation.md).
- Data is lost or damaged: [restore.md](restore.md).
