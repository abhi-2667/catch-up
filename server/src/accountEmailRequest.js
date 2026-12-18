export function accountEmailRequest({ provider, sender, apiKey, email, subject, text, digest }) {
  if (provider === "brevo") {
    return {
      url: "https://api.brevo.com/v3/smtp/email",
      headers: { "api-key": apiKey, "Content-Type": "application/json" },
      body: {
        sender: { name: "Catch Up", email: sender },
        to: [{ email }],
        subject,
        textContent: text,
        headers: { IdempotencyKey: digest },
      },
    };
  }
  return {
    url: "https://api.resend.com/emails",
    headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json", "Idempotency-Key": digest },
    body: { from: sender, to: [email], subject, text },
  };
}
