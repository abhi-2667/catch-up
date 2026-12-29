// Regression tests for the behaviors that previously broke silently.
// Run with `npm test` in server/ — boots the real Express app + Socket.io
// on an ephemeral port against the dev database; every test user, channel,
// and message is created with unique names and removed in after().
import "dotenv/config";
// Match production: async route errors (rejected promises) must reach the
// error handler instead of becoming unhandled rejections.
import "express-async-errors";
import { randomUUID } from "node:crypto";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "module";
import fsp from "fs/promises";
import path from "path";
import express from "express";
import http from "http";
import { Server } from "socket.io";
import { prisma } from "../src/prisma.js";
import {
  UPLOAD_DIR,
  sweepOrphanUploads,
  removeUploadFile,
  canAccessUpload,
  ownsUpload,
  toAttachmentRow,
  sniffMime,
  mimeMatches,
} from "../src/uploads.js";
import { totp, verifyTotp, generateTotpSecret } from "../src/totp.js";
import followUpRoutes from "../src/routes/followUps.js";
import authRoutes from "../src/routes/auth.js";
import channelRoutes from "../src/routes/channels.js";
import messageRoutes from "../src/routes/messages.js";
import userBlockRoutes from "../src/routes/blocks.js";
import socialRoutes from "../src/routes/social.js";
import adminRoutes from "../src/routes/admin.js";
import digestRoutes from "../src/routes/digest.js";
import uploadRoutes from "../src/routes/uploads.js";
import pushRoutes from "../src/routes/push.js";
import { registerSocketHandlers } from "../src/sockets/index.js";
import { deliverDueReminders } from "../src/reminders.js";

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

async function connect(token, address = base) {
  const s = connectClient(address, { auth: { token }, forceNew: true });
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
    body: { username, email: `${username}@t.test`, password: "existing-test-passphrase" },
  });
  userIds.push(user.id);
  return { token, user };
}

before(async () => {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use("/api/auth", authRoutes);
  app.use("/api/follow-ups", followUpRoutes);
  app.use("/api/channels", channelRoutes);
  app.use("/api/messages", messageRoutes);
  app.use("/api/users", userBlockRoutes);
  app.use("/api/users", socialRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/digest", digestRoutes);
  app.use("/api/uploads", uploadRoutes);
  app.use("/api/push", pushRoutes);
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
const CLIENT_ORIGIN = process.env.CLIENT_URL || "http://localhost:5173";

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

test("signup: a new account does not auto-join private groups", async () => {
  const { token, user: userA } = await signup(`t_priv_${stamp()}`);
  const { channel } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `private_${stamp()}`, memberIds: [] },
    token,
  });
  const { token: tokB, user: userB } = await signup(`t_privb_${stamp()}`);
  const listB = await api("/api/channels", { token: tokB });
  assert.equal(
    listB.channels.some((c) => c.id === channel.id),
    false,
    "a private group must never be auto-joined by a later signup"
  );
  const listA = await api("/api/channels", { token });
  assert.ok(listA.channels.some((c) => c.id === channel.id));
  assert.ok(userA.id && userB.id);
});

test("channel_created: only real members can join the room or notify people", async () => {
  const { token: tokA, user: userA } = await signup(`t_chc_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_chcb_${stamp()}`);
  const { token: tokC, user: userC } = await signup(`t_chcc_${stamp()}`);
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA });
  const sa = await connect(tokA);
  const sb = await connect(tokB);
  const outsider = await connect(tokC);
  await new Promise((r) => setTimeout(r, 150));

  let leaked = 0;
  let victimNews = 0;
  outsider.on("receive_message", () => leaked++);
  sb.on("channel:new", () => victimNews++);

  // outsider forges the creator event with the real channel id + a victim id
  outsider.emit("channel_created", { channelId: channel.id, memberIds: [userB.id] });
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(victimNews, 0, "non-members must not be able to notify arbitrary users");

  await emitAck(sa, "send_message", { channelId: channel.id, content: "secret", clientId: "sc1" });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(leaked, 0, "outsider must not receive live messages by faking channel_created");

  // the real creator can still announce the new channel to its members
  sa.emit("channel_created", { channelId: channel.id });
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(victimNews, 1, "the actual peer gets one notification");
  assert.ok(userA.id && userC.id);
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

test("search: cursor pagination returns every match exactly once", async () => {
  const { token, user: userA } = await signup(`t_searchpage_${stamp()}`);
  const { user: userB } = await signup(`t_searchpageb_${stamp()}`);
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token });
  const s = await connect(token);
  const needle = `paged-${stamp()}`;
  for (let i = 0; i < 5; i++) {
    await emitAck(s, "send_message", { channelId: channel.id, content: `${needle} item ${i}`, clientId: `pg${i}` });
  }
  const seen = new Set();
  let cursor = null;
  let pages = 0;
  for (;;) {
    const params = new URLSearchParams({ q: needle, limit: "2" });
    if (cursor) {
      params.set("before", cursor.before);
      params.set("beforeId", cursor.beforeId);
    }
    const page = await api(`/api/messages/search?${params}`, { token });
    for (const result of page.results) {
      assert.equal(seen.has(result.id), false, "a match must not repeat across pages");
      seen.add(result.id);
    }
    pages += 1;
    if (!page.hasMore) {
      assert.equal(page.nextCursor, null);
      break;
    }
    assert.ok(page.nextCursor?.before && page.nextCursor?.beforeId);
    cursor = page.nextCursor;
  }
  assert.equal(seen.size, 5);
  assert.equal(pages, 3);
  s.close();
  assert.ok(userA.id && userB.id);
});

test("auth: tokens without a session id are rejected", async () => {
  const jwt = require("jsonwebtoken");
  const legacy = jwt.sign(
    { id: "00000000-0000-0000-0000-000000000000", username: "legacy" },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );
  const res = await fetch(`${base}/api/channels`, {
    headers: { Authorization: `Bearer ${legacy}` },
  });
  assert.equal(res.status, 401);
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

test("channel patch: personal + group fields in one request both apply", async () => {
  const { token: tokA } = await signup(`t_patcha_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_patchb_${stamp()}`);
  const { channel } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `patch_${stamp()}`, memberIds: [userB.id] },
    token: tokA,
  });
  const renamed = `renamed_${stamp()}`;
  const res = await api(`/api/channels/${channel.id}`, {
    method: "PATCH",
    body: { muted: true, name: renamed },
    token: tokA,
  });
  assert.equal(res.channel.name, renamed, "group rename was not skipped by the mute branch");
  assert.equal(res.channel.muted, true, "personal mute applied in the same request");
  const forB = (await api("/api/channels", { token: tokB })).channels.find((c) => c.id === channel.id);
  assert.equal(forB.name, renamed);
  assert.equal(forB.muted, false, "peer does not inherit my personal mute");
});

test("DM creation: simultaneous requests converge on one conversation", async () => {
  const { token: tokA, user: userA } = await signup(`t_racea_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_raceb_${stamp()}`);
  const [one, two] = await Promise.all([
    api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA }),
    api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA }),
  ]);
  assert.equal(one.channel.id, two.channel.id, "same sender races resolve to one row");
  const [fromA, fromB] = await Promise.all([
    api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA }),
    api("/api/channels/dm", { method: "POST", body: { userId: userA.id }, token: tokB }),
  ]);
  assert.equal(fromA.channel.id, fromB.channel.id, "both participants converge on the same row");
  assert.equal(fromA.channel.id, one.channel.id);
});

test("mentions: resolved against members, counted until read, alert through mute", async () => {
  const { token: tokA, user: userA } = await signup(`t_ment_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_mentb_${stamp()}`);
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA });

  const sB = await connect(tokB); // personal room joined at connect
  const pings = [];
  sB.on("mention", (p) => pings.push(p));
  const sA = await connect(tokA);

  // case-insensitive hit on B + a token that resolves to nobody
  await emitAck(sA, "send_message", {
    channelId: channel.id,
    content: `hey @${userB.username.toUpperCase()} and @ghost_${stamp()}`,
    clientId: "mn1",
  });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(pings.length, 1, "target gets exactly one mention ping");
  assert.equal(pings[0].channelId, channel.id);

  const rows = await prisma.mention.findMany({ where: { message: { channelId: channel.id } }, select: { userId: true } });
  assert.deepEqual(rows.map((r) => r.userId), [userB.id], "only real members are mentioned — no sender, no ghosts");

  const forB = (await api("/api/channels", { token: tokB })).channels.find((c) => c.id === channel.id);
  assert.equal(forB.mentions, 1, "unread mention counts in the sidebar");
  const forA = (await api("/api/channels", { token: tokA })).channels.find((c) => c.id === channel.id);
  assert.equal(forA.mentions, 0, "sender never counts their own mention");

  // a mention still pings through a mute
  await api(`/api/channels/${channel.id}`, { method: "PATCH", body: { muted: true }, token: tokB });
  await emitAck(sA, "send_message", { channelId: channel.id, content: `muted ping @${userB.username}`, clientId: "mn2" });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(pings.length, 2, "mention events ignore the mute setting");

  // reading the conversation clears the count
  await api(`/api/messages/${channel.id}/read`, { method: "POST", token: tokB });
  const after = (await api("/api/channels", { token: tokB })).channels.find((c) => c.id === channel.id);
  assert.equal(after.mentions, 0, "reading the chat clears the mention badge");
  assert.ok(userA.id && userB.id);
});

test("group avatars: admin-gated, groups only, on-disk files only", async () => {
  const { token: tokA, user: userA } = await signup(`t_gav_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_gavb_${stamp()}`);
  const { channel } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `room_${stamp()}`, memberIds: [userB.id] },
    token: tokA,
  });
  const dm = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA });

  // resolveUploadUrl stats the disk — plant a real file for the test
  const fname = `tst_gav_${stamp()}.png`;
  await fsp.writeFile(path.join(UPLOAD_DIR, fname), Buffer.from("png"));
  await prisma.upload.create({
    data: { filename: fname, uploaderId: userA.id, mimeType: "image/png", size: 3 },
  });
  try {
    const set = await api(`/api/channels/${channel.id}`, { method: "PATCH", body: { imageUrl: `/uploads/${fname}` }, token: tokA });
    assert.equal(set.channel.imageUrl, `/uploads/${fname}`, "admin sets the room image");

    const forB = (await api("/api/channels", { token: tokB })).channels.find((c) => c.id === channel.id);
    assert.equal(forB.imageUrl, `/uploads/${fname}`, "members see it in the sidebar DTO");

    await assert.rejects(
      () => api(`/api/channels/${channel.id}`, { method: "PATCH", body: { imageUrl: null }, token: tokB }),
      /403/,
      "plain members can't change the room image"
    );
    await assert.rejects(
      () => api(`/api/channels/${dm.channel.id}`, { method: "PATCH", body: { imageUrl: `/uploads/${fname}` }, token: tokA }),
      /40[03]/,
      "DMs refuse room images"
    );
    await assert.rejects(
      () => api(`/api/channels/${channel.id}`, { method: "PATCH", body: { imageUrl: "/uploads/never-uploaded.png" }, token: tokA }),
      /400/,
      "files that don't exist on disk are refused"
    );

    const cleared = await api(`/api/channels/${channel.id}`, { method: "PATCH", body: { imageUrl: null }, token: tokA });
    assert.equal(cleared.channel.imageUrl, null, "admin removes it again");
  } finally {
    await fsp.unlink(path.join(UPLOAD_DIR, fname)).catch(() => {});
  }
  assert.ok(userA.id && userB.id);
});

