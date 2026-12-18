export function profileLink(username) {
  return new URL(`/u/@${encodeURIComponent(username)}`, window.location.origin).href;
}
