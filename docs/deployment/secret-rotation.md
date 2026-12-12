# Secret rotation

How to change each secret SignuDoc uses, what happens to people and data when it changes, and in which order to do it so the site stays up. Every step says who does it: **human** (Ernesto) or **agent** (the production-deployer, who never sees a value).

Rotate a secret when it may have leaked (it was pasted somewhere, a laptop was lost, someone with access left), and otherwise on the schedule you choose. Names, environments and sources are in [environment-variables.md](environment-variables.md).

## Rules for every rotation

- **human** Make the new value in the password manager first. Never paste it in the chat, an issue, a commit or a terminal command that is kept in shell history.
- **human** In Vercel, edit the variable for **one environment at a time** (Production or Preview), and keep it marked Sensitive. Production and Preview never share a value.
- **A variable change reaches only deployments built after it.** So every rotation ends with a redeploy:
  - **human** Vercel, Deployments, the current Production deployment, Redeploy. Agents do not start production deployments. The build runs the migrator first, which reports `database is up to date`.
  - **agent** Check the new deployment is READY and aliased to `docusign.corderomgmt.com`, that `/verify` and `/api/v1/openapi.json` answer 200, and that `get_runtime_errors` stays quiet.
- **Older deployments keep the old values.** After a rotation, rolling back to a deployment built before it brings the old secret back (or, for a database password, fails to connect). Roll back only to deployments built after the last rotation.
- **agent** At the end, `vercel env ls production` (names only): the variable is still there, in the right environment.
- Record each rotation (date, which secret, why) with the incident or in the release report.

## The `signudoc_app` database password

Used in `DATABASE_URL` and `DATABASE_URL_UNPOOLED` (Production), `DATABASE_URL` (Preview, the development project), and the local `.env.local` (development project). Each project has its own role and its own password. With `BETTER_AUTH_SECRET` set, as strict mode requires, a new database password does **not** sign anyone out.

Expect a minute or two of errors on production between steps 3 and 4.

1. **human** Make a new password in the password manager: at least 32 characters, letters and numbers only. Keep the old one until step 6.
2. **human** In Vercel, Production: replace the password inside `DATABASE_URL` and `DATABASE_URL_UNPOOLED` with the new one. Nothing changes yet: the running deployment still uses the old values.
3. **human** On your computer: `node db/platform/scram-verifier.mjs`, type the new password at its hidden prompt, and in the Supabase **production** SQL editor run `alter role signudoc_app password '<the printed SCRAM-SHA-256 line>';`. From now on the running deployment cannot open new connections.
4. **human** Redeploy Production at once (see the rules above).
5. **agent** Check the deployment as above, and on `supabase-prod` that `signudoc_app` has sessions again and none are idle in a transaction.
6. **human** Delete the old password from the password manager.

For the **development** project: the same steps with the development password, the Supabase **development** SQL editor, `DATABASE_URL` in Vercel **Preview** (then redeploy the newest preview, or just push again), and `DATABASE_URL` and `DATABASE_URL_UNPOOLED` in `.env.local`. Then **agent** `node .claude/harness/harness.mjs db target` must still be OK.

## `BETTER_AUTH_SECRET`

The most disruptive one. Change it only when it may have leaked. It signs session cookies, encrypts the two-step sign-in keys and backup codes, the webhook endpoint secrets, and the key the install seals PDFs with. When it changes (from `docs/self-hosting.md`, "Sign-in security" and "Strict mode"):

- everyone is signed out;
- every authenticator stops working, so two-step sign-in must be cleared in the same step, or nobody who used it can sign in, administrators included;
- the install makes a new seal key: PDFs sealed before still verify, under the old certificate;
- the webhook endpoints must be added again.

Steps:

