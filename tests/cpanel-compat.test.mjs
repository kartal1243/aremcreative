import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");

test("buildSmtpConfig returns Gmail 465 defaults when SMTP_* omitted", async () => {
  const { buildSmtpConfig } = await import("../lib/smtp-config.ts");
  const cfg = buildSmtpConfig({ GMAIL_USER: "a@b.com", GMAIL_APP_PASSWORD: "secret" });
  assert.deepEqual(cfg, {
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: "a@b.com", pass: "secret" },
    to: "hello@aremcreative.com.tr",
  });
});

test("buildSmtpConfig honors custom SMTP_HOST/SMTP_PORT/SMTP_SECURE and returns null without creds", async () => {
  const { buildSmtpConfig } = await import("../lib/smtp-config.ts");
  assert.equal(buildSmtpConfig({}), null);
  const cfg = buildSmtpConfig({
    SMTP_HOST: "mail.aremcreative.com.tr",
    SMTP_PORT: "587",
    SMTP_SECURE: "false",
    SMTP_USER: "site@aremcreative.com.tr",
    SMTP_PASS: "pw",
    LEAD_TO: "lead@aremcreative.com.tr",
  });
  assert.equal(cfg.host, "mail.aremcreative.com.tr");
  assert.equal(cfg.port, 587);
  assert.equal(cfg.secure, false);
  assert.equal(cfg.auth.user, "site@aremcreative.com.tr");
  assert.equal(cfg.to, "lead@aremcreative.com.tr");
});

test("server.js exists and is Passenger-compatible (no require.main gate, no 127.0.0.1 bind)", () => {
  const src = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  assert.doesNotMatch(src, /require\.main\s*===\s*module/);
  assert.doesNotMatch(src, /127\.0\.0\.1/);
  assert.match(src, /process\.env\.PORT/);
  assert.match(src, /\.listen\(/);
});

test("next.config.mjs disables sharp image optimization for shared hosting", async () => {
  const mod = await import("../next.config.mjs");
  assert.equal(mod.default?.images?.unoptimized, true);
});
