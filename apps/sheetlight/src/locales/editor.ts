import { registerTexts } from "./area";

const texts = {
  nameBox: ["Cuadro de nombres", "Name box"],
  cancel: ["Cancelar", "Cancel"],
  enter: ["Introducir", "Enter"],
  insertFunction: ["Insertar función", "Insert function"],
  formulaBar: ["Barra de fórmulas", "Formula bar"],
  cellEditor: ["Editor de celda", "Cell editor"],
  expand: ["Expandir barra de fórmulas", "Expand formula bar"],
  collapse: ["Contraer barra de fórmulas", "Collapse formula bar"],
  functions: ["Funciones", "Functions"],
  math: ["Matemáticas y trigonometría", "Math and trigonometry"],
  statistical: ["Estadísticas", "Statistical"],
  logical: ["Lógicas", "Logical"],
  lookup: ["Búsqueda y referencia", "Lookup and reference"],
  array: ["Matrices dinámicas", "Dynamic arrays"],
  text: ["Texto", "Text"],
  date: ["Fecha y hora", "Date and time"],
  financial: ["Financieras", "Financial"],
  info: ["Información", "Information"],
} as const;

declare module "@/app/i18n" {
  interface Messages { ed: typeof texts }
}
registerTexts("ed", texts);
