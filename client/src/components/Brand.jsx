export const PRODUCT_NAME = "Catch Up";

export default function Brand({ markOnly = false }) {
  return (
    <span className="wordmark" aria-hidden={markOnly || undefined}>
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none">
          <path
            d="M12 3.4c-4.5 0-8.1 3.08-8.1 6.9 0 2.05 1.05 3.88 2.72 5.12v3.03c0 .48.55.75.93.46l2.45-1.85c.63.1 1.28.15 1.96.15 4.5 0 8.1-3.09 8.1-6.91s-3.6-6.9-8.06-6.9Z"
            fill="currentColor"
          />
        </svg>
      </span>
      {!markOnly && PRODUCT_NAME}
    </span>
  );
}
