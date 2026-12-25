/**
 * Keys pressed while the place where they go is still on its way: a new document, a file that is read again, or a
 * panel whose code is loading. They wait and are repeated there, instead of changing the document that is being left.
 */
let holders = 0;
let held: (KeyboardEvent | DataTransfer)[] = [];
/** What was held is for nobody when what it waited for did not come. */
let failed = false;

const isText = (event: KeyboardEvent) => event.key.length === 1 && (event.getModifierState("AltGraph") || (!event.ctrlKey && !event.metaKey && !event.altKey));
const isPaste = (event: KeyboardEvent) => !event.altKey && ((event.ctrlKey && event.key.toLowerCase() === "v") || (event.shiftKey && event.key === "Insert"));
const again = (type: string, event: KeyboardEvent, charCode = 0) => new KeyboardEvent(type, {
  key: event.key, code: event.code, keyCode: charCode || event.keyCode, charCode, shiftKey: event.shiftKey, ctrlKey: !charCode && event.ctrlKey,
  altKey: !charCode && event.altKey, metaKey: event.metaKey, bubbles: true, cancelable: true, composed: true,
} as KeyboardEventInit);

/** What the browser does by itself with a real key, by the name that `Selection.modify` has for it. */
const MOVES: Record<string, [string, string]> = {
  ArrowLeft: ["left", "character"], ArrowRight: ["right", "character"], ArrowUp: ["backward", "line"], ArrowDown: ["forward", "line"],
  Home: ["backward", "lineboundary"], End: ["forward", "lineboundary"],
};
function edit(event: KeyboardEvent): void {
  const selection = getSelection();
  const move = MOVES[event.key];
  if (move) {
    const unit = !event.ctrlKey ? move[1] : move[1] === "character" ? "word" : move[1] === "line" ? "paragraph" : "documentboundary";
    selection?.modify(event.shiftKey ? "extend" : "move", move[0], unit);
    // The browser says it later, and the next key is already here.
    document.dispatchEvent(new Event("selectionchange"));
  } else if (event.key === "Backspace" || event.key === "Delete") {
    const isBack = event.key === "Backspace";
    if (event.ctrlKey && selection?.isCollapsed) selection.modify("extend", isBack ? "backward" : "forward", "word");
    document.execCommand(isBack ? "delete" : "forwardDelete");
  }
}

function repeatPaste(target: Element, data: DataTransfer): void {
  if (target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true, composed: true }))) {
    document.execCommand("insertText", false, data.getData("text/plain"));
  }
}

function repeat(event: KeyboardEvent | DataTransfer): void {
  const target = document.activeElement ?? document.body;
  if (event instanceof DataTransfer) return repeatPaste(target, event);
  if (isText(event)) {
    // The editor writes letters on `keypress`. A field needs the browser to do it.
    if (target.dispatchEvent(again("keypress", event, event.key.charCodeAt(0)))) document.execCommand("insertText", false, event.key);
    return;
  }
  if (!target.dispatchEvent(again("keydown", event)) || isPaste(event)) return;
  if (event.key === "Escape") target.closest("dialog[open]")?.dispatchEvent(new Event("cancel", { cancelable: true }));
  else if (event.key === "Enter") {
    if (target instanceof HTMLButtonElement) target.click();
    else if (target instanceof HTMLInputElement) target.form?.requestSubmit();
  } else edit(event);
}

/** One at a time, because a field of React needs to draw each letter before the next one. */
let repeating = false;
async function repeatAll(): Promise<void> {
  if (repeating) return;
  repeating = true;
  try {
    // One of them can start another wait, and the rest go after it.
    // The wait before each one also leaves the drawing that ended the hold, where React would not see the letter.
    while (!holders && held.length) {
      await new Promise((resolve) => setTimeout(resolve));
      if (!holders && held.length) repeat(held.shift()!);
    }
  } finally {
    repeating = false;
  }
}

/** Returns what ends the wait: `true` when the focus is already where the keys go, and `false` to forget them. */
export function holdKeys(): (arrived: boolean) => void {
  let done = false;
  holders += 1;
  return (arrived) => {
    if (done) return;
    done = true;
    holders -= 1;
    failed ||= !arrived;
    if (holders) return;
    if (failed) held = [];
    failed = false;
    void repeatAll();
  };
}

// Before any other listener, because this module loads before they are installed.
window.addEventListener("keydown", (event) => {
  if (!(holders || repeating) || !event.isTrusted || event.isComposing || /^(Control|Shift|Alt|AltGraph|Meta|Dead)$/.test(event.key)) return;
  // The clipboard can only be read in the `paste` that the browser sends after the key.
  if (!isPaste(event)) event.preventDefault();
  event.stopImmediatePropagation();
  held.push(event);
}, true);
window.addEventListener("paste", (event) => {
  if (!(holders || repeating) || !event.isTrusted || !event.clipboardData) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  // What the event has can only be read now.
  const data = new DataTransfer();
  for (const type of event.clipboardData.types) if (type !== "Files") data.setData(type, event.clipboardData.getData(type));
  for (const file of event.clipboardData.files) data.items.add(file);
  held.push(data);
}, true);
