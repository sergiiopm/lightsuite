/** A PDF as a Word document. The conversion is in `crates/pdf`, see `src/word` there. */
import { getLanguage, t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { BackendError, backend, describeError, type Word, type WordLoss } from "~/app/backend";
import { beforeFile } from "~/app/files";
import { jobOf, long } from "~/app/jobs";
import { sizeOf } from "~/app/lost";
import type { Paper } from "~/app/paper";
import { activePaper } from "~/app/session";
import { nameOf } from "~/scan/commands";
import { registerCommands } from "~/shell/commands";

/** "página 3" or "páginas 1-4, 7 y 5 más": what is together goes together, and a long list is cut. */
export function pagesOf(pages: readonly number[], most = 5): string {
  const runs: [number, number][] = [];
  for (const page of [...pages].sort((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last && page <= last[1] + 1) last[1] = page;
    else runs.push([page, page]);
  }
  const shown = runs.length > most ? runs.slice(0, most - 1) : runs;
  const rest = runs.slice(shown.length).reduce((sum, [from, to]) => sum + to - from + 1, 0);
  const texts = shown.map(([from, to]) => (from === to ? String(from) : `${from}-${to}`));
  if (rest) texts.push(t("word.more", { count: rest }));
  return t("word.at", { count: pages.length, list: new Intl.ListFormat(getLanguage(), { type: "conjunction" }).format(texts) });
}
/** What did not go as text, a line each. */
export const tellWord = (lost: readonly WordLoss[]): string[] => lost.map(({ what, pages }) => t("word.line", { what: t(`word.${what}`), pages: pagesOf(pages) }));

function tell(paper: Paper, { path, name, bytes, lost, missing, unread }: Word): void {
  const failed = (error: unknown) => notify({ tone: "error", tag: "word.open", text: t("word.notOpened", { name, reason: describeError(error) }) });
  notify({
    // What was lost has to be read, so it stays until it is closed.
    document: paper.key, tag: "word", lasting: lost.length > 0,
    text: [t("word.saved", { name, size: sizeOf(bytes) }), ...tellWord(lost), missing ? t("word.missing", { language: nameOf(missing) }) : "", unread ? t(`error.${unread}`) : ""].filter(Boolean).join("\n"),
    actions: [
      { label: t("word.open"), run: () => void backend.openWord(path).catch(failed) },
      { label: t("app.showInFolder"), run: () => void backend.showInFolder(path).catch(failed) },
    ],
  });
}

let asking = false;
async function toWord(paper: Paper, chosen?: string): Promise<void> {
  if (asking) return;
  asking = true;
  let path: string | null = chosen ?? null;
  try {
    for (const finish of beforeFile) await finish(paper);
    await paper.settled();
    path ??= await backend.pickWord(`${paper.view.path?.replace(/\.pdf$/i, "") ?? paper.view.title}.docx`).finally(() => { asking = false; });
    asking = false;
    if (!path) return;
    const to = path;
    const made = await long(paper, "word.doing", (job, steps) => backend.toWord(paper.id, to, job, steps));
    if (made) tell(paper, made);
  } catch (error) {
    const code = error instanceof BackendError ? error.code : "unknown";
    const name = path?.replace(/^.*[\\/]/, "") ?? "";
    const reason = code === "inUse" ? t("word.inUse", { name }) : code === "unsupportedFormat" ? t("word.ending") : describeError(error);
    const other = { label: t("word.other"), run: () => void toWord(paper) };
    notify({
      tone: "error", document: paper.key, tag: "word", text: t("word.failed", { reason }),
      actions: code === "forbidden" || code === "refused" ? undefined : path && code !== "unsupportedFormat" ? [{ label: t("word.again"), run: () => void toWord(paper, path!) }, other] : [other],
    });
  } finally {
    asking = false;
  }
}
const idle = (paper: Paper) => paper.mode === "read" && !jobOf(paper);
registerCommands([
  {
    id: "word", label: "word.short", words: "word.words", icon: "word", enabled: (paper) => paper.may.copy && idle(paper),
    get why() { return activePaper()?.may.copy ? (jobOf(activePaper()!) ? "why.busy" as const : "why.now" as const) : "why.copy" as const; },
    run: (paper) => void toWord(paper),
  },
]);
