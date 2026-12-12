import { expect, test } from "@playwright/test";
import pg from "pg";

import { e2eDatabaseUrl, e2eSetupToken } from "../playwright.config";
import { extractLink, waitForEmail } from "./support/outbox";
import { writeSamplePdf } from "./support/sample-pdf";

const PASSWORD = "correct horse battery staple 42";
const ENVELOPE_TITLE = "Mapped schema agreement";

// Runs only when DATABASE_SCHEMA names a schema other than public. The
// upstream specs name `public.` in their own SQL, so they cannot run there.
// This one drives the app through the screens and then looks at the database
// with the schema named out loud.
test("AC-004: in a mapped schema a new install is set up, a sender signs in, sends a PDF and a recipient signs it", async ({
  browser,
  page,
}, testInfo) => {
  const { readDatabaseSchema } = await import("../db/database-schema.mjs");
  const schema = readDatabaseSchema();

  test.skip(
    !schema,
    "Runs only with DATABASE_SCHEMA set to a schema other than public.",
  );

  const runId = String(Date.now());
  const adminEmail = `admin+${runId}@example.com`;
  const supportEmail = `help+${runId}@example.com`;
  const signerEmail = `signer+${runId}@example.com`;
  let envelopeId = "";

  await test.step("the first visitor sets the site up", async () => {
    await page.goto("/setup");
    await page.getByLabel("Organization name").fill("Mapped Schema Co");
    await page.getByLabel("Your name").fill("Ada Admin");
    await page.getByLabel("Your email").fill(adminEmail);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByLabel("Support email").fill(supportEmail);
    await page.getByLabel("Setup token").fill(e2eSetupToken);
    await page.getByRole("button", { name: "Finish setup" }).click();
    await expect(page).toHaveURL(/\/settings#organization$/);
  });

  await test.step("the administrator signs out and signs in again", async () => {
    // A fresh browser context has no cookie, so this is a real second sign-in.
    const signInContext = await browser.newContext({
      viewport: { height: 900, width: 1440 },
    });
    const signInPage = await signInContext.newPage();

    await signInPage.goto("/login");
    await signInPage.getByLabel("Email").fill(adminEmail);
    await signInPage.getByLabel("Password").fill(PASSWORD);
    await signInPage.getByRole("button", { name: "Log in" }).click();
    await expect(signInPage).toHaveURL(/\/dashboard$/);
    await signInContext.close();

    // The first context signs out through the app, then signs in itself.
    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByLabel("Email").fill(adminEmail);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  await test.step("upload a PDF", async () => {
    const pdfPath = await writeSamplePdf(testInfo.outputPath("sample.pdf"));

    await page.goto("/envelopes/new");
    await page.getByLabel("Envelope title").fill(ENVELOPE_TITLE);
    await page.getByLabel("Upload PDF").setInputFiles(pdfPath);
    await expect(page.getByText("sample.pdf")).toBeVisible();
    await page.getByRole("button", { name: "Next ->" }).click();
    await expect(page).toHaveURL(/\/envelopes\/[^/]+\/signers$/);

    envelopeId = /\/envelopes\/([^/]+)\/signers$/.exec(page.url())?.[1] ?? "";
    expect(envelopeId).not.toBe("");
  });

  await test.step("add a signer", async () => {
    await page.getByLabel("Signer 1 name").fill("Riley Recipient");
    await page.getByLabel("Signer 1 email").fill(signerEmail);
    await page.getByRole("button", { name: "Next →" }).click();
    await expect(page).toHaveURL(/\/prepare$/);
  });

  await test.step("place a signature field", async () => {
    await expect(
      page.getByRole("img", { name: "Rendered PDF page 1" }),
    ).toBeVisible();
    await page.getByRole("button", { exact: true, name: "Signature" }).click();

    const placementTarget = page.getByLabel("Place Signature on page 1");
    const box = await placementTarget.boundingBox();

    expect(box).not.toBeNull();
    await placementTarget.click({
      position: { x: box!.width * 0.3, y: box!.height * 0.7 },
    });
    await expect(
      page.getByRole("button", { name: "Riley Recipient · Sign" }),
    ).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Saved");
    await page.getByRole("button", { name: "Next →" }).click();
    await expect(page).toHaveURL(/\/review$/);
  });

  await test.step("review and send", async () => {
    await page.getByRole("button", { name: "Send envelope" }).click();

    const confirmation = page.getByRole("dialog", {
      name: "Send this envelope?",
    });

    await confirmation.getByRole("checkbox").check();
    await confirmation.getByRole("button", { name: "Send now" }).click();
    await expect(page).toHaveURL(new RegExp(`/envelopes/${envelopeId}$`));
  });

  const invitation = await waitForEmail({
    template: "signing_invitation",
    to: signerEmail,
  });
  const signingLink = extractLink(invitation.text, "/sign/");

  await test.step("the recipient signs without an account", async () => {
    const recipientContext = await browser.newContext({
      viewport: { height: 900, width: 1440 },
    });
    const recipientPage = await recipientContext.newPage();

    await recipientPage.goto(signingLink);

    const consent = recipientPage.getByRole("dialog", {
      name: "Before you sign",
    });

    await consent
      .getByRole("checkbox", {
        name: "I agree to use electronic records and signatures",
      })
      .check();
    await consent.getByRole("button", { name: "Agree and continue" }).click();
    await expect(consent).toBeHidden();
    await expect(
      recipientPage.getByRole("img", { name: "Rendered PDF page 1" }),
    ).toBeVisible();
    await recipientPage
      .getByRole("button", { exact: true, name: "Signature" })
      .click();
    await recipientPage
      .getByRole("dialog", { name: "Add your signature" })
      .getByRole("button", { name: "Apply signature" })
      .click();
    await recipientPage.getByRole("button", { name: "Finish" }).click();
    await recipientPage
      .getByRole("dialog", { name: "Finish signing?" })
      .getByRole("button", { name: "Finish signing" })
      .click();
    await expect(recipientPage).toHaveURL(/\/sign\/[^/]+\/done/);
    await recipientContext.close();
  });

  await test.step("the sender sees it completed", async () => {
    await waitForEmail({ template: "completion_notification", to: adminEmail });
    await page.goto(`/envelopes/${envelopeId}`);
    await expect(page.getByText("Completed", { exact: true })).toBeVisible();
  });

  await test.step("the data is in the mapped schema and nowhere else", async () => {
    const { listMigrationFiles } = await import("../db/migrate.mjs");
    const migrationCount = (await listMigrationFiles()).length;
    const database = new pg.Client({ connectionString: e2eDatabaseUrl });

    await database.connect();

    try {
      const inPublic = await database.query<{ n: number }>(
        `select count(*)::int as n from pg_class c
           join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r','p','v','m','S')`,
      );

      expect(inPublic.rows[0]?.n).toBe(0);

      const migrations = await database.query(
        `select version from "${schema}".signudoc_migrations`,
      );

      expect(migrations.rowCount).toBe(migrationCount);

      const admins = await database.query<{ id: string }>(
        `select id from "${schema}"."user" where role = 'admin'`,
      );

      expect(admins.rowCount).toBe(1);

      const sessions = await database.query<{ n: number }>(
        `select count(*)::int as n from "${schema}".session where "userId" = $1`,
        [admins.rows[0]?.id],
      );

      expect(sessions.rows[0]?.n).toBeGreaterThanOrEqual(2);

      const envelopes = await database.query(
        `select id from "${schema}".envelopes where title = $1 and status = 'completed'`,
        [ENVELOPE_TITLE],
      );

      expect(envelopes.rowCount).toBe(1);

      const signers = await database.query<{
        signed_at: string | null;
        status: string;
      }>(
        `select status, signed_at from "${schema}".signers where envelope_id = $1`,
        [envelopeId],
      );

      expect(signers.rowCount).toBe(1);
      expect(signers.rows[0]?.status).toBe("signed");
      expect(signers.rows[0]?.signed_at).not.toBeNull();

      const audit = await database.query<{ n: number }>(
        `select count(*)::int as n from "${schema}".audit_events where envelope_id = $1`,
        [envelopeId],
      );

      expect(audit.rows[0]?.n).toBeGreaterThanOrEqual(1);
    } finally {
      await database.end();
    }
  });
});
