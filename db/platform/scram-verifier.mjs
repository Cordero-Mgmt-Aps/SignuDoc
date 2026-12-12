#!/usr/bin/env node
// Turns the password of signudoc_app into a SCRAM-SHA-256 verifier, the form
// Postgres stores in pg_authid. The human then runs
//
//   alter role signudoc_app password 'SCRAM-SHA-256$4096:...';
//
// in the Supabase SQL editor. Postgres stores a verifier as it is, so the
// password itself never reaches the editor's query history or the database
// logs. Only the verifier does, and for a long random password it cannot be
// turned back into the password.
//
// Usage: node db/platform/scram-verifier.mjs
//
// The password is read from a hidden prompt, twice. There is deliberately no
// argument and no environment variable for it: both end up in shell history or
// process listings. The script prints the verifier and nothing else; it never
// prints, logs or stores the password.
//
// Format (RFC 5802, RFC 7677, as Postgres writes it):
//   SCRAM-SHA-256$<iterations>:<salt>$<StoredKey>:<ServerKey>
//   SaltedPassword = PBKDF2-HMAC-SHA-256(password, salt, iterations)
//   StoredKey      = SHA-256(HMAC(SaltedPassword, "Client Key"))
//   ServerKey      = HMAC(SaltedPassword, "Server Key")
//
// Postgres runs the password through SASLprep first. For printable ASCII that
// is the identity, so this script accepts printable ASCII only and refuses
// anything else, instead of shipping its own SASLprep.

import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";

export const SCRAM_ITERATIONS = 4096;
export const SCRAM_SALT_BYTES = 16;
export const MIN_PASSWORD_LENGTH = 16;

const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;

/**
 * @param {string} password
 * @returns {string | undefined} why the password is refused, or undefined
 */
export function passwordProblem(password) {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `The password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
  }
  if (!PRINTABLE_ASCII.test(password)) {
    return "Use printable ASCII characters only (letters, digits, punctuation). Postgres would normalize other characters first, and this script does not.";
  }
  return undefined;
}

/**
 * The SaltedPassword, StoredKey and ServerKey of RFC 5802 for one password.
 *
 * @param {string} password
 * @param {Buffer} salt
 * @param {number} iterations
 */
export function scramKeys(password, salt, iterations = SCRAM_ITERATIONS) {
  const saltedPassword = pbkdf2Sync(
    Buffer.from(password, "utf8"),
    salt,
    iterations,
    32,
    "sha256",
  );
  const clientKey = createHmac("sha256", saltedPassword)
    .update("Client Key")
    .digest();
  const storedKey = createHash("sha256").update(clientKey).digest();
  const serverKey = createHmac("sha256", saltedPassword)
    .update("Server Key")
    .digest();
  return { saltedPassword, clientKey, storedKey, serverKey };
}

/**
 * Builds the verifier string Postgres accepts in `alter role ... password`.
 *
 * @param {string} password
 * @param {{ salt?: Buffer, iterations?: number }} [options] a fixed salt is
 *   for tests only; by default a fresh random salt is used.
 * @returns {string}
 */
export function scramVerifier(password, options = {}) {
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  const salt = options.salt ?? randomBytes(SCRAM_SALT_BYTES);
  const iterations = options.iterations ?? SCRAM_ITERATIONS;
  const { storedKey, serverKey } = scramKeys(password, salt, iterations);
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${storedKey.toString("base64")}:${serverKey.toString("base64")}`;
}

/**
 * Reads one line from the terminal without echoing it.
 *
 * @param {string} question
 * @returns {Promise<string>}
 */
function readHidden(question) {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    process.stderr.write(question);
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");
    let value = "";

    /** @param {Error | null} error */
    const finish = (error) => {
      input.setRawMode(false);
      input.pause();
      input.removeListener("data", onData);
      process.stderr.write("\n");
      if (error) reject(error);
      else resolve(value);
    };

    /** @param {string} chunk */
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === "\r" || char === "\n") return finish(null);
        if (char === "\u0003") return finish(new Error("Cancelled."));
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else value += char;
      }
    };

    input.on("data", onData);
  });
}

async function main() {
  if (process.argv.length > 2) {
    throw new Error(
      "This script takes no arguments. It asks for the password itself, so the password never appears on a command line.",
    );
  }
  if (!process.stdin.isTTY) {
    throw new Error(
      "Run this in a terminal: the password is read from a hidden prompt only, never from a pipe or a file.",
    );
  }

  const password = await readHidden("Password for signudoc_app (not shown): ");
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  const again = await readHidden("Type it again: ");
  if (again !== password) throw new Error("The two entries differ.");

  const verifier = scramVerifier(password);
  process.stdout.write(
    [
      "",
      "Run this in the Supabase SQL editor of the same project:",
      "",
      `alter role signudoc_app password '${verifier}';`,
      "",
      "Store the password (not this line) in the password manager.",
      "",
    ].join("\n"),
  );
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  });
}
