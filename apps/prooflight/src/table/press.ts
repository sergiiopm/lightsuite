/** While it is read, the number of each page is where the page is taken by. */
import { addPress } from "~/read/reader";
import { pick } from "./sheets";
import { carrySheets } from "./table";

addPress((event, leaf, paper) => {
  if (!leaf || !(event.target as Element).closest(".number")) return false;
  event.preventDefault();
  if (paper.mode !== "read") return true;
  const { id } = leaf.sheet;
  carrySheets(event, paper, id, () => pick(paper, id, { more: !event.shiftKey, range: event.shiftKey }));
  return true;
});
