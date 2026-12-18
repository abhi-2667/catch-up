import { test } from "node:test";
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

test("database uploads survive a server restart without the previous filesystem", { skip: process.env.UPLOAD_STORAGE !== "database", timeout: 60_000 }, async () => {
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
        HOST: "127.0.0.1", UPLOAD_STORAGE: "database", UPLOAD_DIR: folder },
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
    const attachment = await upload(sender.token, "restart.txt", "text/plain", bytes);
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
  } finally {
    await stop();
    await prisma.channel.deleteMany({ where: { id: { in: channelIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    for (const folder of folders) await rmdir(folder).catch(() => {});
    await prisma.$disconnect();
  }
});
