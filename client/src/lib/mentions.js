// @mention helpers shared by the composer (typeahead) and the renderer.
export const MENTION_TOKEN_RE = /@([A-Za-z0-9_.-]{1,32})/g;

// lowercased, deduped usernames named in a text
export function extractMentionNames(text) {
  const names = new Set();
  for (const m of String(text ?? "").matchAll(MENTION_TOKEN_RE)) names.add(m[1].toLowerCase());
  return names;
}

// remark plugin: rewrite @name text nodes into link nodes with a
// "mention:@name" url, so react-markdown hands them to the custom `a`
// renderer as chips. Code spans/blocks are leaf nodes without text
// children, so code is naturally left alone; "foo@bar.com" is skipped via
// a word-boundary check (the char before @ must not be word-like).
export function remarkMentions() {
  return (tree) => walk(tree);
}

function walk(node) {
  if (!node.children) return;
  const next = [];
  for (const child of node.children) {
    if (child.type === "text" && typeof child.value === "string" && child.value.includes("@")) {
      let last = 0;
      for (const m of child.value.matchAll(MENTION_TOKEN_RE)) {
        const prev = m.index > 0 ? child.value[m.index - 1] : "";
        if (/[\w.\-@]/.test(prev)) continue; // mid-word or email — not a mention
        if (m.index > last) next.push({ type: "text", value: child.value.slice(last, m.index) });
        next.push({ type: "link", url: `mention:${m[1]}`, children: [{ type: "text", value: `@${m[1]}` }] });
        last = m.index + m[0].length;
      }
      if (last < child.value.length) next.push({ type: "text", value: child.value.slice(last) });
    } else {
      walk(child);
      next.push(child);
    }
  }
  node.children = next;
}
