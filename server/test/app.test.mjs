// Regression tests for the behaviors that previously broke silently.
// Run with `npm test` in server/ — boots the real Express app + Socket.io
// on an ephemeral port against the dev database; every test user, channel,
// and message is created with unique names and removed in after().
import "dotenv/config";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "module";
import express from "express";
import http from "http";
import { Server } from "socket.io";
import { prisma } from "../src/prisma.js";
import authRoutes from "../src/routes/auth.js";
import channelRoutes from "../src/routes/channels.js";
import messageRoutes from "../src/routes/messages.js";
import { registerSocketHandlers } from "../src/sockets/index.js";

const require = createRequire(import.meta.url);
const { io: connectClient } = require("../../client/node_modules/socket.io-client");

let base;
let server;
let io;
const userIds = [];
const openSockets = []; // every connected test socket — closed in after() so a
                        // failed assertion can't leave the process hanging

async function api(path, { method = "GET", body, token } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${data.error ?? ""}`);
  return data;
}

function emitAck(socket, event, payload, ms = 3000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), ms);
    socket.emit(event, payload, (res) => {
      clearTimeout(t);
      resolve(res);
    });
  });
}

async function connect(token) {
  const s = connectClient(base, { auth: { token }, forceNew: true });
  openSockets.push(s);
  await new Promise((r, j) => {
    s.on("connect", r);
    s.on("connect_error", j);
  });
  return s;
}

async function signup(username) {
  const { token, user } = await api("/api/auth/signup", {
    method: "POST",
    body: { username, email: `${username}@t.test`, password: "secret123" },
  });
  userIds.push(user.id);
  return { token, user };
}

before(async () => {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use("/api/auth", authRoutes);
  app.use("/api/channels", channelRoutes);
  app.use("/api/messages", messageRoutes);
  server = http.createServer(app);
  io = new Server(server, { cors: { origin: "*" } });
  registerSocketHandlers(io);
  app.set("io", io);
  base = await new Promise((r) => server.listen(0, () => r(`http://127.0.0.1:${server.address().port}`)));
});

after(async () => {
  for (const s of openSockets) {
    try {
      s.removeAllListeners();
      s.close();
    } catch {}
  }
  io?.close();
  server?.close();
  if (userIds.length) {
    const joins = await prisma.channelMember.findMany({ where: { userId: { in: userIds } }, select: { channelId: true } });
    for (const cid of [...new Set(joins.map((j) => j.channelId))]) {
      const members = await prisma.channelMember.findMany({ where: { channelId: cid }, select: { userId: true } });
      if (!members.every((m) => userIds.includes(m.userId))) continue; // never touch shared channels (#general)
      const msgs = await prisma.message.findMany({ where: { channelId: cid }, select: { id: true } });
      const mIds = msgs.map((m) => m.id);
      if (mIds.length) {
        await prisma.message.updateMany({ where: { id: { in: mIds } }, data: { replyToId: null } });
        await prisma.reaction.deleteMany({ where: { messageId: { in: mIds } } });
        await prisma.messageReceipt.deleteMany({ where: { messageId: { in: mIds } } });
        await prisma.attachment.deleteMany({ where: { messageId: { in: mIds } } });
        await prisma.message.deleteMany({ where: { channelId: cid } });
      }
      await prisma.channelMember.deleteMany({ where: { channelId: cid } });
      await prisma.channel.delete({ where: { id: cid } });
    }
    await prisma.channelMember.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await prisma.$disconnect().catch(() => {});
});

const stamp = () => Date.now().toString(36) + Math.floor(Math.random() * 1e4);

test("fanout: each socket gets exactly one copy (room + direct never double)", async () => {
  const { token } = await signup(`t_fan_${stamp()}`);
  const { user: userB } = await signup(`t_fanb_${stamp()}`);
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token });
  const s1 = await connect(token); // tab 1, in the room
  const s2 = await connect(token); // tab 2, in the room
  const s3 = await connect(token); // tab 3, NOT in the room
  s1.emit("join_room", channel.id);
  s2.emit("join_room", channel.id);
  await new Promise((r) => setTimeout(r, 150)); // let the joins land
  const got = { s1: 0, s2: 0, s3: 0 };
  s1.on("receive_message", () => got.s1++);
  s2.on("receive_message", () => got.s2++);
  s3.on("receive_message", () => got.s3++);
  const m = await emitAck(s1, "send_message", { channelId: channel.id, content: "once", clientId: "c1" });
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(m.id, "send acks with a real message");
  // room sockets get the broadcast, the non-room socket gets a direct copy —
  // and the two paths must never BOTH hit the same socket (the old bug)
  assert.deepEqual(got, { s1: 1, s2: 1, s3: 1 }, `expected exactly one copy per socket, got ${JSON.stringify(got)}`);
});