test("boot sweep: reference union covers avatars AND room images; repairs broken rows", async () => {
  const { token: tokA, user: userA } = await signup(`t_swp_${stamp()}`);
  const { user: userB } = await signup(`t_swpb_${stamp()}`);
  const { channel } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `sweep_${stamp()}`, memberIds: [userB.id] },
    token: tokA,
  });

  const liveImg = `tst_swp_img_${stamp()}.png`; // referenced by a room → must survive
  const liveAva = `tst_swp_ava_${stamp()}.png`; // referenced by an avatar → must survive
  const orphan = `tst_swp_orphan_${stamp()}.png`; // referenced by nothing → must go
  for (const f of [liveImg, liveAva, orphan]) await fsp.writeFile(path.join(UPLOAD_DIR, f), Buffer.from("x"));
  const exists = async (f) => {
    try { await fsp.stat(path.join(UPLOAD_DIR, f)); return true; } catch { return false; }
  };
  try {
    await prisma.channel.update({ where: { id: channel.id }, data: { imageUrl: `/uploads/${liveImg}` } });
    await prisma.user.update({ where: { id: userA.id }, data: { avatarUrl: `/uploads/${liveAva}` } });

    const first = await sweepOrphanUploads(prisma, { minAgeMs: 0 });
    assert.ok(first.removed >= 1, "unreferenced file is swept");
    assert.ok(await exists(orphan) === false, "orphan file actually deleted");
    assert.ok(await exists(liveImg), "room image referenced by a Channel row must survive");
    assert.ok(await exists(liveAva), "avatar referenced by a User row must survive");

    // a row whose file already vanished is nulled, not left broken
    await prisma.channel.update({ where: { id: channel.id }, data: { imageUrl: "/uploads/tst_swp_gone.png" } });
    const second = await sweepOrphanUploads(prisma, { minAgeMs: 0 });
    assert.ok(second.repaired >= 1, "broken image row counted as repaired");
    const after = await prisma.channel.findUnique({ where: { id: channel.id }, select: { imageUrl: true } });
    assert.equal(after.imageUrl, null, "broken room-image row falls back to the # tile");
  } finally {
    for (const f of [liveImg, liveAva, orphan]) await fsp.unlink(path.join(UPLOAD_DIR, f)).catch(() => {});
    await prisma.user.update({ where: { id: userA.id }, data: { avatarUrl: null } }).catch(() => {});
    await prisma.channel.update({ where: { id: channel.id }, data: { imageUrl: null } }).catch(() => {});
  }
  assert.ok(userA.id && userB.id);
});

test("removeUploadFile deletes the whole filename (no off-by-one slice)", async () => {
  const name = `t_remove_${stamp()}.txt`;
  const abs = path.join(UPLOAD_DIR, name);
  await fsp.writeFile(abs, "x");
  try {
    await removeUploadFile(`/uploads/${name}`);
    await assert.rejects(fsp.access(abs), "the stored file should be gone");
  } finally {
    await fsp.unlink(abs).catch(() => {});
  }
});

test("a missing attachment cannot silently turn a send into text only", async () => {
  const { token, user: sender } = await signup("t_missing_upload_" + stamp());
  const { user: peer } = await signup("t_missing_peer_" + stamp());
  const { channel } = await api("/api/channels/group", {
    method: "POST", token, body: { name: "Missing upload", memberIds: [peer.id] },
  });
  const socket = await connect(token);
  const clientId = randomUUID();
  const result = await emitAck(socket, "send_message", {
    channelId: channel.id, clientId, content: "Do not lose the file",
    attachment: { url: "/uploads/nonexistent_" + randomUUID() + ".txt", name: "missing.txt", mimeType: "text/plain", size: 1 },
  });
  assert.equal(result.code, "UPLOAD_UNAVAILABLE");
  assert.equal(await prisma.message.count({ where: { senderId: sender.id, clientId } }), 0);
  socket.close();
});

test("uploads: magic bytes enforced and ownership recorded", async () => {
  const { token: tok, user } = await signup(`t_upl_${stamp()}`);
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const form = new globalThis.FormData();
  form.append("file", new globalThis.Blob([pngBytes], { type: "image/png" }), "safe.png");
  const res = await fetch(`${base}/api/uploads`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok}` },
    body: form,
  });
  assert.equal(res.status, 201);
  const { attachment } = await res.json();
  assert.match(attachment.url, /^\/uploads\/[a-z0-9_]+\.png$/);
  assert.equal(attachment.size, pngBytes.length);
  const filename = attachment.url.split("/").pop();
  const row = await prisma.upload.findUnique({ where: { filename } });
  assert.equal(row?.uploaderId, user.id, "upload row remembers the owner");

  // a script declared as image/png is rejected by the magic-byte check
  const fake = new globalThis.FormData();
  fake.append("file", new globalThis.Blob([Buffer.from("<script>alert(1)</script>")], { type: "image/png" }), "evil.png");
  const bad = await fetch(`${base}/api/uploads`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok}` },
    body: fake,
  });
  assert.equal(bad.status, 400);
  await removeUploadFile(attachment.url);
});

test("upload ACL: owner, room member and avatar allowed; outsider denied", async () => {
  const { user: userA } = await signup(`t_acla_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_aclb_${stamp()}`);
  const { user: userC } = await signup(`t_aclc_${stamp()}`);
  const filename = `acl_${stamp()}.png`;
  const abs = path.join(UPLOAD_DIR, filename);
  // minimal valid PNG signature (sniffing only needs the magic bytes)
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  await fsp.writeFile(abs, bytes);
  try {
    await prisma.upload.create({
      data: { filename, uploaderId: userA.id, mimeType: "image/png", size: bytes.length },
    });
    const group = await prisma.channel.create({
      data: {
        name: `acl_${stamp()}`,
        isGroup: true,
        lastMessageSequence: 1,
        members: { create: [{ userId: userA.id, role: "ADMIN" }, { userId: userB.id }] },
      },
    });
    await prisma.message.create({
      data: {
        channelId: group.id,
        senderId: userA.id,
        content: "file",
        sequence: 1,
        attachment: {
          create: {
            url: `/uploads/${filename}`,
            name: "f.png",
            mimeType: "image/png",
            size: bytes.length,
          },
        },
      },
    });

    assert.equal(await canAccessUpload(userA.id, filename), true, "uploader can preview");
    assert.equal(await canAccessUpload(userB.id, filename), true, "room member can view the attachment");
    assert.equal(await canAccessUpload(userC.id, filename), false, "outsider guessing the name is denied");
    assert.equal(await ownsUpload(userA.id, filename), true);
    assert.equal(await ownsUpload(userC.id, filename), false);
    // even a member who can VIEW a file can't republish it as their avatar
    await assert.rejects(
      api("/api/auth/me", { method: "PATCH", token: tokB, body: { avatarUrl: `/uploads/${filename}` } }),
      /403/,
      "only the uploader can set a file as their avatar"
    );

    // avatars are visible to any signed-in user (the directory shows them)
    await prisma.user.update({ where: { id: userB.id }, data: { avatarUrl: `/uploads/${filename}` } });
    assert.equal(await canAccessUpload(userC.id, filename), true);
    await prisma.user.update({ where: { id: userB.id }, data: { avatarUrl: null } });

    // leaving the room revokes attachment access immediately
    await prisma.channelMember.delete({
      where: { userId_channelId: { userId: userB.id, channelId: group.id } },
    });
    assert.equal(await canAccessUpload(userB.id, filename), false);

    // client metadata is ignored: size comes from disk, mime from the stored ext
    const row = toAttachmentRow({
      url: `/uploads/${filename}`,
      name: "forged.zip",
      mimeType: "application/zip",
      size: 999_999,
    });
    assert.equal(row.mimeType, "image/png");
    assert.equal(row.size, bytes.length);

    // magic-byte sniff catches a file whose bytes don't match its claim
    assert.equal(sniffMime(abs), "image/png");
    assert.equal(mimeMatches("image/png", "text/plain"), false);
    assert.equal(mimeMatches("text/markdown", "text/plain"), true);
  } finally {
    await removeUploadFile(`/uploads/${filename}`);
    await fsp.unlink(abs).catch(() => {});
  }
});

test("pins: admin-gated in groups, open in DMs, listed, cleared by deletion", async () => {
  const { token: tokA, user: userA } = await signup(`t_pin_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_pinb_${stamp()}`);
  const { channel } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `pin_${stamp()}`, memberIds: [userB.id] },
    token: tokA,
  });

  const sA = await connect(tokA);
  const sB = await connect(tokB);
  const events = [];
  sB.on("message:pin", (e) => events.push(e));
  const sent = await emitAck(sA, "send_message", { channelId: channel.id, content: "pin me", clientId: "pin1" });

  // plain group members may not pin
  await assert.rejects(
    () => api(`/api/messages/${sent.id}/pin`, { method: "POST", body: { pinned: true }, token: tokB }),
    /403/,
    "non-admin member can't pin in a group"
  );

  // the group admin pins → fan-out carries the room count, panel lists it
  const pinned = await api(`/api/messages/${sent.id}/pin`, { method: "POST", body: { pinned: true }, token: tokA });
  assert.equal(pinned.pinned, true);
  assert.equal(pinned.pins, 1);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(events.length, 1, "members receive the pin fan-out");
  assert.equal(events[0].pins, 1, "fan-out carries the new room pin count");

  const listed = await api(`/api/messages/${channel.id}/pins`, { token: tokB });
  assert.equal(listed.pins.length, 1, "any member can view the pins list");
  assert.equal(listed.pins[0].id, sent.id);
  const forB = (await api("/api/channels", { token: tokB })).channels.find((c) => c.id === channel.id);
  assert.equal(forB.pins, 1, "sidebar glyph count");

  // DMs: either side may pin freely
  const dm = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA });
  const sent2 = await emitAck(sA, "send_message", { channelId: dm.channel.id, content: "dm pin", clientId: "pin2" });
  const dmPin = await api(`/api/messages/${sent2.id}/pin`, { method: "POST", body: { pinned: true }, token: tokB });
  assert.equal(dmPin.pinned, true, "DM participants pin without admin rights");

  // deleting the pinned message clears it from the panel AND the glyph
  await api(`/api/messages/${sent.id}`, { method: "DELETE", token: tokA });
  const afterDel = await api(`/api/messages/${channel.id}/pins`, { token: tokB });
  assert.equal(afterDel.pins.length, 0, "deleted messages leave the pins panel");
  const forB2 = (await api("/api/channels", { token: tokB })).channels.find((c) => c.id === channel.id);
  assert.equal(forB2.pins, 0, "glyph clears when the pinned message dies");

  // and plain unpin works where pinning was allowed
  const unpinned = await api(`/api/messages/${sent2.id}/pin`, { method: "POST", body: { pinned: false }, token: tokB });
  assert.equal(unpinned.pinned, false, "unpin via pinned:false");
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

test("moderation: group admins can delete members' messages, members can't", async () => {
  const { token: tokA, user: userA } = await signup(`t_mod_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_modb_${stamp()}`);
  const { token: tokC, user: userC } = await signup(`t_modc_${stamp()}`);
  // A creates the group → A is the group admin
  const { channel } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `g_${stamp()}`, memberIds: [userB.id, userC.id] },
    token: tokA,
  });
  const sB = await connect(tokB);
  const msg = await emitAck(sB, "send_message", { channelId: channel.id, content: "rule-breaking", clientId: "m1" });
  // plain member C cannot delete it
  await assert.rejects(api(`/api/messages/${msg.id}`, { method: "DELETE", token: tokC }), /403/);
  // group admin A can
  const del = await api(`/api/messages/${msg.id}`, { method: "DELETE", token: tokA });
  assert.equal(del.message.isDeleted, true, "group admin's moderation delete lands");
  sB.close();
  assert.ok(userA.id);
});

