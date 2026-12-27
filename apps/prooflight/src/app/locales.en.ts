export const app = {
  menu: "Prooflight menu", minimize: "Minimize", maximize: "Maximize", restore: "Restore", closeWindow: "Close",
  tabs: "Open PDFs", newTab: "Open a PDF", closeTab: "Close {name}", unsaved: "Unsaved changes", allTabs: "All open PDFs",
  tools: "Tools", search: "All actions", dismiss: "Close notice", notices: "Notices",
  palettePlaceholder: "Search for an action, a heading or a page", actions: "Actions", places: "In the document", nothing: "Nothing with that name. Try another word.",
  goPage: "Go to page {at}",
  open: "Open…", recent: "Recent", noRecent: "You have not opened any file yet", save: "Save", saveAs: "Save as…", print: "Print…",
  close: "Close PDF", showInFolder: "Show in folder", nextTab: "Next PDF", previousTab: "Previous PDF",
  undo: "Undo", redo: "Redo", theme: "Switch between light and dark", nextArea: "Go to the next area",
  saving: "Saving…", jobAt: "{what}, page {at} of {total}", jobStop: "Stop", jobStopping: "Stopping…", dark: "Dark", light: "Light", page: "Page {at} of {total}",
  emptyTitle: "Open a PDF to start", emptyText: "You can also drop one or more files here.", openButton: "Open a PDF",
};
export const files = {
  pdfs: "PDF",
  unsavedTitle: "Save the changes to {name}?", unsavedText: "If you do not save them, they are lost.", dontSave: "Don't save", saveAs: "Save as…", overwrite: "Overwrite",
  changedTitle: "{name} has changed on the disk", changedText: "Another program has changed it since you opened it. If you overwrite it, those changes are lost.",
  saveFailedTitle: "{name} was not saved", openFailed: "{name} was not opened. {reason}", saveFailed: "{name} was not saved. {reason}",
  notOpened: "{count} files were not opened.", moreFiles: "one more|{count} more",
  openInUse: "Another program has it open and does not let others read it. Close it there and try again.", openDenied: "You are not allowed to read it.",
  externalChanged: "Another program has changed this file.", externalRemoved: "This file is no longer in its folder. Save it so you do not lose it.",
  reload: "Reload", reloadTitle: "Reload {name}?", reloadText: "You will lose the changes you have not saved.", reloadFailed: "{name} was not reloaded. {reason}",
  readOnly: "This file is read-only. To keep your changes, save a copy.", inUse: "This file is open in another program. You will be able to save a copy with another name.",
  recoverTitle: "There is unsaved work", recoverText: "Prooflight closed before these PDFs were saved. Those you leave unmarked are kept for next time.",
  recover: "Recover", discard: "Discard", later: "Not now", recovered: "recovered", keep: "Keep",
  recoveredCopy: "This is the recovered copy, with the changes that were not saved. {name} is open in another tab.",
  discardTitle: "Discard this copy?|Discard these {count} copies?", discardText: "They are deleted for good, with the changes that were not saved.",
  retry: "Try again", slowSave: "{name} is still being saved. Do not close Prooflight.", unexpected: "Something went wrong. {reason}",
  autosaveFailed: "The recovery copy cannot be saved. Save the PDF yourself. {reason}", editFailed: "The change was not made. {reason}",
  passwordTitle: "This PDF has a password", passwordText: "Type it to open {name}.", password: "Password", passwordWrong: "That is not it. Try again.", passwordOpen: "Open",
  relock: "The new password you chose is not kept in the recovery copy. Set it again before saving.",
  xfa: "This form is of an old Adobe type (XFA). What you see here is its simple version.",
  lostTitle: "Saving {name} loses something", lostText: "The file on your disk keeps it until you replace it.", saveAnyway: "Save like this", saveCopy: "Save a copy…",
  saved: "Saved, {size}.", savedLost: "Saved, {size}. {lost}",
};
export const error = {
  notFound: "The file does not exist or has been moved.", inUse: "Another program has the file open. Close it there or save a copy with another name.",
  readOnly: "The file is read-only. Save a copy with another name.", accessDenied: "You are not allowed to write there. Choose another folder.",
  diskFull: "There is no space left on the disk.", copyKept: "The file could not be replaced. What you saved is in {path}.",
  changedOnDisk: "Another program has changed the file.", alreadyOpen: "That file is already open in another tab.",
  passwordProtected: "It has a password.", notPdf: "It is not a PDF.", notPicture: "Only JPEG and PNG pictures can be used.", forbidden: "Whoever protected the file does not allow it. Open it with the owner password to be able to do it.",
  refused: "It cannot be done with this file without spoiling it, so it stays as it was.", engine: "The file could not be read whole.",
  damaged: "The file is damaged.", tooLarge: "The file is too large.", unsupportedFormat: "Prooflight saves PDF files. Use the .pdf extension.",
  closed: "The PDF is already closed.", stopped: "It was stopped.", busy: "It is still busy with another task on this PDF. Wait for it to end, or stop it.", notWritten: "The disk did not save the file properly. Try another folder.",
  blockedLink: "Only web, mail and phone addresses are opened.", noProgram: "This PC has no program to open Word files.", noDialog: "Windows could not show its window.", noReader: "Windows has no language on this computer to read pictures with. Add one in Settings, in Time & language.", unknown: "Something went wrong.",
};
export const words = {
  open: "load, file, document", save: "store", saveAs: "copy, export, rename", print: "printer, paper", theme: "dark mode, light mode, night",
  find: "search, text, word", zoom: "magnify, enlarge, reduce, size", goTo: "jump, number, select pages, choose",
  copy: "text, clipboard", all: "mark everything", found: "{name} result",
};
export const why = {
  now: "Not possible now", busy: "Still busy with another task", undo: "Nothing to undo", redo: "Nothing to redo", tab: "Only one PDF is open", saved: "Not saved yet",
  text: "Select some text first", print: "The file does not allow printing", copy: "The file does not allow copying its text", found: "Nothing has been searched", change: "The file does not allow changing it", pages: "The file does not allow changing its pages", chosen: "Choose some pages first", shrunk: "It is not reduced", owner: "It needs the password of the owner", unlocked: "It has no password", note: "The file does not allow notes", sign: "None is kept", open: "Open a PDF first",
};
export const read = {
  document: "Document", line: "Line of the document", page: "Page", pageOf: "Page {at}", pageAnd: "Page {at}, {head}", of: "of {total}", goTo: "Go to a page",
  goLong: "Go to a page", hint: "Type the number and press Enter.", text: "Text", copy: "Copy", copied: "Copied", all: "Select all the text", findThis: "Search this text", findIt: "Search it",
  zoomIn: "Zoom in", zoomOut: "Zoom out", zoomFit: "Fit to width", next: "Next page", previous: "Previous page", first: "First page", last: "Last page",
  signed: "Digitally signed", signedBefore: "The digital signature covers the version before", signedLost: "The digital signature will be lost when saving", locked: "With a password",
  failed: "This page cannot be drawn.", tooMuch: "That is too much text to copy at once. Copy fewer pages.",
};
export const find = {
  title: "Search the document", short: "Search", field: "Type a word", previous: "Previous", next: "Next", close: "Close the search",
  position: "{at} of {total}", none: "None", two: "Type at least two letters.", nothing: "\"{words}\" does not appear.", scanned: "This page is a picture, and its text has to be recognised to search in it.",
  looking: "Searching…", see: "See it|See all {count}", limit: "There are more than {count} results. The first ones are shown.",
};
export const lost = {
  signatures: "The digital signature is lost.|{count} digital signatures are lost.", before: "The digital signature is still there, but it only covers the version before your changes.",
  archive: "It no longer meets the archive standard (PDF/A).", repaired: "The file was damaged and is written repaired.", properties: "The title, the author and the other properties of the damaged file are lost.", calculated: "Fields that calculate or check themselves stay as they are.",
  xfa: "The old Adobe version of the form (XFA) is lost.", font: "Some letters are not in the font of the form, and other viewers may draw them differently.", rights: "The special rights for Adobe Reader are lost.",
  scripts: "The programs inside the file are lost.", extras: "Private data of other programs is taken out.", detail: "Detail is lost in one picture.|Detail is lost in {count} pictures.",
  kept: "One picture stays as it was.|{count} pictures stay as they were.", size: "The size you asked for is not reached.", unchecked: "The original cannot be read whole, so the result could not be compared.",
  password: "The password is that of the file that you opened, if it had one.", portfolio: "What the portfolio carried stays as attachments.", bookmarks: "A bookmark that led to a page that is gone is removed.|{count} bookmarks that led to pages that are gone are removed.",
  links: "A link that led to a page that is gone is removed.|{count} links that led to pages that are gone are removed.", fields: "Some fields with the same name in both files change their name.", copied: "The fields of the duplicated page have another name, to be filled in apart.", looks: "Some fields may look different in other programs.", tags: "Only a part has tags for screen readers.",
  other: "Something else changes ({text}).",
};
export const table = {
  name: "Pages of the document", see: "See all the pages", seeWords: "table, thumbnails, organize, order, zoom out", short: "Pages", pages: "1 page|{count} pages", these: "page {list}|pages {list}", two: "{a} and {b}", range: "{a} to {b}",
  atStart: "at the beginning", atEnd: "at the end", after: "after page {at}",
  join: "Join another PDF…", joinShort: "Join", joinWords: "merge, combine, add, insert, append", joinHere: "Join to this document", joinDisk: "A PDF on this computer…", joinHint: "You can also drag its tab, or a file, over the page.",
  joined: "{name} is now inside, {place}. There are {total} now.", notJoined: "{name} was not joined. {reason}",
  takeOut: "Take out to a new PDF", takeOutShort: "Take out to a PDF", takeOutWords: "split, separate, extract, divide", outName: "{name}, {list}", out: "Here you have {these} of {name}. They are still there too.", removeThere: "Remove them from {name}", removedThere: "They are no longer in {name}. You can undo it there.",
  turnR: "Turn right", turnL: "Turn left", turnWords: "rotate, flip, orientation", remove: "Remove pages", removeShort: "Remove", removeNow: "Remove the current page", removeWords: "delete, erase", removed: "Removed {these}.|Removed {these}.", notAll: "A PDF has to have at least one page.",
  copy: "Duplicate pages", copyWords: "repeat, copy page", up: "Move before", down: "Move after", print: "Print these pages", none: "Stop choosing", hits: "Choose the pages where it appears", hitsShort: "Choose these pages",
  field: "Chosen pages", trayFiles: "Drop here to open it apart", traySheets: "Drop here to take them out to a new PDF",
  carrySheets: "Drop them between two pages to put them there. With Ctrl they are copied.", carryTo: "They go {place}.", joinTo: "{name} goes {place}.", carryJoin: "Take {name} to the gap where you want it.", carryHands: "Choose the gap with the mouse or the arrows and press Enter.", yourFile: "your file", cancel: "cancels it",
};
export const shrink = {
  short: "Reduce", long: "Reduce the size", words: "compress, optimize, smaller, lighter", off: "Back to the original size", level: "How much it is reduced", light: "Light", medium: "Medium", strong: "Strong",
  under: "Up to", underLong: "Largest size in MB", original: "Original", result: "Result", working: "Working it out", curtain: "Curtain between the original and the result", apply: "Apply",
  noMore: "It cannot go lower without spoiling the pictures.", already: "This PDF is light already.", done: "From {before} to {after} when you save it.", failed: "It could not be reduced. {reason}",
};
export const make = {
  pictures: "Pictures", both: "PDF and pictures", fromPictures: "Make a PDF from pictures…", fromWords: "convert, photo, jpg, png, scan", toPictures: "Save pages as pictures…", toWords: "convert, export, jpg, png, photo",
  made: "One page for each picture. Change their order in Pages.", notMade: "The PDF was not made. {reason}", saved: "Picture saved.|{count} pictures saved.", notSaved: "The pictures were not saved. {reason}",
  lock: "Set a password…", unlock: "Remove the password", lockWords: "protect, encrypt, lock, unlock, key, security", lockTitle: "Set a password", lockAgain: "Change the password", lockText: "It will be needed to open the PDF. Keep it safe, because nobody can open it without it, not even you.",
  lockSame: "Repeat the password", lockWrong: "It is not the same.", lockDo: "Set password", locked: "The PDF will ask for the password once you save it.", unlocked: "The PDF will open without a password once you save it.",
};
export const mark = {
  do: "Highlight", doUnder: "Underline", doStrike: "Strike out", doComment: "Comment", loose: "Put a note on the page", words: "mark, marker, underline, cross out", wordsComment: "note, annotate, remark", color: "Color to highlight",
  highlight: "Highlight", underline: "Underline", strike: "Strike-out", comment: "Note", ink: "Signature", text: "Text", shape: "Drawing", write: "Write a comment", remove: "Remove", removeLong: "Remove the mark",
  water: "Water", coral: "Coral", lilac: "Lilac", grey: "Grey",
};
export const sign = {
  short: "Sign", long: "Sign by hand", words: "signature, initials, draw", where: "Sign with the mouse or the pen wherever you want on the page.", goOn: "Go on signing, or press Enter to leave it there.", done: "Done",
  last: "Use the last signature", lastShort: "Use the last one", again: "Erase and start again", againShort: "Start again", move: "Drag it into place, or use the arrows.", more: "Bigger", less: "Smaller", nudge: "Move", forget: "Forget the last signature",
  tooShort: "That is too short for a signature. Go on signing.",
};
export const scan = {
  do: "Recognise the text", words: "ocr, scan, scanned, search, copy, picture, recognize", doing: "Recognising the text",
  offer: "This page is a picture. Recognise its text to search in it and copy it.", offerFind: "This page is a picture. Recognise its text to search in it.",
  done: "The text of one page can now be searched and copied.|The text of {count} pages can now be searched and copied.",
  doneFind: "The text of one page can now be searched. The file does not allow copying it.|The text of {count} pages can now be searched. The file does not allow copying it.", left: "One is still to be recognised.|{count} are still to be recognised.",
  empty: "There is no text on {these}.", failed: "It was not possible to read {these}.|It was not possible to read {these}.",
  nothing: "No page is only a picture, so there is no text to recognise.", notDone: "The text was not recognised. {reason}",
  missing: "The text seems to be in {language}, which Windows cannot read on this computer, so it may have mistakes. Add that language in Settings, in Time & language, undo this and do it again.",
  signedTitle: "This PDF has a digital signature", signedText: "Recognising the text changes the file, and the signature will only cover the version before.", anyway: "Recognise the text",
};
export const word = {
  short: "Turn into Word", words: "convert, docx, edit, export, document", doing: "Turning into Word", saved: "{name} saved, {size}.",
  open: "Open", failed: "It was not turned into Word. {reason}", inUse: "{name} is open in Word or in another program. Close it there and try again.", again: "Try again", other: "Save with another name", ending: "The file has to end in .docx.",
  notOpened: "{name} was not opened. {reason}", at: "page {list}|pages {list}", more: "{count} more", line: "{what} ({pages}).",
  unread: "Left out, because it cannot be read", recognised: "Text read from a scan, without its photos or signatures and maybe without what is written by hand, check it", scan: "As a picture, because no text could be read in it", drawing: "Drawings, as pictures", turned: "Turned text, which goes straight", hidden: "Hidden text, left out",
  background: "Page background, left out", equation: "Formulas, as pictures", notes: "Notes, marks and signatures, left out", cut: "Part of the content, which is missing", lineNumbers: "Line numbers, left out", letters: "Some letters missing or changed, check them",
  missing: "The text seems to be in {language}, which Windows cannot read on this computer, so it may have mistakes. Add that language in Settings, in Time & language, and turn it into Word again.",
};