test("send_message: validation errors ack instantly; flood is cut off", async () => {
  const { token, user } = await signup(`t_val_${stamp()}`);
  const { channel } = await api("/api/channels/group", { method: "POST", body: { name: `g_${stamp()}`, memberIds: [] }, token });
  const s = await connect(token);
  const t0 = Date.now();
  const tooLong = await emitAck(s, "send_message", { channelId: channel.id, content: "x".repeat(2001), clientId: "v1" });
  assert.match(tooLong?.error ?? "", /too long/i);
  assert.ok(Date.now() - t0 < 1000, "over-limit rejection must not wait out the ack timeout");
  const empty = await emitAck(s, "send_message", { channelId: channel.id, content: "   ", clientId: "v2" });
  assert.match(empty?.error ?? "", /empty/i);
  // burst of 20 is fine, the 21st within the window gets cut
  let last;
  for (let i = 0; i < 21; i++) {
    last = await emitAck(s, "send_message", { channelId: channel.id, content: `m${i}`, clientId: `f${i}` });
  }
  assert.match(last?.error ?? "", /too fast/i, "flood guard should reject the burst tail");
  s.close();
  assert.ok(user.id);
});

test("pagination: tuple cursors page losslessly — no skips, no repeats", async () => {
  const { token, user: userA } = await signup(`t_page_${stamp()}`);
  const { user: userB } = await signup(`t_pageb_${stamp()}`);
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token });
  const s = await connect(token);
  const sentIds = new Set();
  // the flood guard allows 20 per 5s window — send in two paced batches so
  // the test measures pagination, not the guard
  for (let i = 0; i < 20; i++) {
    const m = await emitAck(s, "send_message", { channelId: channel.id, content: `p${i}`, clientId: `p${i}` });
    assert.ok(m.id, `send ${i} should succeed`);
    sentIds.add(m.id);
  }
  await new Promise((r) => setTimeout(r, 5100));
  for (let i = 20; i < 30; i++) {
    const m = await emitAck(s, "send_message", { channelId: channel.id, content: `p${i}`, clientId: `p${i}` });
    assert.ok(m.id, `send ${i} should succeed`);
    sentIds.add(m.id);
  }

  // walk the entire history backwards with the (before, beforeId) tuple
  // cursor — rapid same-ms sends must not be skipped or repeated
  const seen = [];
  let page = await api(`/api/messages/${channel.id}?limit=10`, { token });
  seen.push(...page.messages);
  let hops = 0;
  while (page.hasMore && page.messages.length > 0 && hops++ < 20) {
    const first = page.messages[0];
    page = await api(
      `/api/messages/${channel.id}?limit=10&before=${encodeURIComponent(first.createdAt)}&beforeId=${first.id}`,
      { token }
    );
    seen.push(...page.messages);
  }
  const seenIds = seen.map((m) => m.id);
  assert.equal(new Set(seenIds).size, 30, "no message repeated across pages");
  assert.equal(seenIds.length, 30, "no message skipped between pages");
  for (const id of seenIds) assert.ok(sentIds.has(id), "pages hold only messages we sent");

  // around: window of exactly `limit`, anchor centered, no dupes inside
  const target = seen[15];
  const around = await api(`/api/messages/${channel.id}?limit=11&around=${target.id}`, { token });
  assert.equal(around.anchorId, target.id);
  assert.equal(around.messages.length, 11);
  assert.equal(around.messages[5].id, target.id, "anchor sits at the window center");
  assert.equal(new Set(around.messages.map((m) => m.id)).size, 11, "no dupes inside the window");
  s.close();
  assert.ok(userA.id);
});

