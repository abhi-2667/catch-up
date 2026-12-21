import { test } from "node:test";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rmdir, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { prisma } from "../src/prisma.js";

const require = createRequire(import.meta.url);
const { io } = require("../../client/node_modules/socket.io-client");
const serverDirectory = fileURLToPath(new URL("../", import.meta.url));

const mode = process.env.UPLOAD_STORAGE;
const objectMode = mode === "object";
test(`${objectMode ? "Object storage" : "Database"} uploads survive a server restart without the previous filesystem`,
  { skip: mode !== "database" && !objectMode, timeout: 90_000 }, async () => {
  const objectBytes = new Map();
  let failWrites = false;
  let failReads = false;
  // A local S3-compatible HTTP double exercises the real SDK and the application
  // without external credentials or billable storage. It persists across app restarts.
  const objectServer = objectMode ? createServer(async (req, res) => {
    const key = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/attachments\//, "");
    if (req.method === "PUT") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (failWrites) {
        res.writeHead(503, { "Content-Type": "application/xml" }).end("<Error><Code>SlowDown</Code><Message>Temporary outage</Message></Error>");
        return;
      }
      objectBytes.set(key, Buffer.concat(chunks));
      res.writeHead(200, { ETag: '"fixture"' }).end();
    } else if (req.method === "GET") {
      if (failReads) { res.writeHead(503, { "Content-Type": "application/xml" }).end("<Error><Code>SlowDown</Code></Error>"); return; }
      const bytes = objectBytes.get(key);
      if (!bytes) { res.writeHead(404, { "Content-Type": "application/xml" }).end("<Error><Code>NoSuchKey</Code></Error>"); return; }
      res.writeHead(200, { "Content-Length": bytes.length, "Content-Type": "application/octet-stream" }).end(bytes);
    } else if (req.method === "DELETE") {
      objectBytes.delete(key);
      res.writeHead(204).end();
    } else res.writeHead(405).end();
  }) : null;
  let objectEndpoint;
  if (objectServer) {
    objectServer.listen(0, "127.0.0.1");
    await once(objectServer, "listening");
    objectEndpoint = "http://127.0.0.1:" + objectServer.address().port;
  }
  const userIds = [];
  const channelIds = [];
  const folders = [];
  let child;
  let socket;
  async function start() {
    const folder = await mkdtemp(join(tmpdir(), "catch-up-durable-"));
    folders.push(folder);
    child = spawn(process.execPath, ["src/index.js"], {
      cwd: serverDirectory, stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NODE_ENV: "test", REQUIRE_VERIFIED_EMAIL: "false", PORT: "0",
        HOST: "127.0.0.1", UPLOAD_STORAGE: mode, UPLOAD_DIR: folder,
        ...(objectMode && { S3_ENDPOINT: objectEndpoint, S3_REGION: "auto", S3_BUCKET: "attachments", S3_ACCESS_KEY_ID: "test-access", S3_SECRET_ACCESS_KEY: "test-secret" }) },
    });
    return new Promise((resolve, reject) => {
      let output = "";
      const timer = setTimeout(() => reject(new Error("Server startup timed out.")), 15_000);
      child.stdout.on("data", (chunk) => {
        output += chunk.toString();
        const match = output.match(/listening on http:\/\/localhost:(\d+)/);
        if (match) { clearTimeout(timer); resolve("http://127.0.0.1:" + match[1]); }
      });
      child.once("exit", (code) => { clearTimeout(timer); reject(new Error("Server exited with " + code)); });
      child.once("error", (error) => { clearTimeout(timer); reject(error); });
    });
  }
  async function stop() {
    if (socket) { socket.close(); socket = null; }
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill();
    await exited;
  }
  let base;
  async function api(route, { token, method = "GET", body } = {}) {
    const res = await fetch(base + route, {
      method, headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    assert.ok(res.ok, route + " -> " + res.status);
    return res.json();
  }
  async function signup() {
    const username = "durable_" + randomUUID().slice(0, 8);
    const account = await api("/api/auth/signup", {
      method: "POST", body: { username, email: username + "@example.test", password: "test-" + randomUUID() },
    });
    userIds.push(account.user.id);
    return account;
  }
  async function upload(token, name, type, bytes) {
    const form = new globalThis.FormData();
    form.append("file", new globalThis.Blob([bytes], { type }), name);
    const res = await fetch(base + "/api/uploads", { method: "POST", headers: { Authorization: "Bearer " + token }, body: form });
    assert.equal(res.status, 201);
    return (await res.json()).attachment;
  }
  async function download(url, token) {
    return fetch(base + url, { headers: { Authorization: "Bearer " + token } });
  }
  try {
    base = await start();
    const sender = await signup();
    const recipient = await signup();
    const outsider = await signup();
    const { channel } = await api("/api/channels/group", {
      method: "POST", token: sender.token, body: { name: "Durable attachment test", memberIds: [recipient.user.id] },
    });
    channelIds.push(channel.id);
    const bytes = Buffer.from("A file that survives redeployment.");
    if (objectMode) {
      failWrites = true;
      const form = new globalThis.FormData();
      form.append("file", new globalThis.Blob([bytes], { type: "text/plain" }), "retry.txt");
      const failedUpload = await fetch(base + "/api/uploads", { method: "POST", headers: { Authorization: "Bearer " + sender.token }, body: form });
      assert.equal(failedUpload.status, 503);
      assert.equal(await prisma.upload.count({ where: { uploaderId: sender.user.id } }), 0, "failed writes release the reservation");
      failWrites = false;
    }
    const attachment = await upload(sender.token, "restart.txt", "text/plain", bytes);
    const uploadRecord = await prisma.upload.findUnique({ where: { filename: attachment.url.split("/").at(-1) } });
    if (objectMode) {
      assert.equal(uploadRecord.data, null);
      assert.ok(uploadRecord.objectReadyAt);
      assert.deepEqual(objectBytes.get(uploadRecord.objectKey), bytes);
      // A file stored by the previous PostgreSQL deployment still works.
      const legacy = await prisma.upload.create({ data: { filename: "legacy_" + randomUUID() + ".txt",
        uploaderId: sender.user.id, mimeType: "text/plain", size: bytes.length, data: bytes } });
      assert.deepEqual(Buffer.from(await (await download("/uploads/" + legacy.filename, sender.token)).arrayBuffer()), bytes);
    }
    socket = io(base, { auth: { token: sender.token }, forceNew: true });
    await once(socket, "connect");
    const message = await socket.timeout(5000).emitWithAck("send_message", {
      channelId: channel.id, clientId: randomUUID(), content: "Durable file", attachment,
    });
    assert.ok(message.id);
    assert.equal((await download(attachment.url, outsider.token)).status, 404);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=", "base64");
    const avatar = await upload(sender.token, "avatar.png", "image/png", png);
    await api("/api/auth/me", { method: "PATCH", token: sender.token, body: { avatarUrl: avatar.url } });
    assert.equal((await readdir(folders[0])).length, 0, "temporary upload files are removed");
    await stop();
    base = await start();
    assert.equal((await readdir(folders[1])).length, 0, "new host begins with no files");
    if (objectMode) {
      failReads = true;
      assert.equal((await download(attachment.url, recipient.token)).status, 503);
      failReads = false;
    }
    const downloaded = await download(attachment.url, recipient.token);
    assert.equal(downloaded.status, 200);
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);
    assert.equal(downloaded.headers.get("cache-control"), "private, no-store");
    assert.equal((await download(attachment.url, outsider.token)).status, 404);
    const restored = await api("/api/auth/me", { token: sender.token });
    assert.equal(restored.user.avatarUrl, avatar.url);
    const image = await download(avatar.url, recipient.token);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
    await api("/api/messages/" + message.id, { method: "DELETE", token: sender.token });
    assert.equal((await download(attachment.url, sender.token)).status, 404);
    assert.equal(await prisma.upload.findUnique({ where: { filename: attachment.url.split("/").at(-1) } }), null);
    if (objectMode) assert.equal(objectBytes.has(uploadRecord.objectKey), false);
  } finally {
    await stop();
    await prisma.channel.deleteMany({ where: { id: { in: channelIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    for (const folder of folders) await rmdir(folder).catch(() => {});
    await prisma.$disconnect();
    if (objectServer) await new Promise((resolve) => objectServer.close(resolve));
  }
});
