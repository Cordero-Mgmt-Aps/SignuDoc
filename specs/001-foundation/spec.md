---
id: "001"
title: "Foundation: own schema on shared Supabase and first production deployment"
type: chore
status: in-progress
owner: product-manager
created: 2026-12-11
updated: 2026-12-11
related: []
approved_by: Ernesto Del Palacio Saiz
approved_at: "2026-12-11T17:03:08.721Z"
approved_hash: "sha256:976502017818d8d8"
approved_via: chat
---

# Foundation: own schema on shared Supabase and first production deployment

## Summary
SignuDoc must run on the Supabase projects it shares with Cordero CRM, The League and cal.diy. Out of the box it assumes it owns the whole database and would create its tables next to the neighbours' tables. This chore confines SignuDoc to its own schema (`signudoc`) and its own bounded role (`signudoc_app`). It then deploys SignuDoc to production on Vercel for the first time, at https://docusign.corderomgmt.com, with real email.

Success has three parts:
- An administrator can set up the install and complete a real signing.
- Nothing outside the SignuDoc schema was created, read, locked or slowed, on development or on production.
- Every other SignuDoc install behaves exactly as before.

Contract: `docs/harness/shared-supabase.md`. Brief: `docs/harness/foundation-brief.md`.

## Scope
- In:
  - The database schema becomes a deployment setting. When the setting is unset, the behavior is the same as today.
  - The mapping is made at the fewest possible seams. It covers the migrator, its record of applied migrations, runtime queries that name the default schema, backup, retention, and backup restore.
  - A test that runs the full migration set into a non-default schema.
  - Provisioning scripts for the schema and the app role: ownership, grants, connection limit, statement, lock and idle-in-transaction timeouts, and verification queries. The human runs them, on development first and then on production.
  - The connection approach for runtime and for the migrator on Vercel.
  - Preview deployments wired to the development project.
  - A private Blob store for files and a second private Blob store for daily backups.
  - Resend email in the EU region.
  - Strict secrets, a setup secret and the cron secret.
  - The custom domain.
  - The environment variable list (names, environments and sources, never values).
  - Runbooks: first deployment, rollback, secret rotation, restore.
  - Rehearsal on development, the first production release, and verification.
