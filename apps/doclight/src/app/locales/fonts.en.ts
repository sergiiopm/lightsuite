import type { es } from "./fonts.es";

export const en: typeof es = {
  missing: "This PC doesn't have the font {names}. A similar one is shown, so lines and pages may end in a different place than in Word.|This PC doesn't have the fonts {names}. Similar ones are shown, so lines and pages may end in a different place than in Word.",
  askTitle: "The font {names} is missing|The fonts {names} are missing",
  askPages: "The page numbers are worked out with a similar font and may not match those of Word.",
  askPdf: "The PDF is made with a similar font. Its lines and pages may not match those of Word.",
  goPages: "Update anyway",
  goPdf: "Create the PDF anyway",
};
