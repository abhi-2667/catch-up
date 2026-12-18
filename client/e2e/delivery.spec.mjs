import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

test("offline outbox survives reload, preserves the send ID and sends once", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const teammate = await browser.newContext({ baseURL });
  try {
    const suffix = randomUUID().slice(0, 8);
    async function signup(account, name) {
      const email = name + "_" + suffix + "@example.test";
      const res = await account.request.post("/api/auth/signup", {
        headers: { Origin: baseURL }, data: { username: name + "_" + suffix, email, password: "offline-test-passphrase" },
      });
      await expect(res).toBeOK();
      return (await res.json()).user;
    }
    const owner = await signup(context, "outbox_owner");
    const peer = await signup(teammate, "outbox_peer");
    const created = await context.request.post("/api/channels/group", {
      headers: { Origin: baseURL }, data: { name: "Offline demo", memberIds: [peer.id] },
    });
    await expect(created).toBeOK();
    const { channel } = await created.json();
    const page = await context.newPage();
    let online = false;
    let currentRoute;
    await page.routeWebSocket("**/socket.io/**", (route) => {
      currentRoute = route;
      if (online) route.connectToServer();
    });
    const room = "/c/" + channel.id;
    await page.goto(room);
    await expect(page.getByText(/Messages you send will queue/)).toBeVisible();
    const composer = page.getByRole("textbox", { name: "Write a message" });
    await composer.fill("Queued before reload");
    await page.locator('input[type="file"][accept]').setInputFiles({
      name: "offline.txt", mimeType: "text/plain", buffer: Buffer.from("Saved with the offline message."),
    });
    await composer.press("Enter");
    await expect(page.getByText("Queued", { exact: true })).toBeVisible();
    const sendId = await page.evaluate(async (id) => new Promise((resolve, reject) => {
      const request = indexedDB.open("catch-up-outbox");
      request.onsuccess = () => {
        const db = request.result;
        const records = db.transaction("messages").objectStore("messages").index("ownerId").getAll(id);
        records.onsuccess = () => { db.close(); resolve(records.result[0].clientId); };
        records.onerror = () => reject(records.error);
      };
      request.onerror = () => reject(request.error);
    }), owner.id);
    await page.reload();
    await expect(page.getByText("Queued before reload", { exact: true })).toBeVisible();
    await expect(page.getByText("offline.txt", { exact: true })).toBeVisible();
    await expect(page.getByText("Queued", { exact: true })).toBeVisible();

    online = true;
    await currentRoute.close();
    await expect(page.getByText("Queued", { exact: true })).toHaveCount(0, { timeout: 30_000 });
    const { messages } = await (await teammate.request.get("/api/messages/" + channel.id)).json();
    expect(messages.map(({ content, clientId, attachment }) => ({ content, clientId, filename: attachment?.name }))).toEqual([
      { content: "Queued before reload", clientId: sendId, filename: "offline.txt" },
    ]);
    await page.reload();
    await expect(page.locator("[data-chat-scroll]").getByText("Queued before reload", { exact: true })).toHaveCount(1);
  } finally {
    await Promise.all([context.close(), teammate.close()]);
  }
});

