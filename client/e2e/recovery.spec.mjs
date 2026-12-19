import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

test("verification and password reset links are single-use and reset revokes old sessions", async ({ browser, baseURL }) => {
  const account = await browser.newContext({ baseURL });
  const emailClient = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    const username = "recovery_" + randomUUID().slice(0, 8);
    const email = username + "@example.test";
    const password = "original-" + randomUUID();
    const newPassword = "updated-" + randomUUID();
    const headers = { Origin: baseURL };
    const response = await account.request.post("/api/auth/signup", { headers, data: { username, email, password } });
    await expect(response).toBeOK();
    const signup = await response.json();
    if (process.env.REQUIRE_VERIFIED_EMAIL === "true") {
      expect(signup.requiresEmailVerification).toBe(true);
      expect((await account.request.get("/api/auth/me")).status()).toBe(401);
    }

    async function linkFor(purpose) {
      let url;
      await expect.poll(async () => {
        const contents = await readFile(process.env.ACCOUNT_MAIL_TEST_FILE, "utf8").catch(() => "");
        for (const line of contents.trim().split("\n")) {
          if (!line) continue;
          try {
            const item = JSON.parse(line);
            if (item.to === email && item.purpose === purpose) url = item.url;
          } catch { /* A parallel mail write can still be in progress. */ }
        }
        return !!url;
      }).toBe(true);
      return url;
    }

    const page = await emailClient.newPage();
    const verify = await linkFor("verify");
    await page.goto(verify);
    await page.getByRole("button", { name: "Verify my email" }).click();
    await expect(page.getByRole("status")).toContainText("Your email is verified.");
    await page.goto("/signin");
    await page.goto(verify);
    await page.getByRole("button", { name: "Verify my email" }).click();
    await expect(page.getByRole("alert")).toContainText("invalid or expired");
    await expect(await account.request.post("/api/auth/login", { headers, data: { email, password } })).toBeOK();

    await page.goto("/forgot-password");
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Send email" }).click();
    await expect(page.getByRole("status")).toContainText("If this address has a verified account");
    const reset = await linkFor("reset");
    await page.goto(reset);
    const newPasswordInput = page.getByLabel("New password", { exact: true });
    const confirmPasswordInput = page.getByLabel("Confirm new password", { exact: true });
    await newPasswordInput.fill(newPassword);
    await confirmPasswordInput.fill("mismatch-" + newPassword);
    await page.getByRole("button", { name: "Show new password" }).click();
    await expect(newPasswordInput).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide new password" }).click();
    await expect(newPasswordInput).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Show confirm password" }).click();
    await expect(confirmPasswordInput).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide confirm password" }).click();
    await expect(confirmPasswordInput).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Save new password" }).click();
    await expect(page.getByRole("alert")).toContainText("Passwords do not match.");
    await confirmPasswordInput.fill(newPassword);
    await page.getByRole("button", { name: "Save new password" }).click();
    await expect(page.getByRole("status")).toContainText("Password updated.");
    expect((await account.request.get("/api/auth/me")).status()).toBe(401);
    expect((await account.request.post("/api/auth/login", { headers, data: { email, password } })).status()).toBe(401);
    await expect(await account.request.post("/api/auth/login", { headers, data: { email, password: newPassword } })).toBeOK();
    await page.goto("/signin");
    await page.goto(reset);
    await newPasswordInput.fill(newPassword);
    await confirmPasswordInput.fill(newPassword);
    await page.getByRole("button", { name: "Save new password" }).click();
    await expect(page.getByRole("alert")).toContainText("invalid or expired");
  } finally {
    await Promise.all([account.close(), emailClient.close()]);
  }
});
