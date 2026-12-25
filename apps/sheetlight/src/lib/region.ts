import { getLanguage } from "@/app/i18n";
import type { WorkbookEngine } from "@/engine/contract";
import { SPAIN, UNITED_STATES, currentLocale, makeLocale, setCurrentLocale, type RegionMarks } from "@/lib/locale";
import { isTauri } from "@/lib/is-tauri";
import type { AppSettings, SettingsStore } from "@/lib/settings";

/**
 * How numbers and dates are written, from the settings and Windows. The marks and dates are of the
 * region, and the names of the functions of the language of the interface, as in Excel: `=SUMA(1,2)`
 * in a computer with the region of the US.
 */

/** What `system_region` answers. */
interface SystemRegion {
  readonly name: string;
  readonly decimal: string;
  readonly thousands: string;
  readonly list: string;
  readonly date: string;
  readonly time: string;
}

/** The region of Windows. It is read once: a change in Windows is followed at the next start. */
async function readRegion(): Promise<RegionMarks> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const found = await invoke<SystemRegion | null>("system_region").catch(() => null);
    if (found) return { tag: found.name, decimal: found.decimal, group: found.thousands, list: found.list, date: found.date, time: found.time };
  }
  return typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("en") ? UNITED_STATES : SPAIN;
}

export function localeOf({ region, functions }: Pick<AppSettings, "region" | "functions">, system: RegionMarks) {
  return makeLocale({ system, es: SPAIN, en: UNITED_STATES }[region], functions ?? getLanguage());
}

/** Applies the settings now, and again each time that they change. */
export async function followRegion(engine: WorkbookEngine, settings: SettingsStore): Promise<void> {
  const system = await readRegion();
  const apply = async () => {
    const before = currentLocale();
    const next = localeOf(settings.get(), system);
    setCurrentLocale(next);
    const marks = ({ decimal, group, date }: typeof next) => [decimal, group, date].join("\n");
    if (first || marks(before) !== marks(next)) await tellEngine(engine);
    first = false;
  };
  let first = true;
  settings.subscribe(() => void apply().catch(() => undefined));
  await apply().catch(() => undefined);
}

async function tellEngine(engine: WorkbookEngine): Promise<void> {
  const { decimal, group, dateOrder, dateSeparator } = currentLocale();
  await engine.setRegion({ decimal, thousands: group, dateOrder: dateOrder.toLowerCase() as "dmy" | "mdy" | "ymd", dateSeparator });
}
