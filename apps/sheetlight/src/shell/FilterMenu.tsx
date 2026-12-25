import { useEffect, useMemo, useRef, useState } from "react";
import { formatNumber, t } from "@/app/i18n";
import { fold } from "@/app/text";
import type { FilterValue } from "@/engine/contract";
import { colName } from "@/engine/types";
import { filterColumn, sortFilterColumn } from "@/hooks/actions/data-actions";
import type { FilterMenuState } from "@/hooks/app-controller";
import { filterAt } from "@/lib/filters";
import { useStore } from "@/hooks/store";
import { Button, Checkbox, MenuItem, MenuSeparator, Popover } from "@/ui";
import { useController } from "./context";

const LIMIT = 10_000;
const ROW = 28;
const SHOWN = 9;

/** The menu of the button of a column with a filter: sort, search and the list of values. */
export function FilterMenu() {
  const controller = useController();
  const state = useStore(controller.filterMenu);
  // What it had stays while it fades out.
  const last = useRef(state);
  if (state) last.current = state;
  const shown = last.current;
  const close = () => {
    controller.filterMenu.set(null);
    controller.focusGrid(true);
  };
  const { x, y, height } = shown?.anchor ?? { x: 0, y: 0, height: 0 };
  return (
    <Popover open={state !== null} onClose={close} anchor={{ x, y: y + height + 4 }} role="dialog" autoFocus
      label={shown ? t("shell.filterMenu", { name: colName(shown.col) }) : undefined} className="filter-menu">
      {shown && <Values key={`${shown.sessionId}:${shown.sheet}:${shown.row}:${shown.col}`} state={shown} onClose={close} />}
    </Popover>
  );
}

function Values({ state, onClose }: { state: FilterMenuState; onClose(): void }) {
  const controller = useController();
  const [values, setValues] = useState<FilterValue[] | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [top, setTop] = useState(0);
  const session = controller.manager.byId(state.sessionId);
  const filtered = filterAt(useStore(controller.sheetInfo), state.row, state.col)?.filteredCols.includes(state.col) ?? false;

  useEffect(() => {
    if (!session) return;
    let gone = false;
    controller.engine.getFilterValues(session.doc, state.sheet, state.row, state.col, LIMIT).catch(() => []).then((list) => {
      if (gone) return;
      setValues(list);
      setChecked(new Set(list.filter((item) => item.selected).map((item) => item.value)));
    });
    return () => { gone = true; };
  }, [controller, session, state.sheet, state.row, state.col]);

  const wanted = fold(query.trim());
  const shown = useMemo(() => (values ?? []).filter((item) => !wanted || fold(item.value).includes(wanted)), [values, wanted]);
  // With a search, Excel keeps only what matches it and is checked.
  const keep = shown.filter((item) => checked.has(item.value));
  const all = shown.length > 0 && keep.length === shown.length;

  const set = (items: readonly FilterValue[], on: boolean) => setChecked((now) => {
    const next = new Set(now);
    for (const { value } of items) {
      if (on) next.add(value);
      else next.delete(value);
    }
    return next;
  });
  const accept = () => {
    if (!keep.length) return;
    void filterColumn(controller, state.row, state.col, all && !wanted ? null : keep.map((item) => item.value));
    onClose();
  };
  const sort = (ascending: boolean) => {
    onClose();
    void sortFilterColumn(controller, state.row, state.col, ascending);
  };
  // Only the rows in sight: a column can have thousands of values.
  const first = Math.max(0, Math.floor(top / ROW) - 4);
  const rows = shown.slice(first, first + SHOWN + 9);
  return (
    <>
      <MenuItem icon="sortAsc" onSelect={() => sort(true)}>{t("cmd.data.sortAsc")}</MenuItem>
      <MenuItem icon="sortDesc" onSelect={() => sort(false)}>{t("cmd.data.sortDesc")}</MenuItem>
      <MenuItem icon="filterOff" disabled={!filtered} onSelect={() => { onClose(); void filterColumn(controller, state.row, state.col, null); }}>
        {t("shell.clearColumnFilter", { name: colName(state.col) })}
      </MenuItem>
      <MenuSeparator />
      <input ref={(input) => input?.setAttribute("autofocus", "")} data-numbers className="ui-input" placeholder={t("shell.filterSearch")} aria-label={t("shell.filterSearch")} value={query} spellCheck={false}
        onChange={(event) => { setQuery(event.target.value); setTop(0); }}
        onKeyDown={(event) => { if (event.key === "Enter") accept(); }} />
      <div className="filter-all">
        <Checkbox checked={all ? true : keep.length ? "mixed" : false} disabled={!shown.length} onChange={(on) => set(shown, on)}>{t("shell.selectAll")}</Checkbox>
      </div>
      <div className="filter-values" style={{ height: ROW * SHOWN }} key={wanted} onScroll={(event) => setTop(event.currentTarget.scrollTop)}>
        {values === null ? <p className="menu-empty">{t("shell.loadingValues")}</p> : shown.length === 0 ? <p className="menu-empty">{t("common.noResults")}</p> : (
          <div style={{ height: shown.length * ROW, paddingTop: first * ROW }}>
            {rows.map((item) => (
              <div key={item.value} className="filter-value">
                <Checkbox checked={checked.has(item.value)} onChange={(on) => set([item], on)}>{item.value || t("shell.blanks")}</Checkbox>
                <small>{formatNumber(item.count)}</small>
              </div>
            ))}
          </div>
        )}
      </div>
      {values && values.length >= LIMIT && <p className="menu-empty">{t("shell.filterLimit")}</p>}
      <div className="filter-foot">
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" disabled={!keep.length} onClick={accept}>{t("common.ok")}</Button>
      </div>
    </>
  );
}
