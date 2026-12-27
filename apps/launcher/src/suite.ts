/** The suite as the native side last told it, and what can be asked of it. */
import { t } from "@/app/i18n";
import { ask, dismissTag, notify } from "@/app/messages";
import { createStore } from "@/app/store";
import { backend } from "./backend";
import { NAMES, type Action, type Document, type Id, type Problem, type Suite } from "./model";

export const suite = createStore<Suite | null>(null);

const PROBLEMS: Problem[] = ["damaged", "appOpen", "installUnfinished", "uninstallUnfinished", "gone", "noStart", "busy", "notListed", "notRenewed"];
/** One notice for each app, and one for Lightsuite: the last one. */
function say(app: Id | null, reason: unknown, name = ""): void {
  const problem = PROBLEMS.find((one) => one === reason);
  if (!problem) console.error(reason);
  // To close an app is not a fault of anybody. It stays all the same until it is done or closed.
  const tone = problem === "appOpen" || problem === "busy" ? "info" : "error";
  notify({ tone, lasting: true, tag: app ?? "lightsuite", text: t(`suite.${problem ?? "unknown"}`, { app: app ? NAMES[app] : "Lightsuite", name }) });
}

export async function act(app: Id, action: Action): Promise<void> {
  dismissTag(app);
  if (action === "uninstall") {
    const answer = await ask({
      title: t("suite.uninstallTitle", { app: NAMES[app] }), text: t("suite.uninstallText"), cancel: "cancel",
      choices: [{ value: "cancel", label: t("suite.cancel") }, { value: "uninstall", label: t("suite.uninstall"), variant: "danger" }],
    });
    if (answer === "cancel") return;
  }
  await backend.act(app, action).catch((reason: unknown) => say(app, reason));
}
export async function openApp(app: Id): Promise<void> {
  dismissTag(app);
  await backend.openApp(app).catch((reason: unknown) => say(app, reason));
}
export async function openDocument({ app, path, name }: Document): Promise<void> {
  dismissTag(app);
  await backend.openDocument(app, path).catch((reason: unknown) => say(app, reason, name));
}

/** Puts the newer Lightsuite. This window closes and that one comes. Says whether it goes on. */
export async function renew(): Promise<boolean> {
  dismissTag("lightsuite");
  return backend.renew().then(() => true, (reason: unknown) => { say(null, reason); return false; });
}

export async function follow(): Promise<void> {
  backend.onSuite(suite.set);
  backend.onTrouble(({ app, problem }) => say(app, problem));
  suite.set(await backend.suite());
}
