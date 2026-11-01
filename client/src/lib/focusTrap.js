import { useEffect } from "react";

// While `active`, keep Tab cycling inside the element `ref` points at so
// keyboard focus can't leak into the page behind a modal dialog. Focus that
// lands outside (e.g. after a click on backdrop) is pulled back to the first
// focusable child. Individual Esc-h handling stays with each component.
export function useFocusTrap(ref, active) {
  useEffect(() => {
    if (!active) return;
    function onKey(e) {
      const el = ref.current;
      if (!el || e.key !== "Tab") return;
      const focusables = [
        ...el.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ),
      ].filter((n) => n.offsetParent !== null || n === document.activeElement);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!el.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
        return;
      }
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    // capture so we win the race against react-managed listeners
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [ref, active]);
}