test("blocks: neither side can DM across a block; directories hide each other", async () => {
  const { token: tokA, user: userA } = await signup(`t_blk_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_blkb_${stamp()}`);
  // sanity: DM works before the block
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA });
  const sA = await connect(tokA);
  const sB = await connect(tokB);
  const draft = { channelId: channel.id, clientId: "before-block", content: "Before the block" };
  const sent = await emitAck(sA, "send_message", draft);
  assert.ok(sent.id);
  await api(`/api/users/${userB.id}/block`, { method: "PUT", token: tokA });
  await assert.rejects(api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA }), /blocked/i);
  await assert.rejects(
    api("/api/channels/dm", { method: "POST", body: { userId: userA.id }, token: tokB }),
    /can't start/i
  );
  const dirA = await api("/api/auth/users", { token: tokA });
  const dirB = await api("/api/auth/users", { token: tokB });
  assert.equal(dirA.users.some((u) => u.id === userB.id), false, "blocker hides blocked from directory");
  assert.equal(dirB.users.some((u) => u.id === userA.id), false, "blocked hides blocker from directory");
  const { blocking } = await api("/api/users/blocks", { token: tokA });
  assert.equal(blocking.some((u) => u.id === userB.id), true);
  for (const [socket, token] of [[sA, tokA], [sB, tokB]]) {
    const rejected = await emitAck(socket, "send_message", {
      channelId: channel.id, content: "Blocked send", clientId: randomUUID(),
    });
    assert.equal(rejected.code, "DM_BLOCKED");
    assert.equal((await api("/api/channels/" + channel.id, { token })).channel.directBlocked, true);
    await assert.rejects(api("/api/messages/" + sent.id + "/reactions", {
      method: "PUT", token, body: { emoji: "👍", active: true },
    }), /403/);
  }
  assert.equal((await emitAck(sA, "send_message", draft)).id, sent.id, "committed retries still acknowledge");
  assert.equal(await prisma.message.count({ where: { channelId: channel.id } }), 1);
  // unblock restores DMs
  await api(`/api/users/${userB.id}/block`, { method: "DELETE", token: tokA });
  await api("/api/channels/dm", { method: "POST", body: { userId: userA.id }, token: tokB });
  const restored = await emitAck(sB, "send_message", {
    channelId: channel.id, clientId: "after-unblock", content: "After unblocking",
  });
  assert.ok(restored.id);
  assert.equal((await api("/api/channels/" + channel.id, { token: tokB })).channel.directBlocked, false);
  sA.close();
  sB.close();
  assert.ok(userA.id && userB.id);
});

test("reports: filed once, visible to group admins, dismissible", async () => {
  const { token: tokA, user: userA } = await signup(`t_rep_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_repb_${stamp()}`);
  const { token: tokC, user: userC } = await signup(`t_repc_${stamp()}`);
  const { channel } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `g_${stamp()}`, memberIds: [userB.id, userC.id] },
    token: tokA,
  });
  const sB = await connect(tokB);
  const msg = await emitAck(sB, "send_message", { channelId: channel.id, content: "spam link", clientId: "r1" });
  // reporting your own message is refused
  await assert.rejects(api(`/api/messages/${msg.id}/report`, { method: "POST", token: tokB }), /400/);
  const filed = await api(`/api/messages/${msg.id}/report`, { method: "POST", token: tokC });
  assert.ok(filed.report?.id, "report is filed");
  const again = await api(`/api/messages/${msg.id}/report`, { method: "POST", token: tokC });
  assert.equal(again.already, true, "re-reporting is a no-op, not an error");
  // plain member B can't see the panel; group admin A can
  await assert.rejects(api(`/api/channels/${channel.id}/reports`, { token: tokB }), /403/);
  const open = await api(`/api/channels/${channel.id}/reports`, { token: tokA });
  assert.equal(open.reports.length, 1);
  assert.equal(open.reports[0].message.content, "spam link");
  assert.equal(open.reports[0].reporter.id, userC.id, "reporter is tracked");
  // member can't dismiss; admin can
  await assert.rejects(
    api(`/api/channels/${channel.id}/reports/${open.reports[0].id}/dismiss`, { method: "POST", token: tokC }),
    /403/
  );
  await api(`/api/channels/${channel.id}/reports/${open.reports[0].id}/dismiss`, { method: "POST", token: tokA });
  const after = await api(`/api/channels/${channel.id}/reports`, { token: tokA });
  assert.equal(after.reports.length, 0, "dismissed reports leave the open list");
  sB.close();
  assert.ok(userA.id && userB.id && userC.id);
});

test("server admin: sees all reports and can delete any message", async () => {
  const { token: tokA, user: userA } = await signup(`t_srv_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_srvb_${stamp()}`);
  // promote A to server admin directly (boot does this for the first user)
  await prisma.user.update({ where: { id: userA.id }, data: { isAdmin: true } });
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA });
  const sB = await connect(tokB);
  const msg = await emitAck(sB, "send_message", { channelId: channel.id, content: "dm spam", clientId: "s1" });
  // B reports A's... report B's own? A can't report own; B reports nothing of A's — A sends one too
  const msgA = await emitAck(
    await connect(tokA),
    "send_message",
    { channelId: channel.id, content: "hi", clientId: "s2" }
  );
  await api(`/api/messages/${msgA.id}/report`, { method: "POST", token: tokB });
  // server admin sees the DM report (DMs have no group admins)
  const all = await api("/api/admin/reports", { token: tokA });
  assert.equal(all.reports.some((r) => r.message.id === msgA.id), true);
  // and can delete B's message in a DM A is part of (A is a member + admin)
  const del = await api(`/api/messages/${msg.id}`, { method: "DELETE", token: tokA });
  assert.equal(del.message.isDeleted, true);
  // a non-admin gets nothing
  await assert.rejects(api("/api/admin/reports", { token: tokB }), /403/);
  sB.close();
  assert.ok(userA.id && userB.id);
});

test("archive is personal and whole-conversation deletion is retired", async () => {
  const { token: tokA, user: userA } = await signup(`t_arc_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_arcb_${stamp()}`);
  const { token: tokC, user: userC } = await signup(`t_arcc_${stamp()}`);
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA });
  // archive hides it in MY sidebar only
  await api(`/api/channels/${channel.id}`, { method: "PATCH", body: { archived: true }, token: tokA });
  const listA = await api("/api/channels", { token: tokA });
  const listB = await api("/api/channels", { token: tokB });
  assert.equal(listA.channels.find((c) => c.id === channel.id)?.archived, true, "archived for me");
  assert.equal(listB.channels.find((c) => c.id === channel.id)?.archived, false, "peer's sidebar unaffected");
  const sB = await connect(tokB);
  await emitAck(sB, "send_message", { channelId: channel.id, content: "history here", clientId: "a1" });
  // The retired endpoint cannot delete history for any caller.
  await assert.rejects(api(`/api/channels/${channel.id}`, { method: "DELETE", token: tokC }), /410/);
  const { channel: grp } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `g_${stamp()}`, memberIds: [] },
    token: tokA,
  });
  await assert.rejects(api(`/api/channels/${grp.id}`, { method: "DELETE", token: tokA }), /410/);
  await assert.rejects(api(`/api/channels/${channel.id}`, { method: "DELETE", token: tokA }), /410/);
  const afterA = await api("/api/channels", { token: tokA });
  const afterB = await api("/api/channels", { token: tokB });
  assert.equal(afterA.channels.find((c) => c.id === channel.id)?.archived, true);
  assert.equal(afterB.channels.find((c) => c.id === channel.id)?.archived, false);
  const history = await api(`/api/messages/${channel.id}`, { token: tokB });
  assert.equal(history.messages[0].content, "history here");
  sB.close();
  assert.ok(userA.id && userB.id && userC.id);
});

test("socket moderation: admins delete live, rejections ack instantly (never the 8s timeout)", async () => {
  const { token: tokA, user: userA } = await signup(`t_smod_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_smodb_${stamp()}`);
  const { token: tokC, user: userC } = await signup(`t_smodc_${stamp()}`);
  const { channel } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `g_${stamp()}`, memberIds: [userB.id, userC.id] },
    token: tokA, // A is the group admin
  });
  const sB = await connect(tokB);
  const sA = await connect(tokA);
  const sC = await connect(tokC);
  const msg = await emitAck(sB, "send_message", { channelId: channel.id, content: "spam", clientId: "sm1" });
  assert.ok(msg.id);
  // a plain member's socket delete is refused WITH an ack — the old handler
  // returned silently, so the client hung for the full ack timeout
  const t0 = Date.now();
  const refused = await emitAck(sC, "delete_message", { messageId: msg.id });
  assert.match(refused?.error ?? "", /own messages/i);
  assert.ok(Date.now() - t0 < 1000, "rejection must ack instantly, not wait out the timeout");
  // the group admin's socket delete lands (REST allowed this, the socket
  // path used to ignore it)
  const del = await emitAck(sA, "delete_message", { messageId: msg.id });
  assert.equal(del?.message?.isDeleted, true, "admin's live moderation delete lands");
  // over-long edits ack an error instead of hanging
  const tooLong = await emitAck(sB, "edit_message", { messageId: msg.id, content: "x".repeat(2001) });
  assert.match(tooLong?.error ?? "", /too long/i);
  sB.close();
  sA.close();
  sC.close();
  assert.ok(userA.id && userB.id && userC.id);
});

test("join_room requires membership — an outsider can't eavesdrop on a room", async () => {
  const { token: tokA, user: userA } = await signup(`t_jr_${stamp()}`);
  const { user: userB } = await signup(`t_jrb_${stamp()}`);
  const { token: tokC, user: userC } = await signup(`t_jrc_${stamp()}`);
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA });
  const sA = await connect(tokA);
  const sC = await connect(tokC); // outsider, not a member
  // join_room is now membership-gated: the outsider's join is a no-op, so
  // it never hears the room's traffic
  const got = { a: 0, c: 0 };
  sA.on("receive_message", () => got.a++);
  sC.on("receive_message", () => got.c++);
  sA.emit("join_room", channel.id);
  sC.emit("join_room", channel.id); // must be ignored
  await new Promise((r) => setTimeout(r, 150));
  // C is a stranger, so the DM must not even exist in C's sidebar
  const dirC = await api("/api/channels", { token: tokC });
  assert.equal(dirC.channels.some((c) => c.id === channel.id), false, "outsider has no membership");
  await emitAck(sA, "send_message", { channelId: channel.id, content: "members only", clientId: "jr1" });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(got.a, 1, "the member hears the broadcast");
  assert.equal(got.c, 0, "the outsider hears nothing despite calling join_room");
  sA.close();
  sC.close();
  assert.ok(userA.id && userB.id && userC.id);
});

test("removing a member evicts their live sockets from the room", async () => {
  const { token: tokA, user: userA } = await signup(`t_kick_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_kickb_${stamp()}`);
  // A creates the group (A is admin) and adds B — only groups can shed a
  // member; a DM is instead destroyed wholesale for both sides
  const { channel } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `g_${stamp()}`, memberIds: [userB.id] },
    token: tokA,
  });
  const sA = await connect(tokA);
  const sB = await connect(tokB);
  const bGot = [];
  sB.on("receive_message", (m) => bGot.push(m));
  await emitAck(sA, "send_message", { channelId: channel.id, content: "before the kick", clientId: "k1" });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(bGot.length, 1, "the member hears traffic while still in the room");
  // A kicks B → B's live sockets are pulled from the room server-side, so a
  // client that ignores the "channel:removed" event still stops receiving
  await api(`/api/channels/${channel.id}/members/${userB.id}`, { method: "DELETE", token: tokA });
  await new Promise((r) => setTimeout(r, 200));
  await emitAck(sA, "send_message", { channelId: channel.id, content: "after the kick", clientId: "k2" });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(bGot.length, 1, "the removed member's socket is evicted from the room");
  sA.close();
  sB.close();
  assert.ok(userA.id && userB.id);
});

