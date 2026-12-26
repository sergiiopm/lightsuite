import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { t, useLanguage } from "@/app/i18n";
import { IconButton, Menu } from "@/ui";

export interface ToolGroup {
  id: string;
  /** The lowest ones move to the "more" button first. 9 never moves. */
  priority: number;
  /** Space before it. */
  gap?: boolean;
  /** Not for this selection, but counted as if it were, so nothing moves when it comes. */
  absent?: boolean;
  content: ReactNode;
}

/** What is left as the room gets smaller. Tools are hidden only when no word is left. */
const LOOKS = ["words", "keys", "icons"] as const;
/** `words`: buttons with their names. `keys`: only the shortcut of the search. `icons`: neither. */
export type Look = (typeof LOOKS)[number];

const LETTERS = '500 13px "Schibsted Grotesk"';
const GAP = 14;
const MORE = 32;
const NONE: ReadonlySet<string> = new Set();

/**
 * Decides what the bar shows, by measuring. Each look is drawn whole once for each language and kind of selection, all
 * before the browser paints, and after that the answer depends only on the width of the bar, so it cannot go back and forth.
 */
export function useFit(bar: RefObject<HTMLElement | null>, context: string, outside: string) {
  const language = useLanguage();
  const [look, setLook] = useState<Look>("icons");
  const [side, setSide] = useState<Look>("icons");
  const [hidden, setHidden] = useState(NONE);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const widths = useRef(new Map<string, number>());
  /** The tools for text, which are there most of the time. */
  const usual = useRef<ToolGroup[]>([]);

  useEffect(() => {
    // Drawn at once: a frame later the tools would be over their edge.
    const watch = new ResizeObserver(() => flushSync(redraw));
    watch.observe(bar.current!);
    // Measured again with the letters of the interface, if they were still on their way.
    if (!document.fonts.check(LETTERS)) {
      void document.fonts.load(LETTERS).then(() => {
        widths.current.clear();
        redraw();
      }, () => undefined);
    }
    return () => watch.disconnect();
  }, []);

  /** For a layout effect after each drawing. */
  const fit = (groups: ToolGroup[]) => {
    const row = bar.current?.querySelector<HTMLElement>(".tools-room");
    if (!bar.current || !row || !bar.current.offsetWidth) return;
    const groupKey = (at: Look, id: string, kind = context) => `${language} ${kind} ${at === "words"} ${id}`;
    if (context === "text") usual.current = groups;
    const restKey = (at: Look) => `${language} ${outside} ${at}`;
    const seen = widths.current;
    for (const group of row.querySelectorAll<HTMLElement>(".tools > [data-group]")) {
      seen.set(groupKey(look, group.dataset.group!), group.getBoundingClientRect().width);
    }
    // What the bar has beside the tools.
    if (side === look && !seen.has(restKey(look))) {
      seen.set(restKey(look), [...bar.current.children].reduce((sum, item) => (item === row ? sum : sum + outerWidth(item)), 2 * (bar.current.childElementCount - 1)));
    }
    const missing = LOOKS.find((at) => !seen.has(restKey(at)) || groups.some(({ id }) => !seen.has(groupKey(at, id))));
    if (missing) {
      setLook(missing);
      setSide(missing);
      setHidden(NONE);
      return;
    }
    const style = getComputedStyle(bar.current);
    const whole = bar.current.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const size = (list: ToolGroup[], at: Look, kind?: string) => list.reduce((sum, { id, gap }) => {
      const width = seen.get(groupKey(at, id, kind)) ?? 0;
      return width ? sum + width + (sum ? 2 + (gap ? GAP : 0) : 0) : sum;
    }, 0);
    // What is beside the tools stays as it is for a text, so it does not move with each thing that is selected. Unless
    // there is less room than for a text.
    const most = LOOKS.findIndex((at) => at === "icons" || size(usual.current, at, "text") <= whole - seen.get(restKey(at))!);
    const beside = (at: Look) => LOOKS[Math.max(most, LOOKS.indexOf(at))];
    const roomFor = (at: Look) => whole - seen.get(restKey(beside(at)))!;
    const next = context === "text" ? LOOKS[most] : LOOKS.find((at) => size(groups, at) <= roomFor(at)) ?? "icons";
    let shown = groups;
    while (size(shown, next) + (shown.length < groups.length ? 2 + MORE : 0) > roomFor(next)) {
      const last = shown.reduce((lowest, group) => (group.priority <= lowest.priority ? group : lowest));
      if (last.priority >= 9) break;
      shown = shown.filter((group) => group !== last);
    }
    const gone = groups.filter((group) => !shown.includes(group)).map(({ id }) => id);
    setLook(next);
    setSide(beside(next));
    setHidden((old) => (old.size === gone.length && gone.every((id) => old.has(id)) ? old : new Set(gone)));
  };
  /** Also those that are absent are drawn while they are measured. */
  const isKnown = (id: string) => widths.current.has(`${language} ${context} ${look === "words"} ${id}`);
  return { look, side, hidden, fit, isKnown };
}

function outerWidth(item: Element): number {
  const { marginLeft, marginRight } = getComputedStyle(item);
  return item.getBoundingClientRect().width + parseFloat(marginLeft) + parseFloat(marginRight);
}

/**
 * A row of tools that always fits. What does not fit waits behind a button with the same
 * controls, so nothing changes shape or place inside it.
 */
export function Toolbar({ groups, hidden, isKnown, context, look }: {
  groups: ToolGroup[]; hidden: ReadonlySet<string>; isKnown(id: string): boolean; context: string; look: Look;
}) {
  const rest = groups.filter(({ id, absent }) => hidden.has(id) && !absent);
  return (
    <div className="tools" data-context={context} data-look={look}>
      {groups.filter(({ id, absent }) => !hidden.has(id) && !(absent && isKnown(id))).map(({ id, gap, content }) => (
        <div key={id} data-group={id} data-gap={gap || undefined} className="tool-group">{content}</div>
      ))}
      {rest.length > 0 && (
        <Menu role="dialog" align="end" label={t("shell.moreTools")} className="more-tools" trigger={(props) => (
          <IconButton icon="dots" label={t("shell.moreTools")} {...props} />
        )}>
          {rest.map(({ id, content }) => <div key={id} className="tool-group">{content}</div>)}
        </Menu>
      )}
    </div>
  );
}

/** Runs after the bar and its tools are drawn. */
export function useFitted(fit: (groups: ToolGroup[]) => void, groups: ToolGroup[]): void {
  useLayoutEffect(() => fit(groups));
}
