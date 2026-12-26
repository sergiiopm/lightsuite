/** Name and version of this build, as its configuration says: "Slidelight", or "Slidelight Beta" for the one that lives beside it. After Doclight's. */
import { createStore } from "@/app/store";
import { backend } from "~/app/backend";

const FAMILY = "Slidelight";
export const product = createStore({ name: FAMILY, version: "" });
/** What tells this build apart in the window. Empty in the final one. */
export const edition = ({ name }: { name: string }): string => (name.startsWith(`${FAMILY} `) ? name.slice(FAMILY.length + 1) : "");

export async function readProduct(): Promise<void> {
  try {
    product.set(await backend.product());
  } catch {
    // The window works the same without its version.
  }
}
