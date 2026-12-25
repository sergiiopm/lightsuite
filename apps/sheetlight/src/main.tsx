import React from "react";
import ReactDOM from "react-dom/client";
import App from "@/App";
import { getLanguage } from "@/app/i18n";
import { readProduct } from "@/lib/product";
import { getSettingsStore } from "@/lib/settings";
import { applyTheme, resolveTheme } from "@/lib/theme";
import "@/locales";
import { installTooltips } from "@/ui/tooltip";
import "@/index.css";

// Before the first frame, so that nothing changes color.
applyTheme(resolveTheme(getSettingsStore().get().theme));
document.documentElement.lang = getLanguage();
installTooltips();
void readProduct();

ReactDOM.createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
