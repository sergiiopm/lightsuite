# PDF app mockups

Interactive proposals for the PDF app of Lightsuite. Each page is one file that works offline from the disk. Start with
`index.html`, which shows the three and opens each of them at any of the five flows.

```
node docs/pdf/design/build.mjs
PW=<playwright-core folder> CHROME=<chrome-headless-shell> node docs/pdf/design/shoot.mjs [part of a name, or a regular expression]
PW=<playwright-core folder> CHROME=<chrome-headless-shell> node docs/pdf/design/check.mjs [regular expression of names] [part/of]
```

The index carries pictures from `shots/`, so take them again and build once more after changing a mockup.

Options in the address of the three mockups: `?flujo=leer|unir|sacar|reducir|firmar` to start at that moment, `?tema=dark`, `?doc=pliego|anexo|contrato|largo` (`largo` has 1,000 pages),
`?p=9` for the page, `?nivel=ligera|media|fuerte` for the first level of the reduction, and `?nombre=`, `?marca=`, `?color=` of
`src/marks.js`.

| Path | What it is |
|---|---|
| `src/planos.js`, `pliego.js`, `contrato.js`, `docs.js`, `docs.css` | The three documents, 62 pages. Amounts, areas and drawings are worked out from the same figures |
| `src/core.js`, `core.css` | Window, tabs, bar, palette, pages, search, marks, reduction, undo |
| `src/ink.js` | The pen: width from the speed or the pressure, one closed outline for each stroke |
| `src/pagina.js`, `pagina.css` | The proposal Página, one sheet at its size and the whole document in a line |
| `src/mesa.js`, `mesa.css` | The proposal Mesa, the sheets of every file on one table |
| `src/receta.js`, `receta.css` | The proposal Receta, the changes as sentences that are worked out again from the first |
| `src/index.html`, `index.css`, `index.js` | The page with the three |
| `src/marks.js`, `marca.*` | Names, marks and colors, and the section to choose them |
| `check.mjs`, `check-*.mjs` | The checks, all run by `check.mjs`. `check-hand.mjs` has what the three share: dragging, focus, notices and the digital signature. `check-last.mjs` has every order of the palette against its button and its key, undoing after saving, what is half done, many tabs and small windows. `check.mjs . 1/4` to `4/4` go over everything in four short runs |
| `make/` | How the pictures were made: `scene.html` draws the market, `scans.html` lays out the annex, `paper.py` scans it |

## Licenses

All the pictures are drawn by `make/`, there are no photographs of others. People, companies, places and numbers are made up.
The fonts are under the SIL Open Font License, reduced to Latin, with their text beside them in `src/fonts/`: Source Serif 4,
STIX Two Text, Archivo, and, only inside the scans, Courier Prime and Nothing You Could Do. Schibsted Grotesk comes from Doclight.
