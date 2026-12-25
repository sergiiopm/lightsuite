import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { batch, getContext, removeLink, setLink } from "@/editor/core";
import { Button, Popover, TextField } from "@/ui";
import { ListBox } from "../shared/ListBox";
import { runAndFocus } from "../shared/use-editor";
import "./insert.css";
import "./messages";
import { ensureBookmark, getTargets, nameFor } from "./references";

const UNSAFE = /^\s*(javascript|data|vbscript):/i;
/** Address of what was typed, or null when it looks like the name of a place in the document. */
export function toHref(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  if (/^(mailto|tel|https?|ftp|file):/i.test(text) || /^[a-z][a-z\d+.-]+:\/\//i.test(text)) return text;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(text)) return `mailto:${text}`;
  if (/^(www\.|localhost(:|\/|$))/i.test(text) || /^[\p{L}\d-]+(\.[\p{L}\d-]+)*\.\p{L}{2,}([/:?#]\S*)?$/u.test(text)) return `https://${text}`;
  return null;
}

export default function LinkPanel({ editor, close }: PanelProps) {
  const [initial] = useState(() => {
    const { state, view } = editor;
    const { link } = getContext(state);
    const { from, to, empty } = state.selection;
    const range = empty && link ? link : { from, to };
    const start = view.coordsAtPos(range.from);
    const end = view.coordsAtPos(range.to);
    const box = new DOMRect(start.left, start.top, 0, Math.max(start.bottom, end.top === start.top ? end.bottom : start.bottom) - start.top);
    return { link, text: state.doc.textBetween(range.from, range.to, " "), box, single: state.doc.resolve(range.from).sameParent(state.doc.resolve(range.to)) };
  });
  const places = useMemo(() => getTargets(editor.state).filter((target) => target.kind === "heading" || target.kind === "bookmark"), []);
  const [text, setText] = useState(initial.text);
  const [target, setTarget] = useState(initial.link?.href ?? (initial.link?.anchor && !initial.link.anchor.startsWith("_") ? initial.link.anchor : "") ?? "");
  const [place, setPlace] = useState<string | null>(() => {
    const anchor = initial.link?.anchor;
    return anchor ? places.find((item) => item.name === anchor || nameFor(editor.state, item.from, item.to).name === anchor)?.id ?? null : null;
  });
  const anchor = useRef({ getBoundingClientRect: () => initial.box } as Element);
  // The address is what is always missing; the text is usually right.
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => field.current!.select(), []);
  const href = toHref(target);
  const unsafe = UNSAFE.test(target);
  const words = target.trim().toLocaleLowerCase();
  const shown = href || !words ? places : places.filter((item) => item.label.toLocaleLowerCase().includes(words) || item.id === place);
  const chosen = place ? places.find((item) => item.id === place) : null;
  const ready = !unsafe && Boolean(chosen || href);

  const apply = () => {
    if (!ready) return;
    const shownText = initial.single && text.trim() ? text : undefined;
    if (chosen) {
      const { name, exists } = chosen.name ? { name: chosen.name, exists: true } : nameFor(editor.state, chosen.from, chosen.to);
      runAndFocus(editor, batch(...(exists ? [] : [ensureBookmark(name, chosen.from, chosen.to)]), setLink({ anchor: name }, shownText ?? (initial.text ? undefined : chosen.label))));
    } else runAndFocus(editor, setLink({ href }, shownText));
    close();
  };
  return (
    <Popover open onClose={close} anchor={anchor} label={t("insert.link.title")} autoFocus className="fx-link">
      <form onSubmit={(event) => { event.preventDefault(); apply(); }}>
        {initial.single && <TextField label={t("insert.link.text")} value={text} onChange={setText} />}
        <TextField label={t("insert.link.target")} value={target} placeholder={t("insert.link.placeholder")} ref={field} data-autofocus
          error={unsafe ? t("insert.link.unsafe") : undefined}
          onChange={(value) => { setTarget(value); setPlace(null); }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" || !shown.length) return;
            event.preventDefault();
            event.currentTarget.form!.querySelector<HTMLElement>('[role="option"][tabindex="0"]')?.focus();
            if (!place) setPlace(shown[0].id);
          }} />
        {shown.length > 0 && !href && (
          <ListBox label={t("insert.link.here")} height={Math.min(168, shown.length * 32 + 10)} value={place} onAccept={apply}
            onChange={(id) => { setPlace(id); }}
            items={shown.map((item) => ({ id: item.id, label: item.label, style: { paddingLeft: 9 + item.level * 14 } }))} />
        )}
        <div className="fx-actions">
          {initial.link && <Button onClick={() => { runAndFocus(editor, removeLink); close(); }}>{t("insert.link.remove")}</Button>}
          <span className="fx-split" />
          <Button variant="primary" type="submit" disabled={!ready}>{t(initial.link ? "common.save" : "common.insert")}</Button>
        </div>
      </form>
    </Popover>
  );
}
