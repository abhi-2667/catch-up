import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const baseURL = "http://127.0.0.1:5107";
process.env.ACCOUNT_MAIL_TEST_FILE ??= join(tmpdir(), "catch-up-account-mail-" + randomUUID() + ".jsonl");

export default defineConfig({
  testDir: "./e2e",
  // Local workspaces may be synced by OneDrive. Keep temporary trace archives
  // outside the synced tree; CI uses the repository path for failure artifacts.
  outputDir: process.env.CI ? "test-results" : join(tmpdir(), "catch-up-playwright-results", randomUUID()),
  workers: process.env.CI ? 2 : undefined,
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node src/index.js",
    cwd: fileURLToPath(new URL("../server/", import.meta.url)),
    url: `${baseURL}/api/health`,
    env: {
      PORT: "5107",
      CLIENT_URL: baseURL,
      CLIENT_DIST_DIR: "../client/dist",
      NODE_ENV: "test",
      ACCOUNT_MAIL_TEST_FILE: process.env.ACCOUNT_MAIL_TEST_FILE,
      UPLOAD_DIR: join(tmpdir(), "hearth-playwright-uploads"),
    },
  },
});
