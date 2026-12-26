/** Cuts a text to what fits, by whole letters. `fits` measures. */
export type Cut = (text: string, fits: (text: string) => boolean) => string;

const DOTS = "…";
/** The end of a name stays: dates, versions and the extension are there. */
const END = 9;
/** As people see them, so an emoji or an accent is not cut in two. */
const lettersOf = (text: string) => Array.from(new Intl.Segmenter().segment(text), ({ segment }) => segment);

/** The most of `count` for which `fits` says yes, or 0. */
function most(count: number, fits: (count: number) => boolean): number {
  let [low, high] = [0, count];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** In the middle, with its end and its extension always seen. */
export const cutName: Cut = (text, fits) => {
  if (fits(text)) return text;
  const letters = lettersOf(text);
  const extension = lettersOf(/\.[^.\s]{1,10}$/.exec(text)?.[0] ?? "").length;
  const end = letters.slice(-Math.max(END, extension)).join("");
  const with_ = (count: number) => letters.slice(0, count).join("").trimEnd() + DOTS + end.trimStart();
  return with_(most(letters.length - end.length, (count) => fits(with_(count))));
};

/** From the left, by whole folders while one fits. */
export const cutFolder: Cut = (text, fits) => {
  if (fits(text)) return text;
  for (let at = text.indexOf("\\", 1); at >= 0 && at < text.length - 1; at = text.indexOf("\\", at + 1)) {
    const rest = DOTS + text.slice(at);
    if (fits(rest)) return rest;
  }
  const letters = lettersOf(text.slice(text.lastIndexOf("\\") + 1));
  const with_ = (count: number) => DOTS + letters.slice(letters.length - count).join("").trimStart();
  return with_(most(letters.length, (count) => fits(with_(count))));
};

/** Without the folder of the user, which goes without saying. */
export function shortFolder(folder: string, home: string): string {
  const base = home.replace(/\\+$/, "");
  if (!base || folder.slice(0, base.length).toLowerCase() !== base.toLowerCase()) return folder;
  if (folder.length === base.length) return folder.slice(folder.lastIndexOf("\\") + 1);
  return folder[base.length] === "\\" ? folder.slice(base.length + 1) || folder : folder;
}
