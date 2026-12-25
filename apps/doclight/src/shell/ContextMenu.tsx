import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { useEffect, useState, type ReactNode } from "react";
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
  const [open, setOpen] = useState<{ x: number; y: number; context: EditorContext; spelling: Misspelling | null } | null>(null);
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
      // A few milliseconds, so the menu opens whole instead of growing under the pointer.
      void misspellingAt(editor).then((spelling) => {
        if (turn === last && !editor.isDestroyed && editor === activeEditor()) setOpen({ x, y, context: getContext(editor.state), spelling });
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
      <Items context={shown.context} spelling={shown.spelling} />
    </Popover>
  );
}

function Spelling({ found }: { found: Misspelling }) {
  const editor = activeEditor();
  if (!editor) return null;
  return (
    <>
      {found.suggestions.map((word) => <MenuItem key={word} className="suggestion" onSelect={() => correct(editor, found, word)}>{word}</MenuItem>)}
      {!found.suggestions.length && <MenuItem disabled onSelect={() => undefined}>{t("shell.noSuggestions")}</MenuItem>}
      <MenuItem onSelect={() => void learn(found)}>{t("shell.addToDictionary")}</MenuItem>
      <MenuSeparator />
    </>
  );
}

function Items({ context, spelling }: { context: EditorContext; spelling: Misspelling | null }) {
  const { kind, link, table, list, change, comments } = context;
  const group = (show: unknown, content: ReactNode) => (show ? <><MenuSeparator />{content}</> : null);
  const inStory = Boolean(activeDocument()?.story);
  return (
    <>
      {spelling && <Spelling found={spelling} />}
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
