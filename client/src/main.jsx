import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import { AuthProvider } from "./context/AuthContext.jsx";
import { initTheme } from "./lib/theme.js";
import "./index.css";

// restore the saved theme (dark by default); the profile modal can flip it
initTheme();

// service worker: web push + offline shell. Registered once; the SW itself
// routes notification clicks back into the app via postMessage / ?c= deep link.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* offline shell/push unavailable — app still works fully in-tab */
    });
  });
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ErrorBoundary>
      <AuthProvider>
        <App />
      </AuthProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