1. **human** Generate the new value (`openssl rand -hex 32`) into the password manager. **Keep the old value**, labelled with today's date: a database backup made before today can only be used with the secret it was made under (see [restore.md](restore.md)). Delete it once the oldest such backup is gone, after `BACKUP_KEEP_DAYS` (30) days.
2. **human** Write down the webhook endpoints (Settings, Organization, Webhooks) so they can be added again.
3. **human** In Vercel, Production: replace `BETTER_AUTH_SECRET`. Strict mode stays on (`STRICT_SECRETS=1`), so a missing or short value stops the app from starting rather than falling back to a derived secret.
4. **human** In the Supabase **production** SQL editor, clear two-step sign-in. The editor does not use SignuDoc's schema by default, so the table names carry it:

   ```sql
   update signudoc."user" set "twoFactorEnabled" = false;
   delete from signudoc."twoFactor";
   ```

5. **human** Redeploy Production straight after step 4.
6. **human** Sign in with the password, set up two-step sign-in again, add the webhook endpoints again, and tell the other account holders to do the same. The site audit trail does not record the two-step reset, so record it with the incident.
7. **agent** Check the deployment as in the rules above.

For **Preview**: the same, with the Preview value and the development project's SQL editor. Nothing there is real, so steps 1, 2 and 6 can be skipped.

## `CRON_SECRET`

Vercel sends it as a bearer token on the three daily cron calls (`/api/internal/retention`, `backup`, `webhooks`). In strict mode those routes refuse any call without it. No person or data is affected.

1. **human** Generate a new value (`openssl rand -hex 32`); replace `CRON_SECRET` in Vercel, Production; redeploy.
2. **agent** Without a token, `/api/internal/backup` answers 401 or 403. The next day, the three cron calls in the Vercel logs answered 200.

Preview has its own `CRON_SECRET`; rotate it the same way.

## `SETUP_TOKEN`

Only used by `/setup`, which is closed once an administrator exists. If it leaks: generate a new value, replace it in Vercel, redeploy. Nobody is affected.

## `RESEND_API_KEY`

Production and Preview each have their own sending-only key, so either can be revoked alone. Make the new key work before revoking the old one, so no email is lost.

1. **human** Resend dashboard (EU region), API Keys: create a new **sending access** key for the verified sending domain, named for production with today's date.
2. **human** Replace `RESEND_API_KEY` in Vercel, Production; redeploy.
3. **human** In the app, Settings, Organization: "Send me a test email". It arrives with SPF and DKIM passing.
4. **human** Resend: revoke the old key.
5. **agent** No email errors in `get_runtime_errors` or `get_runtime_logs` over the next hour.

## Blob store credentials

- **`signudoc-files` and `signudoc-dev-files`** are connected with OIDC (`BLOB_STORE_ID`): Vercel issues short-lived credentials and rotates them itself, so there is nothing to rotate. If a `BLOB_READ_WRITE_TOKEN` ever appears in the project for them, **human** revoke it on the store's Projects tab ("Revoke Token"), redeploy, and **agent** check that uploads and downloads still work.
- **`signudoc-backups`** is not connected to the project; the app reaches it with the store's static token in `BACKUP_BLOB_READ_WRITE_TOKEN`. That token never expires, and it can read every backup, which holds the same data as the database. Vercel's Blob documentation (checked 2026-12-12) describes revoking and restoring a store's read-write token, but not issuing a new one. If it leaks:
  1. **human** Look in the store's Settings for an option to issue a new token. If there is one, use it, replace `BACKUP_BLOB_READ_WRITE_TOKEN` in Production, and redeploy.
  2. **human** If there is none: make a new private store (Frankfurt, ideally in another team), copy its token into `BACKUP_BLOB_READ_WRITE_TOKEN`, redeploy, and **agent** check that the next backup run writes `database/` and `files/` there. Then **human** revoke the old store's token if its settings offer that. Otherwise the old token stays valid as long as the old store exists, so delete the old store as soon as a restore test from the new one has worked ([restore.md](restore.md), section C).
- After any Blob change, **agent** checks that a stored file still cannot be fetched without going through the app.
