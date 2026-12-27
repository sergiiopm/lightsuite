/** What the native side says of the suite. Mirrors `suite.rs`. */
export const IDS = ["doclight", "sheetlight", "slidelight", "prooflight"] as const;
export type Id = (typeof IDS)[number];
export const NAMES: Record<Id, string> = { doclight: "Doclight", sheetlight: "Sheetlight", slidelight: "Slidelight", prooflight: "Prooflight" };
/** What each one opens, for its row. */
export const OPENS: Record<Id, string> = { doclight: ".docx, .md, .txt", sheetlight: ".xlsx, .csv", slidelight: ".pptx", prooflight: ".pdf" };

export type Action = "install" | "update" | "uninstall";
export type Work = "waiting" | "installing" | "updating" | "uninstalling";
export interface AppState {
  id: Id;
  /** The version that is installed. */
  installed: string | null;
  /** The one that Lightsuite carries. */
  offered: string | null;
  /** That one is newer. */
  update: boolean;
  work: Work | null;
}
export interface Document {
  app: Id;
  path: string;
  name: string;
  folder: string;
  openedAt: number;
}
export interface Suite {
  apps: AppState[];
  recent: Document[];
  /** The version of a newer Lightsuite, which is here and can be put. */
  fresh: string | null;
  /** The folder of the user, which goes without saying. */
  home: string;
}
/** What went wrong, as `suite.rs` says it. */
export type Problem = "damaged" | "appOpen" | "installUnfinished" | "uninstallUnfinished" | "gone" | "noStart" | "busy" | "notListed" | "notRenewed";
export interface Trouble {
  /** Without one, it is about Lightsuite. */
  app: Id | null;
  problem: Problem;
}
