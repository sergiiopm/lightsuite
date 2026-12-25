/** Paints the theme of the settings on the page. Runs before the first render. */
import { getSettings, subscribeSettings, updateSettings } from "@/features/settings/store";

const system = matchMedia("(prefers-color-scheme: dark)");
export const isDark = (): boolean => {
  const { theme } = getSettings();
  return theme === "dark" || (theme === "system" && system.matches);
};
const apply = () => void (document.documentElement.dataset.theme = isDark() ? "dark" : "light");

export function followTheme(): void {
  apply();
  subscribeSettings(apply);
  system.addEventListener("change", apply);
}
/** Back to following the system when the choice is what the system has. */
export function toggleTheme(): void {
  const next = isDark() ? "light" : "dark";
  updateSettings({ theme: (next === "dark") === system.matches ? "system" : next });
}
