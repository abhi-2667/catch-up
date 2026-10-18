// Regression tests for the behaviors that previously broke silently.
// Run with `npm test` in server/ — boots the real Express app + Socket.io
// on an ephemeral port against the dev database; every test user, channel,
// and message is created with unique names and removed in after().
import "dotenv/config";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "module";
import fsp from "fs/promises";
import path from "path";
import express from "express";
import http from "http";
import { Server } from "socket.io";
import { prisma } from "../src/prisma.js";
import { UPLOAD_DIR, sweepOrphanUploads } from "../src/uploads.js";
import authRoutes from "../src/routes/auth.js";
import channelRoutes from "../src/routes/channels.js";
import messageRoutes from "../src/routes/messages.js";
import userBlockRoutes from "../src/routes/blocks.js";
import adminRoutes from "../src/routes/admin.js";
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
  app.use("/api/admin", adminRoutes);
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
