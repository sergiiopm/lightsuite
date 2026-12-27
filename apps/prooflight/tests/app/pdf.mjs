/** Small PDF files written here, with what each test needs. */
import { createHash } from "node:crypto";

const string = (text) => `(${Buffer.from(text, "latin1").toString("latin1").replace(/[\\()]/g, "\\$&")})`;
/**
 * `pages`: for each one its lines, from top to bottom. `heads`: `[title, page, level]`. `links`: `[page, rect, to]`, where
 * `to` is a page or an address. `turn`: 90 for a sheet that lies on its side, written so that it is read upright. `form`: a field for a name and a box to mark on the first page. `size`: of the pages.
 */
export function pdf(pages, { heads = [], links = [], form = false, size = [300, 400], turn = 0 } = {}) {
  const objects = [null];
  const add = (body) => objects.push(body) - 1;
  const [catalog, tree, font] = [add(""), add(""), add("<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>")];
  const ids = pages.map(() => add(""));
  const fields = !form ? [] : [
    add(`<</Type/Annot/Subtype/Widget/FT/Tx/T(name)/TU(Full name)/Rect[50 50 200 70]/F 4/P ${ids[0]} 0 R>>`),
    add(`<</Type/Annot/Subtype/Widget/FT/Btn/T(agree)/TU(Agree)/Rect[50 100 66 116]/F 4/P ${ids[0]} 0 R/V/Off/AS/Off/AP<</N<</Yes ${objects.length + 1} 0 R/Off ${objects.length + 1} 0 R>>>>>>`),
  ];
  if (form) add("<</Type/XObject/Subtype/Form/BBox[0 0 16 16]/Length 0>>stream\n\nendstream");
  pages.forEach((lines, index) => {
    const place = (row) => (turn === 90 ? `0 1 -1 0 ${50 + row * 20} 40 Tm` : `40 ${size[1] - 50 - row * 20} Td`);
    const text = lines.map((line, row) => `BT /F1 12 Tf ${place(row)} ${string(line)} Tj ET`).join("\n");
    const content = add(`<</Length ${text.length}>>stream\n${text}\nendstream`);
    const notes = links.filter(([page]) => page === index).map(([, rect, to]) => add(`<</Type/Annot/Subtype/Link/Rect[${rect.join(" ")}]/Border[0 0 0]${typeof to === "number" ? `/Dest[${ids[to]} 0 R/XYZ null null null]` : `/A<</S/URI/URI${string(to)}>>`}>>`));
    const all = [...notes, ...(index ? [] : fields)];
    objects[ids[index]] = `<</Type/Page/Parent ${tree} 0 R/Contents ${content} 0 R${turn ? `/Rotate ${turn}` : ""}${all.length ? `/Annots[${all.map((id) => `${id} 0 R`).join(" ")}]` : ""}>>`;
  });
  objects[tree] = `<</Type/Pages/Count ${pages.length}/Kids[${ids.map((id) => `${id} 0 R`).join(" ")}]/MediaBox[0 0 ${size.join(" ")}]/Resources<</Font<</F1 ${font} 0 R>>>>>>`;
  let outline = "";
  if (heads.length) {
    const root = add("");
    const own = heads.map(() => add(""));
    heads.forEach(([title, page, level = 0], index) => {
      const same = (from, step) => { for (let at = from + step; at >= 0 && at < heads.length; at += step) { const other = heads[at][2] ?? 0; if (other < level) return null; if (other === level) return own[at]; } return null; };
      const parent = own[heads.slice(0, index).findLastIndex(([, , other = 0]) => other < level)] ?? root;
      const kids = own.filter((_, at) => { if (at <= index) return false; const next = heads.findIndex(([, , other = 0], i) => i > index && other <= level); return (heads[at][2] ?? 0) === level + 1 && (next < 0 || at < next); });
      const [before, after] = [same(index, -1), same(index, 1)];
      objects[own[index]] = `<</Title${string(title)}/Parent ${parent} 0 R/Dest[${ids[page]} 0 R/XYZ null null null]${before ? `/Prev ${before} 0 R` : ""}${after ? `/Next ${after} 0 R` : ""}${kids.length ? `/First ${kids[0]} 0 R/Last ${kids.at(-1)} 0 R/Count ${kids.length}` : ""}>>`;
    });
    const top = own.filter((_, index) => !heads[index][2]);
    objects[root] = `<</Type/Outlines/First ${top[0]} 0 R/Last ${top.at(-1)} 0 R/Count ${top.length}>>`;
    outline = `/Outlines ${root} 0 R`;
  }
  objects[catalog] = `<</Type/Catalog/Pages ${tree} 0 R${outline}${form ? `/AcroForm<</Fields[${fields.map((id) => `${id} 0 R`).join(" ")}]/DA(/Helv 10 Tf 0 g)/DR<</Font<</Helv ${font} 0 R>>>>>>` : ""}>>`;
  let out = "%PDF-1.7\n";
  let table = "0000000000 65535 f \n";
  objects.slice(1).forEach((body, index) => {
    table += `${String(out.length).padStart(10, "0")} 00000 n \n`;
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const start = out.length;
  return Buffer.from(`${out}xref\n0 ${objects.length}\n${table}trailer\n<</Size ${objects.length}/Root ${catalog} 0 R>>\nstartxref\n${start}\n%%EOF\n`, "latin1");
}
export const lines = (count, word = "Page") => Array.from({ length: count }, (_, index) => [`${word} ${index + 1}`, `The number ${index + 1} of this document`]);
/** Pages that are only a picture, an A4 each, from JPEG files of 1240 x 1754. The same picture goes in the file once. */
export function scans(pictures) {
  const parts = ["%PDF-1.7\n"];
  const places = [];
  let size = parts[0].length;
  const add = (...body) => {
    places.push(size);
    for (const part of [`${places.length} 0 obj\n`, ...body, "\nendobj\n"]) {
      parts.push(part);
      size += part.length;
    }
  };
  const each = [...new Set(pictures)];
  const first = 4 + each.length;
  add("<</Type/Catalog/Pages 2 0 R>>");
  add(`<</Type/Pages/Count ${pictures.length}/Kids[${pictures.map((_, index) => `${first + index} 0 R`).join(" ")}]/MediaBox[0 0 595.2 841.92]>>`);
  add("<</Length 34>>stream\nq 595.2 0 0 841.92 0 0 cm /P0 Do Q\n\nendstream");
  for (const data of each) add(`<</Type/XObject/Subtype/Image/Width 1240/Height 1754/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${data.length}>>stream\n`, data, "\nendstream");
  for (const data of pictures) add(`<</Type/Page/Parent 2 0 R/Contents 3 0 R/Resources<</XObject<</P0 ${4 + each.indexOf(data)} 0 R>>>>>>`);
  const table = places.map((place) => `${String(place).padStart(10, "0")} 00000 n \n`).join("");
  parts.push(`xref\n0 ${places.length + 1}\n0000000000 65535 f \n${table}trailer\n<</Size ${places.length + 1}/Root 1 0 R>>\nstartxref\n${size}\n%%EOF\n`);
  return Buffer.concat(parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : part)));
}
/** What the owner of a file can keep for himself, as it is written in it. */
export const NO_COPYING = -20;
export const NO_CHANGES = -12;
/** The same file, which its owner has limited. The oldest protection, which changes no length. */
export function closed(bytes, rights = NO_COPYING) {
  const rc4 = (key, data) => {
    const s = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; [s[i], s[j]] = [s[j], s[i]]; }
    let i = 0, j = 0;
    return Buffer.from(data.map((byte) => { i = (i + 1) & 255; j = (j + s[i]) & 255; [s[i], s[j]] = [s[j], s[i]]; return byte ^ s[(s[i] + s[j]) & 255]; }));
  };
  const md5 = (...parts) => createHash("md5").update(Buffer.concat(parts)).digest();
  const pad = Buffer.from("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A", "hex");
  const id = Buffer.alloc(16, 7);
  const owner = rc4(md5(Buffer.concat([Buffer.from("owner"), pad]).subarray(0, 32)).subarray(0, 5), pad);
  const p = Buffer.alloc(4);
  p.writeInt32LE(rights);
  const key = md5(pad, owner, p, id).subarray(0, 5);
  let text = Buffer.from(bytes).toString("latin1");
  text = text.replace(/(\d+) 0 obj\s*<<[^>]*\/Length \d+>>stream\n([^]*?)\nendstream/g, (whole, number, inside) => {
    const own = Buffer.from([number & 255, number >> 8, 0, 0, 0]);
    return whole.replace(inside, () => rc4(md5(key, own).subarray(0, 10), Buffer.from(inside, "latin1")).toString("latin1"));
  });
  const hex = (buffer) => `<${buffer.toString("hex")}>`;
  const lock = `/ID[${hex(id)}${hex(id)}]/Encrypt<</Filter/Standard/V 1/R 2/P ${rights}/O${hex(owner)}/U${hex(rc4(key, pad))}>>`;
  return Buffer.from(text.replace(/trailer\s*<</, (start) => start + lock), "latin1");
}
/** Lines of 1240 x 1754 points, an A4 at 150 for each inch, and where a word of them is, as parts of the page. */
export const STORY = ["En un lugar de la Mancha, de cuyo nombre no quiero", "acordarme, no ha mucho tiempo que vivía un hidalgo", "de los de lanza en astillero, adarga antigua, rocín", "flaco y galgo corredor. Frisaba la edad de nuestro", "hidalgo con los cincuenta años."];
export const paint = (page, list) => page.evaluate((pages) => pages.map((rows) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 1240, height: 1754 });
  const draw = canvas.getContext("2d");
  draw.fillStyle = "#fff";
  draw.fillRect(0, 0, 1240, 1754);
  draw.fillStyle = "#1a1a1a";
  draw.font = "38px Georgia";
  rows.forEach((row, index) => draw.fillText(row, 130, 220 + index * 60));
  const from = draw.measureText("acordarme, no ha mucho tiempo que ").width;
  return { data: canvas.toDataURL("image/jpeg", 0.85).split(",")[1], word: [(130 + from) / 1240, (130 + from + draw.measureText("vivía").width) / 1240, 280 / 1754] };
}), list);