test("groups: the last admin can't leave while other members remain", async () => {
  const { token: tokA, user: userA } = await signup(`t_ga_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_gab_${stamp()}`);
  const { channel } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `g_admin_${stamp()}`, memberIds: [userB.id] },
    token: tokA,
  });
  await assert.rejects(
    api(`/api/channels/${channel.id}/members/${userA.id}`, { method: "DELETE", token: tokA }),
    /Promote another admin/,
    "the only admin can't strand the group"
  );
  await api(`/api/channels/${channel.id}/admins`, {
    method: "POST",
    body: { userId: userB.id },
    token: tokA,
  });
  await api(`/api/channels/${channel.id}/members/${userA.id}`, { method: "DELETE", token: tokA });
  const remaining = await api("/api/channels", { token: tokB });
  assert.ok(remaining.channels.some((c) => c.id === channel.id), "the other member still has the room");
});

// ---------------------------------------------------------------------------
// Top-picks bundle: sessions, 2FA, polls, media gallery, status, push
// ---------------------------------------------------------------------------

test("TOTP: RFC 6238 vectors, live roundtrip, wrong codes rejected", () => {
  // RFC 6238 Appendix B — SHA1 secret "12345678901234567890"
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(totp(secret, 59000, { digits: 8 }), "94287082", "RFC vector T=59");
  assert.equal(totp(secret, 1111111109000, { digits: 8 }), "07081804", "RFC vector T=1111111109");
  assert.equal(totp(secret, 1111111111000, { digits: 8 }), "14050471", "RFC vector T=1111111111");
  assert.equal(totp(secret, 1234567890000, { digits: 8 }), "89005924", "RFC vector T=1234567890");

  // live roundtrip with a fresh app secret
  const live = generateTotpSecret();
  const code = totp(live);
  assert.equal(code.length, 6);
  assert.equal(verifyTotp(live, code), true, "current code verifies");
  assert.equal(verifyTotp(live, "abcdef"), false, "non-digit code rejected");
  assert.equal(verifyTotp(live, "12345"), false, "5-digit code rejected");
  // deterministic near-miss: first 6-digit string that is NOT valid
  let wrong = String((Number(code) + 1) % 1e6).padStart(6, "0");
  let guard = 0;
  while (verifyTotp(live, wrong) && guard++ < 20) wrong = String((Number(wrong) + 1) % 1e6).padStart(6, "0");
  assert.equal(verifyTotp(live, wrong), false, "neighbouring code rejected");
});

test("sessions: login devices are listed, individually revocable, and 'sign out others' works", async () => {
  const uname = `t_sess_${stamp()}`;
  const { token: tok1 } = await signup(uname);
  const loginBody = { email: `${uname}@t.test`, password: "existing-test-passphrase" };
  const { token: tok2 } = await api("/api/auth/login", { method: "POST", body: loginBody });

  const list = await api("/api/auth/sessions", { token: tok1 });
  assert.equal(list.sessions.length, 2, "signup + login = two sessions");
  assert.equal(list.sessions.filter((s) => s.current).length, 1, "exactly one flagged current");

  // revoke the second device from the first
  const other = list.sessions.find((s) => !s.current);
  await api(`/api/auth/sessions/${other.id}`, { method: "DELETE", token: tok1 });
  await assert.rejects(api("/api/auth/me", { token: tok2 }), /401/, "revoked device dies immediately");
  const me = await api("/api/auth/me", { token: tok1 });
  assert.ok(me.user.id, "the revoking device is untouched");

  // "sign out everywhere else" from this device
  const { token: tok3 } = await api("/api/auth/login", { method: "POST", body: loginBody });
  const rev = await api("/api/auth/sessions", { method: "DELETE", token: tok1 });
  assert.ok(rev.revoked >= 1, "other live sessions revoked");
  await assert.rejects(api("/api/auth/me", { token: tok3 }), /401/, "other device signed out");
  await api("/api/auth/me", { token: tok1 });
});

test("password change: verifies the current password and revokes other devices", async () => {
  const uname = `t_pw_${stamp()}`;
  const { token: tok1 } = await signup(uname);
  const loginBody = { email: `${uname}@t.test`, password: "existing-test-passphrase" };
  const { token: tok2 } = await api("/api/auth/login", { method: "POST", body: loginBody });

  await assert.rejects(
    api("/api/auth/password", {
      method: "POST",
      token: tok1,
      body: { currentPassword: "wrongpass", newPassword: "updated-test-passphrase" },
    }),
    /403/,
    "wrong current password is rejected"
  );
  await api("/api/auth/password", {
    method: "POST",
    token: tok1,
    body: { currentPassword: "existing-test-passphrase", newPassword: "updated-test-passphrase" },
  });
  await assert.rejects(api("/api/auth/me", { token: tok2 }), /401/, "other device revoked");
  const me = await api("/api/auth/me", { token: tok1 });
  assert.ok(me.user.id, "the changing device stays signed in");
  await assert.rejects(
    api("/api/auth/login", { method: "POST", body: loginBody }),
    /401/,
    "old password no longer works"
  );
  const fresh = await api("/api/auth/login", {
    method: "POST",
    body: { email: loginBody.email, password: "updated-test-passphrase" },
  });
  assert.ok(fresh.token, "new password works");
});

