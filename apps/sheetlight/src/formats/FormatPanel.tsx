import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { t, useLanguage } from "@/app/i18n";
import type { EngineOp, FormatRuleItem } from "@/engine/contract";
import type { SheetId } from "@/engine/types";
import { useStore } from "@/hooks/store";
import { useLocale } from "@/hooks/use-locale";
import type { WorkbookSession } from "@/hooks/workbook-session";
import { useController } from "@/shell/context";
import { Button, IconButton, Select, SidePanel } from "@/ui";
import { describe, rangesText, touches } from "./model";
import { RuleEditor } from "./RuleEditor";
import { Sample } from "./Samples";

type Editing = { readonly index: number; readonly item: FormatRuleItem } | "new";
type Scope = "selection" | "sheet";

/** The conditional formats of the sheet: the list with its order, and one of them being made or changed. */
export function FormatPanel({ session }: { session: WorkbookSession }) {
  useLanguage();
  const controller = useController();
  const { activeSheet } = useStore(session.meta).info;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [scope, setScope] = useState<Scope>("selection");
  /** The place of the chosen one in the whole list. */
  const [chosen, setChosen] = useState(0);
  const { rules, refresh } = useRules(session, activeSheet);
  const close = () => {
    controller.formatPanel.set(false);
    controller.focusGrid(true);
  };

  // Another sheet has other rules.
  const [sheet, setSheet] = useState(activeSheet);
  if (sheet !== activeSheet) {
    setSheet(activeSheet);
    setEditing(null);
    setChosen(0);
  }
  // Undo or new rows may have changed the one that is open: saving it would write over something else.
  useEffect(() => {
    if (!rules || !editing || editing === "new" || JSON.stringify(rules[editing.index]) === JSON.stringify(editing.item)) return;
    setEditing(null);
    controller.notify(t("formats.gone"));
  }, [rules, editing, controller]);

  const title = editing ? t(editing === "new" ? "formats.add" : "formats.changeTitle") : t("formats.title");
  if (editing) {
    return (
      <RuleEditor key={editing === "new" ? "new" : editing.index} session={session} sheet={activeSheet} title={title} item={editing === "new" ? null : editing} onClose={close}
        onDone={(saved) => {
          if (saved && editing === "new") setChosen(0);
          if (saved) void refresh();
          setEditing(null);
        }} />
    );
  }
  return (
    <SidePanel title={title} onClose={close}>
      <RuleList session={session} sheet={activeSheet} rules={rules} scope={scope} onScope={setScope} chosen={chosen} onChoose={setChosen}
        onChange={async (op) => {
          const result = await controller.apply([op], session);
          await refresh();
          return result !== null;
        }}
        onEdit={(index) => setEditing(index === null || !rules ? "new" : { index, item: rules[index] })} />
    </SidePanel>
  );
}

/** The rules of a sheet, read again when something changes. Null until they are known. */
function useRules(session: WorkbookSession, sheet: SheetId) {
  const [read, setRead] = useState<{ sheet: SheetId; rules: FormatRuleItem[] } | null>(null);
  const asked = useRef(0);
  const refresh = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const rules = await session.after(() => session.engine.formatRules(session.doc, sheet));
      if (turn === asked.current) setRead((before) => (before?.sheet === sheet && JSON.stringify(before.rules) === JSON.stringify(rules) ? before : { sheet, rules }));
    } catch {
      // The document is closing.
    }
  }, [session, sheet]);
  useEffect(() => {
    void refresh();
    let timer = 0;
    const off = session.dataEvents.subscribe(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), 60);
    });
    return () => {
      asked.current += 1;
      window.clearTimeout(timer);
      off();
    };
  }, [session, refresh]);
  return { rules: read?.sheet === sheet ? read.rules : null, refresh };
}

interface ListProps {
  session: WorkbookSession;
  sheet: SheetId;
  rules: FormatRuleItem[] | null;
  scope: Scope;
  onScope(scope: Scope): void;
  chosen: number;
  onChoose(index: number): void;
  onChange(op: EngineOp): Promise<boolean>;
  onEdit(index: number | null): void;
}

