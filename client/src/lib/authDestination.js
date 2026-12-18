// Accept only routes that need an authenticated Catch Up account.
export function authDestination(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  try {
    const { pathname, search } = new URL(value, window.location.origin);
    if (/^\/(?:u|c)\/[^/]+$/.test(pathname) || pathname === "/settings" || pathname === "/moderation" ||
        (pathname === "/" && new URLSearchParams(search).has("followUp"))) return pathname + search;
    return null;
  } catch {
    return null;
  }
}
