/** When a document was opened, in words: "hace 5 minutos", "ayer", and after a week the day. */
const MINUTE = 60_000;
const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);

export function when(time: number, language: string, now: string, today = Date.now()): string {
  const words = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
  const minutes = Math.floor((today - time) / MINUTE);
  // Also when the clock of the PC went back.
  if (minutes < 1) return now;
  if (minutes < 60) return words.format(-minutes, "minute");
  // A day can have 23 or 25 hours.
  const days = Math.round((midnight(today) - midnight(time)) / (24 * 60 * MINUTE));
  if (days === 0) return words.format(-Math.floor(minutes / 60), "hour");
  if (days < 7) return words.format(-days, "day");
  const year = new Date(time).getFullYear() === new Date(today).getFullYear() ? undefined : "numeric";
  return new Date(time).toLocaleDateString(language, { day: "numeric", month: "short", year });
}
