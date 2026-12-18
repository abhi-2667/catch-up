/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["system-ui", "Segoe UI", "sans-serif"],
        display: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["'Cascadia Mono'", "ui-monospace", "monospace"],
      },
      colors: {
        blue: {
          50: "#edf3fc", 100: "#dce8fa", 200: "#c6d8f5", 300: "#abc4ee",
          400: "#8caddf", 500: "#6389c3", 600: "#4d74af", 700: "#3d6098",
          800: "#314e7a", 900: "#273d5d", 950: "#1a293f",
        },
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
        "on-accent": "rgb(var(--on-accent) / <alpha-value>)",
        ok: "rgb(var(--ok) / <alpha-value>)",
        warn: "rgb(var(--warn) / <alpha-value>)",
        danger: "rgb(var(--danger) / <alpha-value>)",
      },
      borderRadius: {
        none: "0",
        sm: "4px",
        DEFAULT: "6px",
        md: "6px",
        lg: "8px",
        xl: "10px",
        "2xl": "14px",
        "3xl": "18px",
        full: "9999px",
      },
      keyframes: {
        "bubble-in": {
          "0%": { opacity: "0", transform: "translateY(5px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "fade-in": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "slide-in-right": {
          "0%": { opacity: "0", transform: "translateX(16px)" },
          "100%": { opacity: "1", transform: "translateX(0)" },
        },
        "pop-in": {
          "0%": { opacity: "0", transform: "scale(0.985) translateY(3px)" },
          "100%": { opacity: "1", transform: "scale(1) translateY(0)" },
        },
        "glow-pulse": {
          "0%, 100%": { boxShadow: "0 0 0 0 rgb(var(--accent) / .18)" },
          "50%": { boxShadow: "0 0 0 4px rgb(var(--accent) / .08)" },
        },
        shimmer: {
          "0%": { backgroundPosition: "200% 0" },
          "100%": { backgroundPosition: "-200% 0" },
        },
        "slide-up": {
          "0%": { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "scale-in": {
          "0%": { opacity: "0", transform: "scale(0.97)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        "float-gentle": {
          "0%, 100%": { transform: "translateY(0)" },
          "50%": { transform: "translateY(-3px)" },
        },
      },
      animation: {
        "bubble-in": "bubble-in 0.16s ease-out both",
        "fade-in": "fade-in 0.16s ease-out both",
        "slide-in-right": "slide-in-right 0.2s cubic-bezier(0.22, 0.61, 0.36, 1) both",
        "pop-in": "pop-in 0.16s cubic-bezier(0.22, 0.61, 0.36, 1) both",
        "glow-pulse": "glow-pulse 3s ease-in-out infinite",
        "slide-up": "slide-up 0.22s cubic-bezier(0.22, 0.61, 0.36, 1) both",
        "scale-in": "scale-in 0.14s ease-out both",
        "float-gentle": "float-gentle 4s ease-in-out infinite",
      },
      boxShadow: {
        bubble: "0 1px 1px rgb(20 19 16 / 0.06)",
        card: "0 1px 2px rgb(20 19 16 / 0.05), 0 10px 30px -18px rgb(20 19 16 / 0.35)",
        pop: "0 1px 2px rgb(20 19 16 / 0.08), 0 16px 40px -16px rgb(20 19 16 / 0.4)",
        float: "0 1px 2px rgb(20 19 16 / 0.08), 0 24px 60px -24px rgb(20 19 16 / 0.45)",
        lift: "0 12px 32px -18px rgb(20 19 16 / 0.4)",
        "accent-glow": "0 0 0 1px rgb(var(--accent) / 0.25)",
        "header-glow": "0 1px 0 rgb(var(--line))",
        "card-hover": "0 1px 2px rgb(20 19 16 / 0.06), 0 14px 36px -20px rgb(20 19 16 / 0.4)",
        "input-focus": "0 0 0 3px rgb(var(--accent) / 0.14)",
        "conv-active": "inset 0 0 0 1px rgb(var(--line) / 0.9)",
        "blue-neon": "0 0 0 1px rgb(var(--accent) / 0.25)",
      },
    },
  },
  plugins: [],
};