test("search: scoped to my memberships", async () => {
  const { token, user: userA } = await signup(`t_search_${stamp()}`);
  const { user: userB } = await signup(`t_searchb_${stamp()}`);
  const { token: tokC, user: userC } = await signup(`t_searchc_${stamp()}`);
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token });
  const s = await connect(token);
  const needle = `zebra-${stamp()}`;
  await emitAck(s, "send_message", { channelId: channel.id, content: `look at the ${needle}`, clientId: "s1" });
  const mine = await api(`/api/messages/search?q=${needle}`, { token });
  assert.equal(mine.results.length, 1);
  assert.equal(mine.results[0].channelId, channel.id);
  const outsider = await api(`/api/messages/search?q=${needle}`, { token: tokC });
  assert.equal(outsider.results.length, 0, "non-members must not see the message");
  s.close();
  assert.ok(userA.id && userC.id);
});

test("unread: firstUnreadId marks the oldest, read-all clears every badge", async () => {
  const { token: tokA, user: userA } = await signup(`t_unread_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_unreadb_${stamp()}`);
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userA.id }, token: tokB });
  const s = await connect(tokB);
  let firstId = null;
  for (const text of ["u1", "u2", "u3"]) {
    const m = await emitAck(s, "send_message", { channelId: channel.id, content: text, clientId: text });
    firstId = firstId ?? m.id;
  }
  const list = await api("/api/channels", { token: tokA });
  const dm = list.channels.find((c) => c.id === channel.id);
  assert.equal(dm.unread, 3);
  assert.equal(dm.firstUnreadId, firstId, "anchor points at the oldest unread");
  await api("/api/messages/read-all", { method: "POST", token: tokA });
  const after = await api("/api/channels", { token: tokA });
  assert.equal(after.channels.filter((c) => (c.unread ?? 0) > 0).length, 0, "read-all zeroes all badges");
  s.close();
  assert.ok(userA.id && userB.id);
});

test("mute: stored per member, never broadcast to peers", async () => {
  const { token: tokA, user: userA } = await signup(`t_mute_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_muteb_${stamp()}`);
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA });
  await api(`/api/channels/${channel.id}`, { method: "PATCH", body: { muted: true }, token: tokA });
  const mine = await api("/api/channels", { token: tokA });
  const theirs = await api("/api/channels", { token: tokB });
  assert.equal(mine.channels.find((c) => c.id === channel.id).muted, true);
  assert.equal(theirs.channels.find((c) => c.id === channel.id).muted, false, "peer must not see my mute");
  assert.ok(userA.id && userB.id);
});

test("quote-reply: same-channel enforced, stub survives deletion", async () => {
  const { token, user: userA } = await signup(`t_quote_${stamp()}`);
  const { user: userB } = await signup(`t_quoteb_${stamp()}`);
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token });
  const s = await connect(token);
  const original = await emitAck(s, "send_message", { channelId: channel.id, content: "target", clientId: "q0" });
  const reply = await emitAck(s, "send_message", {
    channelId: channel.id,
    content: "reply!",
    clientId: "q1",
    replyToId: original.id,
  });
  assert.equal(reply.replyTo?.id, original.id);
  const stray = await emitAck(s, "send_message", {
    channelId: channel.id,
    content: "bad quote",
    clientId: "q2",
    replyToId: "11111111-1111-1111-1111-111111111111",
  });
  assert.equal(stray.replyTo ?? null, null, "unknown/cross-channel quote targets are dropped");
  await api(`/api/messages/${original.id}`, { method: "DELETE", token });
  const { messages } = await api(`/api/messages/${channel.id}`, { token });
  assert.equal(messages.find((m) => m.id === reply.id)?.replyTo?.isDeleted, true);
  s.close();
  assert.ok(userA.id);
});
