/** Fonts that Office keeps on this PC, for the tests. The app reads them in `src-tauri/src/office_fonts.rs`. */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const folder = path.join(process.env.LOCALAPPDATA ?? "", "Microsoft/FontCache/4/CloudFonts");

/** The faces of a family as the page takes them (`FontSource`), or null without Office. Never write the bytes to a file. */
export function officeFont(name: string) {
  const newest = new Map<string, { revision: number; url: string; bold: boolean; italic: boolean; line: number }>();
  let files: string[];
  try {
    files = readdirSync(path.join(folder, name));
  } catch {
    return null;
  }
  for (const file of files) {
    const bytes = readFileSync(path.join(folder, name, file));
    const tables = new Map(Array.from({ length: bytes.readUInt16BE(4) }, (_, index) => {
      const at = 12 + 16 * index;
      return [bytes.toString("latin1", at, at + 4), bytes.readUInt32BE(at + 8)] as const;
    }));
    const [head, hhea] = [tables.get("head")!, tables.get("hhea")!];
    const style = bytes.readUInt16BE(tables.get("OS/2")! + 62);
    const revision = bytes.readUInt32BE(head + 4);
    const key = String(style & 0x21);
    if ((newest.get(key)?.revision ?? -1) > revision) continue;
    newest.set(key, {
      revision, url: `data:font/ttf;base64,${bytes.toString("base64")}`, bold: Boolean(style & 0x20), italic: Boolean(style & 1),
      line: (bytes.readInt16BE(hhea + 4) - bytes.readInt16BE(hhea + 6) + bytes.readInt16BE(hhea + 8)) / bytes.readUInt16BE(head + 18),
    });
  }
  return { name, installed: false, faces: [...newest.values()].map(({ revision: _revision, ...face }) => face) };
}

/** Those of the corpus files marked with `cloudFont`. */
export const CLOUD_FONTS = ["Aptos", "Aptos Display", "Aptos Narrow"];
export const cloudFonts = CLOUD_FONTS.map(officeFont);
export const hasCloudFonts = cloudFonts.every((font) => font && font.faces.length === 4);
