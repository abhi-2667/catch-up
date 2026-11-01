/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["DM Sans", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      colors: {
        app: "rgb(var(--app) / <alpha-value>)",
        shell: "rgb(var(--shell) / <alpha-value>)",
        panel: "rgb(var(--panel) / <alpha-value>)",
        raised: "rgb(var(--raised) / <alpha-value>)",
        hover: "rgb(var(--hover) / <alpha-value>)",
        line: "rgb(var(--line) / <alpha-value>)",
        ink: "rgb(var(--ink) / <alpha-value>)",
        muted: "rgb(var(--muted) / <alpha-value>)",
        accent: {
          DEFAULT: "rgb(var(--accent) / <alpha-value>)",
          hover: "rgb(var(--accent-hover) / <alpha-value>)",
          text: "rgb(var(--accent-text) / <alpha-value>)",
          surface: "rgb(var(--accent-surface) / <alpha-value>)",
        },
        ok: "rgb(var(--ok) / <alpha-value>)",
      },
      keyframes: {
        "bubble-in": {
          "0%": { opacity: "0", transform: "translateY(6px) scale(0.99)" },
          "100%": { opacity: "1", transform: "translateY(0) scale(1)" },
        },
        "fade-in": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "slide-in-right": {
          "0%": { opacity: "0", transform: "translateX(24px)" },
          "100%": { opacity: "1", transform: "translateX(0)" },
        },
        "pop-in": {
          "0%": { opacity: "0", transform: "scale(0.96) translateY(4px)" },
          "100%": { opacity: "1", transform: "scale(1) translateY(0)" },
        },
        "glow-pulse": {
          "0%, 100%": { boxShadow: "0 0 12px -4px rgb(var(--glow-accent) / 0.2)" },
          "50%": { boxShadow: "0 0 20px -2px rgb(var(--glow-accent) / 0.35)" },
        },
        "shimmer": {
          "0%": { backgroundPosition: "200% 0" },
          "100%": { backgroundPosition: "-200% 0" },
        },
        "slide-up": {
          "0%": { opacity: "0", transform: "translateY(12px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "scale-in": {
          "0%": { opacity: "0", transform: "scale(0.92)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
      },
      animation: {
        "bubble-in": "bubble-in 0.18s ease-out both",
        "fade-in": "fade-in 0.2s ease-out both",
        "slide-in-right": "slide-in-right 0.22s ease-out both",
        "pop-in": "pop-in 0.18s ease-out both",
        "glow-pulse": "glow-pulse 2.5s ease-in-out infinite",
        "slide-up": "slide-up 0.25s ease-out both",
        "scale-in": "scale-in 0.15s ease-out both",
      },
      boxShadow: {
        bubble: "0 1px 2px rgba(28,25,23,0.06)",
        card: "0 1px 2px rgba(28,25,23,0.05), 0 4px 16px -4px rgba(28,25,23,0.08)",
        pop: "0 8px 28px -6px rgba(28,25,23,0.18)",
        float: "0 16px 48px -12px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.03)",
        lift: "0 8px 32px -12px rgba(0,0,0,0.45)",
        "accent-glow": "0 0 20px -4px rgb(var(--glow-accent) / 0.3), 0 2px 8px -2px rgb(var(--glow-accent) / 0.2)",
        "header-glow": "0 4px 24px -8px rgba(0,0,0,0.3)",
        "card-hover": "0 4px 24px -4px rgba(28,25,23,0.1), 0 1px 4px -1px rgba(28,25,23,0.04)",
        "input-focus": "0 0 0 4px rgb(var(--accent) / 0.1)",
        "conv-active": "inset 0 0 0 1px rgb(var(--accent) / 0.15), 0 1px 8px -2px rgba(28,25,23,0.08)",
      },
    },
  },
  plugins: [],
};
