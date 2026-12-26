import { registerTexts } from "./area";

/** What Excel has and is not here. Each one is said when somebody looks for it, and nowhere else. */
const texts = {
  tables: ["Sheetlight todavía no crea tablas. Las que trae un archivo se ordenan, se filtran y crecen.", "Sheetlight does not create tables yet. Those of a file can be sorted and filtered, and they grow."],
  validation: ["Sheetlight todavía no crea validaciones ni listas desplegables. Las que trae un archivo funcionan.", "Sheetlight does not create data validation or drop-down lists yet. Those of a file work."],
  notes: ["Sheetlight todavía no escribe notas ni comentarios. Los que trae un archivo se conservan.", "Sheetlight does not write notes or comments yet. Those of a file are kept."],
  pivots: ["Sheetlight no crea ni actualiza tablas dinámicas. Las que trae un archivo se conservan.", "Sheetlight does not create or refresh pivot tables. Those of a file are kept."],
  severalSheets: ["Sheetlight no calcula rangos de varias hojas, como Ene:Dic!A1.", "Sheetlight does not calculate ranges of several sheets, such as Jan:Dec!A1."],
  otherBooks: ["Sheetlight no lee datos de otros libros en las fórmulas. Los vínculos que trae un archivo se conservan.", "Sheetlight does not read other workbooks in formulas. The links of a file are kept."],
  macros: ["Sheetlight no ejecuta ni graba macros. Las que trae un archivo se conservan.", "Sheetlight does not run or record macros. Those of a file are kept."],
  shapes: ["Sheetlight no muestra ni dibuja formas o cuadros de texto. Los que trae un archivo se conservan.", "Sheetlight does not show or draw shapes or text boxes. Those of a file are kept."],
  rules: ["Sheetlight todavía no crea formatos condicionales. Los que trae un archivo se ven y siguen a los datos.", "Sheetlight does not create conditional formats yet. Those of a file are shown and follow the data."],
  duplicates: ["Sheetlight todavía no quita duplicados. La función UNICOS da la lista sin ellos.", "Sheetlight does not remove duplicates yet. The function UNIQUE gives the list without them."],
  columns: ["Sheetlight todavía no separa un texto en columnas.", "Sheetlight does not split text into columns yet."],
  protection: ["Sheetlight no aplica la protección de las hojas ni la pone. La que trae un archivo se conserva.", "Sheetlight does not apply or set the protection of sheets. That of a file is kept."],
  links: ["Sheetlight todavía no pone hipervínculos en las celdas. Los que trae un archivo se conservan.", "Sheetlight does not add hyperlinks to cells yet. Those of a file are kept."],
  groups: ["Sheetlight todavía no agrupa filas o columnas, ni las pliega. Los grupos que trae un archivo se conservan.", "Sheetlight does not group or fold rows and columns yet. The groups of a file are kept."],
} as const;

export type Missing = keyof typeof texts;

/** What people call them, in both languages. */
export const MISSING: Record<Missing, string> = {
  tables: "crear tabla, insertar tabla, dar formato como tabla, create table, insert table, format as table",
  validation: "validación de datos, lista desplegable, desplegable, data validation, drop-down list, dropdown",
  notes: "nota, comentario, insertar nota, nuevo comentario, note, comment",
  pivots: "tabla dinámica, segmentación de datos, pivot table, slicer",
  severalSheets: "referencia 3D, varias hojas, consolidar, 3D reference, several sheets, consolidate",
  otherBooks: "vínculos externos, otros libros, actualizar vínculos, external links, other workbooks",
  macros: "macro, grabar macro, visual basic, vba, record macro",
  shapes: "forma, cuadro de texto, autoformas, smartart, wordart, dibujar, shape, text box, draw",
  rules: "formato condicional, escala de color, barras de datos, conditional formatting, color scale, data bars",
  duplicates: "quitar duplicados, eliminar duplicados, valores únicos, remove duplicates, unique values",
  columns: "texto en columnas, separar texto, dividir texto, text to columns, split text",
  protection: "proteger hoja, proteger libro, desproteger, contraseña, protect sheet, protect workbook, password",
  links: "hipervínculo, vínculo, enlace, insertar enlace, hyperlink, link, insert link",
  groups: "agrupar, desagrupar, esquema, grupos, plegar filas, group, ungroup, outline, collapse rows",
};

declare module "@/app/i18n" {
  interface Messages { missing: typeof texts }
}
registerTexts("missing", texts);
