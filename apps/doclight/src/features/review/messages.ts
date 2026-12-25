import { registerMessages } from "@/app/i18n";

const es = {
  notes: "Comentarios y cambios", reply: "Responder", resolve: "Resolver", reopen: "Reabrir", accept: "Aceptar", reject: "Rechazar",
  actions: "Más acciones", edit: "Editar", delete: "Eliminar", save: "Guardar", comment: "Comentar", placeholder: "Escribe un comentario",
  replyPlaceholder: "Escribe una respuesta", resolved: "Resuelto", inserted: "Inserta", deleted: "Elimina", format: "Cambia el formato",
  newParagraph: "Párrafo nuevo", joined: "Une los párrafos", newRow: "Fila nueva", deletedRow: "Elimina la fila", object: "Objeto",
  yesterday: "ayer", unknown: "Sin nombre", yourName: "Tu nombre", signHint: "Firma lo que comentas y cambias",
};
const en: Record<keyof typeof es, string> = {
  notes: "Comments and changes", reply: "Reply", resolve: "Resolve", reopen: "Reopen", accept: "Accept", reject: "Reject",
  actions: "More actions", edit: "Edit", delete: "Delete", save: "Save", comment: "Comment", placeholder: "Write a comment",
  replyPlaceholder: "Write a reply", resolved: "Resolved", inserted: "Inserts", deleted: "Deletes", format: "Changes the formatting",
  newParagraph: "New paragraph", joined: "Joins the paragraphs", newRow: "New row", deletedRow: "Deletes the row", object: "Object",
  yesterday: "yesterday", unknown: "No name", yourName: "Your name", signHint: "Signs your comments and changes",
};
declare module "@/app/i18n" {
  interface Messages { review: typeof es }
}
registerMessages("review", { es, en });
