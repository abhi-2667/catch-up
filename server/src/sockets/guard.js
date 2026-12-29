export function guard(event, handler) {
  return async (...args) => {
    try {
      await handler(...args);
    } catch (error) {
      console.error(`socket ${event} failed`, error);
      const ack = args.at(-1);
      if (typeof ack === "function") ack({ error: "Something went wrong. Try again." });
    }
  };
}
