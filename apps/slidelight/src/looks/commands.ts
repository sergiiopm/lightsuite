/** What this area adds to the actions of the app. */
import "./locales";
import type { Deck } from "~/app/deck";
import { registerCommands } from "~/shell/commands";
import { editPicture, opened, openLayouts, pictureOf } from "./open";
import { choosePictures, insertPictures, replacePicture } from "./pictures";

const hasPicture = (deck: Deck) => pictureOf(deck) !== null;

registerCommands([
  {
    id: "picture.insert", label: "pictures.insert", words: "pictures.insertWords", icon: "image",
    run: async (deck) => {
      // Where the caret is now, and not where it is after the dialog.
      const place = { slide: deck.current, after: deck.script?.line };
      await insertPictures(deck, await choosePictures(true), place);
    },
  },
  { id: "picture.edit", label: "pictures.edit", words: "pictures.editWords", icon: "crop", enabled: hasPicture, run: editPicture },
  {
    id: "picture.replace", label: "pictures.replace", words: "pictures.replaceWords", icon: "swap", enabled: hasPicture,
    run: async (deck) => {
      const [old, slide] = [pictureOf(deck), deck.current];
      const [file] = await choosePictures(false);
      if (file && old) await replacePicture(deck, file, slide, old);
    },
  },
  { id: "looks.open", label: "looks.open", words: "looks.words", icon: "look", run: (deck) => opened.set({ kind: "looks", deck }) },
  { id: "slide.layout", label: "layouts.change", words: "layouts.words", icon: "layout", enabled: ({ script }) => script === null, run: (deck) => openLayouts(deck, "change") },
]);
