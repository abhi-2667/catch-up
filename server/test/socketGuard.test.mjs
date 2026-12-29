import test from "node:test";
import assert from "node:assert/strict";
import { guard } from "../src/sockets/guard.js";

test("guard acks a rejecting socket handler with an error", async () => {
  const original = console.error;
  const logs = [];
  const acks = [];
  console.error = (...args) => logs.push(args);
  try {
    const handler = guard("explode", async () => {
      throw new Error("boom");
    });
    await handler({ payload: true }, (response) => acks.push(response));
  } finally {
    console.error = original;
  }
  assert.deepEqual(acks, [{ error: "Something went wrong. Try again." }]);
  assert.equal(logs.length, 1);
  assert.match(String(logs[0][0]), /socket explode failed/);
});

test("guard logs once when a rejecting socket handler has no ack", async () => {
  const original = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args);
  try {
    const handler = guard("quiet_failure", async () => {
      throw new Error("boom");
    });
    await handler({ payload: true });
  } finally {
    console.error = original;
  }
  assert.equal(logs.length, 1);
  assert.match(String(logs[0][0]), /socket quiet_failure failed/);
});
