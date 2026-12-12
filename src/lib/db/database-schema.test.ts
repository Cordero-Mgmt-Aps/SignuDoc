import assert from "node:assert/strict";
import test from "node:test";

import { databaseSchemaPoolOptions } from "./database-schema.ts";

test("AC-001: nothing set leaves the pool options empty", () => {
  assert.deepEqual(databaseSchemaPoolOptions({}), {});
  assert.deepEqual(
    databaseSchemaPoolOptions({ DATABASE_SCHEMA: "public" }),
    {},
  );
});

test("AC-004: a schema adds a Client class", () => {
  const options = databaseSchemaPoolOptions({ DATABASE_SCHEMA: "signudoc" });

  assert.equal(typeof options.Client, "function");
  assert.equal(options.max, undefined);
});

test("DATABASE_POOL_MAX sets max", () => {
  assert.equal(databaseSchemaPoolOptions({ DATABASE_POOL_MAX: "5" }).max, 5);
  assert.equal(databaseSchemaPoolOptions({ DATABASE_POOL_MAX: "20" }).max, 20);
});

test("invalid DATABASE_POOL_MAX and schema throw", () => {
  for (const value of ["0", "21", "2.5", "abc", "-1"]) {
    assert.throws(() =>
      databaseSchemaPoolOptions({ DATABASE_POOL_MAX: value }),
    );
  }

  assert.throws(() =>
    databaseSchemaPoolOptions({ DATABASE_SCHEMA: "Bad-Name" }),
  );
});

test("the client maps strings and query objects without mutating them", () => {
  const Client = databaseSchemaPoolOptions({
    DATABASE_SCHEMA: "signudoc",
  }).Client! as unknown as new (config: object) => object;
  const client = new Client({});
  const seen: unknown[] = [];

  // Stop the real query from reaching a socket.
  Object.getPrototypeOf(Client.prototype).query = function (
    ...args: unknown[]
  ) {
    seen.push(args[0]);
    return undefined;
  };

  const config = { text: "select * from public.envelopes", values: [1] };

  (client as unknown as { query(c: unknown): unknown }).query(
    "select 1 from public.user",
  );
  (client as unknown as { query(c: unknown): unknown }).query(config);

  assert.equal(seen[0], "select 1 from signudoc.user");
  assert.deepEqual(seen[1], {
    text: "select * from signudoc.envelopes",
    values: [1],
  });
  assert.equal(config.text, "select * from public.envelopes");
});
