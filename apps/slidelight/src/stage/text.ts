/** Writing in a text of the slide, where it is. Plain text: the letters keep the look of their paragraph. */
import { fitBox } from "./fit";

const EMPTY = "\u200b";

/** Paragraphs are lines and a line break is "\v", as the engine wants it. */
export function readText(box: HTMLElement): string {
  return [...box.querySelectorAll<HTMLElement>(".p")].map((paragraph) => {
    let text = "";
    const walk = (node: Node) => {
      if (node instanceof Text) text += node.data;
      else if (node instanceof HTMLBRElement) text += "\v";
      else if (!(node instanceof HTMLElement && node.classList.contains("b"))) node.childNodes.forEach(walk);
    };
    walk(paragraph);
    return text.replaceAll(EMPTY, "").replace(/\n/g, "\v");
  }).join("\n");
}

export interface Writer { read(): string; add(text: string): void; stop(): void }

export function writeIn(box: HTMLElement, root: ShadowRoot, on: { input(): void; leave(): void; done(): void }): Writer {
  const selection = () => (root as unknown as { getSelection?(): Selection | null }).getSelection?.() ?? document.getSelection();
  const paragraphOf = (node: Node | null) => (node instanceof HTMLElement ? node : node?.parentElement)?.closest<HTMLElement>(".p") ?? null;
  const caretAt = (node: Node, offset: number) => selection()?.collapse(node, offset);
  const changed = () => {
    if (box.dataset.fit === "text") fitBox(box);
    on.input();
  };

  /** One more paragraph like this one, with what was after the caret. */
  const split = () => {
    const now = selection();
    if (!now?.rangeCount) return;
    if (!now.isCollapsed) now.deleteFromDocument();
    const paragraph = paragraphOf(now.anchorNode);
    if (!paragraph) return;
    const rest = document.createRange();
    rest.setStart(now.anchorNode!, now.anchorOffset);
    rest.setEnd(paragraph, paragraph.childNodes.length);
    const next = paragraph.cloneNode(false) as HTMLElement;
    const bullet = paragraph.querySelector(".b")?.cloneNode(true);
    next.append(...(bullet ? [bullet] : []), rest.extractContents());
    for (const part of [paragraph, next]) if (![...part.querySelectorAll("span:not(.b)")].some((span) => span.textContent) && !part.textContent?.replace(bullet?.textContent ?? "", "")) part.append(EMPTY);
    paragraph.after(next);
    const first = document.createTreeWalker(next, NodeFilter.SHOW_TEXT, { acceptNode: (node) => (node.parentElement!.closest(".b") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) }).nextNode();
    if (first) caretAt(first, (first as Text).data === EMPTY ? 1 : 0);
    changed();
  };
  /** Written by hand, because the browser would make a paragraph of it. */
  const breakLine = () => {
    const now = selection();
    if (!now?.rangeCount) return;
    if (!now.isCollapsed) now.deleteFromDocument();
    const range = now.getRangeAt(0);
    const line = document.createTextNode("\n");
    range.insertNode(line);
    // A line break at the end is not seen without something after it.
    if (!line.nextSibling || (line.nextSibling as Text).data === "") line.after(EMPTY);
    caretAt(line.nextSibling!, 0);
    changed();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    if (event.key === "Escape" || (event.key === "Enter" && event.ctrlKey)) {
      event.preventDefault();
      event.stopPropagation();
      on.done();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) breakLine();
      else split();
    } else if (event.key === "Tab") event.preventDefault();
  };
  const add = (text: string) => {
    text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n").forEach((line, index) => {
      if (index) split();
      if (line) document.execCommand("insertText", false, line);
    });
  };
  const onPaste = (event: ClipboardEvent) => {
    event.preventDefault();
    add(event.clipboardData?.getData("text/plain") ?? "");
  };
  const onBlur = () => on.leave();
  // Its own box for the text: the one around it centers with flex, which would eat the caret at the edges.
  box.contentEditable = "plaintext-only";
  box.spellcheck = document.body.spellcheck;
  box.style.outline = "none";
  box.style.cursor = "text";
  box.addEventListener("keydown", onKey);
  box.addEventListener("input", changed);
  box.addEventListener("paste", onPaste);
  box.addEventListener("blur", onBlur);
  return {
    read: () => readText(box),
    add,
    stop() {
      box.removeEventListener("keydown", onKey);
      box.removeEventListener("input", changed);
      box.removeEventListener("paste", onPaste);
      box.removeEventListener("blur", onBlur);
      box.contentEditable = "false";
    },
  };
}
