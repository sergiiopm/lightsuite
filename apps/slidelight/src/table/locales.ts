import { registerMessages } from "@/app/i18n";

const es = {
  words: "cuadrícula, celdas, filas, columnas", row: "tabla, línea, celdas", column: "tabla, celdas",
  closedChart: "Los datos de un gráfico todavía no se pueden cambiar aquí.", closedDiagram: "El texto de un SmartArt todavía no se puede cambiar aquí.", closedObject: "Este objeto no se puede cambiar por dentro aquí.",
};
const en: Record<keyof typeof es, string> = {
  words: "grid, cells, rows, columns", row: "table, line, cells", column: "table, cells",
  closedChart: "The data of a chart cannot be changed here yet.", closedDiagram: "The text of a SmartArt cannot be changed here yet.", closedObject: "This object cannot be changed inside here.",
};
declare module "@/app/i18n" {
  interface Messages { tables: typeof es }
}
registerMessages("tables", { es, en });
