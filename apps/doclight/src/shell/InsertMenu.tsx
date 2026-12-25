import { useState, type KeyboardEvent } from "react";
import { t } from "@/app/i18n";
import { activeEditor } from "@/app/session";
import { insertTable, run } from "@/editor/core";
import { IconButton, Menu, MenuItem, MenuSeparator, fromKeyboard } from "@/ui";
import { CommandItem } from "./Tool";

const COLS = 10;
const ROWS = 8;

function TableSize({ onPick }: { onPick(rows: number, cols: number): void }) {
  const [{ rows, cols }, setSize] = useState({ rows: 3, cols: 3 });
  const [keyboard] = useState(fromKeyboard);
  const onKeyDown = (event: KeyboardEvent) => {
    const move = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] }[event.key];
    if (move) {
      event.preventDefault();
      event.stopPropagation();
      setSize({ rows: Math.max(1, Math.min(ROWS, rows + move[0])), cols: Math.max(1, Math.min(COLS, cols + move[1])) });
    }
  };
  return (
    <div className="table-size">
      <button
        type="button" className="table-size-grid" aria-label={t("shell.tableSize", { rows, cols })} onKeyDown={onKeyDown}
        ref={(element) => { if (keyboard) element?.focus(); }}
        onPointerMove={({ clientX, clientY, currentTarget }) => {
          const box = currentTarget.getBoundingClientRect();
          setSize({
            cols: Math.max(1, Math.min(COLS, Math.ceil(((clientX - box.left) / box.width) * COLS))),
            rows: Math.max(1, Math.min(ROWS, Math.ceil(((clientY - box.top) / box.height) * ROWS))),
          });
        }}
        onClick={() => onPick(rows, cols)}
      >
        {Array.from({ length: ROWS * COLS }, (_, index) => (
          <i key={index} data-on={(Math.floor(index / COLS) < rows && index % COLS < cols) || undefined} />
        ))}
      </button>
      <p aria-live="polite">{t("shell.tableSize", { rows, cols })}</p>
    </div>
  );
}

export function InsertMenu({ text }: { text?: string }) {
  const [page, setPage] = useState<"all" | "table" | "shape">("all");
  const label = t("shell.insert");
  return (
    <Menu label={label} onOpen={() => setPage("all")} trigger={(props) => <IconButton icon="plus" label={label} text={text} caret {...props} />}>
      {(close) => <Items page={page} setPage={setPage} close={close} />}
    </Menu>
  );
}

function Items({ page, setPage, close }: { page: string; setPage(page: "all" | "table" | "shape"): void; close(): void }) {
  if (page === "table") {
    return <TableSize onPick={(rows, cols) => {
      const editor = activeEditor();
      close();
      if (!editor) return;
      run(editor, insertTable({ rows, cols }));
      editor.view.focus();
    }} />;
  }
  if (page === "shape") {
    return (
      <>
        <CommandItem id="insert.textBox" /><CommandItem id="insert.rectangle" /><CommandItem id="insert.ellipse" />
        <CommandItem id="insert.line" /><CommandItem id="insert.arrow" />
      </>
    );
  }
  return (
    <>
      <CommandItem id="insert.image" icon />
      <MenuItem icon="table" keepOpen onSelect={() => setPage("table")}>{t("shell.table")}</MenuItem>
      <MenuItem icon="shape" keepOpen onSelect={() => setPage("shape")}>{t("shell.shape")}</MenuItem>
      <CommandItem id="insert.equation" icon="eq" />
      <CommandItem id="insert.symbol" icon />
      <MenuSeparator />
      <CommandItem id="insert.link" icon="link" />
      <CommandItem id="insert.footnote" icon />
      <CommandItem id="insert.toc" icon="toc" />
      <CommandItem id="insert.caption" icon="caption" />
      <CommandItem id="insert.crossReference" icon />
      <CommandItem id="insert.bookmark" icon />
      <CommandItem id="insert.date" icon />
      <MenuSeparator />
      <CommandItem id="insert.pageBreak" icon />
      <CommandItem id="insert.section" />
      <CommandItem id="insert.header" icon />
      <CommandItem id="insert.footer" />
      <CommandItem id="insert.pageNumber" />
    </>
  );
}
