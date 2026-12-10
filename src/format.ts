const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

export const timeAgo = (iso: string, now = Date.now()) => {
  const seconds = Math.round((now - Date.parse(iso)) / 1000);
  const match = units.find(([, size]) => seconds >= size);
  if (!match) return "just now";
  const [unit, size] = match;
  const n = Math.floor(seconds / size);
  const short: Record<string, string> = {
    year: "y",
    month: "mo",
    week: "w",
    day: "d",
    hour: "h",
    minute: "m",
  };
  return `${n}${short[unit]} ago`;
};

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const reviewVerb: Record<string, string> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "requested changes",
  COMMENTED: "commented",
  DISMISSED: "had your review dismissed",
  PENDING: "started a review",
};
