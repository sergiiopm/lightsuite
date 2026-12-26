import type * as es from "./locales.es";

export const app: typeof es.app = {
  menu: "Slidelight menu", minimize: "Minimize", maximize: "Maximize", restore: "Restore", closeWindow: "Close",
  tabs: "Open presentations", newTab: "New presentation", closeTab: "Close {name}", unsaved: "Unsaved changes", allTabs: "All presentations",
  tools: "Tools", search: "Search actions", dismiss: "Close notice", notices: "Notices",
  palettePlaceholder: "Search for an action or a slide", actions: "Actions", slides: "Slides", nothing: "Nothing with that name. Try another word.",
  new: "New presentation", open: "Open…", recent: "Recent", noRecent: "You haven't opened any files yet", save: "Save", saveAs: "Save as…",
  close: "Close presentation", showInFolder: "Show in folder", nextTab: "Next presentation", previousTab: "Previous presentation",
  undo: "Undo", redo: "Redo", bold: "Bold", italic: "Italic", bullets: "Bullets", numbers: "Numbering", indentMore: "Increase level", indentLess: "Decrease level",
  boldLetter: "B", italicLetter: "I",
  newSlide: "New slide", duplicate: "Duplicate slide", deleteSlide: "Delete slide", hideSlide: "Hide or show when presenting", hiddenSlide: "Hidden when presenting", slideUp: "Move slide up", slideDown: "Move slide down",
  lineUp: "Move line up", lineDown: "Move line down", nextSlide: "Next slide", previousSlide: "Previous slide", script: "Show or hide the script", list: "Show or hide the slides", theme: "Switch between light and dark",
  auto: "Automatic", autoTip: "The composition follows the text", present: "Present", presentTip: "Present from the beginning", presentHere: "Present from this slide",
  nextArea: "Go to the next area",
  slide: "Slide {at} of {total}", saving: "Saving…", dark: "Dark", light: "Light",
  slideName: "Slide {at}", untitled: "Untitled",
};
export const script: typeof es.script = {
  label: "Script", title: "Title", note: "Speaker notes", full: "It is too much text for one slide. Remove some or split it in two.",
  picture: "Picture", chart: "Chart", table: "Table", shape: "Shape", group: "Group", object: "Object",
};
export const stage: typeof es.stage = {
  live: "Slide", compositions: "Composition", compositionOf: "Composition, {name}", cover: "Cover", titleText: "Title and text", columns: "Columns", figure: "Figure", quote: "Quote", picture: "With picture", photo: "Large picture", table: "Table", byHand: "By hand",
  fonts: "This PC doesn't have the font {names}. A similar one is shown, so lines may end in a different place than in PowerPoint.|This PC doesn't have the fonts {names}. Similar ones are shown, so lines may end in a different place than in PowerPoint.",
  moreFonts: "{count} more",
  undrawn: "One chart or object isn't drawn here. It stays in the file, and PowerPoint shows it.|{count} charts or objects aren't drawn here. They stay in the file, and PowerPoint shows them.",
  notes: "Notes", notesEmpty: "Write the notes of this slide", failed: "This slide can't be drawn. It is kept as it is when you save.", broken: "Damaged", moreSlides: "one more|{count} more", damagedSlides: "Slide {list} is damaged. The others work. It is skipped when presenting and kept as it is when saving.|Slides {list} are damaged. The others work. They are skipped when presenting and kept as they are when saving.",
  missing: "The file lacks {names}. You see what there is, and saving loses nothing.", missing_layout: "the layout of some slide", missing_theme: "its theme of colors and fonts", missing_picture: "some picture", missing_linked: "some picture linked from outside", damaged: "This slide is damaged and can't be shown. It is kept as it is when you save.",
  emptyTitle: "Click to write a title", emptyText: "Click to write",
  insert: "Insert", insertOf: "Insert {name}", textBox: "Text box", rect: "Rectangle", roundRect: "Rounded rectangle", ellipse: "Ellipse", triangle: "Triangle", rightArrow: "Block arrow",
  line: "Line", arrow: "Line with arrow", align: "Align", order: "Order",
  alignLeft: "Align left", alignCentre: "Center horizontally", alignRight: "Align right", alignTop: "Align top", alignMiddle: "Center vertically", alignBottom: "Align bottom",
  spreadAcross: "Distribute horizontally", spreadDown: "Distribute vertically", front: "Bring to front", forward: "Bring forward", backward: "Send backward", back: "Send to back",
  group: "Group", ungroup: "Ungroup", copy: "Duplicate", remove: "Delete", noCopy: "An embedded object or a control cannot be copied.", copyFailed: "It could not be copied.",
  end: "End of the presentation", ended: "Go on or press Esc to leave",
};
export const files: typeof es.files = {
  presentations: "Presentations", name: "Presentation {number}",
  unsavedTitle: "Save changes to {name}?", unsavedText: "If you don't save them, they are lost.", dontSave: "Don't save", saveAs: "Save as…", overwrite: "Overwrite",
  changedTitle: "{name} changed on disk", changedText: "Another program modified it since you opened it. Overwriting it discards those changes.",
  saveFailedTitle: "{name} was not saved", openFailed: "{name} was not opened. {reason}", saveFailed: "{name} was not saved. {reason}",
  notOpened: "{count} files were not opened.", moreFiles: "one more|{count} more",
  openInUse: "Another program has it open and doesn't let others read it. Close it there and try again.", openDenied: "You don't have permission to read it.",
  externalChanged: "Another program changed this file.", externalRemoved: "This file is no longer in its folder. Save it so you don't lose it.",
  reload: "Reload", reloadTitle: "Reload {name}?", reloadText: "You will lose the changes you haven't saved.", reloadFailed: "{name} was not reloaded. {reason}",
  readOnly: "This file is read-only. To keep your changes, save a copy.", inUse: "This file is open in another program. You can save a copy with another name.",
  recoverTitle: "There is unsaved work", recoverText: "Slidelight closed before these presentations were saved. Those you leave unmarked are kept for the next time.",
  recover: "Recover", discard: "Discard", later: "Not now", recovered: "recovered", keep: "Keep",
  recoveredCopy: "This is the recovered copy, with the changes that were not saved. {name} is open in another tab.",
  discardTitle: "Discard this copy?|Discard these {count} copies?", discardText: "They are deleted for good, with the changes that were not saved.",
  retry: "Try again", slowSave: "{name} is still being saved. The disk is slow to answer. Don't close Slidelight.", unexpected: "Something failed. {reason}",
  autosaveFailed: "The recovery copy can't be saved. Save the presentation yourself. {reason}", editFailed: "The change was not made. {reason}",
};
export const error: typeof es.error = {
  notFound: "The file doesn't exist or was moved.", inUse: "Another program has the file open. Close it there or save a copy with another name.",
  readOnly: "The file is read-only. Save a copy with another name.", accessDenied: "You don't have permission to write there. Choose another folder.",
  diskFull: "The disk is full.", copyKept: "The file could not be replaced. What you saved is in {path}.",
  changedOnDisk: "Another program changed the file.", alreadyOpen: "That file is already open in another tab.",
  passwordProtected: "It has a password. Open it in PowerPoint and save it without one.", legacyFormat: "It is an old presentation (.ppt). Save it as .pptx in PowerPoint.",
  notPptx: "It is not a PowerPoint presentation.", damaged: "The file is damaged.", missingPart: "A part of the file is missing ({path}).", tooLarge: "The file is too large.",
  unsupportedFormat: "Slidelight saves each file with the type it had.", missingImage: "A picture is missing.",
  closed: "The presentation is already closed.", notWritten: "The disk did not store the file correctly. Try another folder.",
  blockedLink: "Only web, mail and phone addresses are opened.", noDialog: "Windows could not show the window to choose the file.", notTaken: "The last thing you wrote could not be added.", unknown: "Something went wrong.",
};
export const words: typeof es.words = { find: "substitute, change, locate, text", found: "{name} result",
  new: "create, document", open: "load, file", save: "store", saveAs: "copy, export, rename", bullets: "list, points", numbers: "numbered list", newSlide: "add, insert, page",
  duplicate: "copy slide", deleteSlide: "remove", hideSlide: "hidden slide, skip", present: "full screen, slideshow, play", presentHere: "full screen, slideshow", theme: "dark mode, light mode, night",
  compose: "composition, layout, design, template", auto: "automatic composition, layout", script: "text, panel",
  insert: "add, draw, shape, box", align: "place, position, spread", order: "layer, above, below", copy: "copy shape", remove: "delete shape, erase",
};
export const sections = {
  new: "New section here", rename: "Rename section", remove: "Remove section", removeTip: "Remove the section and keep its slides", up: "Move section up", down: "Move section down",
  name: "Name of the section", untitled: "Untitled section", first: "Default section", words: "chapter, part, group of slides",
};
