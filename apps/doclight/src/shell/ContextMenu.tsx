import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { openLink } from "@/app/files";
import { t } from "@/app/i18n";
import { correct, learn, misspellingAt, type Misspelling } from "@/app/spelling";
import { activeDocument, activeEditor } from "@/app/session";
import { getContext, goToBookmark, run, type EditorContext } from "@/editor/core";
import { MenuItem, MenuSeparator, Popover } from "@/ui";
import { CommandItem } from "./Tool";

/** Right click works on what is under the pointer, unless it is already selected. */
function selectUnder(event: MouseEvent): void {
  const editor = activeEditor();
  if (!editor) return;
  const { view, state } = editor;
  const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (!found) return;
  const { selection, doc } = state;
  if (selection.ranges.some(({ $from, $to }) => found.pos >= $from.pos && found.pos <= $to.pos) && !selection.empty) return;
  const node = found.inside >= 0 ? doc.nodeAt(found.inside) : null;
  const next = node && ["image", "shape", "math"].includes(node.type.name) ? NodeSelection.create(doc, found.inside) : TextSelection.near(doc.resolve(found.pos));
  view.dispatch(state.tr.setSelection(next));
}

export function ContextMenu() {
  const [open, setOpen] = useState<{ x: number; y: number; context: EditorContext; spelling: Misspelling | null; late?: boolean } | null>(null);
  const [last, setLast] = useState(open);
  if (open && open !== last) setLast(open);
  useEffect(() => {
    let last = 0;
    const onPress = (event: PointerEvent) => {
      const at = event.target as Element;
      if (event.button !== 2 || !at.closest(".ProseMirror") || at.closest("input,textarea,.fx-margin")) return;
      selectUnder(event);
      const editor = activeEditor();
      if (editor) void misspellingAt(editor);
    };
    const onMenu = (event: MouseEvent) => {
      const at = event.target as Element;
      if (at.closest("input,textarea")) return;
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (!at.closest(".ProseMirror") || at.closest(".fx-margin")) return;
      selectUnder(event);
      const editor = activeEditor();
      if (!editor) return;
      const { clientX: x, clientY: y } = event;
      const turn = ++last;
      // Asked at the press, so it is usually here. If it is not, the menu does not wait for it.
      const asking = misspellingAt(editor);
      const now = new Promise<undefined>((resolve) => setTimeout(resolve, 0, undefined));
      void Promise.race([asking, now]).then((spelling) => {
        if (turn !== last || editor.isDestroyed || editor !== activeEditor()) return;
        const menu = { x, y, context: getContext(editor.state), spelling: spelling ?? null };
        setOpen(menu);
        if (spelling !== undefined) return;
        void asking.then((found) => { if (found) setOpen((shown) => (shown === menu ? { ...menu, spelling: found, late: true } : shown)); });
      });
    };
    window.addEventListener("pointerdown", onPress);
    window.addEventListener("contextmenu", onMenu);
    return () => {
      window.removeEventListener("pointerdown", onPress);
      window.removeEventListener("contextmenu", onMenu);
    };
  }, []);
  const shown = open ?? last;
  if (!shown) return null;
  return (
    <Popover key={`${shown.x},${shown.y}`} open={open !== null} onClose={() => setOpen(null)} anchor={shown} role="menu" label={t("shell.tools")}>
      <Items context={shown.context} spelling={shown.spelling} late={shown.late} />
    </Popover>
  );
}

/**
 * Makes room above for what arrived late: the menu grows upwards, and what does not fit there
 * scrolls, so nothing moves under the pointer.
 */
function growUp(added: HTMLElement): void {
  const menu = added.closest<HTMLElement>(".ui-pop")!;
  const height = added.offsetHeight;
  const top = Number.parseFloat(menu.style.top);
  const border = menu.offsetHeight - menu.clientHeight;
  const before = Math.min(menu.scrollHeight - height + border, Number.parseFloat(menu.style.maxHeight));
  const room = Math.min(height, Math.max(0, top - 8));
  const { scrollTop } = menu;
  menu.style.top = `${top - room}px`;
  menu.style.maxHeight = `${before + room}px`;
  menu.scrollTop = scrollTop + height - room;
}

