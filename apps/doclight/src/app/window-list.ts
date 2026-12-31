/** The other windows of the app. */
import { backend, type WindowInfo } from "@/app/backend";
import { createStore, sameShape } from "@/app/store";

export const otherWindows = createStore<WindowInfo[]>([]);

export const followWindows = (): (() => void) => backend.onWindows((all) => {
  const others = all.filter(({ label }) => label !== backend.window);
  if (!sameShape(others, otherWindows.get())) otherWindows.set(others);
});
