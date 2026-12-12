# Decision: map SignuDoc into its own schema at two seams

Date: 2026-12-11. Spec: `specs/001-foundation`.

## Context

SignuDoc runs on Supabase projects shared with three other applications and must live in schema `signudoc` as role `signudoc_app`. Upstream SignuDoc assumes it owns `public`: its 44 migrations and about 40 runtime queries write `public.<table>`, the migrator keeps `public.signudoc_migrations`, and the backup lists tables with `table_schema = 'public'`. Editing those files would conflict with almost every weekly SignuDoc release, and shipped migrations must never be edited.

## Decision

- One setting, `DATABASE_SCHEMA`. Unset or `public` means today's behavior with the SQL text untouched.
- One rewrite function, `mapSchemaSql` in `db/database-schema.mjs`: the `public.` qualifier and the `'public'` literal become the configured schema. Nothing else is rewritten.
- Two seams apply it: the migrator (`db/migrate.mjs`, its own statements and each migration file) and a `pg.Client` subclass passed to the pool (`src/lib/db/database-schema.ts`, spread into `connection.ts`). Unqualified names resolve through `search_path`, which the role carries on Supabase and the mapped client sets on direct connections.
- The schema and role are created by `db/platform` scripts that a human runs; neither the migrator nor the app creates a schema.

## Consequences

- Upstream releases merge without touching the mapping. Each release merge still reruns the database and end-to-end suites with `DATABASE_SCHEMA` set, because a new kind of schema reference (a dynamic qualifier, or `'public'` meaning something else) would escape the rewrite. A unit test fails when a new `'public'` literal appears.
- The role has no rights outside `signudoc`, so a missed mapping fails with a permission error instead of writing next to the neighbours.
- Reversing it means moving the data out of `signudoc` and dropping the setting; cheap while the install is young, harder later. Proposing the setting upstream would remove the carried edits.
