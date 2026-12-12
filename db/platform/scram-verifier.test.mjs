import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";

import {
  MIN_PASSWORD_LENGTH,
  passwordProblem,
  scramKeys,
  scramVerifier,
} from "./scram-verifier.mjs";

// The SCRAM-SHA-256 example exchange of RFC 7677, section 3. "pencil" is the
// RFC's public test password, not a secret.
const RFC = {
  password: "pencil",
  salt: Buffer.from("W22ZaJ0SNY7soEsUEjb6gQ==", "base64"),
  iterations: 4096,
  authMessage: [
    "n=user,r=rOprNGfwEbeRWgbNEkqO",
    "r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096",
    "c=biws,r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0",
  ].join(","),
  clientProof: "dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ=",
  serverSignature: "6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4=",
};

/** @param {Buffer} key @param {string} message */
const hmac = (key, message) =>
  createHmac("sha256", key).update(message).digest();

test("ServerKey reproduces the RFC 7677 server signature", () => {
  const { serverKey } = scramKeys(RFC.password, RFC.salt, RFC.iterations);
  assert.equal(
    hmac(serverKey, RFC.authMessage).toString("base64"),
    RFC.serverSignature,
  );
});

test("StoredKey matches the client key inside the RFC 7677 client proof", () => {
  const { storedKey, clientKey } = scramKeys(
    RFC.password,
    RFC.salt,
    RFC.iterations,
  );
  // The server's check: ClientKey = ClientProof XOR HMAC(StoredKey, AuthMessage),
  // and SHA-256(ClientKey) must equal StoredKey.
  const proof = Buffer.from(RFC.clientProof, "base64");
  const signature = hmac(storedKey, RFC.authMessage);
  const recovered = Buffer.from(proof.map((byte, i) => byte ^ signature[i]));
  assert.deepEqual(recovered, clientKey);
  assert.deepEqual(createHash("sha256").update(recovered).digest(), storedKey);
});

test("the verifier has the form Postgres stores", () => {
  const password = "correct horse battery staple";
  const verifier = scramVerifier(password, {
    salt: RFC.salt,
    iterations: RFC.iterations,
  });
  const { storedKey, serverKey } = scramKeys(
    password,
    RFC.salt,
    RFC.iterations,
  );
  assert.equal(
    verifier,
    `SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$${storedKey.toString("base64")}:${serverKey.toString("base64")}`,
  );
  assert.match(
    verifier,
    /^SCRAM-SHA-256\$4096:[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$/,
  );
  assert.ok(!verifier.includes(password));
});

test("a fresh random 16-byte salt is used by default", () => {
  const password = "correct horse battery staple";
  const first = scramVerifier(password);
  const second = scramVerifier(password);
  assert.notEqual(first, second);
  const salt = first.split("$")[1].split(":")[1];
  assert.equal(Buffer.from(salt, "base64").length, 16);
});

test("short and non-ASCII passwords are refused", () => {
  assert.match(passwordProblem("short") ?? "", /at least/);
  assert.match(
    passwordProblem("contraseña-muy-larga-de-prueba") ?? "",
    /printable ASCII/,
  );
  assert.equal(passwordProblem("x".repeat(MIN_PASSWORD_LENGTH)), undefined);
  assert.throws(() => scramVerifier("short"), /at least/);
});