test("two browsers catch up after the recipient's connection drops", async ({ browser, baseURL }, testInfo) => {
  const videoPath = process.env.HEARTH_DEMO_VIDEO;
  test.setTimeout(videoPath ? 90_000 : 60_000);
  const sender = await browser.newContext({ baseURL, serviceWorkers: "block" });
  const recipient = await browser.newContext({
    baseURL,
    serviceWorkers: "block",
    ...(videoPath ? { recordVideo: { dir: testInfo.outputPath("recording"), size: { width: 1280, height: 720 } } } : {}),
  });
  const to = await recipient.newPage();

  try {
    const suffix = randomUUID().slice(0, 8);
    async function signup(context, name) {
      const response = await context.request.post("/api/auth/signup", {
        headers: { Origin: baseURL },
        data: {
          username: `${name}_${suffix}`,
          email: `${name}_${suffix}@example.test`,
          password: `test-${randomUUID()}`,
        },
      });
      await expect(response).toBeOK();
      return (await response.json()).user;
    }

    await signup(sender, "alice");
    const bob = await signup(recipient, "bob");
    const created = await sender.request.post("/api/channels/group", {
      headers: { Origin: baseURL },
      data: { name: `Delivery demo ${suffix}`, memberIds: [bob.id] },
    });
    await expect(created).toBeOK();
    const { channel } = await created.json();
    const from = await sender.newPage();
    let waitForNetwork;
    let restoreNetwork;
    let recipientSocket;
    const suppressLive = new Set();
    let connections = 0;

    await to.routeWebSocket("**/socket.io/**", async (route) => {
      if (waitForNetwork) await waitForNetwork;
      recipientSocket = route;
      connections += 1;
      const upstream = route.connectToServer();
      upstream.onMessage((frame) => {
        if (typeof frame === "string" && frame.startsWith('42["receive_message",')) {
          const [, message] = JSON.parse(frame.slice(2));
          if (suppressLive.delete(message.content)) return;
        }
        route.send(frame);
      });
    });
    const room = `/c/${channel.id}`;
    await Promise.all([from.goto(room), to.goto(room)]);
    const composer = from.getByRole("textbox", { name: "Write a message" });
    const receive = (text) => to.locator("[data-chat-scroll]").getByText(text, { exact: true });
    async function send(text) {
      await expect(composer).toBeEnabled();
      await composer.fill(text);
      await composer.press("Enter");
      await expect(from.locator("[data-chat-scroll]").getByText(text, { exact: true })).toHaveCount(1);
    }

    await send("Before the connection drops");
    await expect(receive("Before the connection drops")).toHaveCount(1);
    await expect(to.getByRole("status").filter({ hasText: "Catching up on messages…" })).toHaveCount(0);
    if (videoPath) await delay(1500);
    waitForNetwork = new Promise((resolve) => { restoreNetwork = resolve; });
    await recipientSocket.close();
    await expect(to.getByRole("status").filter({ hasText: "Reconnecting…" })).toBeVisible();

    await send("First missed message");
    await send("Second missed message");
    await expect.poll(async () => {
      const response = await sender.request.get(`/api/messages/${channel.id}?afterSequence=1`);
      const { messages } = await response.json();
      return messages.map((message) => message.content);
    }).toEqual(["First missed message", "Second missed message"]);
    await expect(receive("First missed message")).toHaveCount(0);
    if (videoPath) await delay(2000);
    const catchUp = to.waitForResponse((response) => {
      const cursor = new URL(response.url()).searchParams;
      return response.ok() && cursor.has("afterSequence") && cursor.has("throughSequence");
    }, { timeout: 35_000 });
    waitForNetwork = null;
    restoreNetwork();
    const { messages } = await (await catchUp).json();
    expect(messages.filter((message) => message.sequence > 1).map((message) => message.content))
      .toEqual(["First missed message", "Second missed message"]);
    await expect(receive("First missed message")).toHaveCount(1, { timeout: 15_000 });
    await expect(receive("Second missed message")).toHaveCount(1);
    await expect(receive("Before the connection drops")).toHaveCount(1);
    await expect(to.getByRole("status").filter({ hasText: "Catching up on messages…" })).toHaveCount(0);
    if (videoPath) await delay(2000);

    const connectionCount = connections;
    suppressLive.add("Dropped without disconnecting");
    await send("Dropped without disconnecting");
    await send("Live message after the gap");
    await expect(receive("Live message after the gap")).toHaveCount(1);
    await expect(receive("Dropped without disconnecting")).toHaveCount(1);
    expect(suppressLive.size).toBe(0);

    suppressLive.add("Lost final live event");
    await send("Lost final live event");
    await expect.poll(() => suppressLive.size).toBe(0);
    await expect(receive("Lost final live event")).toHaveCount(0);
    await to.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(receive("Lost final live event")).toHaveCount(1);
    expect(connections).toBe(connectionCount);
  } finally {
    await sender.close();
    await recipient.close();
    if (videoPath) await to.video().saveAs(videoPath);
  }
});
