/** Name and version of this build, as its configuration says: "Doclight", or "Doclight Beta" for the one that lives beside it. */
import { backend, type Product } from "@/app/backend";
import { createStore } from "@/app/store";

const FAMILY = "Doclight";
export const product = createStore<Product>({ name: FAMILY, version: "" });
/** What tells this build apart in the window. Empty in the final one. */
export const edition = ({ name }: Product): string => (name.startsWith(`${FAMILY} `) ? name.slice(FAMILY.length + 1) : "");

export async function readProduct(): Promise<void> {
  try {
    product.set(await backend.product());
  } catch {
    // The window works the same without its version.
  }
}
