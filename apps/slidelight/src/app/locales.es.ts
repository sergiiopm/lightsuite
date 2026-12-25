export const app = {
  menu: "Menú de Slidelight", minimize: "Minimizar", maximize: "Maximizar", restore: "Restaurar", closeWindow: "Cerrar",
  tabs: "Presentaciones abiertas", newTab: "Presentación nueva", closeTab: "Cerrar {name}", unsaved: "Cambios sin guardar", allTabs: "Todas las presentaciones",
  tools: "Herramientas", search: "Buscar acción", dismiss: "Cerrar aviso", notices: "Avisos",
  palettePlaceholder: "Busca una acción o una diapositiva", actions: "Acciones", slides: "Diapositivas", nothing: "Nada con ese nombre. Prueba con otra palabra.",
  new: "Presentación nueva", open: "Abrir…", recent: "Recientes", noRecent: "Aún no has abierto ningún archivo", save: "Guardar", saveAs: "Guardar como…",
  close: "Cerrar presentación", showInFolder: "Mostrar en la carpeta", nextTab: "Presentación siguiente", previousTab: "Presentación anterior",
  undo: "Deshacer", redo: "Rehacer", bold: "Negrita", italic: "Cursiva", bullets: "Viñetas", numbers: "Numeración", indentMore: "Aumentar nivel", indentLess: "Reducir nivel",
  boldLetter: "N", italicLetter: "K",
  newSlide: "Diapositiva nueva", duplicate: "Duplicar diapositiva", deleteSlide: "Eliminar diapositiva", hideSlide: "Ocultar o mostrar al presentar", hiddenSlide: "Oculta al presentar", slideUp: "Subir diapositiva", slideDown: "Bajar diapositiva",
  lineUp: "Subir línea", lineDown: "Bajar línea", nextSlide: "Diapositiva siguiente", previousSlide: "Diapositiva anterior", script: "Mostrar u ocultar el guion", list: "Mostrar u ocultar las diapositivas", theme: "Cambiar entre claro y oscuro",
  auto: "Automática", autoTip: "La composición sigue al texto", present: "Presentar", presentTip: "Presentar desde el principio", presentHere: "Presentar desde esta diapositiva",
  nextArea: "Ir a la zona siguiente",
  slide: "Diapositiva {at} de {total}", saving: "Guardando…", dark: "Oscuro", light: "Claro",
  slideName: "Diapositiva {at}", untitled: "Sin título",
};
export const script = {
  label: "Guion", title: "Título", note: "Notas para quien presenta", full: "Es demasiado texto para una diapositiva. Quita algo o pártela en dos.",
  picture: "Imagen", chart: "Gráfico", table: "Tabla", shape: "Forma", group: "Grupo", object: "Objeto",
};
export const stage = {
  live: "Diapositiva", compositions: "Composición", compositionOf: "Composición {name}", cover: "Portada", titleText: "Título y texto", columns: "Columnas", figure: "Dato", quote: "Cita", picture: "Con imagen", photo: "Imagen grande", table: "Tabla", byHand: "A mano",
  fonts: "Este PC no tiene la fuente {names}. Se ve con otra parecida, así que las líneas pueden acabar en otro sitio que en PowerPoint.|Este PC no tiene las fuentes {names}. Se ven con otras parecidas, así que las líneas pueden acabar en otro sitio que en PowerPoint.",
  moreFonts: "{count} más",
  undrawn: "Un gráfico u objeto no se dibuja aquí. Se conserva en el archivo y PowerPoint lo muestra.|{count} gráficos u objetos no se dibujan aquí. Se conservan en el archivo y PowerPoint los muestra.",
  notes: "Notas", notesEmpty: "Escribe las notas de esta diapositiva", failed: "Esta diapositiva no se puede dibujar. Al guardar se conserva como está.", broken: "Dañada", moreSlides: "una más|{count} más", damagedSlides: "La diapositiva {list} está dañada. Las demás funcionan. Al presentar se salta y al guardar se conserva como está.|Las diapositivas {list} están dañadas. Las demás funcionan. Al presentar se saltan y al guardar se conservan como están.",
  missing: "Al archivo le falta {names}. Se ve lo que hay, y al guardar no se pierde nada.", missing_layout: "el diseño de alguna diapositiva", missing_theme: "su tema de colores y fuentes", missing_picture: "alguna imagen", missing_linked: "alguna imagen enlazada de fuera", damaged: "Esta diapositiva está dañada y no se puede mostrar. Al guardar se conserva como está.",
  emptyTitle: "Haz clic para escribir un título", emptyText: "Haz clic para escribir",
  insert: "Insertar", insertOf: "Insertar {name}", textBox: "Cuadro de texto", rect: "Rectángulo", roundRect: "Rectángulo redondeado", ellipse: "Elipse", triangle: "Triángulo", rightArrow: "Flecha gruesa",
  line: "Línea", arrow: "Línea con flecha", align: "Alinear", order: "Ordenar",
  alignLeft: "Alinear a la izquierda", alignCentre: "Centrar en horizontal", alignRight: "Alinear a la derecha", alignTop: "Alinear arriba", alignMiddle: "Centrar en vertical", alignBottom: "Alinear abajo",
  spreadAcross: "Distribuir en horizontal", spreadDown: "Distribuir en vertical", front: "Traer al frente", forward: "Traer adelante", backward: "Enviar atrás", back: "Enviar al fondo",
  group: "Agrupar", ungroup: "Desagrupar", copy: "Duplicar", remove: "Eliminar", noCopy: "Un objeto incrustado o un control no se puede copiar.", copyFailed: "No se ha podido copiar.",
  end: "Fin de la presentación", ended: "Avanza o pulsa Esc para salir",
};
export const files = {
  presentations: "Presentaciones", name: "Presentación {number}",
  unsavedTitle: "¿Guardar los cambios de {name}?", unsavedText: "Si no los guardas, se pierden.", dontSave: "No guardar", saveAs: "Guardar como…", overwrite: "Sobrescribir",
  changedTitle: "{name} ha cambiado en el disco", changedText: "Otro programa la ha modificado desde que la abriste. Si la sobrescribes, esos cambios se pierden.",
  saveFailedTitle: "No se ha guardado {name}", openFailed: "No se ha abierto {name}. {reason}", saveFailed: "No se ha guardado {name}. {reason}",
  notOpened: "No se han abierto {count} archivos.", moreFiles: "uno más|{count} más",
  openInUse: "Otro programa la tiene abierta y no deja leerla. Ciérrala allí e inténtalo de nuevo.", openDenied: "No tienes permiso para leerla.",
  externalChanged: "Otro programa ha cambiado este archivo.", externalRemoved: "Este archivo ya no está en su carpeta. Guárdalo para no perderlo.",
  reload: "Volver a cargar", reloadTitle: "¿Volver a cargar {name}?", reloadText: "Perderás los cambios que no has guardado.", reloadFailed: "No se ha vuelto a cargar {name}. {reason}",
  readOnly: "Este archivo es de solo lectura. Para conservar tus cambios, guarda una copia.", inUse: "Este archivo está abierto en otro programa. Podrás guardar una copia con otro nombre.",
  recoverTitle: "Hay trabajo sin guardar", recoverText: "Slidelight se cerró antes de guardar estas presentaciones. Las que no marques se conservan para la próxima vez.",
  recover: "Recuperar", discard: "Descartar", later: "Ahora no", recovered: "recuperada", keep: "Conservar",
  recoveredCopy: "Es la copia recuperada, con los cambios que no se guardaron. {name} está abierta en otra pestaña.",
  discardTitle: "¿Descartar esta copia?|¿Descartar estas {count} copias?", discardText: "Se borran para siempre, con los cambios que no se guardaron.",
  retry: "Reintentar", slowSave: "{name} se está guardando todavía. El disco tarda en responder. No cierres Slidelight.", unexpected: "Algo ha fallado. {reason}",
  autosaveFailed: "No se puede guardar la copia de recuperación. Guarda la presentación a mano. {reason}", editFailed: "No se ha hecho el cambio. {reason}",
};
export const error = {
  notFound: "El archivo no existe o se ha movido.", inUse: "Otro programa tiene abierto el archivo. Ciérralo allí o guarda una copia con otro nombre.",
  readOnly: "El archivo es de solo lectura. Guarda una copia con otro nombre.", accessDenied: "No tienes permiso para escribir ahí. Elige otra carpeta.",
  diskFull: "No queda espacio en el disco.", copyKept: "El archivo no se ha podido reemplazar. Lo que has guardado está en {path}.",
  changedOnDisk: "Otro programa ha cambiado el archivo.", alreadyOpen: "Ese archivo ya está abierto en otra pestaña.",
  passwordProtected: "Tiene contraseña. Ábrela en PowerPoint y guárdala sin ella.", legacyFormat: "Es una presentación antigua (.ppt). Guárdala como .pptx en PowerPoint.",
  notPptx: "No es una presentación de PowerPoint.", damaged: "El archivo está dañado.", missingPart: "Al archivo le falta una parte ({path}).", tooLarge: "El archivo es demasiado grande.",
  unsupportedFormat: "Slidelight guarda cada archivo con el tipo que tenía.", missingImage: "Falta una imagen.",
  closed: "La presentación ya está cerrada.", notWritten: "El disco no ha guardado bien el archivo. Prueba en otra carpeta.",
  blockedLink: "Solo se abren direcciones web, de correo y de teléfono.", noDialog: "Windows no ha podido mostrar la ventana para elegir el archivo.", notTaken: "Lo último que escribiste no se ha podido añadir.", unknown: "Ha ocurrido un error.",
};
/** What people call things, for the palette. */
export const words = {
  find: "sustituir, cambiar, localizar, texto", found: "Resultado {name}",
  new: "crear, documento", open: "cargar, archivo", save: "grabar", saveAs: "copia, exportar, renombrar", bullets: "lista, puntos", numbers: "lista numerada", newSlide: "añadir, insertar, página",
  duplicate: "copiar diapositiva", deleteSlide: "borrar, quitar", hideSlide: "diapositiva oculta, saltar", present: "pantalla completa, proyectar, reproducir", presentHere: "pantalla completa, proyectar", theme: "modo oscuro, modo claro, noche",
  compose: "composición, diseño, plantilla", auto: "composición automática, diseño", script: "texto, panel",
  insert: "añadir, dibujar, forma, figura, caja", align: "colocar, posición, repartir", order: "capa, delante, detrás", copy: "copiar forma", remove: "borrar forma, quitar",
};
export const sections = {
  new: "Sección nueva aquí", rename: "Cambiar el nombre de la sección", remove: "Quitar sección", removeTip: "Quitar la sección y dejar sus diapositivas", up: "Subir sección", down: "Bajar sección",
  name: "Nombre de la sección", untitled: "Sección sin título", first: "Sección predeterminada", words: "apartado, capítulo, grupo de diapositivas",
};
