// Unit tests for the central validation layer (no database needed).
// These lock in the normalization rules that keep REST and socket payloads
// safe and predictable: trimming, lower-casing, clamping, boolean parsing,
// de-duplication, and dropping unknown keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  signupBody,
  loginBody,
  updateProfileBody,
  messageListQuery,
  messageSearchQuery,
  groupBody,
  addMembersBody,
  channelPatchBody,
  reactionBody,
  socketSendMessage,
  socketReaction,
  pushSubscribeBody,
  pushUnsubscribeBody,
  unsupportedClearAt,
  NOTE_TEXT_MAX,
} from "../src/validation.js";

test("signup: trims username, lower-cases email, rejects invalid input", () => {
  const parsed = signupBody.parse({
    username: "  Ada_Lovelace ",
    email: "  ADA@Example.COM ",
    password: "secret123",
    isAdmin: true, // unknown keys must never survive to Prisma
  });
  assert.deepEqual(parsed, {
    username: "Ada_Lovelace",
    email: "ada@example.com",
    password: "secret123",
  });

  assert.throws(() => signupBody.parse({ username: "space name", email: "a@b.co", password: "secret123" }));
  assert.throws(() => signupBody.parse({ username: "ada", email: "not-an-email", password: "secret123" }));
  assert.throws(() => signupBody.parse({ username: "ada", email: "a@b.co", password: "12345" }));
});

test("login: requires a password for password login and a code for a 2FA step", () => {
  assert.deepEqual(loginBody.parse({ email: "A@B.CO", password: "pw" }), {
    email: "a@b.co",
    password: "pw",
  });
  assert.deepEqual(loginBody.parse({ tempToken: " tok ", code: "123456" }), {
    tempToken: "tok",
    code: "123456",
  });
  assert.throws(() => loginBody.parse({ email: "a@b.co" }));
  assert.throws(() => loginBody.parse({ tempToken: "tok" }));
});

test("profile: boolean strings are parsed, status fields are clipped, dates normalized", () => {
  assert.deepEqual(updateProfileBody.parse({ isPrivate: "false" }), { isPrivate: false });
  assert.deepEqual(updateProfileBody.parse({ isPrivate: "true" }), { isPrivate: true });
  assert.throws(() => updateProfileBody.parse({ isPrivate: "yes" }), /Expected true or false/);

  const status = updateProfileBody.parse({
    statusEmoji: "  ☕  ",
    statusText: `  ${"x".repeat(80)}  `,
    statusClearAt: "2030-01-01T00:00:00.000Z",
  });
  assert.equal(status.statusEmoji, "☕");
  assert.equal(status.statusText.length, NOTE_TEXT_MAX);
  assert.equal(status.statusClearAt, "2030-01-01T00:00:00.000Z");

  const badDate = updateProfileBody.parse({ statusClearAt: "not-a-date" });
  assert.equal(badDate.statusClearAt, unsupportedClearAt);
});

test("message list: limit is clamped and bad cursors are rejected", () => {
  assert.equal(messageListQuery.parse({ limit: "500" }).limit, 100);
  assert.equal(messageListQuery.parse({ limit: "0" }).limit, 1);
  assert.equal(messageListQuery.parse({ limit: "nope" }).limit, 50);
  assert.equal(
    messageListQuery.parse({ before: "2024-01-01T00:00:00.000Z", beforeId: " msg " }).beforeId,
    "msg"
  );
  assert.throws(() => messageListQuery.parse({ before: "yesterday" }), /Invalid before cursor/);
  // array query values use the first entry instead of failing
  assert.equal(messageListQuery.parse({ limit: ["5", "9"] }).limit, 5);
});

test("message search: trims and caps q, drops blank optional channel", () => {
  const parsed = messageSearchQuery.parse({ q: `  ${"a".repeat(150)}  `, limit: "999", channelId: "" });
  assert.equal(parsed.q.length, 100);
  assert.equal(parsed.limit, 50);
  assert.equal(parsed.channelId, undefined);
});

test("groups: name trimmed, member ids de-duplicated and capped", () => {
  const parsed = groupBody.parse({
    name: "  Team  ",
    memberIds: ["a", "a", "b"],
  });
  assert.equal(parsed.name, "Team");
  assert.deepEqual(parsed.memberIds, ["a", "b"]);

  const many = Array.from({ length: 80 }, (_, i) => `u${i}`);
  assert.equal(groupBody.parse({ name: "g", memberIds: many }).memberIds.length, 50);
  assert.throws(() => groupBody.parse({ name: "  ", memberIds: [] }));
  assert.throws(() => addMembersBody.parse({ memberIds: [] }), /No members given/);
  assert.throws(() => addMembersBody.parse({ memberIds: [1, 2] }), /Invalid id/);
});

test("channel patch: boolean strings don't become truthy by accident", () => {
  assert.deepEqual(channelPatchBody.parse({ muted: "false", archived: "true" }), {
    muted: false,
    archived: true,
  });
});

test("reaction/socket payloads: emoji trimmed and clipped, channel required", () => {
  assert.equal(reactionBody.parse({ emoji: "  👍  " }).emoji, "👍");
  assert.throws(() => reactionBody.parse({ emoji: "   " }), /Emoji required/);

  assert.deepEqual(socketSendMessage.parse({ channelId: " c ", content: "  hi  " }), {
    channelId: "c",
    content: "hi",
  });
  assert.equal(socketSendMessage.parse({ channelId: "c" }).content, "");
  assert.throws(
    () => socketSendMessage.parse({ channelId: "c", content: "x".repeat(2001) }),
    /too long/i
  );
  assert.throws(() => socketSendMessage.parse({ content: "hi" }), /Invalid id/);
  assert.deepEqual(socketReaction.parse({ messageId: "m", emoji: "❤️" }), {
    messageId: "m",
    emoji: "❤️",
  });
});

test("push: subscription endpoints must be URLs, unsubscribe needs one target", () => {
  const sub = {
    subscription: {
      endpoint: "https://push.example/test",
      keys: { p256dh: "key", auth: "auth" },
      extra: "dropped",
    },
  };
  const parsed = pushSubscribeBody.parse(sub);
  assert.equal(parsed.subscription.extra, undefined);
  assert.throws(
    () => pushSubscribeBody.parse({ subscription: { endpoint: "not-a-url", keys: { p256dh: "k", auth: "a" } } }),
    /Invalid subscription endpoint/
  );
  assert.throws(
    () =>
      pushSubscribeBody.parse({
        subscription: { endpoint: "javascript:alert(1)", keys: { p256dh: "k", auth: "a" } },
      }),
    /Invalid subscription endpoint/
  );
  assert.equal(
    pushUnsubscribeBody.parse({ subscription: { endpoint: "https://push.example/test" } }).subscription.endpoint,
    "https://push.example/test"
  );
  assert.throws(() => pushUnsubscribeBody.parse({}), /Endpoint is required/);
});
