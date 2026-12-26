# Lightsuite

Light, fast, local office apps for Windows. No accounts, no cloud, no waiting.

| App | For | State |
|---|---|---|
| <img src="packages/brand/marks/doclight.svg" width="20" alt=""> [Doclight](apps/doclight) | Documents, `.docx`, `.md` and `.txt` | Beta |
| <img src="packages/brand/marks/sheetlight.svg" width="20" alt=""> [Sheetlight](apps/sheetlight) | Spreadsheets, `.xlsx`, `.xlsm` and `.csv` | Beta |
| <img src="packages/brand/marks/slidelight.svg" width="20" alt=""> [Slidelight](apps/slidelight) | Presentations, `.pptx` | Beta |
| <img src="packages/brand/marks/prooflight.svg" width="20" alt=""> [Prooflight](apps/prooflight) | PDF files | Beta |
| [Lightsuite](apps/launcher) | Installs, updates, opens and removes the four | Beta |

Each app installs and starts on its own. They share their design and the code that reads Office files.

![Doclight with a long report open](apps/doclight/docs/screenshot.png)

*Doclight, running in a browser during development.*

## State

**The four are in beta, and there is no download yet.** Work on copies of your files.

A file is saved by changing only what you edited. What an app does not understand stays in the file, and it tells you when it cannot show something.

| | Compared with | What is compared |
|---|---|---|
| Doclight | Microsoft Word | The pages of 51 documents, and the files that it saves |
| Sheetlight | Microsoft Excel | About 4,800 formulas, the printed pages, and the files that it saves |
| Slidelight | Microsoft PowerPoint | The slides that it draws, and the files that it saves |
| Prooflight | qpdf, MuPDF and pdf.js | What every operation does to pages, forms, links and passwords |

Installing, updating, opening and uninstalling are tried in a newly installed Windows 11. Nobody has tried yet to print on paper, a full disk, network and cloud folders, or a screen reader. The README of each app lists what it does and its known limits.

## How it is made

Every app is built with Tauri 2, with the engine in Rust and the interface in React.

- **`crates/docx`** and **`crates/pptx`** read and save Word and PowerPoint files by patching the original
- **`crates/drawing`** draws the shapes, charts and SmartArt of Office files for every app
- **`apps/sheetlight`** calculates with [our copy of IronCalc](https://github.com/sergiiopm/IronCalc/tree/sheetlight), with fixes that come from comparing it with Excel
- **`apps/prooflight`** draws with PDFium and writes with its own code over lopdf
- **`packages/brand`** has the marks, and **`apps/doclight/src/ui`** the controls that all the apps share
- **`tools`** compares the results with Microsoft Office and with other PDF readers

See the [plan](docs/doclight/PLAN.md) and the [architecture](docs/doclight/ARCHITECTURE.md) of Doclight, and the notes of [Slidelight](docs/slidelight/HANDOFF.md) and [Prooflight](docs/pdf/HANDOFF.md).

## Development

You need Node.js 24, stable Rust with the MSVC toolchain, and Visual Studio Build Tools with C++.

```bash
cd apps/doclight        # or sheetlight, slidelight, prooflight, launcher
npm install
npm test
npm run tauri dev
```

Code, comments and docs are in English, and the apps are in Spanish and English. Commits follow [Conventional Commits](https://www.conventionalcommits.org).

## License

[MIT](LICENSE). The interface typeface, Schibsted Grotesk, is under the [SIL Open Font License](apps/doclight/src/assets/schibsted-grotesk-OFL.txt). Each app carries the licenses of the libraries that it uses.

Lightsuite is an independent project, not affiliated with Microsoft or Adobe.