function Spelling({ found, late }: { found: Misspelling; late?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (late && ref.current) growUp(ref.current); }, [late]);
  const editor = activeEditor();
  if (!editor) return null;
  return (
    <div ref={ref} role="none">
      {found.suggestions.map((word) => <MenuItem key={word} className="suggestion" onSelect={() => correct(editor, found, word)}>{word}</MenuItem>)}
      {!found.suggestions.length && <MenuItem disabled onSelect={() => undefined}>{t("shell.noSuggestions")}</MenuItem>}
      <MenuItem onSelect={() => void learn(found)}>{t("shell.addToDictionary")}</MenuItem>
      <MenuSeparator />
    </div>
  );
}

function Items({ context, spelling, late }: { context: EditorContext; spelling: Misspelling | null; late?: boolean }) {
  const { kind, link, table, list, change, comments } = context;
  const group = (show: unknown, content: ReactNode) => (show ? <><MenuSeparator />{content}</> : null);
  const inStory = Boolean(activeDocument()?.story);
  return (
    <>
      {spelling && <Spelling found={spelling} late={late} />}
      <CommandItem id="edit.cut" /><CommandItem id="edit.copy" /><CommandItem id="edit.copyPlain" /><CommandItem id="edit.paste" /><CommandItem id="edit.pastePlain" />
      {group(link, (
        <>
          <MenuItem onSelect={() => {
            const document = activeDocument();
            if (link?.href) void openLink(link.anchor ? `${link.href}#${link.anchor}` : link.href);
            else if (link?.anchor && document) run(document.editor, goToBookmark(link.anchor));
          }}>{t("shell.openLink")}</MenuItem>
          <CommandItem id="insert.link">{t("shell.editLink")}</CommandItem><CommandItem id="link.remove" />
        </>
      ))}
      {group(change, <><CommandItem id="review.accept" /><CommandItem id="review.reject" /></>)}
      {group(comments.length > 0, <><CommandItem id="comment.reply" /><CommandItem id="comment.resolve" /><CommandItem id="comment.delete" /></>)}
      {group(kind === "image" || kind === "shape", (
        <>
          <CommandItem id="image.wrap.inline" icon /><CommandItem id="image.wrap.square" icon /><CommandItem id="image.wrap.topAndBottom" icon />
          <CommandItem id="image.wrap.behind" icon /><CommandItem id="image.wrap.front" icon />
          <MenuSeparator />
          {kind === "image" && <><CommandItem id="image.crop" /><CommandItem id="image.change" /></>}
          <CommandItem id="image.alt" /><CommandItem id="image.layout" /><CommandItem id="object.delete" />
        </>
      ))}
      {group(kind === "math", <><CommandItem id="equation.edit" /><CommandItem id="object.delete" /></>)}
      {group(table && kind === "table", (
        <>
          <CommandItem id="table.rowAbove" icon /><CommandItem id="table.rowBelow" icon /><CommandItem id="table.columnLeft" icon /><CommandItem id="table.columnRight" icon />
          <MenuSeparator />
          <CommandItem id="table.merge" /><CommandItem id="table.split" />
          <CommandItem id="table.deleteRow" /><CommandItem id="table.deleteColumn" /><CommandItem id="table.delete" /><CommandItem id="table.properties" />
        </>
      ))}
      {group(list && kind === "list", <><CommandItem id="list.restart" /><CommandItem id="list.continue" /><CommandItem id="list.remove" /></>)}
      {group(kind === "text" || kind === "list", (
        <>
          <CommandItem id="format.font" /><CommandItem id="format.paragraph" />
          {!link && <CommandItem id="insert.link" />}
          {!inStory && <CommandItem id="comment.add" />}
        </>
      ))}
    </>
  );
}
