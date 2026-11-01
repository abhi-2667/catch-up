import { api } from "../api.js";

// Shared avatar: photo when set, colored-initials fallback. Presence dot optional.
export function initialsOf(name) {
  return (name || "?")
    .split(/[\s_.-]+/)
    .filter(Boolean)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

// Stable hue per username — keeps avatars distinct without turning the
// sidebar into a wall of saturated circles. Tones live in index.css so they
// can adapt to the active theme.
function toneFor(name) {
  const s = (name || "?").toLowerCase();
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 10;
}

export default function Avatar({ user, online, size = 40, ringClass = "" }) {
  const name = user?.username ?? "?";
  const dim = { width: size, height: size, minWidth: size, minHeight: size };
  return (
    <span
      className={`relative inline-flex aspect-square flex-none items-center justify-center overflow-visible rounded-full ${ringClass}`}
      style={dim}
    >
      {user?.avatarUrl ? (
        <img
          src={api.assetUrl(user.avatarUrl)}
          alt={name}
          loading="lazy"
          draggable={false}
          className="aspect-square h-full w-full rounded-full object-cover ring-1 ring-black/20 dark:ring-white/10"
        />
      ) : (
        <span
          className={`avatar-tone-${toneFor(name)} grid aspect-square h-full w-full select-none place-items-center rounded-full ring-1 ring-black/5 dark:ring-white/[0.06]`}
          style={{
            fontSize: Math.max(10, size * 0.34),
            fontWeight: 650,
            letterSpacing: "-0.01em",
            lineHeight: 1,
          }}
          aria-hidden
        >
          {initialsOf(name)}
        </span>
      )}
      {online !== undefined && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 rounded-full border-2 border-shell transition-colors ${
            online ? "bg-ok" : "bg-muted/60"
          }`}
          style={{ width: Math.max(9, size * 0.28), height: Math.max(9, size * 0.28) }}
          title={online ? "Online" : "Offline"}
        />
      )}
    </span>
  );
}
