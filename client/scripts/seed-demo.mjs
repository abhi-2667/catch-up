import { randomUUID } from "node:crypto";
import { io } from "socket.io-client";

const server = new URL(process.env.HEARTH_DEMO_SERVER || "http://localhost:5000");
if (!["localhost", "127.0.0.1", "[::1]"].includes(server.hostname)) {
  throw new Error("The demo seed script requires a local Catch Up server.");
}

async function post(path, body, token) {
  const response = await fetch(new URL(path, server), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`${path}: ${result.error ?? response.status}`);
  return result;
}

const suffix = randomUUID().slice(0, 8);
const accounts = [];
for (const name of ["alice", "bob"]) {
  const username = `${name}_${suffix}`;
  const email = `${username}@example.test`;
  const password = randomUUID();
  const { user, token } = await post("/api/auth/signup", { username, email, password });
  accounts.push({ user, token, email, password });
}

const [alice, bob] = accounts;
const { channel } = await post("/api/channels/group", {
  name: "Delivery demo",
  memberIds: [bob.user.id],
}, alice.token);

const socket = io(server.origin, { auth: { token: alice.token }, reconnection: false });
try {
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });
  const message = await socket.timeout(5000).emitWithAck("send_message", {
    channelId: channel.id,
    clientId: randomUUID(),
    content: "Welcome to the Catch Up delivery demo.",
  });
  if (!message.id) throw new Error(message.error || "The demo message was not saved.");
} finally {
  socket.close();
}

console.log("Open Catch Up in two separate browser sessions and sign in with these demo accounts.");
for (const { email, password } of accounts) console.log(`${email}  ${password}`);
console.log(`Open Delivery demo in each session, or go to /c/${channel.id}.`);
