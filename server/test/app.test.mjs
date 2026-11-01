// Regression tests for the behaviors that previously broke silently.
// Run with `npm test` in server/ — boots the real Express app + Socket.io
// on an ephemeral port against the dev database; every test user, channel,
// and message is created with unique names and removed in after().
import "dotenv/config";
// Match production: async route errors (rejected promises) must reach the
// error handler instead of becoming unhandled rejections.
import "express-async-errors";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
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
import authRoutes from "../src/routes/auth.js";
import channelRoutes from "../src/routes/channels.js";
import messageRoutes from "../src/routes/messages.js";
import userBlockRoutes from "../src/routes/blocks.js";
import socialRoutes from "../src/routes/social.js";
import adminRoutes from "../src/routes/admin.js";
import uploadRoutes from "../src/routes/uploads.js";
import pushRoutes from "../src/routes/push.js";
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
  app.use("/api/users", userBlockRoutes);
  app.use("/api/users", socialRoutes);
  app.use("/api/admin", adminRoutes);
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
    removeUploadFile(`/uploads/${name}`);
    await assert.rejects(fsp.access(abs), "the stored file should be gone");
  } finally {
    await fsp.unlink(abs).catch(() => {});
  }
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
  removeUploadFile(attachment.url);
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
        members: { create: [{ userId: userA.id, role: "ADMIN" }, { userId: userB.id }] },
      },
    });
    await prisma.message.create({
      data: {
        channelId: group.id,
        senderId: userA.id,
        content: "file",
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
    removeUploadFile(`/uploads/${filename}`);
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
  await api("/api/channels/dm", { method: "POST", body: { userId: userB.id }, token: tokA });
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
  // unblock restores DMs
  await api(`/api/users/${userB.id}/block`, { method: "DELETE", token: tokA });
  await api("/api/channels/dm", { method: "POST", body: { userId: userA.id }, token: tokB });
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

test("archive is personal; deleting a DM destroys it for both sides", async () => {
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
  // non-members can't nuke it; groups refuse deletion outright
  await assert.rejects(api(`/api/channels/${channel.id}`, { method: "DELETE", token: tokC }), /403/);
  const { channel: grp } = await api("/api/channels/group", {
    method: "POST",
    body: { name: `g_${stamp()}`, memberIds: [] },
    token: tokA,
  });
  await assert.rejects(api(`/api/channels/${grp.id}`, { method: "DELETE", token: tokA }), /400/);
  // A deletes the DM → it's gone for B too, messages and all
  await api(`/api/channels/${channel.id}`, { method: "DELETE", token: tokA });
  const afterA = await api("/api/channels", { token: tokA });
  const afterB = await api("/api/channels", { token: tokB });
  assert.equal(afterA.channels.some((c) => c.id === channel.id), false, "gone from my sidebar");
  assert.equal(afterB.channels.some((c) => c.id === channel.id), false, "gone from the peer's sidebar");
  await assert.rejects(api(`/api/messages/${channel.id}`, { token: tokB }), /403/, "history is inaccessible");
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
  const { token: tokB, user: userB } = await signup(`t_jrb_${stamp()}`);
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
  const loginBody = { email: `${uname}@t.test`, password: "secret123" };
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
  const loginBody = { email: `${uname}@t.test`, password: "secret123" };
  const { token: tok2 } = await api("/api/auth/login", { method: "POST", body: loginBody });

  await assert.rejects(
    api("/api/auth/password", {
      method: "POST",
      token: tok1,
      body: { currentPassword: "wrongpass", newPassword: "newsecret123" },
    }),
    /403/,
    "wrong current password is rejected"
  );
  await api("/api/auth/password", {
    method: "POST",
    token: tok1,
    body: { currentPassword: "secret123", newPassword: "newsecret123" },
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
    body: { email: loginBody.email, password: "newsecret123" },
  });
  assert.ok(fresh.token, "new password works");
});

test("cookie auth: httpOnly session, Origin CSRF gate, logout clears", async () => {
  const uname = `t_cookie_${stamp()}`;
  const res = await fetch(`${base}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: uname, email: `${uname}@t.test`, password: "secret123" }),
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
  const loginBody = { email: `${uname}@t.test`, password: "secret123" };
  const { token: tok } = await signup(uname);

  await assert.rejects(
    api("/api/auth/2fa/setup", { method: "POST", token: tok }),
    /400/,
    "setup requires the current password"
  );
  const { secret, otpauth } = await api("/api/auth/2fa/setup", {
    method: "POST",
    token: tok,
    body: { password: "secret123" },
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
      body: { code: wrong, password: "secret123" },
    }),
    /400/,
    "enable refuses a wrong code"
  );

  const enabled = await api("/api/auth/2fa/enable", {
    method: "POST",
    token: tok,
    body: { code: real, password: "secret123" },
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
  const { token: tokA, user: userA } = await signup(`t_polla_${stamp()}`);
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
  const { token: tokA, user: userA } = await signup(`t_mediaa_${stamp()}`);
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

test("custom status: set via /me, fanned out live, past deadline clears", async () => {
  const { token: tokA, user: userA } = await signup(`t_stata_${stamp()}`);
  const { token: tokB } = await signup(`t_statb_${stamp()}`);

  const sB = await connect(tokB);
  const seen = [];
  sB.on("presence:update", (e) => e.userId === userA.id && seen.push(e));

  const set = await api("/api/auth/me", {
    method: "PATCH",
    token: tokA,
    body: { statusEmoji: "☕", statusText: "Coffee run", statusClearAt: null },
  });
  assert.equal(set.user.statusText, "Coffee run");
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(seen.length, 1, "status change fans out to other clients");
  assert.equal(seen[0].statusEmoji, "☕", "fan-out carries the emoji");

  const me = await api("/api/auth/me", { token: tokA });
  assert.equal(me.user.statusEmoji, "☕", "status sticks across requests");

  // a deadline already in the past clears the status outright
  const cleared = await api("/api/auth/me", {
    method: "PATCH",
    token: tokA,
    body: { statusEmoji: "☕", statusText: "Coffee run", statusClearAt: new Date(Date.now() - 1000).toISOString() },
  });
  assert.equal(cleared.user.statusText, null, "past deadline clears instead of saving");
  assert.equal(cleared.user.statusEmoji, null);
  sB.close();
});

test("push: vapid key, subscribe stores the endpoint, unsubscribe removes it", async () => {
  const { token } = await signup(`t_push_${stamp()}`);
  const { publicKey } = await api("/api/push/vapid-public-key", { token });
  assert.ok(publicKey === null || typeof publicKey === "string", "vapid key route answers");

  const subscription = {
    endpoint: `https://push.test.invalid/${stamp()}`,
    keys: { p256dh: "BFakeP256dhKeyForTestingOnly", auth: "FakeAuthKeyForTesting" },
  };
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
    body: { email: `  ${username.toUpperCase()}@T.TEST  `, password: "secret123" },
  });
  assert.ok(login.token, "upper-case/padded email still logs in");

  // "false" must be false — the old `!!` coercion made any non-empty string true
  const patched = await api("/api/auth/me", { method: "PATCH", token, body: { isPrivate: "false" } });
  assert.equal(patched.user.isPrivate, false);

  // malformed cursor is a 400, not a Prisma 500
  await assert.rejects(api(`/api/messages/${user.id}?before=yesterday`, { token }), /400/);

  // unknown body keys are dropped (no isAdmin escalation through PATCH /me)
  const patched2 = await api("/api/auth/me", { method: "PATCH", token, body: { statusText: "hi", isAdmin: true } });
  assert.equal(patched2.user.isAdmin, false, "unknown fields never reach Prisma");
});

test("follow graph: public follows land instantly, private accounts pend, accept/decline close the loop", async () => {
  const { token: tokA, user: userA } = await signup(`t_fol_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_folb_${stamp()}`);
  const { token: tokC, user: userC } = await signup(`t_folc_${stamp()}`);

  // public account: follow is instant and one-directional
  const f1 = await api(`/api/users/${userB.id}/follow`, { method: "PUT", token: tokA });
  assert.equal(f1.relation.iFollow, "accepted");
  assert.equal(f1.relation.theyFollow, "none");
  // profile resolves by @handle (the shareable /u/:username link shape)
  const prof = await api(`/api/users/${userB.username}/profile`, { token: tokA });
  assert.equal(prof.user.username, userB.username);
  assert.equal(prof.counts.followers, 1);
  assert.equal(prof.relation.iFollow, "accepted");
  assert.equal("email" in prof.user, false, "profiles never expose email");
  // idempotent re-follow doesn't double-count
  await api(`/api/users/${userB.id}/follow`, { method: "PUT", token: tokA });
  assert.equal((await api(`/api/users/${userB.id}/profile`, { token: tokA })).counts.followers, 1);
  // unfollow drops the edge
  const f2 = await api(`/api/users/${userB.id}/follow`, { method: "DELETE", token: tokA });
  assert.equal(f2.relation.iFollow, "none");

  // private account: follow pends until they accept
  const patched = await api("/api/auth/me", { method: "PATCH", token: tokC, body: { isPrivate: true } });
  assert.equal(patched.user.isPrivate, true, "privacy toggle lands on /me");
  const p1 = await api(`/api/users/${userC.id}/follow`, { method: "PUT", token: tokA });
  assert.equal(p1.relation.iFollow, "pending");
  const reqs = await api("/api/users/follow-requests", { token: tokC });
  assert.ok(reqs.users.some((u) => u.id === userA.id), "recipient sees the pending follow");
  const reqsA = await api("/api/users/follow-requests", { token: tokA });
  assert.equal(reqsA.users.some((u) => u.id === userC.id), false, "outgoing requests never show as incoming");

  // accept → accepted from both views
  const acc = await api(`/api/users/${userA.id}/follow/accept`, { method: "POST", token: tokC });
  assert.equal(acc.relation.theyFollow, "accepted");
  assert.equal((await api(`/api/users/${userC.id}/profile`, { token: tokA })).relation.iFollow, "accepted");

  // decline removes the requester's edge entirely
  const { token: tokD, user: userD } = await signup(`t_fold_${stamp()}`);
  await api(`/api/users/${userC.id}/follow`, { method: "PUT", token: tokD });
  const dec = await api(`/api/users/${userD.id}/follow/decline`, { method: "POST", token: tokC });
  assert.equal(dec.relation.theyFollow, "none");
  const reqs2 = await api("/api/users/follow-requests", { token: tokC });
  assert.equal(reqs2.users.some((u) => u.id === userD.id), false, "declined request disappears");

  await assert.rejects(api(`/api/users/${userA.id}/follow`, { method: "PUT", token: tokA }), /can't follow/i);
  assert.ok(userA.id && userB.id && userC.id && userD.id);
});

test("message requests: pending bucket + peek-read, reply/accept/follow-heal continue, decline goes dark", async () => {
  const { token: tokA, user: userA } = await signup(`t_req_${stamp()}`);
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
  const { token: tokC, user: userC } = await signup(`t_reqc_${stamp()}`);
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
  const { token: tokE, user: userE } = await signup(`t_reqe_${stamp()}`);
  const { token: tokF, user: userF } = await signup(`t_reqf_${stamp()}`);
  const { channel: dm3 } = await api("/api/channels/dm", { method: "POST", body: { userId: userF.id }, token: tokE });
  assert.equal((await api("/api/channels", { token: tokF })).channels.find((c) => c.id === dm3.id).isRequest, true);
  const acc = await api(`/api/channels/${dm3.id}/accept`, { method: "POST", token: tokF });
  assert.equal(acc.channel.isRequest, false, "accept moves it into the inbox");

  // following back heals the pair DM (Instagram: their thread jumps in)
  const { token: tokG, user: userG } = await signup(`t_reqg_${stamp()}`);
  const { token: tokH, user: userH } = await signup(`t_reqh_${stamp()}`);
  const { channel: dm4 } = await api("/api/channels/dm", { method: "POST", body: { userId: userG.id }, token: tokH });
  assert.equal((await api("/api/channels", { token: tokG })).channels.find((c) => c.id === dm4.id).isRequest, true);
  await api(`/api/users/${userH.id}/follow`, { method: "PUT", token: tokG });
  const healed = (await api("/api/channels", { token: tokG })).channels.find((c) => c.id === dm4.id);
  assert.equal(healed.isRequest, false, "following back moves their thread into your inbox");

  // a pre-existing follow lands new DMs straight in the inbox
  const { token: tokI, user: userI } = await signup(`t_reqi_${stamp()}`);
  const { token: tokJ, user: userJ } = await signup(`t_reqj_${stamp()}`);
  await api(`/api/users/${userI.id}/follow`, { method: "PUT", token: tokJ }); // J follows I
  const { channel: dm5 } = await api("/api/channels/dm", { method: "POST", body: { userId: userJ.id }, token: tokI });
  const rowJ = (await api("/api/channels", { token: tokJ })).channels.find((c) => c.id === dm5.id);
  assert.equal(rowJ.isRequest, false, "a peer who follows you gets the DM directly");
  assert.ok(userA.id && userB.id && userC.id && userD.id && userE.id && userF.id && userG.id && userH.id && userI.id && userJ.id);
});

test("discovery: handle search ranks mutuals, private strangers stay hidden, presence masks until accepted", async () => {
  const { token: tokA, user: userA } = await signup(`t_dis_${stamp()}`);
  const { token: tokB, user: userB } = await signup(`t_disb_${stamp()}`);
  const { token: tokC, user: userC } = await signup(`t_disc_${stamp()}`);
  // explicit shared room: signup no longer auto-joins private groups, so the
  // mutual-room ranking needs a real group both accounts belong to
  await api("/api/channels/group", {
    method: "POST",
    body: { name: `dis_shared_${stamp()}`, memberIds: [userB.id] },
    token: tokA,
  });
  await api("/api/auth/me", { method: "PATCH", token: tokC, body: { isPrivate: true } });

  // directory: public peers visible, private strangers invisible, no emails
  const dir = await api("/api/auth/users", { token: tokA });
  assert.ok(dir.users.some((u) => u.id === userB.id), "public peers stay in the directory");
  assert.equal(dir.users.some((u) => u.id === userC.id), false, "private strangers stay out of the directory");
  assert.equal(dir.users.every((u) => !("email" in u)), true, "the directory never exposes emails");

  // handle search resolves @handle with mutual-room context, no email
  const s1 = await api(`/api/users/search?q=@${userB.username}`, { token: tokA });
  const hit = s1.users.find((u) => u.id === userB.id);
  assert.ok(hit, "search resolves an @handle");
  assert.ok((hit.mutuals ?? 0) >= 1, "shared rooms rank the result");
  assert.equal("email" in hit, false);

  // private stranger not findable — until a follow edge exists
  const s2 = await api(`/api/users/search?q=${userC.username}`, { token: tokA });
  assert.equal(s2.users.some((u) => u.id === userC.id), false, "private strangers aren't searchable");
  await api(`/api/users/${userC.id}/follow`, { method: "PUT", token: tokA });
  const s3 = await api(`/api/users/search?q=${userC.username}`, { token: tokA });
  const found = s3.users.find((u) => u.id === userC.id);
  assert.ok(found, "a pending follow unlocks discoverability");
  assert.equal(found.status, null, "presence stays masked until the follow is accepted");
  assert.equal(found.presenceHidden, true);

  // suggestions: mutual-room people you don't chat with, never yourself
  const sug = await api("/api/users/suggested", { token: tokA });
  assert.ok(sug.users.some((u) => u.id === userB.id), "mutual-room peers are suggested");
  assert.equal(sug.users.some((u) => u.id === userA.id), false, "you're never suggested to yourself");
  assert.ok(sug.users.length <= 5, "suggestions stay a short list");

  // accepting the follow unlocks real presence for the follower
  await api(`/api/users/${userA.id}/follow/accept`, { method: "POST", token: tokC });
  const dir2 = await api("/api/auth/users", { token: tokA });
  const cRow = dir2.users.find((u) => u.id === userC.id);
  assert.ok(cRow, "accepted followers see private accounts");
  assert.notEqual(cRow.status, null, "presence unmasks once the follow is accepted");

  // profile-by-handle works, and blocks read as not-found both ways
  const prof = await api(`/api/users/${userB.username}/profile`, { token: tokA });
  assert.equal(prof.user.username, userB.username);
  await api(`/api/users/${userB.id}/block`, { method: "PUT", token: tokA });
  await assert.rejects(api(`/api/users/${userB.id}/profile`, { token: tokA }), /404/, "blocked profiles read as not-found");
  assert.ok(userA.id && userB.id && userC.id);
});
