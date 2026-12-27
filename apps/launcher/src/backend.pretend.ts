/** A made-up suite, to look at the window in a browser: `?state=none`, `two` or `installing`, and `&fresh` with a newer Lightsuite. */
import type { Backend } from "./backend";
import { IDS, type AppState, type Id, type Suite } from "./model";

const OFFERED: Record<Id, string> = { doclight: "1.0.0-beta.8", sheetlight: "1.1.0-beta.6", slidelight: "1.0.0-beta.2", prooflight: "1.0.0-beta.4" };
const minutes = (n: number) => Date.now() - n * 60_000;
const recent: Suite["recent"] = [
  { app: "doclight", name: "Propuesta de colaboración con el Ayuntamiento de Torrelodones, versión 3.docx", folder: "C:\\Users\\ana\\Documents\\Clientes\\Ayuntamiento", openedAt: minutes(4) },
  { app: "sheetlight", name: "Presupuesto 2027.xlsx", folder: "C:\\Users\\ana\\Documents\\Cuentas", openedAt: minutes(52) },
  { app: "doclight", name: "Notas de la reunión.md", folder: "C:\\Users\\ana\\Desktop", openedAt: minutes(200) },
  { app: "sheetlight", name: "Exportación de ventas por comercial y trimestre 2026-12-18.csv", folder: "\\\\servidor\\compartida\\Comercial\\Informes trimestrales\\2026", openedAt: minutes(1500) },
  { app: "doclight", name: "Contrato de arrendamiento.docx", folder: "C:\\Users\\ana\\Documents\\Contratos", openedAt: minutes(4400) },
  { app: "sheetlight", name: "Gastos.xlsx", folder: "D:\\", openedAt: minutes(8800) },
  { app: "doclight", name: "Acta.docx", folder: "C:\\Users\\ana\\Documents\\Comunidad de vecinos", openedAt: minutes(23000) },
  { app: "doclight", name: "Lista de la compra.txt", folder: "C:\\Users\\ana\\Desktop", openedAt: minutes(40000) },
].map((item) => ({ ...item, app: item.app as Id, path: `${item.folder}\\${item.name}` }));

const given = new URLSearchParams(location.search);
const state = given.get("state") ?? "two";
const start: Record<string, Partial<Record<Id, Partial<AppState>>>> = {
  none: {},
  two: { doclight: { installed: "1.0.0-beta.6", update: true }, sheetlight: { installed: OFFERED.sheetlight } },
  installing: { doclight: { installed: OFFERED.doclight }, sheetlight: { work: "installing" }, slidelight: { work: "waiting" } },
};
let suite: Suite = {
  apps: IDS.map((id) => ({ id, installed: null, offered: OFFERED[id], update: false, work: null, ...start[state]?.[id] })),
  recent: state === "two" ? recent : [],
  fresh: given.has("fresh") ? "1.0.0-beta.5" : null,
  home: "C:\\Users\\ana",
};
let tell: (suite: Suite) => void = () => undefined;
const change = (id: Id, patch: Partial<AppState>) => {
  suite = { ...suite, apps: suite.apps.map((app) => (app.id === id ? { ...app, ...patch } : app)) };
  tell(suite);
};
const nothing = () => Promise.resolve();
const never = () => () => undefined;

export const pretend: Backend = {
  suite: () => Promise.resolve(suite),
  onSuite: (listener) => { tell = listener; return () => undefined; },
  onTrouble: never,
  act(id, action) {
    if (action === "update" && id === "doclight" && given.has("open")) return Promise.reject("appOpen");
    change(id, { work: `${action.replace(/e$/, "")}ing` as AppState["work"] });
    setTimeout(() => change(id, { work: null, update: false, installed: action === "uninstall" ? null : OFFERED[id] }), 2500);
    return Promise.resolve();
  },
  renew: () => new Promise((_, no) => setTimeout(() => no("notRenewed"), 1500)),
  openApp: nothing, openDocument: () => Promise.reject("gone"), ready: nothing, minimize: nothing, toggleMaximize: nothing, requestClose: nothing,
  onMaximizedChange: never, onMaximizeButton: never, setMaximizeButton: nothing,
};
