# PDF app mockups

Interactive proposals for the PDF app of Lightsuite. Each page is one file that works offline from the disk.

```
node docs/pdf/design/build.mjs
PW=<playwright-core folder> CHROME=<chrome-headless-shell> node docs/pdf/design/shoot.mjs [part of a name]
PW=<playwright-core folder> CHROME=<chrome-headless-shell> node docs/pdf/design/check.mjs
```

Options in the address of `pagina.html`: `?tema=dark`, `?doc=pliego|anexo|contrato|largo` (`largo` has 1,000 pages),
`?p=9` for the page, `?nivel=ligera|media|fuerte` for the first level of the reduction, and `?nombre=`, `?marca=`, `?color=` of
`src/marks.js`.

| Path | What it is |
|---|---|
| `src/planos.js`, `pliego.js`, `contrato.js`, `docs.js`, `docs.css` | The three documents, 62 pages. Amounts, areas and drawings are worked out from the same figures |
| `src/core.js`, `core.css` | Window, tabs, bar, palette, pages, search, marks, reduction, undo |
| `src/ink.js` | The pen: width from the speed or the pressure, one closed outline for each stroke |
| `src/pagina.js`, `pagina.css` | The proposal Página |
| `make/` | How the pictures were made: `scene.html` draws the market, `scans.html` lays out the annex, `paper.py` scans it |

## Licenses

All the pictures are drawn by `make/`, there are no photographs of others. People, companies, places and numbers are made up.
The fonts are under the SIL Open Font License, reduced to Latin, with their text beside them in `src/fonts/`: Source Serif 4,
STIX Two Text, Archivo, and, only inside the scans, Courier Prime and Nothing You Could Do. Schibsted Grotesk comes from Doclight.
