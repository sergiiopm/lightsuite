/**
 * The native engine writes its messages in Spanish. This is their English, matched by
 * the whole text; `{e}` stands for a detail that is kept as it comes.
 */
import { getLanguage } from "@/app/i18n";

const ENGLISH: ReadonlyArray<readonly [es: string, en: string]> = [
  ["Error inesperado del motor.", "Unexpected error of the engine."],
  ["En la aplicación de escritorio los libros se abren por ruta.", "In the desktop app workbooks are opened by path."],
  ["El gráfico no tiene series.", "The chart has no series."],
  ["XML de gráfico no válido: {e}", "Chart XML not valid: {e}"],
  ["El gráfico no existe.", "The chart does not exist."],
  ["No se pudo leer el archivo: {e}", "The file could not be read: {e}"],
  ["No se pudo leer el archivo: el formato no es válido o está dañado.", "The file could not be read: its format is not valid or it is damaged."],
  ["No se pudo leer el archivo .xls: está dañado o no es un libro de Excel 97-2003.", "The .xls file could not be read: it is damaged or it is not an Excel 97-2003 workbook."],
  ["El archivo tiene más de 1.048.576 filas; solo se han cargado las primeras 1.048.576.", "The file has more than 1,048,576 rows; only the first 1,048,576 were loaded."],
  ["El archivo tiene más de 16.384 columnas; solo se han cargado las primeras 16.384.", "The file has more than 16,384 columns; only the first 16,384 were loaded."],
  ["El archivo es demasiado grande; solo se ha cargado una parte.", "The file is too large; only part of it was loaded."],
  ["El archivo tiene caracteres dañados y no se puede leer entero.", "The file has damaged characters and cannot be read in full."],
  ["El archivo tiene más filas de las que admite una hoja.", "The file has more rows than a sheet can hold."],
  ["Codificación no admitida: {e}.", "Encoding not supported: {e}."],
  ["Separador no admitido: {e}.", "Delimiter not supported: {e}."],
  ["Separador decimal no admitido: {e}.", "Decimal separator not supported: {e}."],
  ["El separador decimal no puede ser igual al separador de campos.", "The decimal separator cannot be the same as the delimiter."],
  ["Hay caracteres que no existen en la codificación elegida.", "Some characters do not exist in the chosen encoding."],
  ["No se pudo crear el PDF: {e}", "The PDF could not be created: {e}"],
  ["No se pudo escribir el CSV: {e}", "The CSV could not be written: {e}"],
  ["La hoja no existe.", "The sheet does not exist."],
  ["El archivo todavía se está cargando. Espera a que termine para editarlo.", "The file is still loading. Wait until it ends to edit it."],
  ["Espera a que termine de cargarse el archivo para hacer este cambio.", "Wait until the file has loaded to make this change."],
  ["Espera a que termine de cargarse el archivo para guardarlo.", "Wait until the file has loaded to save it."],
  ["Ese archivo está abierto en otra pestaña. Ciérralo antes o elige otro nombre.", "That file is open in another tab. Close it first or choose another name."],
  ["No se pueden desplazar celdas de una lista con un filtro aplicado. Quita el filtro o trabaja con filas enteras.", "Cells of a filtered list cannot be shifted. Remove the filter or work with entire rows."],
  ["Las filas visibles están en demasiados grupos separados para eliminarlas de una vez. Ordena la lista para juntarlas.", "The visible rows are in too many separate groups to delete them at once. Sort the list to bring them together."],
  ["La fórmula es demasiado larga. El máximo son 8192 caracteres, como en Excel.", "The formula is too long. The most is 8192 characters, as in Excel."],
  ["La fórmula tiene demasiados niveles, unos dentro de otros. El máximo son 64, como en Excel.", "The formula has too many levels, one inside another. The most is 64, as in Excel."],
  ["El archivo tiene una fórmula más larga o con más niveles de los que admite Excel.", "The file has a formula that is longer or has more levels than Excel allows."],
  ["El archivo combina más celdas de las que se pueden abrir.", "The file merges more cells than can be opened."],
  ["El rango es demasiado grande para combinarlo.", "The range is too large to merge."],
  ["No se pueden desplazar las celdas de una tabla. Inserta o elimina filas o columnas enteras.", "Cells of a table cannot be shifted. Insert or delete entire rows or columns."],
  ["No se puede mover una tabla entera. Mueve sus filas o columnas insertando y eliminando.", "An entire table cannot be moved. Move its rows or columns by inserting and deleting."],
  ["No se pueden mover las celdas de una tabla dinámica.", "The cells of a pivot table cannot be moved."],
  ["No se puede desplazar parte de una celda combinada.", "Part of a merged cell cannot be shifted."],
  ["Todavía no disponible: esta operación en un CSV.", "Not available yet: this operation in a CSV."],
  ["Todavía no disponible: {e}.", "Not available yet: {e}."],
  ["No hay ningún filtro activo en la hoja.", "The sheet has no active filter."],
  ["La hoja no tiene filtro.", "The sheet has no filter."],
  ["La imagen no está en el libro.", "The picture is not in the workbook."],
  ["La tabla no tiene filtro.", "The table has no filter."],
  ["La celda no está en una tabla con encabezados.", "The cell is not in a table with headers."],
  ["La columna está fuera del rango filtrado.", "The column is outside the filtered range."],
  ["La columna está fuera del filtro.", "The column is outside the filter."],
  ["La columna de ordenación está fuera del rango.", "The column to sort by is outside the range."],
  ["No se puede ordenar solo una parte de una tabla.", "Only a part of a table cannot be sorted."],
  ["No se puede ordenar un rango con celdas combinadas.", "A range with merged cells cannot be sorted."],
  ["No se encontró el archivo.", "The file was not found."],
  ["No hay permiso para abrir el archivo.", "There is no permission to open the file."],
  ["No tienes permiso para abrir el archivo.", "You do not have permission to open the file."],
  ["No hay permiso para guardar el archivo (¿está abierto en otro programa?).", "There is no permission to save the file (is it open in another program?)."],
  ["No tienes permiso para guardar en esta ubicación.", "You do not have permission to save in this location."],
  ["No se pudo guardar el archivo: {e}", "The file could not be saved: {e}"],
  ["El archivo está abierto en otro programa.", "The file is open in another program."],
  ["No hay espacio suficiente en el disco.", "There is not enough space on the disk."],
  ["El archivo es de solo lectura. Guárdalo con otro nombre.", "The file is read-only. Save it with another name."],
  ["Lo copiado se repetiría demasiadas veces. Selecciona menos celdas de destino.", "What was copied would be repeated too many times. Select fewer destination cells."],
  ["La carpeta de destino no existe.", "The destination folder does not exist."],
  ["La ruta de destino es una carpeta.", "The destination path is a folder."],
  ["Falta la ruta del archivo.", "The path of the file is missing."],
  ["El contenido a guardar no es válido.", "The content to save is not valid."],
  ["El libro no está abierto.", "The workbook is not open."],
  ["Este tipo de archivo no se puede abrir.", "This type of file cannot be opened."],
  ["El libro no se pudo convertir.", "The workbook could not be converted."],
  ["El motor de cálculo no está disponible.", "The calculation engine is not available."],
  ["Error interno del motor de cálculo.", "Internal error of the calculation engine."],
  ["No se puede cambiar parte de una matriz.", "You cannot change part of an array."],
  ["No se puede cambiar parte de una celda combinada.", "You cannot change part of a merged cell."],
  ["Solo se puede combinar si como mucho una celda tiene datos.", "Cells can only be merged when at most one of them has data."],
  ["No se pudo completar la operación.", "The operation could not be completed."],
  ["El rango de relleno no es válido.", "The fill range is not valid."],
  ["El reemplazo produce una fórmula no válida.", "The replacement makes a formula that is not valid."],
  ["Ya hay un archivo {e}.xlsx. Elige otro nombre.", "There is already a file {e}.xlsx. Choose another name."],
  ["No se pudo crear el libro: {e}", "The workbook could not be created: {e}"],
  ["No se pudo generar el archivo .xlsx.", "The .xlsx file could not be made."],
  ["Hay un problema con esta fórmula.", "There is a problem with this formula."],
  ["La celda está fuera de la hoja.", "The cell is outside the sheet."],
  ["Borde no válido: {e}", "Border not valid: {e}"],
  ["Color no válido: {e}", "Color not valid: {e}"],
  ["No se pueden insertar celdas porque se perderían datos al final de la hoja.", "Cells cannot be inserted because data at the end of the sheet would be lost."],
  ["Portapapeles no válido: {e}", "Clipboard not valid: {e}"],
  ["El contenido copiado ya no está disponible.", "The copied content is no longer available."],
  ["El portapapeles no contiene una tabla.", "The clipboard does not hold a table."],
  ["El área de pegado no cabe en la hoja.", "The paste area does not fit in the sheet."],
  ["El archivo guardado no tendría las mismas hojas.", "The saved file would not have the same sheets."],
  ["El nombre de la hoja no puede estar vacío.", "The sheet name cannot be empty."],
  ["El nombre de la hoja no puede tener más de 31 caracteres.", "The sheet name cannot have more than 31 characters."],
  ["El nombre de la hoja no puede contener los caracteres \\ / ? * [ ] :", "The sheet name cannot contain the characters \\ / ? * [ ] :"],
  ["El nombre de la hoja no puede empezar ni terminar con un apóstrofo.", "The sheet name cannot begin or end with an apostrophe."],
  ["«Historial» es un nombre reservado.", "\"Historial\" is a reserved name."],
  ["Ya existe una hoja con ese nombre.", "A sheet with that name already exists."],
  ["Un libro debe contener al menos una hoja visible.", "A workbook must have at least one visible sheet."],
  ["El archivo no es un libro de Excel válido o está dañado.", "The file is not a valid Excel workbook, or it is damaged."],
  ["El rango es demasiado grande.", "The range is too large."],
  ["El rango es demasiado grande para copiarlo.", "The range is too large to copy."],
  ["El rango es demasiado grande para ordenarlo.", "The range is too large to sort."],
  ["No se puede mover entre libros: copie y pegue en su lugar.", "Cells cannot be moved between workbooks. Copy and paste them instead."],
  ["Gráfico {e}", "Chart {e}"],
  ["El archivo es demasiado grande.", "The file is too large."],
  ["El archivo tiene extensión .xls pero es un libro .xlsx. Cámbiale la extensión a .xlsx para abrirlo.", "The file has the .xls extension but it is an .xlsx workbook. Change its extension to .xlsx to open it."],
  ["El archivo está protegido con contraseña.", "The file is protected with a password."],
];

const EXACT = new Map(ENGLISH.filter(([es]) => !es.includes("{e}")));
const PATTERNS = ENGLISH.filter(([es]) => es.includes("{e}")).map(([es, en]) => {
  const [before, after] = es.split("{e}");
  return { before, after, en };
});

/** A message of the engine in the language of the interface. */
export function engineMessage(message: string): string {
  if (getLanguage() === "es") return message.replace(/[«»]/g, '"');
  const exact = EXACT.get(message);
  if (exact) return exact;
  for (const { before, after, en } of PATTERNS) {
    if (message.length >= before.length + after.length && message.startsWith(before) && message.endsWith(after)) {
      return en.replace("{e}", () => message.slice(before.length, message.length - after.length));
    }
  }
  return message;
}