test("cookie auth: httpOnly session, Origin CSRF gate, logout clears", async () => {
  const uname = `t_cookie_${stamp()}`;
  const res = await fetch(`${base}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: uname, email: `${uname}@t.test`, password: "existing-test-passphrase" }),
  });
  assert.equal(res.status, 201);
  const created = await res.json();
  userIds.push(created.user.id);
  const setCookies = res.headers.getSetCookie?.() ?? [res.headers.get("set-cookie")].filter(Boolean);
  const authCookie = setCookies.find((c) => c.startsWith("hearth_session="));
  assert.ok(authCookie, "signup sets the session cookie");
  assert.match(authCookie, /HttpOnly/i);
  assert.match(authCookie, /SameSite=Lax/i);
  const cookie = authCookie.split(";")[0];

  const me = await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(me.status, 200, "cookie authenticates a GET");

  const noOrigin = await fetch(`${base}/api/auth/logout`, { method: "POST", headers: { Cookie: cookie } });
  assert.equal(noOrigin.status, 403, "cookie-authenticated mutations require an Origin");
  const wrongOrigin = await fetch(`${base}/api/auth/logout`, {
    method: "POST",
    headers: { Cookie: cookie, Origin: "https://evil.example" },
  });
  assert.equal(wrongOrigin.status, 403, "foreign Origin is blocked");

  const ok = await fetch(`${base}/api/auth/logout`, {
    method: "POST",
    headers: { Cookie: cookie, Origin: CLIENT_ORIGIN },
  });
  assert.equal(ok.status, 200);
  const cleared = (ok.headers.getSetCookie?.() ?? [ok.headers.get("set-cookie")])
    .filter(Boolean)
    .find((c) => c.startsWith("hearth_session="));
  assert.match(cleared ?? "", /Expires=Thu, 01 Jan 1970|Max-Age=0/i);
  const after = await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(after.status, 401, "revoked cookie no longer authenticates");
});

test("logout disconnects that session's live socket immediately", async () => {
  const { token } = await signup(`t_sockrev_${stamp()}`);
  const s = await connect(token);
  const closed = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("socket stayed open after logout")), 3000);
    s.once("disconnect", () => {
      clearTimeout(t);
      resolve();
    });
  });
  await api("/api/auth/logout", { method: "POST", token });
  await closed;
  await assert.rejects(connect(token), /Unauthorized|connect_error|Missing token/);
});

test("2FA: setup → enable → login challenge → TOTP and backup codes, consumed once", async () => {
  const uname = `t_2fa_${stamp()}`;
  const loginBody = { email: `${uname}@t.test`, password: "existing-test-passphrase" };
  const { token: tok } = await signup(uname);

  await assert.rejects(
    api("/api/auth/2fa/setup", { method: "POST", token: tok }),
    /400/,
    "setup requires the current password"
  );
  const { secret, otpauth } = await api("/api/auth/2fa/setup", {
    method: "POST",
    token: tok,
    body: { password: "existing-test-passphrase" },
  });
  assert.ok(secret && otpauth.includes(secret), "setup hands back secret + otpauth URI");

  const real = totp(secret);
  let wrong = String((Number(real) + 1) % 1e6).padStart(6, "0");
  let guard = 0;
  while (verifyTotp(secret, wrong) && guard++ < 20) wrong = String((Number(wrong) + 1) % 1e6).padStart(6, "0");
  await assert.rejects(
    api("/api/auth/2fa/enable", {
      method: "POST",
      token: tok,
      body: { code: wrong, password: "existing-test-passphrase" },
    }),
    /400/,
    "enable refuses a wrong code"
  );

  const enabled = await api("/api/auth/2fa/enable", {
    method: "POST",
    token: tok,
    body: { code: real, password: "existing-test-passphrase" },
  });
  assert.equal(enabled.ok, true);
  assert.equal(enabled.backupCodes.length, 10, "ten one-time backup codes");

  // password alone no longer logs in — a temp token + code is required
  const challenge = await api("/api/auth/login", { method: "POST", body: loginBody });
  assert.equal(challenge.requires2FA, true, "login stops at the second factor");
  assert.ok(challenge.tempToken && !challenge.token, "no session token until the code lands");

  await assert.rejects(
    api("/api/auth/login", { method: "POST", body: { tempToken: challenge.tempToken, code: wrong } }),
    /401/,
    "wrong code refused"
  );

  const done = await api("/api/auth/login", { method: "POST", body: { tempToken: challenge.tempToken, code: totp(secret) } });
  assert.ok(done.token, "correct code issues the real token");
  const me = await api("/api/auth/me", { token: done.token });
  assert.equal(me.user.totpEnabled, true);

  // backup codes: work once (dash form, as displayed), burned after use
  const ch2 = await api("/api/auth/login", { method: "POST", body: loginBody });
  const viaBackup = await api("/api/auth/login", {
    method: "POST",
    body: { tempToken: ch2.tempToken, code: enabled.backupCodes[0] },
  });
  assert.ok(viaBackup.token, "backup code logs in");
  const ch3 = await api("/api/auth/login", { method: "POST", body: loginBody });
  await assert.rejects(
    api("/api/auth/login", { method: "POST", body: { tempToken: ch3.tempToken, code: enabled.backupCodes[0] } }),
    /401/,
    "backup code is single-use"
  );

  // disable with a live code → password-only login returns
  await api("/api/auth/2fa/disable", { method: "POST", token: tok, body: { code: totp(secret) } });
  const back = await api("/api/auth/login", { method: "POST", body: loginBody });
  assert.ok(back.token && !back.requires2FA, "password-only login again after disable");
});

test("polls: send, vote (move + withdraw), live fan-out, close gating, sidebar preview", async () => {
  const { token: tokA } = await signup(`t_polla_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_pollb_${stamp()}`);
  const { channel } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `poll_${stamp()}`, memberIds: [userB.id] },
    token: tokA,
  });

  const sA = await connect(tokA);
  const sB = await connect(tokB);
  const updatesA = [];
  const updatesB = [];
  sA.on("poll_updated", (p) => updatesA.push(p));
  sB.on("poll_updated", (p) => updatesB.push(p));

  // invalid polls ack an error and never create a half-message
  const bad = await emitAck(sA, "send_message", {
    channelId: channel.id,
    content: "",
    clientId: "pollbad",
    poll: { question: "One option?", options: ["Only"] },
  });
  assert.match(bad?.error ?? "", /at least 2 options/i, "one-option poll rejected up front");

  const sent = await emitAck(sA, "send_message", {
    channelId: channel.id,
    content: "",
    clientId: "poll1",
    poll: { question: "Lunch?", options: ["Ramen", "Tacos", "Salad"] },
  });
  assert.ok(sent.id, "poll-only message sends");
  assert.equal(sent.poll.question, "Lunch?");
  assert.equal(sent.poll.options.length, 3, "ack carries the created poll");
  const [optR, optT] = sent.poll.options;

  // sidebar preview carries the poll (channels.js lastMessage include)
  const { channels } = await api("/api/channels", { token: tokB });
  const row = channels.find((c) => c.id === channel.id);
  assert.equal(row?.lastMessage?.poll?.question, "Lunch?", "sidebar lastMessage carries the poll");

  // B votes → both sides see fresh results, and the room gets the fan-out
  const v1 = await api(`/api/messages/${sent.id}/poll/vote`, { method: "POST", token: tokB, body: { optionId: optR.id } });
  assert.equal(v1.poll.votes.length, 1, "vote registered");
  assert.equal(v1.poll.votes[0].userId, userB.id);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(updatesA.length, 1, "the other member's bars update live");
  assert.equal(updatesB.length, 1, "the voter hears the fan-out too");

  // same option again → withdrawn
  const v2 = await api(`/api/messages/${sent.id}/poll/vote`, { method: "POST", token: tokB, body: { optionId: optR.id } });
  assert.equal(v2.poll.votes.length, 0, "clicking your own choice withdraws the vote");

  // different option → moved (never two votes)
  const v3 = await api(`/api/messages/${sent.id}/poll/vote`, { method: "POST", token: tokB, body: { optionId: optT.id } });
  assert.equal(v3.poll.votes.length, 1, "still exactly one vote");
  assert.equal(v3.poll.votes[0].optionId, optT.id, "vote moved to the new option");

  // unknown option refused
  await assert.rejects(
    api(`/api/messages/${sent.id}/poll/vote`, { method: "POST", token: tokB, body: { optionId: "not-an-option" } }),
    /400/,
    "bogus option refused"
  );

  // non-creator member can't close; creator can
  await assert.rejects(
    api(`/api/messages/${sent.id}/poll/close`, { method: "POST", token: tokB, body: { closed: true } }),
    /403/,
    "plain member can't close someone else's poll"
  );
  const closed = await api(`/api/messages/${sent.id}/poll/close`, { method: "POST", token: tokA, body: { closed: true } });
  assert.ok(closed.poll.closedAt, "creator closes");
  const closedAgain = await api(`/api/messages/${sent.id}/poll/close`, { method: "POST", token: tokA, body: { closed: true } });
  assert.equal(closedAgain.poll.closedAt, closed.poll.closedAt, "repeated close keeps the original timestamp");
  await assert.rejects(
    api(`/api/messages/${sent.id}/poll/vote`, { method: "POST", token: tokB, body: { optionId: optR.id } }),
    /400/,
    "closed polls refuse votes"
  );

  // reopen → voting works again
  const reopened = await api(`/api/messages/${sent.id}/poll/close`, { method: "POST", token: tokA, body: { closed: false } });
  assert.equal(reopened.poll.closedAt, null, "creator reopens");
  const v4 = await api(`/api/messages/${sent.id}/poll/vote`, { method: "POST", token: tokB, body: { optionId: optR.id } });
  assert.equal(v4.poll.votes.length, 1, "reopened poll accepts votes");

  sA.close();
  sB.close();
});

test("media gallery: members list room attachments, outsiders are shut out, deletions drop out", async () => {
  const { token: tokA } = await signup(`t_mediaa_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_mediab_${stamp()}`);
  const { token: tokC } = await signup(`t_mediac_${stamp()}`);
  const { channel } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `media_${stamp()}`, memberIds: [userB.id] },
    token: tokA,
  });

  const sA = await connect(tokA);
  const sent = await emitAck(sA, "send_message", { channelId: channel.id, content: "here's the shot", clientId: "med1" });
  // stand in for a real upload — the route only reads DB rows
  await prisma.attachment.create({
    data: { messageId: sent.id, url: "/uploads/t_media_test.png", name: "test.png", mimeType: "image/png", size: 1234 },
  });

  const { items, hasMore } = await api(`/api/messages/${channel.id}/media`, { token: tokB });
  assert.equal(hasMore, false);
  const mine = items.find((i) => i.messageId === sent.id);
  assert.ok(mine, "member sees the room's attachment");
  assert.equal(mine.name, "test.png");
  assert.equal(mine.mimeType, "image/png");

  await assert.rejects(api(`/api/messages/${channel.id}/media`, { token: tokC }), /403/, "non-member shut out");

  // deleting the message drops it from the gallery
  await api(`/api/messages/${sent.id}`, { method: "DELETE", token: tokA });
  const after = await api(`/api/messages/${channel.id}/media`, { token: tokB });
  assert.ok(!after.items.some((i) => i.messageId === sent.id), "deleted message leaves the gallery");
  sA.close();
});

test("presence stays inside conversations and can be hidden immediately", async () => {
  const { token: owner, user: a } = await signup("t_pres_" + stamp());
  const { token: peer, user: b } = await signup("t_peer_" + stamp());
  const { token: outsider } = await signup("t_out_" + stamp());
  await api("/api/channels/group", { method: "POST", token: owner, body: { name: "Private group", memberIds: [b.id] } });
  const [knownSocket, unknownSocket] = await Promise.all([connect(peer), connect(outsider)]);
  const outsiderEvents = [];
  unknownSocket.on("presence:update", (event) => {
    if (event.userId === a.id) outsiderEvents.push(event);
  });
  const knownEvents = [];
  knownSocket.on("presence:update", (event) => {
    if (event.userId === a.id) knownEvents.push(event);
  });
  const ownerSocket = await connect(owner);
  await api("/api/auth/me", { method: "PATCH", token: owner, body: { isPrivate: true } });
  await delay(200);
  assert.deepEqual(outsiderEvents, []);
  const firstMasked = knownEvents.findIndex((event) => event.status === null);
  assert.notEqual(firstMasked, -1, "a connected peer receives the privacy change");
  assert.ok(knownEvents.slice(firstMasked).every((event) => event.status === null && event.lastSeen === null),
    "a delayed connection event must never reveal presence again after hiding it");
  const { channels } = await api("/api/channels", { token: peer });
  assert.equal(channels[0].members.find((member) => member.id === a.id).status, null);
  // Reconnect immediately before blocking, while the owner is visible again.
  await api("/api/auth/me", { method: "PATCH", token: owner, body: { isPrivate: false } });
  knownEvents.length = 0;
  const reconnect = await connect(owner);
  await api(`/api/users/${a.id}/block`, { method: "PUT", token: peer });
  await delay(200);
  const blockedAt = knownEvents.findIndex((event) => event.status === null);
  assert.notEqual(blockedAt, -1, "blocking clears the existing presence indicator");
  assert.ok(knownEvents.slice(blockedAt).every((event) => event.status === null && event.lastSeen === null),
    "a delayed reconnect must never reveal presence to a blocked peer");
  reconnect.close();
  await assert.rejects(api("/api/auth/me", { method: "PATCH", token: owner, body: { statusText: "Old story" } }), /400/);
  ownerSocket.close();
});

test("push: vapid key, subscribe stores the endpoint, unsubscribe removes it", async () => {
  const { token } = await signup(`t_push_${stamp()}`);
  const { publicKey } = await api("/api/push/vapid-public-key", { token });
  assert.ok(publicKey === null || typeof publicKey === "string", "vapid key route answers");

  const subscription = {
    endpoint: `https://fcm.googleapis.com/fcm/send/test-${stamp()}`,
    keys: { p256dh: "BFakeP256dhKeyForTestingOnly", auth: "FakeAuthKeyForTesting" },
  };
  await assert.rejects(api("/api/push/subscribe", {
    method: "POST", token, body: { subscription: { ...subscription, endpoint: "https://127.0.0.1/internal" } },
  }), /400/, "untrusted push destinations are rejected before persistence");
  await api("/api/push/subscribe", { method: "POST", token, body: { subscription } });
  const stored = await prisma.pushSubscription.findUnique({ where: { endpoint: subscription.endpoint } });
  assert.ok(stored, "subscription persisted");
  assert.equal(stored.p256dh, subscription.keys.p256dh);

  // same endpoint again → upsert, not a duplicate row
  await api("/api/push/subscribe", { method: "POST", token, body: { subscription } });
  const rows = await prisma.pushSubscription.findMany({ where: { endpoint: subscription.endpoint } });
  assert.equal(rows.length, 1, "re-subscribe overwrites in place");

  await api("/api/push/unsubscribe", { method: "POST", token, body: { subscription } });
  const gone = await prisma.pushSubscription.findUnique({ where: { endpoint: subscription.endpoint } });
  assert.equal(gone, null, "unsubscribe removes the endpoint");

  // unauthenticated callers get nothing
  await assert.rejects(api("/api/push/vapid-public-key"), /401/, "push routes require auth");
});

