/** Pictures into a PDF, pages into pictures and the password. */
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { backend, describeError } from "~/app/backend";
import { openPictures } from "~/app/files";
import { askNewPassword } from "~/app/password";
import type { Paper } from "~/app/paper";
import { registerCommands } from "~/shell/commands";
import { acting, numbersOf } from "~/table/sheets";

async function pickPictures(): Promise<void> {
  try {
    const paths = await backend.pickPictures();
    if (paths.length) await openPictures(paths);
  } catch (error) {
    notify({ tone: "error", tag: "dialog", text: describeError(error) });
  }
}
async function savePictures(paper: Paper): Promise<void> {
  const sheets = acting(paper);
  const numbers = numbersOf(paper, sheets);
  try {
    const path = await backend.pickPicture(numbers.length === 1 ? `${paper.view.title} ${numbers[0]}.png` : `${paper.view.title}.png`);
    if (!path) return;
    await paper.settled();
    const written = await backend.savePictures(paper.id, sheets, path);
    notify({ document: paper.key, tag: "pictures", text: t("make.saved", { count: written.length }), actions: [{ label: t("app.showInFolder"), run: () => void backend.showInFolder(written[0]) }] });
  } catch (error) {
    notify({ tone: "error", document: paper.key, tag: "pictures", text: t("make.notSaved", { reason: describeError(error) }) });
  }
}
async function lock(paper: Paper): Promise<void> {
  const password = await askNewPassword(paper.doc.locked);
  if (password === null || !(await paper.edit({ do: "lock", lock: { put: password } }))) return;
  notify({ document: paper.key, tag: "lock", text: t("make.locked") });
}
async function unlock(paper: Paper): Promise<void> {
  if (await paper.edit({ do: "lock", lock: "off" })) notify({ document: paper.key, tag: "lock", text: t("make.unlocked"), actions: [{ label: t("app.undo"), run: () => void paper.travel("undo") }] });
}
/** Who has all the rights over the file. With the password to read only, they are not theirs to give. */
const owns = ({ may, mode }: Paper) => mode === "read" && Object.values(may).every(Boolean);
registerCommands([
  { id: "make.pictures", label: "make.fromPictures", words: "make.fromWords", icon: "picture", free: true, run: () => void pickPictures() },
  { id: "pages.pictures", label: "make.toPictures", words: "make.toWords", icon: "picture", enabled: ({ may, mode }) => may.copy && mode === "read", why: "why.copy", run: (paper) => void savePictures(paper) },
  { id: "lock.put", label: "make.lock", words: "make.lockWords", icon: "lock", enabled: owns, why: "why.owner", run: (paper) => void lock(paper) },
  { id: "lock.off", label: "make.unlock", words: "make.lockWords", enabled: (paper) => owns(paper) && paper.doc.locked, why: "why.unlocked", run: (paper) => void unlock(paper) },
]);