function RuleList({ session, sheet, rules, scope, onScope, chosen, onChoose, onChange, onEdit }: ListProps) {
  const locale = useLocale();
  const { ranges } = useStore(session.selection);
  const list = useRef<HTMLDivElement>(null);
  const shown = (rules ?? []).map((rule, index) => ({ rule, index })).filter(({ rule }) => scope === "sheet" || touches(rule, ranges));
  const at = Math.max(0, shown.findIndex(({ index }) => index === chosen));
  const current = shown.at(at);
  const busy = useRef(false);

  // The keyboard goes to the rules, or to the button that makes the first one.
  const known = rules !== null;
  useEffect(() => {
    if (!known) return;
    (list.current?.querySelector<HTMLElement>("[aria-selected=true]") ?? list.current?.parentElement?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  }, [known]);
  const focusChosen = () => requestAnimationFrame(() => {
    (list.current?.querySelector<HTMLElement>("[aria-selected=true]") ?? list.current?.parentElement?.querySelector<HTMLElement>("button"))?.focus();
  });

  const change = async (op: EngineOp, next: number) => {
    // The places of the list are only right until it is read again.
    if (busy.current) return;
    busy.current = true;
    const inside = list.current?.contains(document.activeElement);
    try {
      if (await onChange(op)) onChoose(next);
    } finally {
      busy.current = false;
    }
    if (inside) focusChosen();
  };
  const move = (step: 1 | -1) => {
    const other = shown[at + step];
    if (current && other) void change({ type: "moveFormatRule", sheet, index: current.index, to: other.index }, other.index);
  };
  const remove = () => {
    if (!current) return;
    const next = shown[at + 1] ? current.index : shown[at - 1]?.index ?? 0;
    void change({ type: "deleteFormatRules", sheet, indices: [current.index] }, next);
  };
  const edit = () => { if (current?.rule.editable) onEdit(current.index); };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step && event.altKey) move(step as 1 | -1);
    else if (step) {
      const next = shown[at + step];
      if (next) {
        onChoose(next.index);
        focusChosen();
      }
    } else if (event.key === "Delete") remove();
    else if (event.key === "Enter") edit();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div className="formats">
      <Select aria-label={t("formats.scope")} value={scope} options={[{ value: "selection", label: t("formats.inSelection") }, { value: "sheet", label: t("formats.inSheet") }]} onChange={onScope} />
      <div className="format-tools">
        <Button icon="plus" onClick={() => onEdit(null)}>{t("formats.add")}</Button>
        <span />
        <IconButton icon="pencil" label={t("formats.change")} disabled={!current?.rule.editable} onClick={edit} />
        <IconButton icon="collapse" label={t("formats.up")} disabled={!shown[at - 1]} onClick={() => move(-1)} />
        <IconButton icon="expand" label={t("formats.down")} disabled={!shown[at + 1]} onClick={() => move(1)} />
        <IconButton icon="trash" label={t("formats.delete")} disabled={!current} onClick={remove} />
      </div>
      <div className="format-list" role="listbox" aria-label={t("formats.list")} ref={list} onKeyDown={onKeyDown}>
        {shown.map(({ rule, index }) => {
          const cells = rangesText(rule.ranges, locale);
          return (
            <button key={index} type="button" role="option" className="ui-item" aria-selected={index === current?.index} tabIndex={index === current?.index ? 0 : -1}
              onClick={() => onChoose(index)} onDoubleClick={() => { if (rule.editable) onEdit(index); }}>
              <Sample kind={rule.kind} look={rule.look} />
              <span className="ui-item-text">{describe(rule.kind, locale)}<small>{rule.stop ? t("formats.stops", { cells }) : cells}</small></span>
            </button>
          );
        })}
      </div>
      {known && shown.length === 0 && <p className="ui-note">{t(scope === "sheet" ? "formats.noneInSheet" : "formats.noneInSelection")}</p>}
      {current && !current.rule.editable && <p className="ui-note">{t("formats.onlyDelete")}</p>}
    </div>
  );
}
