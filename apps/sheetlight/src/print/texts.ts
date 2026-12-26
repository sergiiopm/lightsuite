import { registerTexts } from "@/locales/area";

const texts = {
  title: ["Imprimir", "Print"],
  what: ["Qué se imprime", "What to print"],
  sheet: ["Hoja actual", "Current sheet"],
  workbook: ["Libro entero", "Whole workbook"],
  selection: ["Selección", "Selection"],
  orientation: ["Orientación", "Orientation"],
  portrait: ["Vertical", "Portrait"],
  landscape: ["Horizontal", "Landscape"],
  paper: ["Papel", "Paper"],
  margins: ["Márgenes", "Margins"],
  normal: ["Normales", "Normal"],
  narrow: ["Estrechos", "Narrow"],
  wide: ["Anchos", "Wide"],
  ofFile: ["Los del archivo", "Those of the file"],
  size: ["Tamaño", "Size"],
  real: ["Tamaño real", "Actual size"],
  fitWidth: ["Todas las columnas a lo ancho", "All columns in one width"],
  fitPage: ["Cada hoja en una página", "Each sheet on one page"],
  percent: ["Otro porcentaje", "Other percentage"],
  fitFile: ["El del archivo", "That of the file"],
  scale: ["Porcentaje", "Percentage"],
  gridLines: ["Líneas de cuadrícula", "Gridlines"],
  headings: ["Letras y números de la hoja", "Row and column headings"],
  preview: ["Vista previa", "Preview"],
  page: ["Página {page} de {pages}", "Page {page} of {pages}"],
  before: ["Página anterior", "Previous page"],
  after: ["Página siguiente", "Next page"],
  nothing: ["No hay nada que imprimir.", "There is nothing to print."],
  tooMany: ["Son {pages} páginas y se pueden imprimir {max}. Elige una selección o una sola hoja.", "There are {pages} pages and {max} can be printed. Choose a selection or a single sheet."],
  leftOut: [
    "No se imprimen formas, segmentaciones, hojas de gráfico, degradados, notas ni imágenes del encabezado. El texto girado sale recto.",
    "Shapes, slicers, chart sheets, gradients, notes and header pictures are not printed. Turned text comes out straight.",
  ],
  pdf: ["Guardar como PDF", "Save as PDF"],
  print: ["Imprimir", "Print"],
  preparing: ["Preparando {page} de {pages}", "Preparing {page} of {pages}"],
  saved: ["PDF guardado: {name}", "PDF saved: {name}"],
  failed: ["No se pudo imprimir: {reason}", "It could not be printed: {reason}"],
} as const;

declare module "@/app/i18n" {
  interface Messages { print: typeof texts }
}
registerTexts("print", texts);
