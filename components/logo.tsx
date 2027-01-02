/** Vault brand mark — geometric storage layers in monochrome. */
export function Logo({ className = "size-6" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 128 128"
      className={className}
      aria-hidden="true"
      fill="none"
    >
      <rect
        width="128"
        height="128"
        rx="28"
        fill="#171717"
      />
      <rect
        x="0.5"
        y="0.5"
        width="127"
        height="127"
        rx="27.5"
        stroke="#D4D4D4"
        strokeOpacity="0.16"
      />
      <g
        transform="translate(13.6 13.6) scale(4.2)"
        stroke="#D4D4D4"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d="M12 4.5 19 8.5 12 12.5 5 8.5Z"
          fill="#D4D4D4"
          stroke="#D4D4D4"
        />
        <path d="m5 12 7 4 7-4" strokeOpacity=".8" />
        <path d="m5 15.5 7 4 7-4" strokeOpacity=".55" />
      </g>
    </svg>
  );
}
