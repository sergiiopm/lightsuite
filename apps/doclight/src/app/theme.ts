/** Paints the theme of the settings on the page. Runs before the first render. */
import { getSettings, subscribeSettings, updateSettings } from "@/features/settings/store";

const system = matchMedia("(prefers-color-scheme: dark)");
export const isDark = (): boolean => {
  const { theme } = getSettings();
  return theme === "dark" || (theme === "auto" && system.matches);
};
const apply = () => void (document.documentElement.dataset.theme = isDark() ? "dark" : "light");

export function followTheme(): void {
  apply();
  subscribeSettings(apply);
  system.addEventListener("change", apply);
}
export const toggleTheme = (): void => updateSettings({ theme: isDark() ? "light" : "dark" });
