const paths = {
  file: "M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6 M9 17h4",
  terminal: "M4 6l6 6-6 6 M12 18h8",
  inbox: "M4 4h16v16H4z M4 13h5l2 3h2l2-3h5",
  review:
    "M6 3v12m0-12a2 2 0 1 0 0 4 2 2 0 0 0 0-4m0 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4 M18 17V9a4 4 0 0 0-4-4h-2m3-3-3 3 3 3m3 9a2 2 0 1 0 0 4 2 2 0 0 0 0-4",
  changed: "M20 7v5h-5 M4 17v-5h5 M6.1 7a7 7 0 0 1 11.6-2L20 8 M4 16l2.3 3A7 7 0 0 0 18 17",
  check: "m5 12 4 4L19 6",
  muted: "m9 5 3-2v18l-6-5H3V8h3 M16 9l5 6m0-6-5 6",
  search: "M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15 M16 16l5 5",
  settings:
    "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2",
  arrow: "M5 12h14m-5-5 5 5-5 5",
  sparkle: "m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z",
  account: "M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M4 21v-2a8 8 0 0 1 16 0v2",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4",
  folder: "M3 6V4h6l3 3h9v13H3Z",
  close: "m6 6 12 12M6 18 18 6",
} as const;

export type IconName = keyof typeof paths;

export const Icon = ({
  name,
  size = 18,
  className,
}: {
  name: IconName;
  size?: number;
  className?: string;
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <path d={paths[name]} />
  </svg>
);
