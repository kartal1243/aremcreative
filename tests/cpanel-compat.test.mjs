import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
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

test("saveVideoStream writes atomically within limit and cleans up .tmp on VideoTooLargeError", async () => {
  const { VideoTooLargeError, resolveMaxVideoBytes, saveVideoStream } = await import("../lib/video-io.ts");

  assert.equal(resolveMaxVideoBytes({}), 95 * 1024 * 1024);
  assert.equal(resolveMaxVideoBytes({ MAX_VIDEO_MB: "50" }), 50 * 1024 * 1024);
  assert.equal(resolveMaxVideoBytes({ MAX_VIDEO_MB: "-5" }), 95 * 1024 * 1024);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arem-video-io-"));
  try {
    const okDest = path.join(tmpDir, "ok.mp4");
    const chunks = [Buffer.from("hello "), Buffer.from("world!")];
    const okStream = new ReadableStream({
      start(controller) {
        for (const c of chunks) controller.enqueue(new Uint8Array(c));
        controller.close();
      },
    });

    const written = await saveVideoStream(okStream, okDest, 1024);
    assert.equal(written, 12);
    assert.equal(fs.readFileSync(okDest, "utf8"), "hello world!");
    assert.deepEqual(
      fs.readdirSync(tmpDir).filter((f) => f.endsWith(".tmp")),
      []
    );

    const bigDest = path.join(tmpDir, "too-big.mp4");
    const bigStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(60));
        controller.enqueue(new Uint8Array(60));
        controller.close();
      },
    });

    await assert.rejects(
      () => saveVideoStream(bigStream, bigDest, 100),
      (err) => err instanceof VideoTooLargeError
    );
    assert.equal(fs.existsSync(bigDest), false);
    assert.deepEqual(
      fs.readdirSync(tmpDir).filter((f) => f.endsWith(".tmp")),
      []
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("openVideoStream serves 200 full, 206 partial, and 416 invalid range responses", async () => {
  const { openVideoStream } = await import("../lib/video-io.ts");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arem-video-read-"));
  try {
    const mp4File = path.join(tmpDir, "sample.mp4");
    const payload = Buffer.from("0123456789abcdef");
    fs.writeFileSync(mp4File, payload);

    const full = openVideoStream(mp4File, null);
    assert.equal(full.status, 200);
    assert.equal(full.headers["Content-Type"], "video/mp4");
    assert.equal(full.headers["Accept-Ranges"], "bytes");
    assert.equal(full.headers["Content-Length"], String(payload.length));
    assert.equal(full.headers["Cache-Control"], "public, max-age=31536000, immutable");
    assert.ok(full.stream);
    const fullBytes = Buffer.from(await new Response(full.stream).arrayBuffer());
    assert.deepEqual(fullBytes, payload);

    const partial = openVideoStream(mp4File, "bytes=4-9");
    assert.equal(partial.status, 206);
    assert.equal(partial.headers["Content-Type"], "video/mp4");
    assert.equal(partial.headers["Content-Range"], `bytes 4-9/${payload.length}`);
    assert.equal(partial.headers["Accept-Ranges"], "bytes");
    assert.equal(partial.headers["Content-Length"], "6");
    assert.equal(partial.headers["Cache-Control"], "public, max-age=31536000, immutable");
    assert.ok(partial.stream);
    const partialBytes = Buffer.from(await new Response(partial.stream).arrayBuffer());
    assert.equal(partialBytes.toString("utf8"), "456789");

    const badPastEof = openVideoStream(mp4File, "bytes=999-");
    assert.equal(badPastEof.status, 416);
    assert.equal(badPastEof.headers["Content-Range"], `bytes */${payload.length}`);
    assert.equal(badPastEof.stream, null);

    const badInverted = openVideoStream(mp4File, "bytes=10-5");
    assert.equal(badInverted.status, 416);
    assert.equal(badInverted.headers["Content-Range"], `bytes */${payload.length}`);
    assert.equal(badInverted.stream, null);

    const webmFile = path.join(tmpDir, "clip.webm");
    fs.writeFileSync(webmFile, payload);
    const webmRes = openVideoStream(webmFile, null);
    assert.equal(webmRes.headers["Content-Type"], "video/webm");
    await webmRes.stream?.cancel();

    const movFile = path.join(tmpDir, "clip.mov");
    fs.writeFileSync(movFile, payload);
    const movRes = openVideoStream(movFile, null);
    assert.equal(movRes.headers["Content-Type"], "video/quicktime");
    await movRes.stream?.cancel();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("saveVideoStream rejects and leaves zero .tmp files on mid-stream error/abort", async () => {
  const { saveVideoStream } = await import("../lib/video-io.ts");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arem-video-abort-"));
  try {
    const abortedDest = path.join(tmpDir, "aborted.mp4");
    const abortStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(Buffer.from("partial-video-data")));
      },
      pull(controller) {
        controller.error(new Error("Client aborted upload mid-stream"));
      },
    });

    await assert.rejects(
      () => saveVideoStream(abortStream, abortedDest, 1024 * 1024),
      /Client aborted upload mid-stream/
    );
    assert.equal(fs.existsSync(abortedDest), false);
    assert.deepEqual(
      fs.readdirSync(tmpDir).filter((f) => f.endsWith(".tmp")),
      []
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("isRequestBodyTooLarge enforces Content-Length ceiling before req.formData() in /api/videolar", async () => {
  const { MULTIPART_OVERHEAD_BYTES, isRequestBodyTooLarge } = await import("../lib/video-io.ts");

  assert.equal(MULTIPART_OVERHEAD_BYTES, 2 * 1024 * 1024);
  const maxBytes = 95 * 1024 * 1024;
  assert.equal(isRequestBodyTooLarge(null, maxBytes), false);
  assert.equal(isRequestBodyTooLarge("invalid", maxBytes), false);
  assert.equal(isRequestBodyTooLarge(String(maxBytes + MULTIPART_OVERHEAD_BYTES), maxBytes), false);
  assert.equal(isRequestBodyTooLarge(String(maxBytes + MULTIPART_OVERHEAD_BYTES + 1), maxBytes), true);

  const routeSrc = fs.readFileSync(path.join(ROOT, "app", "api", "videolar", "route.ts"), "utf8");
  const earlyCheckIdx = routeSrc.indexOf("isRequestBodyTooLarge");
  const formDataIdx = routeSrc.indexOf("req.formData()");
  assert.ok(earlyCheckIdx !== -1 && formDataIdx !== -1 && earlyCheckIdx < formDataIdx);
});
