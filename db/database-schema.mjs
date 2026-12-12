// Lets SignuDoc live in its own schema on a Postgres that other applications
// share. Plain JavaScript so that the app and db/migrate.mjs (which runs before
// anything is compiled) share one implementation.
//
// The SQL in this repository says `public.` everywhere. Instead of rewriting
// every query (and every upstream release), the SQL text is mapped once, at the
// point where it reaches the database. With no setting, nothing changes.

export const DATABASE_SCHEMA_VARIABLE = "DATABASE_SCHEMA";

const VALID_SCHEMA_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * The schema SignuDoc should use, or undefined for today's behavior
 * (the `public` schema, SQL untouched).
 *
 * @param {Readonly<Record<string, string | undefined>>} [env]
 * @returns {string | undefined}
 */
export function readDatabaseSchema(env = process.env) {
  const value = env[DATABASE_SCHEMA_VARIABLE]?.trim();

  if (
    !value ||
    value.toLowerCase().startsWith("replace-with-") ||
    value === "public"
  ) {
    return undefined;
  }

  if (
    !VALID_SCHEMA_NAME.test(value) ||
    value.startsWith("pg_") ||
    value === "information_schema"
  ) {
    throw new Error(
      `${DATABASE_SCHEMA_VARIABLE} "${value}" is not a valid schema name. ` +
        "Use lowercase letters, digits and underscores, starting with a letter or underscore.",
    );
  }

  return value;
}

/**
 * Points SQL text written for `public` at another schema. Only a qualified
 * `public.name` and the exact literal 'public' are rewritten.
 *
 * @param {string} sql
 * @param {string | undefined} schema
 * @returns {string}
 */
export function mapSchemaSql(sql, schema) {
  if (schema === undefined) {
    return sql;
  }

  return sql
    .replace(/(?<![\w$."])public(?=\.[A-Za-z_"])/gi, schema)
    .replaceAll("'public'", `'${schema}'`);
}
