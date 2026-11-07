const KEY = "hearth.theme";

// Apply the saved theme once at boot (dark is the default).
export function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {}
  const isDarkMode = saved ? saved === "dark" : true;
  document.documentElement.classList.toggle("dark", isDarkMode);
}

export function isDark() {
  return document.documentElement.classList.contains("dark");
}

export function setTheme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  try {
    localStorage.setItem(KEY, dark ? "dark" : "light");
  } catch {}
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("hearth:theme"));
  }
}
