/** The tab of another window that the mouse has over the bar of this one, and the place where it would go. */
import type { Guest } from "@/app/backend";
import { createStore } from "@/app/store";

export const guest = createStore<Guest | null>(null);

let spot: number | undefined;
export const setSpot = (at: number | undefined): void => void (spot = at);

/** It is here with its document, so it is not a guest any more. Says where it goes. */
export function takeSpot(): number | undefined {
  const at = spot;
  spot = undefined;
  guest.set(null);
  return at;
}
