import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { getLanguage } from "@/app/i18n";
import { QuestionDialog } from "@/shell/Question";
import { installTooltips } from "@/ui/tooltip";
import { Apps } from "./Apps";
import { backend } from "./backend";
import { installKeys } from "./keys";
import "./locales";
import { Notices } from "./Notices";
import { Recent } from "./Recent";
import { follow } from "./suite";
import { TitleBar } from "./TitleBar";
import "./index.css";

document.documentElement.lang = getLanguage();
const dark = matchMedia("(prefers-color-scheme: dark)");
const applyTheme = () => void (document.documentElement.dataset.theme = dark.matches ? "dark" : "light");
applyTheme();
dark.addEventListener("change", applyTheme);
// The page is not a document: Windows has its own menu for the title, and the rest has none.
window.addEventListener("contextmenu", (event) => event.preventDefault());

const root = createRoot(document.getElementById("root")!);
const draw = () => flushSync(() => root.render(<><TitleBar /><main><Apps /><Recent /><Notices /></main><QuestionDialog /></>));
installTooltips();
installKeys();
// Drawn once, with what there is, and only then shown.
// The names are cut to their measure, so the letters have to be there.
await Promise.all([follow().catch(console.error), document.fonts.load("500 13px \"Schibsted Grotesk\"")]);
draw();
await backend.ready();
