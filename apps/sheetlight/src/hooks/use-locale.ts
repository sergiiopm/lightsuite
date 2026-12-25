import { useSyncExternalStore } from "react";
import { currentLocale, subscribeLocale, type Locale } from "@/lib/locale";

/** How numbers, dates and formulas are written now; re-renders when the settings change it. */
export const useLocale = (): Locale => useSyncExternalStore(subscribeLocale, currentLocale, currentLocale);
