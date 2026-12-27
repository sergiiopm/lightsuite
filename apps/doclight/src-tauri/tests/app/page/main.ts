import { backend, describeError } from "@/app/backend";

const events: unknown[] = [];
const state = { backend, describeError, events, mayClose: false };
backend.onOpenFiles(async () => events.push(["open", await backend.startupFiles()]));
backend.onFileChanged((change) => events.push(["file", change.kind, change.id]));
backend.onMaximizedChange((maximized) => events.push(["maximized", maximized]));
backend.onMaximizeButton((button) => events.push(["button", button]));
backend.onCloseRequested(() => {
  events.push(["close"]);
  return state.mayClose;
});
const area = document.querySelector("#max")!.getBoundingClientRect();
void backend.setMaximizeButton(area);
document.addEventListener("securitypolicyviolation", (event) => events.push(["csp", event.violatedDirective, event.blockedURI]));
Object.assign(window, { native: state });
export type State = typeof state;
