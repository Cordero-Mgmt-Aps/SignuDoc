import pg from "pg";

import {
  mapSchemaSql,
  readDatabaseSchema,
} from "../../../db/database-schema.mjs";

type Env = Readonly<Record<string, string | undefined>>;

const MAX_POOL_SIZE = 20;

function readPoolMax(env: Env): number | undefined {
  const raw = env.DATABASE_POOL_MAX?.trim();

  if (!raw) {
    return undefined;
  }

  const value = Number(raw);

  if (!/^\d+$/.test(raw) || value < 1 || value > MAX_POOL_SIZE) {
    throw new Error(
      `DATABASE_POOL_MAX "${raw}" is not valid. Use a whole number from 1 to ${MAX_POOL_SIZE}.`,
    );
  }

  return value;
}

function mapQueryConfig(config: unknown, schema: string): unknown {
  if (typeof config === "string") {
    return mapSchemaSql(config, schema);
  }

  if (
    typeof config === "object" &&
    config !== null &&
    typeof (config as { text?: unknown }).text === "string"
  ) {
    // Copy, so the caller's query object is never changed.
    return {
      ...config,
      text: mapSchemaSql((config as { text: string }).text, schema),
    };
  }

  return config;
}

type LooseQuery = (config: unknown, ...rest: unknown[]) => unknown;

/**
 * A pg client that points every statement at `schema` and sets its
 * search_path once connected, so SQL written for `public` runs there.
 */
function createSchemaClientClass(schema: string): typeof pg.Client {
  return class SchemaClient extends pg.Client {
    query(config: unknown, ...rest: unknown[]): never {
      const superQuery = super.query as unknown as LooseQuery;

      return superQuery.call(
        this,
        mapQueryConfig(config, schema),
        ...rest,
      ) as never;
    }

    // pg's Pool connects with a callback; other callers use the promise form.
    connect(): Promise<this>;
    connect(callback: (error?: Error) => void): void;
    connect(callback?: (error?: Error) => void): Promise<this> | void {
      const superConnect = super.connect as unknown as (
        callback?: (error?: Error) => void,
      ) => Promise<void> | undefined;
      const superQuery = super.query as unknown as LooseQuery;
      const setPath = () =>
        superQuery.call(this, `set search_path to ${schema}`) as Promise<void>;

      if (callback) {
        superConnect.call(this, (error?: Error) => {
          if (error) {
            callback(error);
            return;
          }

          setPath().then(
            () => callback(),
            (pathError: Error) => callback(pathError),
          );
        });
        return;
      }

      return (async () => {
        await superConnect.call(this);
        await setPath();
        return this;
      })();
    }
  } as typeof pg.Client;
}

/**
 * Pool options for DATABASE_SCHEMA and DATABASE_POOL_MAX. With neither set the
 * result is empty, so the pool behaves as it always has.
 */
export function databaseSchemaPoolOptions(
  env: Env = process.env,
): Partial<pg.PoolConfig> {
  const options: Partial<pg.PoolConfig> = {};
  const schema = readDatabaseSchema(env);
  const max = readPoolMax(env);

  if (schema) {
    options.Client = createSchemaClientClass(schema);
  }

  if (max !== undefined) {
    options.max = max;
  }

  return options;
}
