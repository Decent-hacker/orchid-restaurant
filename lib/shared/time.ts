const toTime = (value: number | string) => (typeof value === "number" ? value : Date.parse(value));

/** "12 min" or "1h 5m" since a moment. */
export function elapsed(since: number | string, now: number) {
  const minutes = Math.max(0, Math.floor((now - toTime(since)) / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
