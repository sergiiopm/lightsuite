/** Join, split, order, turn and take away. About the pages that are chosen, or the one that is read. */
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { backend, describeError } from "~/app/backend";
import { printPaper } from "~/app/files";
import type { Paper } from "~/app/paper";
import { close } from "~/find/finder";
import { leaves } from "~/read/commands";
import { registerCommands, type AppCommand } from "~/shell/commands";
import { begin, carrying, cancel, joinFiles, move, takeOut } from "./carry";
import { acting, choose, numbersOf, spoken } from "./sheets";

export function farther(paper: Paper): void {
  paper.far = true;
  paper.range = null;
  paper.pulse();
  requestAnimationFrame(() => paper.focus());
}
export function nearer(paper: Paper, sheet: number): void {
  const index = Math.max(0, paper.indexOf(sheet));
  paper.far = false;
  paper.now = index;
  paper.chosen = [];
  paper.place = { sheet, index, part: 0, over: -20, y: 0 };
  paper.pulse();
  requestAnimationFrame(() => paper.focus());
}

async function remove(paper: Paper): Promise<void> {
  const sheets = acting(paper);
  if (sheets.length === paper.sheets.length) return void notify({ document: paper.key, tag: "removed", text: t("table.notAll") });
  const numbers = numbersOf(paper, sheets);
  if (!(await paper.edit({ do: "remove", sheets }))) return;
  choose(paper, []);
  notify({ document: paper.key, tag: "removed", text: t("table.removed", { count: numbers.length, these: spoken(numbers) }), actions: [{ label: t("app.undo"), run: () => void paper.travel("undo") }] });
}
/** After the last one of them. */
const copy = (paper: Paper) => paper.edit({ do: "copy", sheets: acting(paper), to: numbersOf(paper, acting(paper)).at(-1)! });
const step = (by: 1 | -1) => (paper: Paper) => {
  const sheets = acting(paper);
  const numbers = numbersOf(paper, sheets);
  void move(paper, sheets, by < 0 ? numbers[0] - 2 : numbers.at(-1)! + 1);
};
export async function pickAndJoin(paper: Paper): Promise<void> {
  try {
    const paths = await backend.pickOpen(true);
    if (!paths.length) return;
    // With one, its place is chosen. Several go one behind another at the end, and can be moved after.
    if (paths.length === 1) begin(paper, { kind: "files", paths }, true);
    else await joinFiles(paper, paths, paper.sheets.length);
    paper.focus();
  } catch (error) {
    notify({ tone: "error", document: paper.key, tag: "dialog", text: describeError(error) });
  }
}

const free = ({ may, mode }: Paper) => may.pages && mode === "read";
const about = (command: Omit<AppCommand, "why">): AppCommand => ({ ...command, why: "why.pages", enabled: (paper) => free(paper) && (command.enabled?.(paper) ?? true) });
registerCommands([
  { id: "view.table", label: "table.see", words: "table.seeWords", icon: "pages", shortcut: "Mod+M", active: ({ far }) => far, enabled: ({ mode }) => mode === "read", run: (paper) => (paper.far ? nearer(paper, paper.current.id) : farther(paper)) },
  about({ id: "table.join", label: "table.join", words: "table.joinWords", icon: "join", run: (paper) => void pickAndJoin(paper) }),
  about({ id: "pages.out", label: "table.takeOut", words: "table.takeOutWords", icon: "out", run: (paper) => void takeOut(paper, acting(paper)) }),
  about({ id: "pages.turnR", label: "table.turnR", words: "table.turnWords", icon: "turnR", shortcut: "Mod+R", run: (paper) => void paper.edit({ do: "turn", sheets: acting(paper), by: 90 }) }),
  about({ id: "pages.turnL", label: "table.turnL", words: "table.turnWords", icon: "turnL", shortcut: "Mod+Shift+R", run: (paper) => void paper.edit({ do: "turn", sheets: acting(paper), by: -90 }) }),
  about({ id: "pages.remove", label: "table.remove", words: "table.removeWords", icon: "del", shortcut: "Delete", notInText: true, enabled: ({ chosen }) => chosen.length > 0, run: (paper) => void remove(paper) }),
  about({ id: "pages.removeNow", label: "table.removeNow", words: "table.removeWords", enabled: ({ chosen, sheets }) => chosen.length === 0 && sheets.length > 1, run: (paper) => void remove(paper) }),
  about({ id: "pages.copy", label: "table.copy", words: "table.copyWords", icon: "copy", shortcut: "Mod+D", run: (paper) => void copy(paper) }),
  about({ id: "pages.up", label: "table.up", shortcut: "Alt+ArrowUp", quietKey: true, enabled: (paper) => numbersOf(paper, acting(paper))[0] > 1, run: step(-1) }),
  about({ id: "pages.down", label: "table.down", shortcut: "Alt+ArrowDown", quietKey: true, enabled: (paper) => numbersOf(paper, acting(paper)).at(-1)! < paper.sheets.length, run: step(1) }),
  { id: "pages.print", label: "table.print", icon: "print", enabled: ({ may, chosen }) => may.print && chosen.length > 0, why: "why.chosen", run: (paper) => void printPaper(paper, acting(paper)) },
  { id: "pages.none", label: "table.none", icon: "x", hidden: true, enabled: ({ chosen }) => chosen.length > 0, run: (paper) => { choose(paper, []); paper.focus(); } },
  { id: "find.pages", label: "table.hits", words: "words.find", icon: "pages", enabled: ({ find }) => (find?.hits.length ?? 0) > 0, why: "why.found", run: (paper) => {
    const sheets = [...new Set(paper.find!.hits.map(({ sheet }) => sheet))];
    close(paper);
    choose(paper, sheets);
  } },
]);
leaves.unshift({ is: () => carrying.get() !== null, leave: cancel }, { is: ({ chosen, range }) => chosen.length > 0 && range === null, leave: (paper) => choose(paper, []) });
leaves.push({ is: ({ far }) => far, leave: (paper) => nearer(paper, paper.current.id) });
