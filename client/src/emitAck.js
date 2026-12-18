// Emit a socket event and wait for the server ack, rejecting on timeout.
// Resolves with `undefined` when the socket isn't connected (caller treats
// that as "not attempted" rather than "failed").
export function emitAck(socket, event, payload, ms = 8000) {
  return new Promise((resolve, reject) => {
    if (!socket?.connected) return resolve(undefined);
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        reject(new Error("ack timeout"));
      }
    }, ms);
    socket.emit(event, payload, (res) => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        resolve(res);
      }
    });
  });
}

export function makeClientId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
