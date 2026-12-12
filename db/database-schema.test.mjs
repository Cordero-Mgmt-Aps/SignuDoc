import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { mapSchemaSql, readDatabaseSchema } from "./database-schema.mjs";

test("unset, empty, placeholder and public mean the default schema", () => {
  assert.equal(readDatabaseSchema({}), undefined);
  assert.equal(readDatabaseSchema({ DATABASE_SCHEMA: "  " }), undefined);
  assert.equal(
    readDatabaseSchema({ DATABASE_SCHEMA: "replace-with-schema" }),
    undefined,
  );
  assert.equal(readDatabaseSchema({ DATABASE_SCHEMA: "public" }), undefined);
});

test("a valid name is returned trimmed", () => {
  assert.equal(
    readDatabaseSchema({ DATABASE_SCHEMA: " signudoc " }),
    "signudoc",
  );
});

test("invalid names are rejected", () => {
  for (const name of [
    "Bad-Name",
    "pg_x",
    "a;drop",
    "information_schema",
    "1abc",
    "a".repeat(64),
  ]) {
    assert.throws(
      () => readDatabaseSchema({ DATABASE_SCHEMA: name }),
      /is not a valid schema name/,
      name,
    );
  }
});

test("without a schema the SQL is returned unchanged", () => {
  const sql = `select * from public."user" where table_schema = 'public'`;
  assert.equal(mapSchemaSql(sql, undefined), sql);
});

test("qualified names and the 'public' literal are mapped", () => {
  assert.equal(
    mapSchemaSql(`select * from public."user"`, "signudoc"),
    `select * from signudoc."user"`,
  );
  assert.equal(
    mapSchemaSql("select * from PUBLIC.app_settings", "signudoc"),
    "select * from signudoc.app_settings",
  );
  assert.equal(
    mapSchemaSql("a integer references public.envelopes(id)", "signudoc"),
    "a integer references signudoc.envelopes(id)",
  );
  assert.equal(
    mapSchemaSql("where table_schema = 'public'", "signudoc"),
    "where table_schema = 'signudoc'",
  );
});

test("other uses of the word public are left alone", () => {
  for (const sql of [
    "select is_public.x from t",
    "select e.public from e",
    "grant select on t to public;",
    'select * from "public".t',
    "select * from publication",
  ]) {
    assert.equal(mapSchemaSql(sql, "signudoc"), sql);
  }
});

// AC-005: only backup.ts may name the 'public' schema as a literal. A SignuDoc
// release that adds another one fails here, so it gets reviewed and mapped.
test("the 'public' literal appears only where the plan expects it", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  /** @type {string[]} */
  const files = [];

  /** @param {string} dir @param {(name: string) => boolean} keep */
  function walk(dir, keep) {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {
        walk(path, keep);
      } else if (keep(entry)) {
        files.push(path);
      }
    }
  }

  const isSource = (/** @type {string} */ name) =>
    name.endsWith(".ts") &&
    !name.endsWith(".test.ts") &&
    !name.endsWith(".dbtest.ts");
  walk(join(root, "src"), isSource);
  walk(join(root, "scripts"), isSource);
  walk(join(root, "db", "migrations"), (name) => name.endsWith(".sql"));

  const hits = [];
  for (const file of files) {
    const count = readFileSync(file, "utf8").split("'public'").length - 1;
    for (let i = 0; i < count; i++) {
      hits.push(relative(root, file));
    }
  }

  assert.deepEqual(hits, ["src/lib/backup.ts", "src/lib/backup.ts"]);
});