- Out:
  - Advanced signing providers (eID Easy, CSC).
  - Single sign-on.
  - BotID.
  - A certificate from a certificate authority for the seal (the install's self-signed certificate is used).
  - Hosted mode and public sign-up.
  - Proposing the configurable schema to the upstream project (a follow-up for the human).
  - Any use of Supabase Auth, Storage, Realtime, Edge Functions or the Data API.
  - Any change to a neighbour's objects or to project-wide settings and extensions.

## Acceptance criteria
| ID | Criterion |
|---|---|
| AC-001 | While the schema setting is unset, the migrator and the app shall behave as today: the unit, database and end-to-end suites pass unchanged, and objects land in the default schema. |
| AC-002 | When the full migration set runs on a local Postgres with the schema setting pointing at a non-default schema, every SignuDoc object shall be created in that schema, including the record of applied migrations, and the default schema shall contain zero SignuDoc objects afterwards (automated test). |
| AC-003 | When the migrator runs a second time against the same schema, it shall apply nothing and report "up to date". |
| AC-004 | While the schema setting points at a non-default schema, sign-in, envelope creation, signing, the daily retention job and the daily backup shall operate only on objects in that schema. A backup taken there shall restore into that same schema (automated or rehearsed test). |
| AC-005 | No migration file that came from upstream is edited. The plan lists every changed upstream file with the reason for the change. |
| AC-006 | After provisioning on a shared project, the verification queries shall show all of the following. The app role owns the SignuDoc schema. It is not a superuser. It does not have `createrole`, `createdb` or `bypassrls`. It is not a member of `postgres`, `service_role`, `authenticated` or `anon`. It has a connection limit, a statement timeout, a lock timeout and an idle-in-transaction timeout, all equal to the values recorded in the plan. The SignuDoc schema grants nothing to `anon`, `authenticated`, `service_role` or `PUBLIC`, and is not in the Data API's exposed schemas. |
| AC-007 | If the app role tries to read, write or create any object in a schema other than the SignuDoc schema (system catalogs excepted), the database shall refuse with a permission error. |
| AC-008 | When the migrations are rehearsed on the development project, the object inventory of every schema other than `signudoc` shall be identical before and after, and the recorded applied versions shall match the migration set. |
| AC-009 | When the production build has run, the same inventory check shall pass on the production project, and the applied versions recorded in the SignuDoc schema shall equal the released migration set. |
| AC-010 | If a migration fails during the production build, the build shall fail, that migration's changes shall be rolled back, and the previous deployment (or, the first time, no deployment) shall keep serving. |
| AC-011 | A preview deployment shall connect only to the development project's SignuDoc schema, and its build log shall show that migrations were skipped. The Preview environment in Vercel holds no production connection value. |
| AC-012 | Production shall answer at https://docusign.corderomgmt.com with a valid TLS certificate. Links in emails, on the audit certificate and in auth callbacks shall use this host. |
| AC-013 | On first visit, setup shall ask for the setup secret. Without the secret, no administrator can be created. With it, the human becomes the administrator. Public sign-up is not offered. |
| AC-014 | When the administrator sends a test envelope to a real mailbox, the invitation shall arrive from the verified sending domain with SPF and DKIM passing. The signer can sign. The sealed PDF and the audit certificate can be downloaded. The verify page reports the document as valid. |
| AC-015 | An uploaded PDF shall be stored in the private Blob store. A request for the stored file that does not go through the app shall be refused. |
| AC-016 | The app shall refuse to start in production without its own auth secret (strict secrets). A call to the internal job routes without the cron secret shall be refused with 401 or 403. On the first day after release, the retention, backup and webhook crons each complete successfully, and a backup copy exists in the backup store. |
| AC-017 | The environment variable list shall name every variable the release needs, per environment (Development, Preview, Production), with the source of its value. No value appears in the repository, a log or the chat. |
| AC-018 | Runbooks for the first deployment, rollback, secret rotation and restore shall exist. Each step is marked as either "human" or "agent". |

## Non-functional requirements
- NFR-001 Neighbour safety: no SignuDoc statement holds a lock on, or reads, an object outside its schema. The app role's connection limit plus SignuDoc's pool sizes must leave room for the neighbours. The plan states the numbers and the reasoning, verified against current Supabase limits.
- NFR-002 Upstream footprint: a weekly SignuDoc release must keep merging without conflicts in the mapping. New files are preferred over edits.
- NFR-003 Privacy (GDPR): signer and sender personal data is held only in the SignuDoc schema and the private Blob stores. Retention follows the app's retention settings, and backups are kept 30 days. Data is kept in EU regions where the provider allows it. Agents never query neighbours' tables. No personal data, tokens or connection strings appear in logs.

## Risks
- The address `docusign.corderomgmt.com` uses another company's e-signature brand name. Signing emails may be filtered as phishing, and a trademark complaint is possible. Changing the address later breaks links already sent, and old audit records will carry the old host. Owner: human (accepted for now).
- The connection budget is shared with three other applications. Mitigation: the role limit and timeouts (AC-006, NFR-001).

## Open questions
| Question | Owner |
|---|---|
| Exact Resend sender address and sending domain (corderomgmt.com or a subdomain) | human |
| Pooler hostnames and modes for runtime and for the migrator; whether role-level search path and timeouts apply through the pooler | solution-architect, production-deployer |
| Connection limit and timeout values | solution-architect, production-deployer |
| How the custom role and schema behave in Supabase backups and restores | production-deployer |
| Region of both Supabase projects and of the Blob stores (EU expected) | production-deployer |

## Intake decisions
| Question | Answer | Source |
|---|---|---|
| Q1 Isolation: own schema or separate database | Own schema `signudoc` | human |
| Q2 What previews connect to | The development project's SignuDoc schema; previews never migrate | human |
| Q3 Production email | Resend, EU region | human |
| Q4 Production address | Custom domain now: docusign.corderomgmt.com (risk recorded) | human |
| The mapping is limited to the migrator and the connection; unset means today's behavior | Accepted | assumption |
| Private one-organization install: hosted mode off, setup secret, strict secrets with own auth and cron secrets | Accepted | assumption |
| Private Blob store for files; second private Blob store for daily backups, kept 30 days | Accepted | assumption |
| EU regions where offered | Accepted | assumption |
| Advanced signing providers, SSO, BotID, CA seal certificate and the upstream proposal are out of scope | Accepted | assumption |
| Sending domain is corderomgmt.com or a subdomain, verified by the human at one.com | Accepted; exact address open | assumption |
| The human runs provisioning, sets passwords, variables, the domain and DNS; agents write scripts, runbooks and the variable list | Accepted | assumption |

## Changelog
| Date | Change | By |
|---|---|---|
| 2026-12-11 | Created | product-manager |
| 2026-12-11 | Written from intake rounds 1 and 2; status in-review | product-manager |