test("request validation: bad input 400s before the DB; values are transformed", async () => {
  // invalid signup is rejected with the structured validation shape
  const bad = await fetch(`${base}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "has spaces", email: "not-an-email", password: "short" }),
  });
  assert.equal(bad.status, 400);
  const badBody = await bad.json();
  assert.ok(badBody.error, "a readable error message is returned");
  assert.ok(Array.isArray(badBody.details) && badBody.details.length > 0, "field details ride along");

  const username = `t_vals_${stamp()}`;
  const { token, user } = await signup(username);
  // body middleware normalizes before the route sees it: email case/space
  const login = await api("/api/auth/login", {
    method: "POST",
    body: { email: `  ${username.toUpperCase()}@T.TEST  `, password: "existing-test-passphrase" },
  });
  assert.ok(login.token, "upper-case/padded email still logs in");

  // "false" must be false — the old `!!` coercion made any non-empty string true
  const patched = await api("/api/auth/me", { method: "PATCH", token, body: { isPrivate: "false" } });
  assert.equal(patched.user.isPrivate, false);

  // malformed cursor is a 400, not a Prisma 500
  await assert.rejects(api(`/api/messages/${user.id}?before=yesterday`, { token }), /400/);

  // unknown body keys are dropped (no isAdmin escalation through PATCH /me)
  const patched2 = await api("/api/auth/me", { method: "PATCH", token, body: { isPrivate: true, isAdmin: true } });
  assert.equal(patched2.user.isAdmin, false, "unknown fields never reach Prisma");
});

test("message requests: pending bucket + peek-read, reply and accept continue, decline goes dark", async () => {
  const { token: tokA } = await signup(`t_req_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_reqb_${stamp()}`);

  // A opens the DM — B doesn't follow A, so it's a request on B's side
  const { channel } = await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA });
  const sA = await connect(tokA);
  const sent = await emitAck(sA, "send_message", { channelId: channel.id, content: "hello stranger", clientId: `rq_${stamp()}` });
  assert.ok(sent.id);
  const rowA = (await api("/api/channels", { token: tokA })).channels.find((c) => c.id === channel.id);
  assert.equal(rowA.isRequest, false, "the sender's own thread is a normal chat");
  const rowB = (await api("/api/channels", { token: tokB })).channels.find((c) => c.id === channel.id);
  assert.equal(rowB.isRequest, true, "recipient's copy sits in message requests");

  // B can READ a pending request — and peeking counts as read (Instagram:
  // the sender sees "Seen" the moment you open it)
  const before = await api(`/api/messages/${channel.id}`, { token: tokB });
  assert.ok(before.messages.some((m) => m.content === "hello stranger"));
  await api(`/api/messages/${channel.id}/read`, { method: "POST", token: tokB });
  const afterRead = await api(`/api/messages/${channel.id}`, { token: tokA });
  const msg = afterRead.messages.find((m) => m.id === sent.id);
  assert.equal(msg.isRead, true, "peeking a request flips the sender to Seen");

  // replying to a request IS accepting it — thread moves into B's inbox
  const sB = await connect(tokB);
  await emitAck(sB, "send_message", { channelId: channel.id, content: "hi!", clientId: `rq2_${stamp()}` });
  const rowB2 = (await api("/api/channels", { token: tokB })).channels.find((c) => c.id === channel.id);
  assert.equal(rowB2.isRequest, false, "replying accepts the request");

  // decline: gone from D's sidebar, unreadable, unsendable — sender keeps
  // the thread and only ever sees delivered, never read
  const { token: tokC } = await signup(`t_reqc_${stamp()}`);
  const { token: tokD, user: userD } = await signup(`t_reqd_${stamp()}`);
  const { channel: dm2 } = await api("/api/channels/dm", { method: "POST", body: { userId: userD.id }, token: tokC });
  const sC = await connect(tokC);
  await emitAck(sC, "send_message", { channelId: dm2.id, content: "first", clientId: `rq3_${stamp()}` });
  await api(`/api/channels/${dm2.id}/decline`, { method: "POST", token: tokD });
  const listD = await api("/api/channels", { token: tokD });
  assert.equal(listD.channels.some((c) => c.id === dm2.id), false, "declined request leaves the sidebar");
  await assert.rejects(api(`/api/messages/${dm2.id}`, { token: tokD }), /403/, "declined threads close for reads");
  const listC = await api("/api/channels", { token: tokC });
  assert.equal(listC.channels.some((c) => c.id === dm2.id), true, "the sender keeps the thread");
  const sent2 = await emitAck(sC, "send_message", { channelId: dm2.id, content: "still there?", clientId: `rq4_${stamp()}` });
  assert.ok(sent2.id, "the sender keeps sending into a declined request");
  const cView = await api(`/api/messages/${dm2.id}`, { token: tokC });
  assert.equal(cView.messages.find((m) => m.id === sent2.id).isRead, false, "a declined thread never shows Seen");

  // explicit accept endpoint takes the request into the inbox
  const { token: tokE } = await signup(`t_reqe_${stamp()}`);
  const { token: tokF, user: userF } = await signup(`t_reqf_${stamp()}`);
  const { channel: dm3 } = await api("/api/channels/dm", { method: "POST", body: { userId: userF.id }, token: tokE });
  assert.equal((await api("/api/channels", { token: tokF })).channels.find((c) => c.id === dm3.id).isRequest, true);
  const acc = await api(`/api/channels/${dm3.id}/accept`, { method: "POST", token: tokF });
  assert.equal(acc.channel.isRequest, false, "accept moves it into the inbox");

});

test("discovery: new accounts get no room or people directory, including legacy public rooms", async () => {
  const { token, user: finder } = await signup("t_finder_" + stamp());
  const { token: owner, user: target } = await signup("t_target_" + stamp());
  const legacyPublic = await prisma.channel.create({ data: {
    name: "Legacy public test", isGroup: true, isPublic: true, members: { create: { userId: target.id } },
  } });
  try {
    const { token: newcomer } = await signup("t_new_" + stamp());
    assert.deepEqual((await api("/api/channels", { token: newcomer })).channels, []);
    assert.deepEqual((await api("/api/auth/users", { token: newcomer })).users, []);
    assert.deepEqual((await api("/api/users/search", { token: newcomer })).users, []);
    assert.deepEqual((await api("/api/users/suggested", { token: newcomer })).users, []);
    await api("/api/auth/me", { method: "PATCH", token: owner, body: { isPrivate: true } });
    const { users } = await api("/api/users/search?q=@" + target.username, { token: newcomer });
    assert.deepEqual(users.map((user) => user.id), [target.id]);
    assert.equal("status" in users[0], false);
    assert.equal("email" in users[0], false);
    const link = await api("/api/users/@" + target.username + "/profile", { token: newcomer });
    assert.equal(link.user.id, target.id);
    const byId = await api("/api/users/" + target.id + "/profile", { token: newcomer });
    assert.equal(byId.user.id, target.id);
    await assert.rejects(api("/api/users/" + target.id + "/follow", { method: "PUT", token }), /404/);
    await api("/api/users/" + finder.id + "/block", { method: "PUT", token: owner });
    assert.deepEqual((await api("/api/users/search?q=" + target.username, { token })).users, []);
    await assert.rejects(api("/api/users/@" + target.username + "/profile", { token }), /404/);
  } finally {
    await prisma.channel.delete({ where: { id: legacyPublic.id } });
  }
});

test("reading spots are private and only point to live messages in that conversation", async () => {
  const { token: owner } = await signup("t_checkpoint_" + stamp());
  const { token: peer, user: member } = await signup("t_reader_" + stamp());
  const { token: outsider } = await signup("t_outread_" + stamp());
  const { channel } = await api("/api/channels/group", {
    method: "POST", token: owner, body: { name: "Project notes", memberIds: [member.id] },
  });
  const { channel: another } = await api("/api/channels/group", {
    method: "POST", token: owner, body: { name: "Other notes", memberIds: [member.id] },
  });
  const socket = await connect(owner);
  const first = await emitAck(socket, "send_message", { channelId: channel.id, content: "First section", clientId: randomUUID() });
  const later = await emitAck(socket, "send_message", { channelId: channel.id, content: "Second section", clientId: randomUUID() });
  const pointPath = "/api/channels/" + channel.id + "/reading-point";
  const saved = await api(pointPath, { method: "PUT", token: owner, body: { messageId: first.id } });
  assert.deepEqual(saved.readingPoint, { messageId: first.id, sequence: first.sequence });
  const getChat = async (token) => (await api("/api/channels", { token })).channels.find((item) => item.id === channel.id);
  assert.deepEqual((await getChat(owner)).readingPoint, saved.readingPoint);
  assert.equal((await getChat(peer)).readingPoint, null);
  assert.equal((await getChat(owner)).latestSequence - saved.readingPoint.sequence, 1);
  await assert.rejects(api(pointPath, { method: "PUT", token: outsider, body: { messageId: first.id } }), /404/);
  await assert.rejects(api("/api/channels/" + another.id + "/reading-point", {
    method: "PUT", token: owner, body: { messageId: first.id },
  }), /404/);
  await api("/api/messages/" + first.id, { method: "DELETE", token: owner });
  assert.equal((await getChat(owner)).readingPoint, null);
  await assert.rejects(api(pointPath, { method: "PUT", token: owner, body: { messageId: first.id } }), /404/);
  await api(pointPath, { method: "PUT", token: owner, body: { messageId: later.id } });
  assert.equal((await api(pointPath, { method: "PUT", token: owner, body: { messageId: null } })).readingPoint, null);
  assert.equal((await getChat(owner)).readingPoint, null);
});

test("follow-ups are owner-only, safe to retry, and stop being accessible after leaving a group", async () => {
  const { token: owner, user: a } = await signup("t_noter_" + stamp());
  const { token: peer, user: b } = await signup("t_notep_" + stamp());
  const { token: outsider } = await signup("t_notex_" + stamp());
  const { channel } = await api("/api/channels/group", { method: "POST", token: owner, body: { name: "Project", memberIds: [b.id] } });
  const { channel: other } = await api("/api/channels/group", { method: "POST", token: owner, body: { name: "Other", memberIds: [b.id] } });
  const socket = await connect(owner);
  const message = await emitAck(socket, "send_message", { channelId: channel.id, content: "Approve the estimate", clientId: randomUUID() });
  assert.ok(message.id);
  const draft = { id: randomUUID(), channelId: channel.id, messageId: message.id, body: "Ask for approval Friday", dueOn: "2028-02-29" };
  await assert.rejects(api("/api/follow-ups", { method: "POST", token: outsider, body: draft }), /404/);
  await assert.rejects(api("/api/follow-ups", { method: "POST", token: owner, body: { ...draft, channelId: other.id } }), /404/);
  const [first, replay] = await Promise.all([1, 2].map(() => api("/api/follow-ups", { method: "POST", token: owner, body: draft })));
  assert.equal(first.note.id, replay.note.id);
  assert.equal(first.note.dueOn, "2028-02-29");
  assert.equal(first.note.messageId, message.id);
  assert.equal(first.note.sourcePreview, "Approve the estimate");
  assert.deepEqual((await api("/api/follow-ups?channelId=" + channel.id, { token: peer })).notes, []);
  const noteURL = "/api/follow-ups/" + first.note.id;
  await assert.rejects(api(noteURL, { method: "DELETE", token: peer }), /404/);
  await assert.rejects(api(noteURL, { method: "PATCH", token: peer, body: { done: true } }), /404/);
  await assert.rejects(api(noteURL, { method: "PATCH", token: owner, body: { dueOn: "2027-02-29" } }), /400/);
  const moved = await api(noteURL, { method: "PATCH", token: owner, body: { dueOn: "2028-03-01" } });
  assert.equal(moved.note.dueOn, "2028-03-01");
  const unplanned = await api(noteURL, { method: "PATCH", token: owner, body: { dueOn: null } });
  assert.equal(unplanned.note.dueOn, null);
  const complete = await api(noteURL, { method: "PATCH", token: owner, body: { done: true, body: "Approved on Friday" } });
  assert.ok(complete.note.completedAt);
  assert.equal(complete.note.body, "Approved on Friday");
  await api("/api/messages/" + message.id, { method: "DELETE", token: owner });
  const { notes } = await api("/api/follow-ups", { token: owner });
  assert.equal(notes.length, 1);
  assert.equal(notes[0].messageId, null);
  assert.equal(notes[0].sourcePreview, null);
  const reopened = await api(noteURL, { method: "PATCH", token: owner, body: { done: false } });
  assert.equal(reopened.note.completedAt, null);
  const ownSecond = await api("/api/follow-ups", { method: "POST", token: peer, body: { id: randomUUID(), channelId: channel.id, body: "Check figures" } });
  await api("/api/channels/" + channel.id + "/members/" + b.id, { method: "DELETE", token: owner });
  assert.deepEqual((await api("/api/follow-ups", { token: peer })).notes, []);
  await assert.rejects(api("/api/follow-ups/" + ownSecond.note.id, { method: "PATCH", token: peer, body: { done: true } }), /404/);
  await api(noteURL, { method: "DELETE", token: owner });
  assert.deepEqual((await api("/api/follow-ups", { token: owner })).notes, []);
  assert.ok(a.id);
});

async function startDeliveryServer() {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../src/index.js", import.meta.url))], {
    env: { ...process.env, PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = once(child, "exit");
  let output = "";
  child.stderr.on("data", (data) => { output += data; });
  async function stop() {
    child.kill();
    await exited;
  }
  try {
    const address = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Test server startup timed out")), 10_000);
      child.stdout.on("data", (data) => {
        output += data;
        const ready = output.match(/API \+ Socket\.io listening on http:\/\/localhost:(\d+)/);
        if (ready) {
          clearTimeout(timer);
          resolve(`http://127.0.0.1:${ready[1]}`);
        }
      });
      exited.then(([code]) => {
        clearTimeout(timer);
        reject(new Error(`Test server exited with code ${code}`));
      }, (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    return { address, stop };
  } catch (error) {
    await stop().catch(() => {});
    throw new Error(`${error.message}\n${output}`, { cause: error });
  }
}

