import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import pg from "pg";

import { listMigrationFiles, runMigrations } from "../../../db/migrate.mjs";

// The migrator and the runtime seam with DATABASE_SCHEMA set, against a real
// Postgres. It uses its own throwaway databases so the shared test database
// is left alone. Run with `npm run test:db`.

const MAPPED = "signudoc_mapped";
const MAIN_DB = "signudoc_schema_e2e";
const REFERENCE_DB = "signudoc_schema_ref_e2e";

const baseUrl =
  process.env.E2E_DATABASE_URL ??
  "postgres://signudoc:signudoc@127.0.0.1:5432/signudoc_e2e";

function urlFor(name: string): string {
  const url = new URL(baseUrl);

  url.pathname = `/${name}`;

  return url.toString();
}

async function withMaintenance<T>(
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: urlFor("postgres") });

  await client.connect();

  try {
    return await work(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function recreateDatabase(name: string) {
  await withMaintenance(async (client) => {
    await client.query(`drop database if exists "${name}" with (force)`);
    await client.query(`create database "${name}"`);
  });
}

async function dropDatabase(name: string) {
  await withMaintenance((client) =>
    client.query(`drop database if exists "${name}" with (force)`),
  );
}

async function inDatabase<T>(
  name: string,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: urlFor(name) });

  await client.connect();

  try {
    return await work(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function names(
  client: pg.Client,
  schema: string,
  sql: string,
): Promise<string[]> {
  const result = await client.query<{ name: string }>(sql, [schema]);

  return result.rows.map((row) => row.name).sort();
}

const TABLES = `
  select c.relname as name from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = $1 and c.relkind in ('r', 'p')`;
const CHECKS = `
  select con.conname as name from pg_constraint con
  join pg_namespace n on n.oid = con.connamespace
  where n.nspname = $1 and con.contype = 'c'`;

const savedSchema = process.env.DATABASE_SCHEMA;
let tempDir: string | undefined;

before(async () => {
  // The migrator reads the variable when no schema is passed; every call
  // below says which schema it means.
  delete process.env.DATABASE_SCHEMA;

  await recreateDatabase(MAIN_DB);
  await recreateDatabase(REFERENCE_DB);
  await inDatabase(MAIN_DB, (client) =>
    client.query(`create schema ${MAPPED}`),
  );
});

after(async () => {
  if (savedSchema === undefined) {
    delete process.env.DATABASE_SCHEMA;
  } else {
    process.env.DATABASE_SCHEMA = savedSchema;
  }

  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
  }

  await dropDatabase(MAIN_DB);
  await dropDatabase(REFERENCE_DB);
});

test("AC-002: every migration lands in the mapped schema and nothing in public", async () => {
  const files = await listMigrationFiles();
  const result = await runMigrations({
    connectionString: urlFor(MAIN_DB),
    schema: MAPPED,
    log: () => undefined,
  });

  assert.equal(result.applied.length, files.length);

  // The same migrations in public of a reference database, for comparison.
  await runMigrations({
    connectionString: urlFor(REFERENCE_DB),
    schema: undefined,
    log: () => undefined,
  });

  await inDatabase(MAIN_DB, async (client) => {
    const versions = await client.query<{ version: string }>(
      `select version from ${MAPPED}.signudoc_migrations order by version`,
    );

    assert.deepEqual(
      versions.rows.map((row) => `${row.version}.sql`),
      files,
    );

    for (const catalog of [
      "select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'",
      "select count(*)::int as n from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'public'",
      "select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'",
      "select count(*)::int as n from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public'",
    ]) {
      const found = await client.query<{ n: number }>(catalog);

      assert.equal(found.rows[0]?.n, 0, catalog);
    }

    const mappedTables = await names(client, MAPPED, TABLES);
    const mappedChecks = await names(client, MAPPED, CHECKS);

    assert.ok(mappedTables.length > 10, "expected the full table set");

    await inDatabase(REFERENCE_DB, async (reference) => {
      assert.deepEqual(mappedTables, await names(reference, "public", TABLES));
      assert.deepEqual(mappedChecks, await names(reference, "public", CHECKS));
    });
  });
});

test("AC-003: a second run applies nothing and says the database is up to date", async () => {
  const again = await runMigrations({
    connectionString: urlFor(MAIN_DB),
    schema: MAPPED,
    log: () => undefined,
  });

  assert.deepEqual(again.applied, []);

  const child = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "db/migrate.mjs"],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        DATABASE_URL: urlFor(MAIN_DB),
        DATABASE_SCHEMA: MAPPED,
        DATABASE_URL_UNPOOLED: undefined,
        POSTGRES_URL: undefined,
        POSTGRES_URL_NON_POOLING: undefined,
      },
    },
  );

  assert.equal(child.status, 0, child.stderr);
  assert.match(child.stdout, /database is up to date/);
  assert.match(child.stdout, new RegExp(`in schema ${MAPPED}`));
});

test("AC-010: a failing migration is rolled back and not recorded", async () => {
  tempDir = await mkdtemp(path.join(tmpdir(), "signudoc-migrations-"));

  const migrationsDir = path.join(tempDir, "migrations");
  const databaseName = "signudoc_schema_fail_e2e";

  await cp(
    path.join(import.meta.dirname, "../../../db/migrations"),
    migrationsDir,
    {
      recursive: true,
    },
  );
  await writeFile(
    path.join(migrationsDir, "99999999999999_broken.sql"),
    "create table signudoc_probe (id int);\nselect 1/0;\n",
  );

  await recreateDatabase(databaseName);

  try {
    await inDatabase(databaseName, (client) =>
      client.query(`create schema ${MAPPED}`),
    );

    await assert.rejects(
      runMigrations({
        connectionString: urlFor(databaseName),
        schema: MAPPED,
        migrationsDir,
        log: () => undefined,
      }),
      /Migration 99999999999999_broken\.sql failed/,
    );

    await inDatabase(databaseName, async (client) => {
      const probe = await client.query(
        "select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relname = 'signudoc_probe'",
      );

      assert.equal(probe.rowCount, 0);

      const recorded = await client.query(
        `select 1 from ${MAPPED}.signudoc_migrations where version = '99999999999999_broken'`,
      );

      assert.equal(recorded.rowCount, 0);

      // Every earlier migration stayed applied.
      const earlier = await client.query<{ n: number }>(
        `select count(*)::int as n from ${MAPPED}.signudoc_migrations`,
      );

      assert.equal(earlier.rows[0]?.n, (await listMigrationFiles()).length);
    });
  } finally {
    await dropDatabase(databaseName);
  }
});
