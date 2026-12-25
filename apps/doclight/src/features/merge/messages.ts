import { registerMessages } from "@/app/i18n";

const es = {
  "title": "Combinar correspondencia", "intro": "Escribe la carta una vez y Doclight hace una para cada fila de tu lista.", "data": "Datos", "choose": "Elegir lista", "change": "Cambiar", "formats": "Archivos .xlsx o .csv, con los nombres de las columnas en la primera fila",
  "sheet": "Hoja", "records": "1 fila|{count} filas", "loading": "Leyendo la lista", "fields": "Campos", "fieldsHint": "Pulsa uno para ponerlo donde está el cursor", "column": "Columna {number}",
  "preview": "Ver con datos", "record": "Fila", "previous": "Fila anterior", "next": "Fila siguiente", "position": "{index} de {total}", "missing": "Campos que no están en la lista", "useColumn": "{field} usa", "leave": "Dejar como está",
  "finish": "Resultado", "from": "Desde la fila", "to": "Hasta la fila", "one": "Un documento con todas", "many": "Un archivo por fila", "name": "Nombre de los archivos", "nameHint": "Pon entre llaves la columna que quieras, por ejemplo {example}", "sample": "El primero será {name}.docx",
  "create": "Crear documento", "save": "Guardar archivos", "saving": "Guardados {done} de {total}", "saved": "Se ha guardado 1 archivo|Se han guardado {count} archivos", "stop": "Parar", "noFields": "La carta todavía no tiene ningún campo",
  "result": "{title}, combinado", "failed": "No se ha podido terminar", "bad": "No se ha podido leer este archivo", "xls": "Este Excel es del formato antiguo .xls. Guárdalo como .xlsx y vuelve a elegirlo", "large": "La lista es demasiado grande", "empty": "La lista está vacía",
};
const en: Record<keyof typeof es, string> = {
  "title": "Mail merge", "intro": "Write the letter once and Doclight makes one for each row of your list.", "data": "Data", "choose": "Choose a list", "change": "Change", "formats": ".xlsx or .csv files, with the names of the columns in the first row",
  "sheet": "Sheet", "records": "1 row|{count} rows", "loading": "Reading the list", "fields": "Fields", "fieldsHint": "Click one to put it at the cursor", "column": "Column {number}",
  "preview": "Show with data", "record": "Row", "previous": "Previous row", "next": "Next row", "position": "{index} of {total}", "missing": "Fields that are not in the list", "useColumn": "{field} uses", "leave": "Leave as it is",
  "finish": "Result", "from": "From row", "to": "To row", "one": "One document with all of them", "many": "One file per row", "name": "Name of the files", "nameHint": "Put the column you want in braces, for example {example}", "sample": "The first one will be {name}.docx",
  "create": "Create document", "save": "Save files", "saving": "Saved {done} of {total}", "saved": "1 file saved|{count} files saved", "stop": "Stop", "noFields": "The letter has no fields yet",
  "result": "{title}, merged", "failed": "It could not be finished", "bad": "This file could not be read", "xls": "This is an old .xls Excel file. Save it as .xlsx and choose it again", "large": "The list is too large", "empty": "The list is empty",
};
declare module "@/app/i18n" {
  interface Messages { merge: typeof es }
}
registerMessages("merge", { es, en });