test("reminders retry failures, reclaim expired work, and reject stale completions", async () => {
  const { token, user } = await signup("reminder_" + stamp());
  const peer = await signup("reminder_peer_" + stamp());
  const { channel } = await api("/api/channels/group", {
    method: "POST", token, body: { name: "Reminder recovery", memberIds: [peer.user.id] },
  });
  const now = new Date();
  const remindAt = new Date(now.getTime() - 1000).toISOString();
  const { note } = await api("/api/follow-ups", {
    method: "POST", token, body: { id: randomUUID(), channelId: channel.id, body: "Test reminder", remindAt },
  });
  const read = () => prisma.followUp.findUniqueOrThrow({ where: { id: note.id } });
  let attempts = 0;
  const failing = async (ownerId, id) => {
    if (id !== note.id) return;
    assert.equal(ownerId, user.id);
    attempts += 1;
    throw new Error("Provider unavailable");
  };
  await Promise.all([
    deliverDueReminders({ now, deliver: failing }),
    deliverDueReminders({ now, deliver: failing }),
  ]);
  const failed = await read();
  assert.equal(attempts, 1);
  assert.equal(failed.remindedAt, null);
  assert.ok(failed.reminderRetryAt > now);
  await deliverDueReminders({ now, deliver: failing });
  assert.equal(attempts, 1);

  // Simulate a process that claimed the job and exited before recording its result.
  await prisma.followUp.update({
    where: { id: note.id }, data: { reminderClaimId: randomUUID(), reminderAttempts: 2 },
  });
  const rescheduled = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  await deliverDueReminders({
    now: failed.reminderRetryAt,
    deliver: async (_ownerId, id) => {
      if (id !== note.id) return;
      attempts += 1;
      await api("/api/follow-ups/" + id, { method: "PATCH", token, body: { remindAt: rescheduled } });
    },
  });
  const replaced = await read();
  assert.equal(attempts, 2);
  assert.equal(replaced.remindAt.toISOString(), rescheduled);
  assert.equal(replaced.remindedAt, null);
  assert.equal(replaced.reminderAttempts, 0);
  await deliverDueReminders({ now: new Date(rescheduled), deliver: async (_ownerId, id) => {
    if (id === note.id) attempts += 1;
  } });
  assert.equal(attempts, 3);
  assert.ok((await read()).remindedAt);
});

test("delivery: a send without an ack survives restart, and concurrent retries return one message", async () => {
  const { token, user } = await signup(`retry${stamp()}`);
  const { user: peer } = await signup(`peer${stamp()}`);
  const { channel } = await api("/api/channels/group", {
    token,
    method: "POST",
    body: { name: "Delivery checks", memberIds: [peer.id] },
  });
  const draft = { channelId: channel.id, clientId: "original-draft", content: "Persist once" };
  let original;
  const first = await startDeliveryServer();
  try {
    const sender = await connect(token, first.address);
    sender.emit("send_message", draft); // Disconnect without requesting an acknowledgement.
    const lookup = { senderId_clientId: { senderId: user.id, clientId: draft.clientId } };
    for (let attempt = 0; attempt < 100 && !original; attempt++) {
      original = await prisma.message.findUnique({ where: lookup });
      if (!original) await delay(25);
    }
    assert.ok(original, "the first process committed the message");
    sender.close();
  } finally {
    await first.stop();
  }

  const second = await startDeliveryServer();
  try {
    const sender = await connect(token, second.address);
    const otherDevice = await connect(token, second.address);
    const retried = await Promise.all([
      emitAck(sender, "send_message", draft),
      emitAck(otherDevice, "send_message", draft),
    ]);
    for (const message of retried) {
      assert.equal(message.id, original.id);
      assert.equal(message.sequence, 1);
    }

    const newDraft = { ...draft, clientId: "concurrent-draft" };
    const initialRace = await Promise.all([
      emitAck(sender, "send_message", newDraft),
      emitAck(otherDevice, "send_message", newDraft),
    ]);
    assert.ok(initialRace[0].id);
    assert.equal(initialRace[0].id, initialRace[1].id);
    assert.equal(initialRace[0].sequence, 2);
    assert.equal(await prisma.message.count({ where: { channelId: channel.id } }), 2);
    sender.close();
    otherDevice.close();
  } finally {
    await second.stop();
  }
});

test("delivery: a member can page missed messages in commit order up to a fixed snapshot", async () => {
  const { token } = await signup(`catchup${stamp()}`);
  const { token: readerToken, user: reader } = await signup(`reader${stamp()}`);
  const { token: outsider } = await signup(`other${stamp()}`);
  const { channel } = await api("/api/channels/group", {
    token,
    method: "POST",
    body: { name: "Catch-up checks", memberIds: [reader.id] },
  });
  const sender = await connect(token);
  for (let sequence = 1; sequence <= 6; sequence++) {
    const sent = await emitAck(sender, "send_message", { channelId: channel.id, content: `Message ${sequence}`, clientId: randomUUID() });
    assert.equal(sent.sequence, sequence);
  }
  const route = `/api/messages/${channel.id}`;
  const snapshot = await api(`${route}?limit=2`, { token: readerToken });
  assert.equal(snapshot.latestSequence, 6);
  await emitAck(sender, "send_message", { channelId: channel.id, content: "Beyond snapshot", clientId: randomUUID() });
  const first = await api(`${route}?limit=2&afterSequence=2&throughSequence=6`, { token: readerToken });
  const second = await api(`${route}?limit=2&afterSequence=4&throughSequence=6`, { token: readerToken });
  assert.deepEqual(first.messages.map((message) => message.sequence), [3, 4]);
  assert.equal(first.hasMoreAfter, true);
  assert.deepEqual(second.messages.map((message) => message.sequence), [5, 6]);
  assert.equal(second.hasMoreAfter, false);
  await assert.rejects(api(`${route}?afterSequence=2`, { token: outsider }), /403/);
  await assert.rejects(api(`${route}?afterSequence=-1`, { token: readerToken }), /400/);
});

test("people search matches a single whole handle and treats underscores literally", async () => {
  const suffix = stamp();
  const { token } = await signup(`finder_${suffix}`);
  const { user: exact } = await signup(`case_${suffix}`);
  const { user: longer } = await signup(`case_${suffix}kid`);
  const { user: wildcard } = await signup(`casex${suffix}`);
  await api("/api/channels/group", {
    method: "POST",
    body: { name: "Shared group", memberIds: [longer.id] },
    token,
  });
  const { users } = await api(`/api/users/search?q=@${exact.username.toUpperCase()}`, { token });
  assert.equal(users[0].id, exact.id);
  assert.deepEqual(users.map((user) => user.id), [exact.id]);
  assert.deepEqual((await api("/api/users/search?q=case_", { token })).users, []);
  assert.ok(!users.some((user) => user.id === wildcard.id));
  assert.ok(users.every((user) => !("email" in user)));
});

test("group invitations respect blocks and notify members from REST", async () => {
  const { token: owner } = await signup(`invite_${stamp()}`);
  const { token: blockedToken, user: blocked } = await signup(`blocked_${stamp()}`);
  const { token: friendToken, user: friend } = await signup(`invitee_${stamp()}`);
  const ownerId = (await api("/api/auth/me", { token: owner })).user.id;
  await api(`/api/users/${ownerId}/block`, { method: "PUT", token: blockedToken });
  await assert.rejects(
    api("/api/channels/group", { method: "POST", body: { name: "Invalid group", memberIds: [blocked.id] }, token: owner }),
    /403/,
  );
  const socket = await connect(friendToken);
  const [[event], { channel }] = await Promise.all([
    once(socket, "channel:new", { signal: globalThis.AbortSignal.timeout(5000) }),
    api("/api/channels/group", {
      method: "POST",
      body: { name: "Server notification", memberIds: [friend.id] },
      token: owner,
    }),
  ]);
  assert.equal(event.channelId, channel.id);
  await assert.rejects(
    api(`/api/channels/${channel.id}/members`, { method: "POST", body: { memberIds: [blocked.id] }, token: owner }),
    /403/,
  );
  assert.ok(!(await api("/api/channels", { token: blockedToken })).channels.some((row) => row.id === channel.id));
});

