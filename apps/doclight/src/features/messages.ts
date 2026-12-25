/** Names of the commands. The text of each panel loads with it. */
import { registerMessages } from "@/app/i18n";

const es = {
  "find": "Buscar", "find.replace": "Buscar y reemplazar", "find.next": "Buscar siguiente", "find.previous": "Buscar anterior",
  "comment.add": "Comentar", "comment.reply": "Responder al comentario", "comment.resolve": "Resolver comentario", "comment.delete": "Eliminar comentario",
  "comment.showResolved": "Mostrar comentarios resueltos",
  "review.next": "Siguiente comentario o cambio", "review.previous": "Comentario o cambio anterior", "review.suggest": "Sugerir cambios",
  "review.accept": "Aceptar cambio", "review.reject": "Rechazar cambio", "review.acceptAll": "Aceptar todos los cambios",
  "review.rejectAll": "Rechazar todos los cambios",
};
const en: Record<keyof typeof es, string> = {
  "find": "Find", "find.replace": "Find and replace", "find.next": "Find next", "find.previous": "Find previous",
  "comment.add": "Comment", "comment.reply": "Reply to comment", "comment.resolve": "Resolve comment", "comment.delete": "Delete comment",
  "comment.showResolved": "Show resolved comments",
  "review.next": "Next comment or change", "review.previous": "Previous comment or change", "review.suggest": "Suggest changes",
  "review.accept": "Accept change", "review.reject": "Reject change", "review.acceptAll": "Accept all changes",
  "review.rejectAll": "Reject all changes",
};
declare module "@/app/i18n" {
  interface Messages { features: typeof es }
}
registerMessages("features", { es, en });
