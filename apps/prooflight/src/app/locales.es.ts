export const app = {
  menu: "Menú de Prooflight", minimize: "Minimizar", maximize: "Maximizar", restore: "Restaurar", closeWindow: "Cerrar",
  tabs: "PDF abiertos", newTab: "Abrir un PDF", closeTab: "Cerrar {name}", unsaved: "Cambios sin guardar", allTabs: "Todos los PDF abiertos",
  tools: "Herramientas", search: "Todas las acciones", dismiss: "Cerrar aviso", notices: "Avisos",
  palettePlaceholder: "Busca una acción, un apartado o una página", actions: "Acciones", places: "En el documento", nothing: "Nada con ese nombre. Prueba con otra palabra.",
  goPage: "Ir a la página {at}",
  open: "Abrir…", recent: "Recientes", noRecent: "Aún no has abierto ningún archivo", save: "Guardar", saveAs: "Guardar como…", print: "Imprimir…",
  close: "Cerrar PDF", showInFolder: "Mostrar en la carpeta", nextTab: "PDF siguiente", previousTab: "PDF anterior",
  undo: "Deshacer", redo: "Rehacer", theme: "Cambiar entre claro y oscuro", nextArea: "Ir a la zona siguiente",
  saving: "Guardando…", jobAt: "{what}, página {at} de {total}", jobStop: "Detener", jobStopping: "Deteniendo…", dark: "Oscuro", light: "Claro", page: "Página {at} de {total}",
  emptyTitle: "Abre un PDF para empezar", emptyText: "También puedes soltar aquí uno o varios archivos.", openButton: "Abrir un PDF",
};
export const files = {
  pdfs: "PDF",
  unsavedTitle: "¿Guardar los cambios de {name}?", unsavedText: "Si no los guardas, se pierden.", dontSave: "No guardar", saveAs: "Guardar como…", overwrite: "Sobrescribir",
  changedTitle: "{name} ha cambiado en el disco", changedText: "Otro programa lo ha modificado desde que lo abriste. Si lo sobrescribes, esos cambios se pierden.",
  saveFailedTitle: "No se ha guardado {name}", openFailed: "No se ha abierto {name}. {reason}", saveFailed: "No se ha guardado {name}. {reason}",
  notOpened: "No se han abierto {count} archivos.", moreFiles: "uno más|{count} más",
  openInUse: "Otro programa lo tiene abierto y no deja leerlo. Ciérralo allí e inténtalo de nuevo.", openDenied: "No tienes permiso para leerlo.",
  externalChanged: "Otro programa ha cambiado este archivo.", externalRemoved: "Este archivo ya no está en su carpeta. Guárdalo para no perderlo.",
  reload: "Volver a cargar", reloadTitle: "¿Volver a cargar {name}?", reloadText: "Perderás los cambios que no has guardado.", reloadFailed: "No se ha vuelto a cargar {name}. {reason}",
  readOnly: "Este archivo es de solo lectura. Para conservar tus cambios, guarda una copia.", inUse: "Este archivo está abierto en otro programa. Podrás guardar una copia con otro nombre.",
  recoverTitle: "Hay trabajo sin guardar", recoverText: "Prooflight se cerró antes de guardar estos PDF. Los que no marques se conservan para la próxima vez.",
  recover: "Recuperar", discard: "Descartar", later: "Ahora no", recovered: "recuperado", keep: "Conservar",
  recoveredCopy: "Es la copia recuperada, con los cambios que no se guardaron. {name} está abierto en otra pestaña.",
  discardTitle: "¿Descartar esta copia?|¿Descartar estas {count} copias?", discardText: "Se borran para siempre, con los cambios que no se guardaron.",
  retry: "Reintentar", slowSave: "{name} se está guardando todavía. No cierres Prooflight.", unexpected: "Algo ha fallado. {reason}",
  autosaveFailed: "No se puede guardar la copia de recuperación. Guarda el PDF a mano. {reason}", editFailed: "No se ha hecho el cambio. {reason}",
  passwordTitle: "Este PDF tiene contraseña", passwordText: "Escríbela para abrir {name}.", password: "Contraseña", passwordWrong: "Esa no es. Prueba otra vez.", passwordOpen: "Abrir",
  relock: "La contraseña nueva que pusiste no se guarda en la copia de recuperación. Vuelve a ponerla antes de guardar.",
  xfa: "Este formulario es de un tipo antiguo de Adobe (XFA). Aquí se ve su versión sencilla.",
  lostTitle: "Al guardar {name} se pierde algo", lostText: "El archivo que tienes en el disco lo conserva mientras no lo sustituyas.", saveAnyway: "Guardar así", saveCopy: "Guardar una copia…",
  saved: "Guardado, {size}.", savedLost: "Guardado, {size}. {lost}",
};
export const error = {
  notFound: "El archivo no existe o se ha movido.", inUse: "Otro programa tiene abierto el archivo. Ciérralo allí o guarda una copia con otro nombre.",
  readOnly: "El archivo es de solo lectura. Guarda una copia con otro nombre.", accessDenied: "No tienes permiso para escribir ahí. Elige otra carpeta.",
  diskFull: "No queda espacio en el disco.", copyKept: "El archivo no se ha podido reemplazar. Lo que has guardado está en {path}.",
  changedOnDisk: "Otro programa ha cambiado el archivo.", alreadyOpen: "Ese archivo ya está abierto en otra pestaña.",
  passwordProtected: "Tiene contraseña.", notPdf: "No es un PDF.", notPicture: "Solo se pueden usar imágenes JPEG y PNG.", forbidden: "Quien protegió el archivo no lo permite. Ábrelo con la contraseña de propietario para poder hacerlo.",
  refused: "Con este archivo no se puede hacer sin estropearlo, así que se queda como estaba.", engine: "El archivo no se ha podido leer entero.",
  damaged: "El archivo está dañado.", tooLarge: "El archivo es demasiado grande.", unsupportedFormat: "Prooflight guarda en PDF. Usa la extensión .pdf.",
  closed: "El PDF ya está cerrado.", stopped: "Se ha detenido.", busy: "Aún está con otra tarea de este PDF. Espera a que acabe o detenla.", notWritten: "El disco no ha guardado bien el archivo. Prueba en otra carpeta.",
  blockedLink: "Solo se abren direcciones web, de correo y de teléfono.", noProgram: "Este equipo no tiene ningún programa para abrir archivos de Word.", noDialog: "Windows no ha podido mostrar su ventana.", noReader: "Windows no tiene en este equipo ningún idioma con el que leer imágenes. Añade uno en Configuración, en Hora e idioma.", unknown: "Ha ocurrido un error.",
};
/** What people call things, for the palette. */
export const words = {
  open: "cargar, archivo, documento", save: "grabar", saveAs: "copia, exportar, renombrar", print: "impresora, papel", theme: "modo oscuro, modo claro, noche",
  find: "localizar, texto, palabra", zoom: "ampliar, reducir, aumentar, tamaño, zum", goTo: "ir a, número, seleccionar páginas, elegir",
  copy: "texto, portapapeles", all: "marcar todo", found: "Resultado {name}",
};
/** Why something cannot be used now, in a few words. */
export const why = {
  now: "Ahora no se puede", busy: "Aún está con otra tarea", undo: "No hay nada que deshacer", redo: "No hay nada que rehacer", tab: "Solo hay un PDF abierto", saved: "Aún no se ha guardado",
  text: "Selecciona texto primero", print: "El archivo no permite imprimirlo", copy: "El archivo no permite copiar su texto", found: "No hay nada buscado", change: "El archivo no permite cambiarlo", pages: "El archivo no permite cambiar sus páginas", chosen: "Elige páginas primero", shrunk: "No está reducido", owner: "Hace falta la contraseña de propietario", unlocked: "No tiene contraseña", note: "El archivo no permite añadir notas", sign: "No hay ninguna guardada", open: "Abre un PDF primero",
};
export const read = {
  document: "Documento", line: "Línea del documento", page: "Página", pageOf: "Página {at}", pageAnd: "Página {at}, {head}", of: "de {total}", goTo: "Ir a una página",
  goLong: "Ir a una página", hint: "Escribe el número y pulsa Intro.", text: "Texto", copy: "Copiar", copied: "Copiado", all: "Seleccionar todo el texto", findThis: "Buscar este texto", findIt: "Buscarlo",
  zoomIn: "Acercar", zoomOut: "Alejar", zoomFit: "Ajustar al ancho", next: "Página siguiente", previous: "Página anterior", first: "Primera página", last: "Última página",
  signed: "Con firma digital", signedBefore: "La firma digital cubre la versión de antes", signedLost: "La firma digital se perderá al guardar", locked: "Con contraseña",
  failed: "Esta página no se puede dibujar.", tooMuch: "Es demasiado texto para copiarlo de una vez. Copia menos páginas.",
};
export const find = {
  title: "Buscar en el documento", short: "Buscar", field: "Busca una palabra", previous: "Anterior", next: "Siguiente", close: "Cerrar la búsqueda",
  position: "{at} de {total}", none: "Nada", two: "Escribe al menos dos letras.", nothing: "No sale \"{words}\".", scanned: "Esta página es una imagen, y para buscar en ella hay que reconocer su texto.",
  looking: "Buscando…", see: "Ver la única|Ver las {count}", limit: "Hay más de {count} resultados. Se muestran los primeros.",
};
/** What a saved file no longer has. */
export const lost = {
  signatures: "Se pierde la firma digital.|Se pierden {count} firmas digitales.", before: "La firma digital sigue ahí, pero solo cubre la versión de antes de tus cambios.",
  archive: "Deja de cumplir el estándar de archivo (PDF/A).", repaired: "El archivo estaba dañado y se escribe reparado.", properties: "Se pierden el título, el autor y las demás propiedades del archivo dañado.", calculated: "Los campos que se calculan o comprueban solos se quedan como están.",
  xfa: "Se pierde la versión antigua de Adobe del formulario (XFA).", font: "Algunas letras no están en la fuente del formulario y otros visores las pueden dibujar distintas.", rights: "Se pierden los permisos especiales para Adobe Reader.",
  scripts: "Se pierden los programas que llevaba dentro el archivo.", extras: "Se quitan datos privados de otros programas.", detail: "Se pierde detalle en una imagen.|Se pierde detalle en {count} imágenes.",
  kept: "Una imagen se queda como estaba.|{count} imágenes se quedan como estaban.", size: "No se llega al tamaño que has pedido.", unchecked: "El original no se puede leer entero, así que el resultado no se ha podido comparar.",
  password: "La contraseña es la del archivo que abriste, si la tenía.", portfolio: "Lo que llevaba dentro el portafolio queda como archivos adjuntos.", bookmarks: "Se quita un marcador que llevaba a una página que ya no está.|Se quitan {count} marcadores que llevaban a páginas que ya no están.",
  links: "Se quita un enlace que llevaba a una página que ya no está.|Se quitan {count} enlaces que llevaban a páginas que ya no están.", fields: "Algunos campos con el mismo nombre en los dos archivos cambian de nombre.", copied: "Los campos de la página duplicada llevan otro nombre, para rellenarse aparte.", looks: "Algunos campos se pueden ver distintos en otros programas.", tags: "Solo una parte lleva etiquetas para lectores de pantalla.",
  other: "Cambia algo más ({text}).",
};
/** All the pages together, to put them in order. */
export const table = {
  name: "Páginas del documento", see: "Ver todas las páginas", seeWords: "mesa, miniaturas, organizar, ordenar, alejar", short: "Páginas", pages: "1 página|{count} páginas", these: "la página {list}|las páginas {list}", two: "{a} y {b}", range: "{a} a {b}",
  atStart: "al principio", atEnd: "al final", after: "detrás de la {at}",
  join: "Unir otro PDF…", joinShort: "Unir", joinWords: "juntar, combinar, añadir, insertar, fusionar", joinHere: "Unir a este documento", joinDisk: "Un PDF del equipo…", joinHint: "También puedes arrastrar su pestaña, o un archivo, hasta la página.",
  joined: "{name} ya está dentro, {place}. Ahora son {total}.", notJoined: "No se ha unido {name}. {reason}",
  takeOut: "Sacar a un PDF nuevo", takeOutShort: "Sacar a otro PDF", takeOutWords: "separar, dividir, extraer, partir", outName: "{name}, {list}", out: "Aquí están {these} de {name}. Allí siguen también.", removeThere: "Quitarlas de {name}", removedThere: "Ya no están en {name}. Allí puedes deshacerlo.",
  turnR: "Girar a la derecha", turnL: "Girar a la izquierda", turnWords: "rotar, voltear, orientación", remove: "Quitar páginas", removeShort: "Quitar", removeNow: "Quitar la página actual", removeWords: "borrar, eliminar, suprimir", removed: "Quitada {these}.|Quitadas {these}.", notAll: "Un PDF tiene que tener al menos una página.",
  copy: "Duplicar páginas", copyWords: "repetir, copiar página", up: "Mover antes", down: "Mover después", print: "Imprimir estas páginas", none: "Dejar de elegir", hits: "Elegir las páginas donde sale", hitsShort: "Elegir estas páginas",
  field: "Páginas elegidas", trayFiles: "Suelta aquí para abrirlo aparte", traySheets: "Suelta aquí para sacarlas a un PDF nuevo",
  carrySheets: "Suéltalas entre dos páginas para ponerlas ahí. Con Ctrl se copian.", carryTo: "Se ponen {place}.", joinTo: "{name} entra {place}.", carryJoin: "Lleva {name} hasta el hueco donde quieres que entre.", carryHands: "Elige el hueco con el ratón o con las flechas y pulsa Intro.", yourFile: "tu archivo", cancel: "lo cancela",
};
export const shrink = {
  short: "Reducir", long: "Reducir el tamaño", words: "comprimir, optimizar, pesar menos, aligerar", off: "Volver al tamaño original", level: "Cuánto se reduce", light: "Ligera", medium: "Media", strong: "Fuerte",
  under: "Hasta", underLong: "Peso máximo en MB", original: "Original", result: "Resultado", working: "Calculando", curtain: "Cortina entre el original y el resultado", apply: "Aplicar",
  noMore: "Más no se puede sin estropear las fotos.", already: "Este PDF ya es ligero.", done: "De {before} a {after} cuando lo guardes.", failed: "No se ha podido reducir. {reason}",
};
/** Pictures into a PDF, pages into pictures and the password. */
export const make = {
  pictures: "Imágenes", both: "PDF e imágenes", fromPictures: "Crear un PDF con imágenes…", fromWords: "convertir, foto, jpg, png, escanear", toPictures: "Guardar páginas como imagen…", toWords: "convertir, exportar, jpg, png, foto",
  made: "Una página por imagen. Cambia el orden desde Páginas.", notMade: "No se ha creado el PDF. {reason}", saved: "Imagen guardada.|{count} imágenes guardadas.", notSaved: "No se han guardado las imágenes. {reason}",
  lock: "Poner contraseña…", unlock: "Quitar la contraseña", lockWords: "proteger, cifrar, bloquear, desbloquear, clave, seguridad", lockTitle: "Poner una contraseña", lockAgain: "Cambiar la contraseña", lockText: "Hará falta para abrir el PDF. Guárdala bien, porque sin ella nadie podrá abrirlo, tampoco tú.",
  lockSame: "Repite la contraseña", lockWrong: "No es la misma.", lockDo: "Poner contraseña", locked: "El PDF pedirá la contraseña cuando lo guardes.", unlocked: "El PDF se abrirá sin contraseña cuando lo guardes.",
};
export const mark = {
  do: "Resaltar", doUnder: "Subrayar", doStrike: "Tachar", doComment: "Comentar", loose: "Poner una nota en la página", words: "marcar, rotulador, subrayado, tachado", wordsComment: "nota, anotar, observación", color: "Color de resaltar",
  highlight: "Resaltado", underline: "Subrayado", strike: "Tachado", comment: "Nota", ink: "Firma", text: "Texto", shape: "Dibujo", write: "Escribe un comentario", remove: "Quitar", removeLong: "Quitar la marca",
  water: "Agua", coral: "Coral", lilac: "Lila", grey: "Gris",
};
export const sign = {
  short: "Firmar", long: "Firmar a mano", words: "firma, rúbrica, dibujar", where: "Firma con el ratón o el lápiz donde quieras, sobre la página.", goOn: "Sigue firmando, o pulsa Intro para dejarla.", done: "Listo",
  last: "Usar la última firma", lastShort: "Usar la última", again: "Borrar y empezar otra vez", againShort: "Empezar otra vez", move: "Arrástrala para colocarla, o usa las flechas.", more: "Más grande", less: "Más pequeña", nudge: "Mover", forget: "Olvidar la última firma",
  tooShort: "Eso es muy corto para ser una firma. Sigue firmando.",
};
/** The text of pages that are only a picture. */
export const scan = {
  do: "Reconocer el texto", words: "ocr, escaneo, escanear, escaneado, buscar, copiar, imagen", doing: "Reconociendo el texto",
  offer: "Esta página es una imagen. Si reconoces su texto podrás buscarlo y copiarlo.", offerFind: "Esta página es una imagen. Si reconoces su texto podrás buscar en él.",
  done: "Ya se puede buscar y copiar el texto de una página.|Ya se puede buscar y copiar el texto de {count} páginas.",
  doneFind: "Ya se puede buscar en el texto de una página. El archivo no permite copiarlo.|Ya se puede buscar en el texto de {count} páginas. El archivo no permite copiarlo.", left: "Queda una sin reconocer.|Quedan {count} sin reconocer.",
  empty: "No hay texto en {these}.", failed: "No se ha podido leer {these}.|No se han podido leer {these}.",
  nothing: "Ninguna página es solo una imagen, así que no hay texto que reconocer.", notDone: "No se ha reconocido el texto. {reason}",
  missing: "El texto parece estar en {language}, que Windows no sabe leer en este equipo, y puede tener fallos. Añade ese idioma en Configuración, en Hora e idioma, deshaz esto y repítelo.",
  signedTitle: "Este PDF lleva una firma digital", signedText: "Si reconoces el texto, el archivo cambia y la firma solo cubrirá la versión de antes.", anyway: "Reconocer el texto",
};
/** A PDF as a Word document. `pages`, `see`: at which pages each thing happens. */
export const word = {
  short: "Pasar a Word", words: "convertir, docx, editar, exportar, documento", doing: "Pasando a Word", saved: "{name} guardado, {size}.",
  open: "Abrir", failed: "No se ha pasado a Word. {reason}", inUse: "{name} está abierto en Word o en otro programa. Ciérralo allí e inténtalo de nuevo.", again: "Reintentar", other: "Guardar con otro nombre", ending: "El archivo tiene que terminar en .docx.",
  notOpened: "No se ha abierto {name}. {reason}", at: "página {list}|páginas {list}", more: "{count} más", line: "{what} ({pages}).",
  unread: "Sin pasar, porque no se puede leer", recognised: "Texto leído de un escaneo, sin sus fotos ni firmas y quizá sin lo escrito a mano, revísalo", scan: "Como imagen, porque no se le ha podido leer texto", drawing: "Dibujos, como imagen", turned: "Texto girado, que queda recto", hidden: "Texto oculto, que no se pasa",
  background: "Fondo de la página, que no se pasa", equation: "Fórmulas, como imagen", notes: "Notas, marcas y firmas, que no se pasan", cut: "Parte del contenido, que falta", lineNumbers: "Números de línea, que no se pasan", letters: "Alguna letra que falta o cambia, revísalo",
  missing: "El texto parece estar en {language}, que Windows no sabe leer en este equipo, y puede tener fallos. Añade ese idioma en Configuración, en Hora e idioma, y vuelve a pasarlo.",
};
