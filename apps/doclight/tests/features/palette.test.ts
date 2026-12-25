import { describe, expect, it } from "vitest";
import { addComment, getParts, setTrackChanges, toggleRun } from "@/editor/core";
import { getLanguage, setLanguage } from "@/app/i18n";
import { en } from "@/app/locales/shell.en";
import { es } from "@/app/locales/shell.es";
import { searchBy } from "@/features/palette/search";
import { synonymsOf } from "@/features/palette/synonyms";
import { signAs } from "@/features/settings/sign";
import { UNSIGNED } from "@/features/settings/store";
import { Harness, doc, p } from "../editor/helpers";

describe("search by names", () => {
  const entries = [
    { text: "Sección y números de página", words: "formato del número de página" },
    { text: "Insertar número de página", words: "Número de página, numerar páginas" },
    { text: "Nuevo desde plantilla", words: "plantillas, modelos" },
    { text: "Gestionar estilos", words: "administrar estilos, modificar estilos" },
    { text: "Insertar salto de página", words: "Salto de página, hoja nueva" },
    { text: "Tachado", words: "línea por encima" },
  ];
  const first = (query: string) => searchBy(entries, query, 20)[0]?.text;
  it.each([
    ["número de página", "Insertar número de página"], ["numeros de pagina", "Insertar número de página"], ["núm pág", "Insertar número de página"],
    ["plantillas", "Nuevo desde plantilla"], ["plantilla", "Nuevo desde plantilla"], ["plant", "Nuevo desde plantilla"], ["administrar estilos", "Gestionar estilos"],
    ["estilo administrar", "Gestionar estilos"], ["salto pagina", "Insertar salto de página"], ["tach", "Tachado"], ["chado", "Tachado"],
  ])("%s gives %s", (query, name) => expect(first(query)).toBe(name));
  it.each([["es", es], ["en", en]] as const)("gives the light PDF before the one with the original images (%s)", (language, names) => {
    const before = getLanguage();
    setLanguage(language);
    const commands = [
      { text: names.exportPdf, words: synonymsOf("file.pdf") },
      { text: names.exportPdfOriginal, words: synonymsOf("file.pdfOriginal") },
    ];
    for (const query of ["PDF", "pd", names.exportPdf]) expect(searchBy(commands, query, 20)[0].text).toBe(names.exportPdf);
    expect(searchBy(commands, language === "es" ? "pdf alta calidad" : "pdf high quality", 20)[0].text).toBe(names.exportPdfOriginal);
    setLanguage(before);
  });
  it("keeps the order when nothing is written, and says when there is nothing", () => {
    expect(searchBy(entries, " ", 2)).toEqual(entries.slice(0, 2));
    expect(searchBy(entries, "zanahoria", 20)).toEqual([]);
  });
});

describe("signing afterwards", () => {
  it("signs what was written here without a name, and nothing else", () => {
    const h = Object.assign(new Harness(doc(p("uno dos"), p("tres cuatro"))), { author: UNSIGNED });
    h.select("uno").run(addComment("antes", { name: UNSIGNED }), addComment("de otro", { name: "Luis" }));
    h.run(setTrackChanges(true));
    h.select("dos");
    h.dispatch(h.state.tr.insertText("2"));
    h.select("tres").run(toggleRun("bold"));
    const old = JSON.stringify(h.state.doc.toJSON());
    expect(old).toContain(`"author":"${UNSIGNED}"`);
    h.run(signAs("Ana Ruiz", "AR"));
    const signed = JSON.stringify(h.state.doc.toJSON());
    expect(signed).toBe(old.replaceAll(`"author":"${UNSIGNED}"`, '"author":"Ana Ruiz"'));
    const comments = Object.values(getParts(h.state).comments);
    expect(comments.map(({ author, initials }) => [author, initials])).toEqual([["Ana Ruiz", "AR"], ["Luis", "L"]]);
    expect(signAs("Eva", "E")(h.state)).toBe(false);
  });
  it("leaves the changes of a file that came signed like that", () => {
    const mark = { type: "insertion", attrs: { id: "1", author: UNSIGNED, date: "2020-01-01T00:00:00Z" } };
    const h = new Harness(doc(p([{ type: "text", text: "viejo", marks: [mark] }])));
    expect(signAs("Ana", "A")(h.state)).toBe(false);
  });
});
