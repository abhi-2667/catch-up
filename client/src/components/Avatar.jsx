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

// Stable pastel palette keyed by username hash — avoids the
// monotonous all-black look and helps scan group threads.
const PALETTE = [
  ["#eef2ff", "#4338ca"], // indigo
  ["#ecfdf5", "#047857"], // emerald
  ["#fef3c7", "#b45309"], // amber
  ["#fce7f3", "#be185d"], // pink
  ["#e0f2fe", "#0369a1"], // sky
  ["#f3e8ff", "#7e22ce"], // purple
  ["#ffedd5", "#c2410c"], // orange
  ["#dcfce7", "#15803d"], // green
  ["#fee2e2", "#b91c1c"], // red
  ["#e0e7ff", "#3730a3"], // deep indigo
];

function paletteFor(name) {
  const s = (name || "?").toLowerCase();
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export default function Avatar({ user, online, size = 40 }) {
  const name = user?.username ?? "?";
  const [bg, fg] = paletteFor(name);
  const dim = { width: size, height: size, minWidth: size, minHeight: size };
  return (
    <span
      className="relative inline-flex aspect-square flex-none items-center justify-center overflow-visible rounded-full"
      style={dim}
    >
      {user?.avatarUrl ? (
        <img
          src={api.assetUrl(user.avatarUrl)}
          alt={name}
          loading="lazy"
          draggable={false}
          className="aspect-square h-full w-full rounded-full object-cover ring-1 ring-black/10"
        />
      ) : (
        <span
          className="grid aspect-square h-full w-full select-none place-items-center rounded-full ring-1 ring-black/5"
          style={{
            fontSize: Math.max(10, size * 0.34),
            background: bg,
            color: fg,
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
          className={`absolute -bottom-0.5 -right-0.5 rounded-full border-2 border-white transition-colors ${
            online ? "bg-emerald-500" : "bg-zinc-300"
          }`}
          style={{ width: Math.max(9, size * 0.28), height: Math.max(9, size * 0.28) }}
          title={online ? "Online" : "Offline"}
        />
      )}
    </span>
  );
}
