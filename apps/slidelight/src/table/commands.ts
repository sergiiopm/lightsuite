/** Rows, columns and new tables, with the names and the icons that they have in Doclight. */
import type { MessageKey } from "@/app/i18n";
import "@/app/locales/shell";
import type { Deck } from "~/app/deck";
import type { Cell, TableChange } from "~/app/model";
import { registerCommands, type AppCommand } from "~/shell/commands";
import type { GlyphName } from "~/shell/icons";
import type { CellPlace } from "~/stage/cells";
import "./locales";

const cellOf = (deck: Deck): CellPlace | null => deck.canvas?.cell ?? null;
const change = (id: string, label: MessageKey, words: MessageKey, icon: GlyphName | undefined, make: (cell: CellPlace) => [TableChange, Cell | undefined]): AppCommand => ({
  id: `table.${id}`, label, words, icon, enabled: (deck) => cellOf(deck) !== null,
  run: (deck) => {
    const cell = cellOf(deck);
    if (cell) void deck.canvas?.table(...make(cell));
  },
});
/** The table that is taken, or the one where one writes. */
export const tableOf = ({ taken }: Deck) => (taken.length === 1 && taken[0].kind === "table" ? taken[0] : null);

registerCommands([
  change("rowAbove", "shell.rowAbove", "tables.row", "rowAbove", ({ at }) => [{ do: "addRow", at, after: false }, at]),
  change("rowBelow", "shell.rowBelow", "tables.row", "rowBelow", ({ at, span }) => [{ do: "addRow", at, after: true }, [at[0] + span[0], at[1]]]),
  change("columnLeft", "shell.columnLeft", "tables.column", "colLeft", ({ at }) => [{ do: "addColumn", at, after: false }, at]),
  change("columnRight", "shell.columnRight", "tables.column", "colRight", ({ at, span }) => [{ do: "addColumn", at, after: true }, [at[0], at[1] + span[1]]]),
  change("deleteRow", "shell.deleteRow", "tables.row", undefined, ({ at, size }) => [{ do: "removeRow", at: at[0] }, size[0] > 1 ? at : undefined]),
  change("deleteColumn", "shell.deleteColumn", "tables.column", undefined, ({ at, size }) => [{ do: "removeColumn", at: at[1] }, size[1] > 1 ? at : undefined]),
  { id: "table.delete", label: "shell.deleteTable", words: "words.remove", enabled: (deck) => tableOf(deck) !== null, run: (deck) => {
    const { id, nth } = tableOf(deck)!;
    if (deck.canvas?.writer) deck.draft?.close();
    void deck.edit({ type: "remove", slide: deck.current, shapes: [{ id, nth }] });
    deck.canvas?.focus();
  } },
  { id: "insert.table", label: "shell.table", of: "stage.insertOf", words: "tables.words", icon: "table", enabled: ({ canvas }) => canvas !== null, run: (deck) => void deck.canvas?.insertTable(3, 3) },
]);
