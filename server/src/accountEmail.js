import { createHash, randomBytes } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { prisma } from "./prisma.js";
import { accountEmailRequest } from "./accountEmailRequest.js";

const captureFile = process.env.NODE_ENV === "test" ? process.env.ACCOUNT_MAIL_TEST_FILE : null;
const sender = process.env.ACCOUNT_EMAIL_FROM;
const provider = process.env.ACCOUNT_EMAIL_PROVIDER || "resend";
if (!["resend", "brevo"].includes(provider)) throw new Error("Unknown account email provider.");
const apiKey = provider === "brevo" ? process.env.BREVO_API_KEY : process.env.RESEND_API_KEY;
export const accountMailEnabled = Boolean(captureFile || (sender && apiKey));
export const requireVerifiedEmail =
  process.env.NODE_ENV === "production" || process.env.REQUIRE_VERIFIED_EMAIL === "true";
if (requireVerifiedEmail && !accountMailEnabled) throw new Error("Email verification requires an account email provider.");

export const digestToken = (token) => createHash("sha256").update(token).digest("hex");

export async function lockAccount(tx, userId) {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
}

export async function issueAccountLink(purpose, email) {
  if (!accountMailEnabled) return;
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || (purpose === "verify" ? !!user.emailVerifiedAt : !user.emailVerifiedAt)) return;
  const token = randomBytes(32).toString("hex");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (purpose === "verify" ? 24 * 60 : 30) * 60_000);
  const key = { userId: user.id, purpose };
  const digest = digestToken(token);
  const issued = await prisma.$transaction(async (tx) => {
    await lockAccount(tx, user.id);
    const account = await tx.user.findUnique({ where: { id: user.id }, select: { emailVerifiedAt: true } });
    if (!account || (purpose === "verify" ? !!account.emailVerifiedAt : !account.emailVerifiedAt)) return false;
    const previous = await tx.accountLink.findUnique({ where: { userId_purpose: key } });
    if (previous && now.getTime() - previous.createdAt.getTime() < 60_000) return false;
    await tx.accountLink.upsert({
      where: { userId_purpose: key },
      create: { ...key, digest, createdAt: now, expiresAt },
      update: { digest, createdAt: now, expiresAt },
    });
    return true;
  });
  if (!issued) return;

  const url = new URL(purpose === "verify" ? "/verify-email" : "/reset-password",
    process.env.CLIENT_URL || "http://localhost:5173");
  // Keep tokens out of access logs and referrers. The confirmation screen POSTs the token.
  url.hash = new URLSearchParams({ token }).toString();
  const subject = purpose === "verify" ? "Verify your Catch Up email" : "Reset your Catch Up password";
  try {
    if (captureFile) {
      await appendFile(captureFile, JSON.stringify({ to: email, purpose, url: url.href }) + "\n");
    } else {
      const request = accountEmailRequest({ provider, sender, apiKey, email, subject, text: subject + "\n\n" + url.href, digest });
      const response = await fetch(request.url, {
        method: "POST",
        headers: request.headers,
        body: JSON.stringify(request.body),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error("Mail provider returned HTTP " + response.status);
    }
  } catch (error) {
    await prisma.accountLink.deleteMany({ where: { digest } });
    throw error;
  }
}
