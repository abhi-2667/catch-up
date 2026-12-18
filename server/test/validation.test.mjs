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
} from "../src/validation.js";

test("signup: trims username, lower-cases email, rejects invalid input", () => {
  const parsed = signupBody.parse({
    username: "  Ada_Lovelace ",
    email: "  ADA@Example.COM ",
    password: "existing-test-passphrase",
    isAdmin: true, // unknown keys must never survive to Prisma
  });
  assert.deepEqual(parsed, {
    username: "Ada_Lovelace",
    email: "ada@example.com",
    password: "existing-test-passphrase",
  });

  assert.throws(() => signupBody.parse({ username: "space name", email: "a@b.co", password: "existing-test-passphrase" }));
  assert.throws(() => signupBody.parse({ username: "ada", email: "not-an-email", password: "existing-test-passphrase" }));
  assert.throws(() => signupBody.parse({ username: "ada", email: "a@b.co", password: "12345" }));
  assert.throws(() => signupBody.parse({ username: "ada", email: "a@b.co", password: "12345678901234" }));
  assert.throws(() => signupBody.parse({ username: "ada", email: "a@b.co", password: "🔒".repeat(19) }));
  assert.equal(signupBody.parse({ username: "ada", email: "a@b.co", password: "a".repeat(72) }).password.length, 72);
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

test("profile: boolean strings are parsed and retired status fields are ignored", () => {
  assert.deepEqual(updateProfileBody.parse({ isPrivate: "false" }), { isPrivate: false });
  assert.deepEqual(updateProfileBody.parse({ isPrivate: "true" }), { isPrivate: true });
  assert.throws(() => updateProfileBody.parse({ isPrivate: "yes" }), /Expected true or false/);

  assert.deepEqual(updateProfileBody.parse({ statusText: "Old note", statusClearAt: "2030-01-01" }), {});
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

  assert.deepEqual(socketSendMessage.parse({ channelId: " c ", content: "  hi  ", clientId: " send-1 " }), {
    channelId: "c",
    content: "hi",
    clientId: "send-1",
  });
  assert.equal(socketSendMessage.parse({ channelId: "c", clientId: "send-2" }).content, "");
  assert.throws(() => socketSendMessage.parse({ channelId: "c", content: "hi" }), /send ID is required/);
  assert.throws(() => socketSendMessage.parse({ channelId: "c", clientId: "  " }), /send ID is required/);
  assert.throws(
    () => socketSendMessage.parse({ channelId: "c", clientId: "send-3", content: "x".repeat(2001) }),
    /too long/i
  );
  assert.throws(() => socketSendMessage.parse({ content: "hi" }), /Invalid id/);
  assert.deepEqual(socketReaction.parse({ messageId: "m", emoji: "❤️" }), {
    messageId: "m",
    emoji: "❤️",
  });
});

test("push: subscriptions require trusted HTTPS providers, unsubscribe needs one target", () => {
  const sub = {
    subscription: {
      endpoint: "https://fcm.googleapis.com/fcm/send/test",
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
  for (const endpoint of [
    "http://fcm.googleapis.com/fcm/send/test",
    "https://127.0.0.1/internal",
    "https://169.254.169.254/metadata",
    "https://fcm.googleapis.com.evil.example/test",
    "https://fcm.googleapis.com:8443/test",
    "https://user@fcm.googleapis.com/test",
  ]) {
    assert.throws(() => pushSubscribeBody.parse({ subscription: { ...sub.subscription, endpoint } }), /Unsupported browser push service/);
  }
  for (const endpoint of [
    "https://updates.push.services.mozilla.com/wpush/v2/test",
    "https://web.push.apple.com/test",
    "https://dm3p.notify.windows.com/?token=test",
  ]) {
    assert.equal(pushSubscribeBody.parse({ subscription: { ...sub.subscription, endpoint } }).subscription.endpoint, endpoint);
  }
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
