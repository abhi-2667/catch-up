const KEY = "hearth.theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");

function stored() {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** "system" | "light" | "dark" — dark is the default. */
export function getTheme() {
  const value = stored();
  return value === "light" || value === "system" ? value : "dark";
}

function applyTheme(theme) {
  const dark = theme === "system" ? media.matches : theme === "dark";
  document.documentElement.classList.toggle("dark", dark);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#0e1219" : "#e8ecf2");
  return dark;
}

export function initTheme() {
  applyTheme(getTheme());
  if (typeof media.addEventListener === "function") {
    media.addEventListener("change", () => {
      if (getTheme() !== "system") return;
      applyTheme("system");
      window.dispatchEvent(new CustomEvent("hearth:theme"));
    });
  }
}

export function isDark() {
  return document.documentElement.classList.contains("dark");
}

/**
 * Accepts "system" | "light" | "dark" (or a boolean for older call sites).
 * Returns the resolved dark state.
 */
export function setTheme(next) {
  const theme = typeof next === "boolean" ? (next ? "dark" : "light") : next;
  const dark = applyTheme(theme);
  try {
    localStorage.setItem(KEY, theme);
  } catch {}
  window.dispatchEvent(new CustomEvent("hearth:theme"));
  return dark;
}
