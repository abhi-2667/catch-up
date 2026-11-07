/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["'Plus Jakarta Sans'", "'DM Sans'", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["'JetBrains Mono'", "ui-monospace", "monospace"],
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
          "0%": { opacity: "0", transform: "translateY(8px) scale(0.98)" },
          "100%": { opacity: "1", transform: "translateY(0) scale(1)" },
        },
        "fade-in": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "slide-in-right": {
          "0%": { opacity: "0", transform: "translateX(28px)" },
          "100%": { opacity: "1", transform: "translateX(0)" },
        },
        "pop-in": {
          "0%": { opacity: "0", transform: "scale(0.95) translateY(4px)" },
          "100%": { opacity: "1", transform: "scale(1) translateY(0)" },
        },
        "glow-pulse": {
          "0%, 100%": { boxShadow: "0 0 15px -2px rgb(var(--glow-accent) / 0.25)" },
          "50%": { boxShadow: "0 0 25px 2px rgb(var(--glow-accent) / 0.5)" },
        },
        "shimmer": {
          "0%": { backgroundPosition: "200% 0" },
          "100%": { backgroundPosition: "-200% 0" },
        },
        "slide-up": {
          "0%": { opacity: "0", transform: "translateY(14px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "scale-in": {
          "0%": { opacity: "0", transform: "scale(0.92)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        "float-gentle": {
          "0%, 100%": { transform: "translateY(0)" },
          "50%": { transform: "translateY(-6px)" },
        },
      },
      animation: {
        "bubble-in": "bubble-in 0.2s cubic-bezier(0.16, 1, 0.3, 1) both",
        "fade-in": "fade-in 0.2s ease-out both",
        "slide-in-right": "slide-in-right 0.24s cubic-bezier(0.16, 1, 0.3, 1) both",
        "pop-in": "pop-in 0.2s cubic-bezier(0.16, 1, 0.3, 1) both",
        "glow-pulse": "glow-pulse 3s ease-in-out infinite",
        "slide-up": "slide-up 0.28s cubic-bezier(0.16, 1, 0.3, 1) both",
        "scale-in": "scale-in 0.16s cubic-bezier(0.16, 1, 0.3, 1) both",
        "float-gentle": "float-gentle 4s ease-in-out infinite",
      },
      boxShadow: {
        bubble: "0 2px 4px rgba(0,0,0,0.2)",
        card: "0 1px 3px rgba(0,0,0,0.2), 0 6px 24px -6px rgba(0,0,0,0.35)",
        pop: "0 10px 32px -8px rgba(0,0,0,0.5)",
        float: "0 20px 50px -12px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.06)",
        lift: "0 8px 32px -12px rgba(0,0,0,0.6)",
        "accent-glow": "0 0 25px -4px rgb(var(--glow-accent) / 0.45), 0 2px 10px -2px rgb(var(--glow-accent) / 0.3)",
        "header-glow": "0 4px 28px -6px rgba(0,0,0,0.5)",
        "card-hover": "0 8px 30px -4px rgba(0,0,0,0.4), 0 2px 6px -1px rgba(0,0,0,0.2)",
        "input-focus": "0 0 0 4px rgb(var(--accent) / 0.2), 0 0 20px -2px rgb(var(--accent) / 0.15)",
        "conv-active": "inset 0 0 0 1px rgb(var(--accent) / 0.25), 0 4px 20px -4px rgba(0,0,0,0.4)",
        "blue-neon": "0 0 20px 2px rgba(59, 130, 246, 0.35)",
      },
    },
  },
  plugins: [],
};
