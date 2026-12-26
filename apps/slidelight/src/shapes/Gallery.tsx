/** Everything that can be drawn, in groups, with its outline as the slide will have it. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { t } from "@/app/i18n";
import { createStore, useStore } from "@/app/store";
import { searchBy } from "@/features/palette/search";
import { IconButton, Menu, MenuItem, MenuLabel, useClosePopover } from "@/ui";
import { backend } from "~/app/backend";
import { execute, getCommand } from "~/shell/commands";
import { Glyph } from "~/shell/Glyph";
import { ALL, GROUPS, LINES, isLine, sizeOf, wayOf, type Drawing } from "./list";

const SIDE = 22;
type Piece = [path: string, fill: boolean, line: boolean];
/** Drawn by the engine, from the presets of the format, the first time that somebody opens the gallery. */
const outlines = createStore<ReadonlyMap<Drawing, Piece[]>>(new Map());
let asked = false;
function bring(): void {
  if (asked) return;
  asked = true;
  const shapes = GROUPS.flatMap(({ items }) => items).filter((drawing) => !isLine(drawing));
  const small = shapes.map((drawing): [string, number, number] => {
    const [w, h] = sizeOf(drawing);
    const scale = SIDE / Math.max(w, h);
    return [drawing, w * scale, h * scale];
  });
  backend.outlines(small).then((pieces) => outlines.set(new Map(shapes.map((drawing, at) => [drawing, pieces[at]]))), () => { asked = false; });
}

function Outline({ drawing }: { drawing: Drawing }) {
  const pieces = useStore(outlines).get(drawing) ?? [];
  if (isLine(drawing)) {
    const [route, start, end] = LINES[drawing];
    const [a, b] = route === "straight" ? [[4, 18], [18, 4]] as const : [[3, 5], [19, 17]] as const;
    return (
      <svg className="shape-icon" viewBox={`0 0 ${SIDE} ${SIDE}`} aria-hidden="true">
        <path d={wayOf(drawing, a, b)} fill="none" />
        {route === "straight" && start && <path d="M4 12.5V18H9.5" fill="none" />}
        {route === "straight" && end && <path d="M12.5 4H18V9.5" fill="none" />}
        {route !== "straight" && end && <path d="M15.5 13.5 19 17 15.5 20.5" fill="none" />}
      </svg>
    );
  }
  const [w, h] = sizeOf(drawing);
  const scale = SIDE / Math.max(w, h);
  return (
    <svg className="shape-icon" viewBox={`${(w * scale - SIDE) / 2 - 1} ${(h * scale - SIDE) / 2 - 1} ${SIDE + 2} ${SIDE + 2}`} aria-hidden="true">
      {pieces.map(([path, fill, line], at) => <path key={at} d={path} fill={fill ? undefined : "none"} stroke={line ? undefined : "none"} />)}
    </svg>
  );
}

export function GalleryMenu({ pressed }: { pressed?: boolean }) {
  const label = t("shapes.gallery");
  return (
    <Menu label={label} autoFocus onOpen={bring} className="gallery" trigger={(props) => <IconButton label={label} caret pressed={pressed} {...props}><Glyph name="shape" /></IconButton>}>
      {() => <Gallery />}
    </Menu>
  );
}

const command = (drawing: Drawing) => `insert.${drawing}`;
function Gallery() {
  const close = useClosePopover();
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const entries = useMemo(() => ALL.map(({ drawing, label, words }) => ({ drawing, text: t(label), words: t(words) })), []);
  const found = query.trim() ? searchBy(entries, query, entries.length) : null;
  useEffect(() => { list.current?.scrollTo({ top: 0 }); }, [query]);
  const draw = (drawing: Drawing) => {
    close();
    execute(command(drawing));
  };
  return (
    <>
      <input
        data-autofocus className="ui-input menu-search" placeholder={t("shapes.find")} aria-label={t("shapes.find")} value={query} spellCheck={false}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && found?.length) draw(found[0].drawing); }}
      />
      <div className="menu-scroll" ref={list} onKeyDown={moveAcross}>
        {found?.map(({ drawing, text }) => (
          <MenuItem key={drawing} data-command={command(drawing)} onSelect={() => execute(command(drawing))}><Outline drawing={drawing} />{text}</MenuItem>
        ))}
        {found?.length === 0 && <MenuLabel>{t("shapes.nothing")}</MenuLabel>}
        {!found && <>
          <MenuItem data-command={command("text")} onSelect={() => execute(command("text"))}>{t(getCommand(command("text"))!.label)}</MenuItem>
          {GROUPS.map(({ name, items }) => (
            <div key={name} role="group" aria-label={t(`shapes.${name}`)}>
              <MenuLabel>{t(`shapes.${name}`)}</MenuLabel>
              <div className="gallery-row">
                {items.map((drawing) => {
                  const text = t(getCommand(command(drawing))!.label);
                  return <button key={drawing} type="button" role="menuitem" tabIndex={-1} className="ui-tool" data-command={command(drawing)} aria-label={text} data-tip={text} onClick={() => draw(drawing)}><Outline drawing={drawing} /></button>;
                })}
              </div>
            </div>
          ))}
        </>}
      </div>
    </>
  );
}

/** The arrows go where they point: across a row, and to the nearest one of the row above or below. */
function moveAcross(event: KeyboardEvent<HTMLDivElement>): void {
  const by = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[event.key];
  const from = event.target as HTMLElement;
  if (!by || !from.dataset.command) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-command]")];
  let next: HTMLElement | undefined;
  if (by[0]) next = items[items.indexOf(from) + by[0]];
  else {
    const here = from.getBoundingClientRect();
    const [x, y] = [from.clientWidth > 60 ? here.left + 16 : here.left + here.width / 2, here.top];
    const ahead = items.map((item) => ({ item, box: item.getBoundingClientRect() })).filter(({ box }) => (box.top - y) * by[1] > 4);
    const row = ahead.length && Math.min(...ahead.map(({ box }) => (box.top - y) * by[1]));
    next = ahead.filter(({ box }) => (box.top - y) * by[1] < row + 4).sort((a, b) => Math.abs(a.box.left + a.box.width / 2 - x) - Math.abs(b.box.left + b.box.width / 2 - x))[0]?.item;
  }
  event.preventDefault();
  event.stopPropagation();
  // Over the first row is the search.
  if (next) next.focus();
  else if (by[1] < 0) event.currentTarget.parentElement?.querySelector<HTMLElement>(".menu-search")?.focus();
}
