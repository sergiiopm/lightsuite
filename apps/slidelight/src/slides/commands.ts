/** What this area adds to the actions of the app. */
import "./locales";
import "./slides.css";
import { registerCommands } from "~/shell/commands";
import { canKeep, copySlides, keepLook, pasteFromMenu } from "./clipboard";

registerCommands([
  { id: "slide.cut", label: "slides.cut", words: "slides.words", enabled: ({ order }) => order.length > 1, why: "why.only", run: (deck) => void copySlides(deck, true) },
  { id: "slide.copy", label: "slides.copy", words: "slides.words", run: (deck) => void copySlides(deck, false) },
  { id: "slide.paste", label: "slides.paste", words: "slides.words", run: (deck) => void pasteFromMenu(deck) },
  { id: "slide.keepLook", label: "slides.keep", words: "slides.keepWords", enabled: canKeep, why: "slides.keepWhy", run: (deck) => void keepLook(deck) },
]);
