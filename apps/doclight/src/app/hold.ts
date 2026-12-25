/**
 * Keys pressed while the place where they go is still on its way: a new document, or a panel whose code
 * is loading. They wait and are repeated there, instead of changing the document that is being left.
 */
let holders = 0;
let held: KeyboardEvent[] = [];
/** What was held is for nobody when what it waited for did not come. */
let failed = false;

const isText = (event: KeyboardEvent) => event.key.length === 1 && (event.getModifierState("AltGraph") || (!event.ctrlKey && !event.metaKey && !event.altKey));
const again = (type: string, event: KeyboardEvent, charCode = 0) => new KeyboardEvent(type, {
  key: event.key, code: event.code, keyCode: charCode || event.keyCode, charCode, shiftKey: event.shiftKey, ctrlKey: !charCode && event.ctrlKey,
  altKey: !charCode && event.altKey, metaKey: event.metaKey, bubbles: true, cancelable: true, composed: true,
} as KeyboardEventInit);

function repeat(event: KeyboardEvent): void {
  const target = document.activeElement ?? document.body;
  if (isText(event)) {
    // The editor writes letters on `keypress`. A field needs the browser to do it.
    if (target.dispatchEvent(again("keypress", event, event.key.charCodeAt(0)))) document.execCommand("insertText", false, event.key);
    return;
  }
  if (!target.dispatchEvent(again("keydown", event))) return;
  // What the browser does by itself with a real key.
  if (event.key === "Escape") target.closest("dialog[open]")?.dispatchEvent(new Event("cancel", { cancelable: true }));
  else if (event.key === "Enter") {
    if (target instanceof HTMLButtonElement) target.click();
    else if (target instanceof HTMLInputElement) target.form?.requestSubmit();
  }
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
  event.preventDefault();
  event.stopImmediatePropagation();
  held.push(event);
}, true);