test("decision assignments and the catch-up digest respect membership and ownership", async () => {
  const organizer = await signup("t_digest_o_" + stamp());
  const assignee = await signup("t_digest_a_" + stamp());
  const peer = await signup("t_digest_p_" + stamp());
  const outsider = await signup("t_digest_x_" + stamp());
  const { channel } = await api("/api/channels/group", {
    method: "POST", token: organizer.token, body: { name: "Digest work", memberIds: [assignee.user.id, peer.user.id] },
  });
  const socket = await connect(organizer.token);
  const decisionEvents = [];
  socket.on("message:decision", (event) => decisionEvents.push(event));
  const first = await emitAck(socket, "send_message", { channelId: channel.id, content: "Draft approved", clientId: randomUUID() });
  const next = await emitAck(socket, "send_message", { channelId: channel.id, content: "Publish tomorrow", clientId: randomUUID() });
  assert.ok(first.id && next.id);
  const markedPath = "/api/messages/" + first.id + "/decision";
  const taskPath = markedPath + "-task";
  await assert.rejects(api(markedPath, { method: "PUT", token: peer.token, body: { marked: true } }), /403/);
  await assert.rejects(api(markedPath, { method: "PUT", token: outsider.token, body: { marked: true } }), /404/);
  const contact = await api("/api/channels/dm", { method: "POST", token: assignee.token, body: { userId: organizer.user.id, groupId: channel.id } });
  assert.equal(contact.channel.isGroup, false);
  assert.equal(contact.channel.members.length, 2);
  assert.ok(!contact.channel.members.some((member) => member.id === peer.user.id));
  await assert.rejects(api("/api/channels/dm", { method: "POST", token: outsider.token, body: { userId: organizer.user.id, groupId: channel.id } }), /403/);
  await assert.rejects(api("/api/channels/dm", { method: "POST", token: assignee.token, body: { userId: peer.user.id, groupId: channel.id } }), /403/);
  await assert.rejects(api("/api/messages/" + contact.channel.id, { token: peer.token }), /403/);
  const adminsPath = "/api/channels/" + channel.id + "/admins";
  await api(adminsPath, { method: "POST", token: organizer.token, body: { userId: peer.user.id } });
  await api(markedPath, { method: "PUT", token: peer.token, body: { marked: true } });
  await api(adminsPath + "/" + peer.user.id, { method: "DELETE", token: organizer.token });
  await assert.rejects(api(markedPath, { method: "PUT", token: peer.token, body: { marked: false } }), /403/);
  await assert.rejects(api(taskPath, { method: "PUT", token: peer.token, body: { ownerId: peer.user.id } }), /403/);
  await api(markedPath, { method: "PUT", token: organizer.token, body: { marked: true } });
  const day = new Date().toISOString().slice(0, 10);
  for (const [token, ownerId, status] of [
    [peer.token, peer.user.id, 403],
    [organizer.token, outsider.user.id, 400],
    [outsider.token, outsider.user.id, 404],
  ]) {
    await assert.rejects(api(taskPath, { method: "PUT", token, body: { ownerId } }), new RegExp(String(status)));
  }
  const { decision } = await api(taskPath, { method: "PUT", token: organizer.token, body: { ownerId: assignee.user.id, dueOn: day } });
  assert.equal(decision.decisionOwner.id, assignee.user.id);
  assert.equal(decision.decisionDueOn.slice(0, 10), day);
  await assert.rejects(api(taskPath, { method: "PUT", token: assignee.token, body: { dueOn: "2099-01-01" } }), /403/);
  await assert.rejects(api(taskPath, { method: "PUT", token: peer.token, body: { done: true } }), /403/);
  await assert.rejects(api(taskPath, { method: "PUT", token: organizer.token, body: { done: true } }), /403/);

  await api("/api/channels/" + channel.id + "/reading-point", {
    method: "PUT", token: assignee.token, body: { messageId: first.id },
  });
  const { note } = await api("/api/follow-ups", {
    method: "POST", token: assignee.token, body: { id: randomUUID(), channelId: channel.id, body: "Private follow-up", dueOn: day },
  });
  const myDigest = await api("/api/digest?day=" + day, { token: assignee.token });
  assert.equal(myDigest.reading.find((item) => item.channelId === channel.id)?.messageId, first.id);
  assert.equal(myDigest.reading.find((item) => item.channelId === channel.id)?.count, 1);
  assert.ok(myDigest.followUps.some((item) => item.id === note.id));
  assert.ok(myDigest.assigned.some((item) => item.id === first.id));
  const otherDigest = await api("/api/digest?day=" + day, { token: peer.token });
  assert.equal(otherDigest.followUps.some((item) => item.id === note.id), false);
  assert.equal(otherDigest.assigned.some((item) => item.id === first.id), false);
  assert.ok(otherDigest.decisions.some((item) => item.id === first.id));
  const outsideDigest = await api("/api/digest?day=" + day, { token: outsider.token });
  assert.deepEqual([outsideDigest.reading, outsideDigest.followUps, outsideDigest.assigned, outsideDigest.decisions], [[], [], [], []]);

  const { note: undated } = await api("/api/follow-ups", {
    method: "POST", token: assignee.token, body: { id: randomUUID(), channelId: channel.id, body: "No date yet" },
  });
  const overviewPath = "/api/digest/overview?day=" + day;
  const overview = await api(overviewPath, { token: assignee.token });
  assert.equal(overview.unread.count, 1);
  assert.equal(overview.unread.items[0].count, 2, "unread count is independent of the reading spot");
  assert.equal(overview.unread.messageCount, 2);
  assert.equal(overview.unread.items[0].preview, "Draft approved");
  assert.equal(overview.reading[0].messageId, first.id);
  assert.equal(overview.reading[0].count, 1);
  assert.equal(overview.pending.count, 2);
  assert.ok(overview.pending.items.some((item) => item.id === undated.id));
  assert.equal(overview.deadlines.count, 1);
  assert.equal(overview.deadlines.items[0].id, first.id);
  const peerOverview = await api(overviewPath, { token: peer.token });
  assert.equal(peerOverview.pending.count, 0);
  assert.equal(peerOverview.deadlines.count, 0);
  assert.ok(peerOverview.recentDecisions.some((item) => item.id === first.id));
  const outsiderOverview = await api(overviewPath, { token: outsider.token });
  assert.deepEqual([outsiderOverview.unread.count, outsiderOverview.pending.count, outsiderOverview.deadlines.count], [0, 0, 0]);
  assert.deepEqual([outsiderOverview.reading, outsiderOverview.recentDecisions], [[], []]);

  // The preview is bounded while counts include every matching conversation and follow-up.
  for (let i = 0; i < 5; i++) {
    const { channel: extra } = await api("/api/channels/group", {
      method: "POST", token: organizer.token, body: { name: `Extra overview ${i}`, memberIds: [assignee.user.id] },
    });
    await emitAck(socket, "send_message", { channelId: extra.id, content: "Unread item", clientId: randomUUID() });
    await api("/api/follow-ups", {
      method: "POST", token: assignee.token, body: { id: randomUUID(), channelId: extra.id, body: `Extra follow-up ${i}` },
    });
  }
  const limited = await api(overviewPath, { token: assignee.token });
  assert.equal(limited.unread.count, 6);
  assert.equal(limited.unread.items.length, 5);
  assert.equal(limited.pending.count, 7);
  assert.equal(limited.pending.items.length, 5);

  await assert.rejects(api(taskPath, { method: "PUT", token: peer.token, body: { done: true, outcome: "Not authorized" } }), /403/);
  await assert.rejects(api(taskPath, { method: "PUT", token: assignee.token, body: { outcome: "No completion" } }), /400/);
  await assert.rejects(api(taskPath, { method: "PUT", token: assignee.token, body: { done: true } }), /400/, "completing requires an outcome");
  assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: first.id } })).decisionCompletedAt, null);
  const outcome = "Publish the approved draft tomorrow.";
  const complete = await api(taskPath, { method: "PUT", token: assignee.token, body: { done: true, outcome } });
  assert.ok(complete.decision.decisionCompletedAt);
  assert.equal(complete.decision.decisionOutcome, outcome);
  const visible = await api("/api/messages/" + channel.id + "/decisions", { token: peer.token });
  assert.equal(visible.decisions.find((item) => item.id === first.id)?.decisionOutcome, outcome);
  await assert.rejects(api("/api/messages/" + channel.id + "/decisions", { token: outsider.token }), /404/);
  await assert.rejects(api(taskPath, { method: "PUT", token: assignee.token, body: { done: true, outcome: "Different outcome" } }), /409/);
  const replay = await api(taskPath, { method: "PUT", token: assignee.token, body: { done: true, outcome } });
  assert.equal(replay.decision.decisionCompletedAt, complete.decision.decisionCompletedAt);
  assert.equal((await api("/api/digest?day=" + day, { token: assignee.token })).assigned.length, 0);
  assert.equal((await api(overviewPath, { token: assignee.token })).deadlines.count, 0);
  await api(taskPath, { method: "PUT", token: organizer.token, body: { ownerId: peer.user.id } });
  const reassigned = await api("/api/messages/" + channel.id + "/decisions", { token: organizer.token });
  assert.equal(reassigned.decisions[0].decisionOwnerId, peer.user.id);
  assert.equal(reassigned.decisions[0].decisionCompletedAt, null);
  assert.equal(reassigned.decisions[0].decisionOutcome, null);
  decisionEvents.length = 0;
  await api("/api/channels/" + channel.id + "/members/" + peer.user.id, { method: "DELETE", token: organizer.token });
  const after = await api("/api/messages/" + channel.id + "/decisions", { token: organizer.token });
  assert.equal(after.decisions[0].decisionOwnerId, null);
  await delay(200);
  assert.ok(decisionEvents.some((event) => event.id === first.id && event.decisionOwnerId === null),
    "remaining members are told the removed member’s assignment was cleared");
  await assert.rejects(api(taskPath, { method: "PUT", token: peer.token, body: { done: true } }), /404/);
  await api(markedPath, { method: "PUT", token: organizer.token, body: { marked: false } });
  const stored = await prisma.message.findUniqueOrThrow({ where: { id: first.id } });
  assert.equal(stored.decisionDueOn, null);
  assert.equal(stored.decisionOwnerId, null);
  socket.close();
});

test("server moderators can review reports without joining a private group and resolve them once", async () => {
  const admin = await signup("t_review_admin_" + stamp());
  await prisma.user.update({ where: { id: admin.user.id }, data: { isAdmin: true } });
  const author = await signup("t_review_author_" + stamp());
  const firstReporter = await signup("t_review_a_" + stamp());
  const secondReporter = await signup("t_review_b_" + stamp());
  const { channel } = await api("/api/channels/group", {
    method: "POST", token: author.token,
    body: { name: "Reported group", memberIds: [firstReporter.user.id, secondReporter.user.id] },
  });
  const socket = await connect(author.token);
  const form = new globalThis.FormData();
  form.append("file", new globalThis.Blob(["Reported attachment fixture"], { type: "text/plain" }), "reported.txt");
  const upload = await fetch(base + "/api/uploads", { method: "POST", headers: { Authorization: "Bearer " + author.token }, body: form });
  assert.ok(upload.ok);
  const { attachment } = await upload.json();
  const message = await emitAck(socket, "send_message", {
    channelId: channel.id, content: "Reported content", clientId: randomUUID(), attachment,
  });
  const adminSocket = await connect(admin.token);
  const authorNotices = [];
  const adminNotices = [];
  socket.on("report:updated", (event) => authorNotices.push(event));
  adminSocket.on("report:updated", (event) => adminNotices.push(event));
  const reported = await Promise.all([firstReporter, secondReporter].map(({ token }) =>
    api("/api/messages/" + message.id + "/report", { method: "POST", token, body: { reason: "Spam or scam" } })));
  const [first, second] = reported.map(({ report }) => report);
  await delay(150);
  assert.ok(authorNotices.some((event) => event.channelId === channel.id && event.action === "created"),
    "group admins are notified of new reports");
  assert.ok(adminNotices.some((event) => event.channelId === channel.id && event.action === "created"),
    "server moderators are notified of new reports");
  const groupReports = await api("/api/channels/" + channel.id + "/reports", { token: author.token });
  assert.ok(groupReports.reports.some((report) =>
    report.id === first.id && report.reason === "Spam or scam" && report.message.attachment?.name === "reported.txt"),
  "group report list carries the reason and reported attachment details");
  await assert.rejects(api("/api/admin/reports", { token: author.token }), /403/);
  await assert.rejects(api("/api/messages/" + channel.id, { token: admin.token }), /403/);
  const list = await api("/api/admin/reports", { token: admin.token });
  assert.ok(list.reports.some((report) => report.id === first.id && report.reason === "Spam or scam"));
  const attachmentPath = base + "/api/admin/reports/" + first.id + "/attachment";
  const denied = await fetch(attachmentPath, { headers: { Authorization: "Bearer " + firstReporter.token } });
  assert.equal(denied.status, 403);
  const download = await fetch(attachmentPath, { headers: { Authorization: "Bearer " + admin.token } });
  assert.equal(download.status, 200);
  assert.equal(await download.text(), "Reported attachment fixture");
  assert.equal(download.headers.get("cache-control"), "private, no-store");
  const resolvePath = "/api/admin/reports/" + first.id + "/resolve";
  await assert.rejects(api(resolvePath, { method: "POST", token: author.token }), /403/);
  const resolved = await api(resolvePath, { method: "POST", token: admin.token });
  assert.equal(resolved.report.status, "RESOLVED");
  assert.equal(resolved.report.reviewedById, admin.user.id);
  await delay(150);
  assert.ok(authorNotices.some((event) => event.channelId === channel.id && event.action === "resolved"),
    "group admins are notified when a report is resolved");
  assert.ok(adminNotices.some((event) => event.channelId === channel.id && event.action === "resolved"),
    "moderators are notified when a report is resolved");
  const replay = await api(resolvePath, { method: "POST", token: admin.token });
  assert.equal(replay.report.reviewedAt, resolved.report.reviewedAt);
  assert.equal((await prisma.messageReport.findUniqueOrThrow({ where: { id: second.id } })).status, "RESOLVED");
  assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).isDeleted, true);
  assert.equal((await fetch(attachmentPath, { headers: { Authorization: "Bearer " + admin.token } })).status, 404);
  const kept = await emitAck(socket, "send_message", { channelId: channel.id, content: "Keep this", clientId: randomUUID() });
  const { report: dismissedReport } = await api("/api/messages/" + kept.id + "/report", {
    method: "POST", token: firstReporter.token, body: { reason: "False alarm" },
  });
  await api("/api/admin/reports/" + dismissedReport.id + "/dismiss", { method: "POST", token: admin.token });
  await assert.rejects(api("/api/admin/reports/" + dismissedReport.id + "/resolve", { method: "POST", token: admin.token }), /409/);
  assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: kept.id } })).isDeleted, false);

  // Deleting a reported message settles every open report on it and pings reviewers.
  const reporterSocket = await connect(firstReporter.token);
  const doomed = await emitAck(reporterSocket, "send_message", {
    channelId: channel.id, content: "Reported then deleted", clientId: randomUUID(),
  });
  const { report: openReport } = await api("/api/messages/" + doomed.id + "/report", {
    method: "POST", token: secondReporter.token, body: { reason: "Other" },
  });
  authorNotices.length = 0;
  await api("/api/messages/" + doomed.id, { method: "DELETE", token: author.token });
  const settled = await prisma.messageReport.findUniqueOrThrow({ where: { id: openReport.id } });
  assert.equal(settled.status, "RESOLVED");
  assert.equal(settled.reviewedById, author.user.id);
  await delay(150);
  assert.ok(authorNotices.some((event) => event.channelId === channel.id && event.messageId === doomed.id),
    "deleting a reported message notifies reviewers to refresh");
  reporterSocket.close();
  adminSocket.close();
  socket.close();
});
