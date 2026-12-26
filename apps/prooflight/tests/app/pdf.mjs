/** Small PDF files written here, with what each test needs. */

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
