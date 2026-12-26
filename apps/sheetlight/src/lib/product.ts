/** Name and version of this build, as its configuration says: "Sheetlight", or "Sheetlight Beta" for the one that lives beside it. */
import { createStore } from "@/hooks/store";
import { isTauri } from "@/lib/is-tauri";
import packageInfo from "../../package.json";

export interface Product { readonly name: string; readonly version: string }

const FAMILY = "Sheetlight";
export const product = createStore<Product>({ name: FAMILY, version: packageInfo.version });
/** What tells this build apart in the window. Empty in the final one. */
export const edition = ({ name }: Product): string => (name.startsWith(`${FAMILY} `) ? name.slice(FAMILY.length + 1) : "");

export async function readProduct(): Promise<void> {
  if (!isTauri()) return;
  try {
    const { getName, getVersion } = await import("@tauri-apps/api/app");
    const [name, version] = await Promise.all([getName(), getVersion()]);
    product.set({ name, version });
  } catch {
    // The window works the same without them.
  }
}
