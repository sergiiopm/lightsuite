import type { es } from "./output.es";

export const en: typeof es = {
  pdfTitle: "The PDF won't show {features}|The PDF won't show {features}",
  printTitle: "{features} won't be printed|{features} won't be printed",
  why: "Doclight doesn't draw it yet and leaves a grey box or a gap in its place. It stays in the document and shows in Word.|Doclight doesn't draw them yet and leaves grey boxes or gaps in their place. They stay in the document and show in Word.",
  font: "The font {names} is missing too. A similar one is used, so lines and pages may not match those of Word.|The fonts {names} are missing too. Similar ones are used, so lines and pages may not match those of Word.",
  printFont: "A similar font is printed. Its lines and pages may not match those of Word.",
  goPrint: "Print anyway",
  working: "Preparing the pages of {name}…",
  busy: "The pages of {name} are being prepared. Wait for them and try again.",
  closed: "{name} was closed first.",
  pictures: "One image couldn't be read and is missing from the pages.|{count} images couldn't be read and are missing from the pages.",
  tooLong: "It is taking too long. Try again.",
  chart: "{count} chart|{count} charts",
  smartArt: "{count} SmartArt diagram|{count} SmartArt diagrams",
  ole: "{count} embedded object|{count} embedded objects",
  group: "{count} group of shapes|{count} groups of shapes",
  wordArt: "{count} WordArt text|{count} WordArt texts",
  textBox: "{count} old text box|{count} old text boxes",
  drawing: "{count} drawing|{count} drawings",
  oldImage: "{count} image in an old format|{count} images in an old format",
  pageBorder: "a page border made of pictures|a page border made of pictures",
};
