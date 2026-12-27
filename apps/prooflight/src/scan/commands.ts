/** Text for the pages that are only a picture, with the reader of pictures that Windows has. Nothing leaves this PC. */
import { getLanguage, t, type MessageKey } from "@/app/i18n";
import { ask, dismissTag, notify } from "@/app/messages";
import { backend, describeError, type Recognised } from "~/app/backend";
import { jobOf, long } from "~/app/jobs";
import type { Paper } from "~/app/paper";
import { activePaper, getPaper, onPulse } from "~/app/session";
import { registerCommands } from "~/shell/commands";
import { numbersOf, spoken } from "~/table/sheets";

const TAG = "scan";

/** A language as it is called in the one of the app. */
export const nameOf = (tag: string): string => new Intl.DisplayNames(getLanguage(), { type: "language" }).of(tag) ?? tag;
/** What went well first, and then what did not and where. */
export function tellRecognised(paper: Paper, { scans, left, done, empty, failed, missing }: Recognised): string {
  if (!scans) return t("scan.nothing");
  const about = (key: "scan.empty" | "scan.failed", sheets: number[]) => {
    const numbers = numbersOf(paper, sheets);
    return numbers.length ? t(key, { count: numbers.length, these: spoken(numbers) }) : "";
  };
  return [
    done.length ? t(paper.may.copy ? "scan.done" : "scan.doneFind", { count: done.length }) : "", left ? t("scan.left", { count: left }) : "", about("scan.empty", empty), about("scan.failed", failed),
    missing ? t("scan.missing", { language: nameOf(missing) }) : "",
  ].filter(Boolean).join(" ");
}
/** Asked before, because it takes a while and the signature is what the file is worth. */
async function agreed(paper: Paper): Promise<boolean> {
  const before = t("lost.before");
  if (paper.known.has(before) || !paper.sheets.some(({ source }) => paper.doc.sources[source].signatures > 0)) return true;
  const answer = await ask({
    title: t("scan.signedTitle"), text: t("scan.signedText"), cancel: "cancel",
    choices: [{ value: "cancel", label: t("common.cancel") }, { value: "go", label: t("scan.anyway"), variant: "primary" }],
  });
  if (answer === "go") paper.known.add(before);
  return answer === "go";
}
async function recognise(paper: Paper): Promise<void> {
  dismissTag(TAG, paper.key);
  if (!(await agreed(paper)) || !getPaper(paper.key)) return;
  try {
    const result = await long(paper, "scan.doing", async (job, steps) => {
      await paper.settled();
      const found = await backend.recognise(paper.id, job, steps);
      if (found.done.length) await paper.recognised();
      return found;
    });
    if (!result) return;
    const more = result.failed.length > 0 || result.missing !== null;
    notify({
      document: paper.key, tag: TAG, lasting: more, text: tellRecognised(paper, result),
      actions: result.done.length ? [{ label: t("app.undo"), run: () => void paper.travel("undo") }] : undefined,
    });
  } catch (error) {
    if (getPaper(paper.key)) notify({ tone: "error", document: paper.key, tag: TAG, text: t("scan.notDone", { reason: describeError(error) }) });
  }
}

const can = (paper: Paper) => paper.mode === "read" && paper.may.change && !jobOf(paper);
registerCommands([{
  id: "scan", label: "scan.do", words: "scan.words", icon: "scan", enabled: can,
  get why(): MessageKey {
    const paper = activePaper();
    return paper && !paper.may.change ? "why.change" : paper && jobOf(paper) ? "why.busy" : "why.now";
  },
  run: (paper) => void recognise(paper),
}]);

// ------------------------------------------------------------ the notice

/** Files that have been told already, by their place. The last ones, because it is only a notice. */
const STORAGE = "prooflight.scans";
const MOST = 200;
function toldOf(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(STORAGE) ?? "[]");
    return Array.isArray(list) ? list.filter((path) => typeof path === "string") : [];
  } catch {
    return [];
  }
}
function remember(path: string): void {
  try {
    localStorage.setItem(STORAGE, JSON.stringify([path, ...toldOf().filter((other) => other !== path)].slice(0, MOST)));
  } catch {
    // It will be told again another day.
  }
}
/** More letters than this on a page, and it is not worth asking. */
const FEW = 600;
/** The pages of each paper that were looked at. Null when there is nothing more to say of it. */
const seen = new WeakMap<Paper, Set<string> | null>();
/** Looks at the page that is read, once it is drawn, and never makes it wait. */
onPulse(() => {
  const paper = activePaper();
  if (!paper || paper.far || !paper.stage || seen.get(paper) === null) return;
  const path = paper.view.path?.toLowerCase();
  if (!seen.has(paper)) {
    const told = path !== undefined && toldOf().includes(path);
    seen.set(paper, told ? null : new Set());
    if (told) return;
  }
  const sheet = paper.current;
  const pages = seen.get(paper)!;
  const name = `${sheet.source}/${sheet.page}`;
  if (pages.has(name) || !can(paper)) return;
  const facts = paper.facts(sheet);
  if (!facts) return;
  pages.add(name);
  if (facts.text.length > FEW) return;
  void backend.isScan(paper.id, sheet.id).then((is) => {
    if (!is || !can(paper) || seen.get(paper) === null) return;
    seen.set(paper, null);
    if (path !== undefined) remember(path);
    notify({ document: paper.key, tag: TAG, lasting: true, text: t(paper.may.copy ? "scan.offer" : "scan.offerFind"), actions: [{ label: t("scan.do"), run: () => void recognise(paper) }] });
  }, () => undefined);
});
