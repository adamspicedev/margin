// Geometric vector twin of the Margin app icon, paired with the wordmark.
export const Logo = () => (
  <span className="inline-flex items-center gap-[9px]">
    <svg
      className="block rounded-[6px] shadow-[0_1px_3px_rgba(23,32,42,0.2)]"
      viewBox="0 0 32 32"
      width={26}
      height={26}
      aria-hidden
    >
      <defs>
        <linearGradient id="margin-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#263646" />
          <stop offset="100%" stopColor="#141D26" />
        </linearGradient>
        <linearGradient id="margin-rule" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#48A8E8" />
          <stop offset="100%" stopColor="#2879B5" />
        </linearGradient>
        <radialGradient id="margin-dot" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#FFC94A" />
          <stop offset="100%" stopColor="#D48406" />
        </radialGradient>
      </defs>
      <rect width="32" height="32" rx="7.5" fill="url(#margin-bg)" />
      <rect
        x="0.75"
        y="0.75"
        width="30.5"
        height="30.5"
        rx="6.8"
        fill="none"
        stroke="rgba(255,255,255,0.14)"
        strokeWidth="1"
      />
      <circle cx="6.6" cy="16" r="2.2" fill="url(#margin-dot)" />
      <rect x="10.4" y="5.5" width="2.5" height="21" rx="1.25" fill="url(#margin-rule)" />
      <rect x="15.4" y="9" width="9.8" height="2.6" rx="1.3" fill="#8C99A6" />
      <rect x="15.4" y="14.7" width="12.2" height="2.6" rx="1.3" fill="#CFEBFD" />
      <rect x="15.4" y="20.4" width="9.8" height="2.6" rx="1.3" fill="#8C99A6" />
    </svg>
    <span className="font-display text-[18px] leading-none font-bold tracking-[-0.01em] text-ink">
      Margin
    </span>
  </span>
);
