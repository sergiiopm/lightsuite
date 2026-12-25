/** Names of the commands. The text of each panel loads with it. */
import { registerMessages } from "@/app/i18n";

const es = {
  "find": "Buscar", "find.replace": "Buscar y reemplazar", "find.next": "Buscar siguiente", "find.previous": "Buscar anterior",
  "comment.add": "Comentar", "comment.reply": "Responder al comentario", "comment.resolve": "Resolver comentario", "comment.delete": "Eliminar comentario",
  "comment.showResolved": "Mostrar comentarios resueltos",
  "review.next": "Siguiente comentario o cambio", "review.previous": "Comentario o cambio anterior", "review.suggest": "Sugerir cambios",
  "review.accept": "Aceptar cambio", "review.reject": "Rechazar cambio", "review.acceptAll": "Aceptar todos los cambios",
  "review.rejectAll": "Rechazar todos los cambios",
  "insert.link": "Enlace", "insert.unlink": "Quitar enlace", "insert.toc": "Tabla de contenido", "insert.caption": "Título de figura o tabla", "insert.bookmark": "Marcador",
  "insert.crossReference": "Referencia cruzada", "insert.symbol": "Símbolo", "insert.date": "Fecha y hora", "insert.nonBreakingHyphen": "Guion de no separación",
  "insert.softHyphen": "Guion opcional", "fields.update": "Actualizar campos e índice", "image.crop": "Recortar", "image.alt": "Texto alternativo", "image.layout": "Tamaño y posición",
  "image.replace": "Cambiar imagen", "shape.format": "Formato de la forma", "table.properties": "Propiedades de la tabla",
  "format.font": "Fuente y efectos", "format.paragraph": "Párrafo", "format.tabs": "Tabulaciones", "format.borders": "Bordes y sombreado", "format.styles": "Gestionar estilos",
  "format.styleNew": "Crear estilo", "format.styleUpdate": "Igualar el estilo a la selección", "format.lists": "Lista multinivel",
  "page.setup": "Configurar página", "page.columns": "Columnas", "page.section": "Sección y números de página",
  "insert.equation": "Ecuación", "equation.edit": "Editar ecuación",
  "file.templates": "Nuevo desde plantilla", "file.merge": "Combinar correspondencia", "file.settings": "Ajustes", "tools.wordCount": "Recuento de palabras",
};
const en: Record<keyof typeof es, string> = {
  "find": "Find", "find.replace": "Find and replace", "find.next": "Find next", "find.previous": "Find previous",
  "comment.add": "Comment", "comment.reply": "Reply to comment", "comment.resolve": "Resolve comment", "comment.delete": "Delete comment",
  "comment.showResolved": "Show resolved comments",
  "review.next": "Next comment or change", "review.previous": "Previous comment or change", "review.suggest": "Suggest changes",
  "review.accept": "Accept change", "review.reject": "Reject change", "review.acceptAll": "Accept all changes",
  "review.rejectAll": "Reject all changes",
  "insert.link": "Link", "insert.unlink": "Remove link", "insert.toc": "Table of contents", "insert.caption": "Caption", "insert.bookmark": "Bookmark",
  "insert.crossReference": "Cross reference", "insert.symbol": "Symbol", "insert.date": "Date and time", "insert.nonBreakingHyphen": "Non-breaking hyphen",
  "insert.softHyphen": "Optional hyphen", "fields.update": "Update fields and contents", "image.crop": "Crop", "image.alt": "Alt text", "image.layout": "Size and position",
  "image.replace": "Replace image", "shape.format": "Shape format", "table.properties": "Table properties",
  "format.font": "Font and effects", "format.paragraph": "Paragraph", "format.tabs": "Tab stops", "format.borders": "Borders and shading", "format.styles": "Manage styles",
  "format.styleNew": "Create style", "format.styleUpdate": "Match the style to the selection", "format.lists": "Multilevel list",
  "page.setup": "Page setup", "page.columns": "Columns", "page.section": "Section and page numbers",
  "insert.equation": "Equation", "equation.edit": "Edit equation",
  "file.templates": "New from template", "file.merge": "Mail merge", "file.settings": "Settings", "tools.wordCount": "Word count",
};
declare module "@/app/i18n" {
  interface Messages { features: typeof es }
}
registerMessages("features", { es, en });
