import type * as es from "./locales.es";

export const footers: Record<keyof typeof es.footers, string> = {
  open: "Footer, date and number…", words: "numbering, page number, header", title: "Footer, date and number",
  number: "Slide number", date: "Date", today: "The day it is shown, today {date}", fixed: "Always the same", dateText: "Date to show",
  footer: "Footer", footerText: "Text of the footer", covers: "Leave title slides without them", one: "Only on this one", all: "On all of them",
};
