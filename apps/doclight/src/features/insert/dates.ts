/** Dates as the `\@` pictures of Word write them. */
const TOKEN = /'([^']*)'|yyyy|yy|y|MMMM|MMM|MM|M|dddd|ddd|dd|d|HH|H|hh|h|mm|m|ss|s|AM\/PM|am\/pm|./gs;

export function formatDate(date: Date, picture: string, language = "es"): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const name = (options: Intl.DateTimeFormatOptions) => {
    // The name of the month inside a date, which in some languages is not the one it has alone.
    const parts = new Intl.DateTimeFormat(language, { day: "numeric", ...options }).formatToParts(date);
    return (parts.find((part) => part.type === ("month" in options ? "month" : "weekday"))?.value ?? "").replace(/\.$/, "");
  };
  const hour12 = date.getHours() % 12 || 12;
  const half = date.getHours() < 12 ? "AM" : "PM";
  return picture.replace(TOKEN, (token, quoted?: string) => {
    if (quoted !== undefined) return quoted;
    switch (token) {
      case "yyyy": return String(date.getFullYear()).padStart(4, "0");
      case "yy": case "y": return pad(date.getFullYear() % 100);
      case "MMMM": return name({ month: "long" });
      case "MMM": return name({ month: "short" });
      case "MM": return pad(date.getMonth() + 1);
      case "M": return String(date.getMonth() + 1);
      case "dddd": return name({ weekday: "long" });
      case "ddd": return name({ weekday: "short" });
      case "dd": return pad(date.getDate());
      case "d": return String(date.getDate());
      case "HH": return pad(date.getHours());
      case "H": return String(date.getHours());
      case "hh": return pad(hour12);
      case "h": return String(hour12);
      case "mm": return pad(date.getMinutes());
      case "m": return String(date.getMinutes());
      case "ss": return pad(date.getSeconds());
      case "s": return String(date.getSeconds());
      case "AM/PM": case "am/pm": return half;
      default: return token;
    }
  });
}

export const DATE_PICTURES: Record<string, string[]> = {
  es: ["d 'de' MMMM 'de' yyyy", "dddd, d 'de' MMMM 'de' yyyy", "dd/MM/yyyy", "d/M/yy", "yyyy-MM-dd", "d MMM yyyy", "MMMM 'de' yyyy", "dd/MM/yyyy H:mm", "H:mm"],
  en: ["MMMM d, yyyy", "dddd, MMMM d, yyyy", "d MMMM yyyy", "M/d/yyyy", "dd/MM/yyyy", "yyyy-MM-dd", "MMM d, yyyy", "MMMM yyyy", "M/d/yyyy h:mm AM/PM", "h:mm AM/PM"],
};
