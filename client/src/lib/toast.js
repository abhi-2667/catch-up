// Tiny toast bus: toast("Copied") dispatches a CustomEvent; <Toaster/> renders it.
// No dependency, works from any handler.
export function toast(message, kind = "info") {
  window.dispatchEvent(new CustomEvent("hearth:toast", { detail: { message, kind } }));
}
