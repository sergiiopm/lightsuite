import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { t, useLanguage } from "@/app/i18n";
import { IconButton, Menu } from "@/ui";

export interface ToolGroup {
  id: string;
  /** The lowest ones move to the "more" button first. 9 never moves. */
  priority: number;
  /** Space before it. */
  gap?: boolean;
  content: ReactNode;
}

const GAP = 14;
const MORE = 34;

/**
 * A row of tools that always fits. What does not fit waits behind a button with the same
 * controls, so nothing changes shape or place inside it.
 */
export function Toolbar({ groups, context, room }: { groups: ToolGroup[]; context: string; room: number }) {
  const language = useLanguage();
  const row = useRef<HTMLDivElement>(null);
  const widths = useRef(new Map<string, number>());
  const kind = useRef("");
  const labels = room >= 1130;
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());

  // Widths change with the language and with the labels, not with the document.
  const stamp = `${language}${labels}`;
  if (kind.current !== stamp) {
    kind.current = stamp;
    widths.current.clear();
  }
  useLayoutEffect(() => {
    const element = row.current!;
    for (const child of element.querySelectorAll<HTMLElement>(":scope > [data-group]")) {
      widths.current.set(child.dataset.group!, child.offsetWidth);
    }
    // One that has never been drawn is drawn once to know its width.
    if (groups.some(({ id }) => !widths.current.has(id))) {
      setHidden(new Set());
      return;
    }
    const space = element.clientWidth;
    const size = (list: ToolGroup[]) => list.reduce((sum, { id, gap }, index) => {
      const width = widths.current.get(id)!;
      return sum + width + (width && index ? 2 : 0) + (gap && index && width ? GAP : 0);
    }, 0);
    let shown = groups;
    while (size(shown) + (shown.length < groups.length ? MORE : 0) > space) {
      const last = shown.reduce((lowest, group) => (group.priority <= lowest.priority ? group : lowest));
      if (last.priority >= 9) break;
      shown = shown.filter((group) => group !== last);
    }
    const next = new Set(groups.filter((group) => !shown.includes(group)).map(({ id }) => id));
    setHidden((old) => (old.size === next.size && [...next].every((id) => old.has(id)) ? old : next));
  });

  const rest = groups.filter(({ id }) => hidden.has(id));
  return (
    <div className="tools" ref={row} data-context={context} data-labels={labels || undefined}>
      {groups.filter(({ id }) => !hidden.has(id)).map(({ id, gap, content }) => (
        <div key={id} data-group={id} data-gap={gap || undefined} className="tool-group">{content}</div>
      ))}
      {rest.length > 0 && (
        <Menu role="dialog" align="end" label={t("shell.moreTools")} className="more-tools" trigger={(props) => (
          <IconButton icon="dots" label={t("shell.moreTools")} {...props} />
        )}>
          {rest.map(({ id, content }) => <Fragment key={id}><div className="tool-group">{content}</div></Fragment>)}
        </Menu>
      )}
    </div>
  );
}
