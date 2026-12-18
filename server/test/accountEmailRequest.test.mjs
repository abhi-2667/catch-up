import { test } from "node:test";
import assert from "node:assert/strict";
import { accountEmailRequest } from "../src/accountEmailRequest.js";

test("transactional email requests keep Resend compatibility and support Brevo", () => {
  const mail = { sender: "sender@example.test", apiKey: "test-key", email: "recipient@example.test",
    subject: "Verify your email", text: "https://example.test/verify#token=example", digest: "test-send-id" };
  const resend = accountEmailRequest({ ...mail, provider: "resend" });
  assert.equal(resend.url, "https://api.resend.com/emails");
  assert.equal(resend.headers.Authorization, "Bearer test-key");
  assert.equal(resend.body.text, mail.text);
  const brevo = accountEmailRequest({ ...mail, provider: "brevo" });
  assert.equal(brevo.url, "https://api.brevo.com/v3/smtp/email");
  assert.equal(brevo.headers["api-key"], "test-key");
  assert.equal(brevo.body.sender.email, mail.sender);
  assert.deepEqual(brevo.body.to, [{ email: mail.email }]);
  assert.equal(brevo.body.textContent, mail.text);
  assert.equal(brevo.body.headers.IdempotencyKey, mail.digest);
});
