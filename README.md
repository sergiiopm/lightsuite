# Lightsuite

Light, fast, local office apps for Windows. No accounts, no cloud, no waiting.

| App | For | State |
|---|---|---|
| <img src="packages/brand/marks/doclight.svg" width="20" alt=""> [Doclight](apps/doclight) | Documents, `.docx`, `.md` and `.txt` | 1.0 |
| <img src="packages/brand/marks/sheetlight.svg" width="20" alt=""> [Sheetlight](apps/sheetlight) | Spreadsheets, `.xlsx`, `.xlsm` and `.csv` | Beta |
| <img src="packages/brand/marks/slidelight.svg" width="20" alt=""> [Slidelight](apps/slidelight) | Presentations, `.pptx` | Beta |
| <img src="packages/brand/marks/prooflight.svg" width="20" alt=""> [Prooflight](apps/prooflight) | PDF files | Beta |
| <img src="packages/brand/marks/lightsuite.svg" width="20" alt=""> [Lightsuite](apps/launcher) | Installs, updates, opens and removes the four | Beta |

Each app installs and starts on its own. They share their design and the code that reads Office files.

## Download

**[Download Lightsuite for Windows](https://github.com/sergiiopm/lightsuite/releases/latest/download/Lightsuite-Beta-Setup.exe)**, 21 MB. Install it, and choose in its window which of the four apps you want. It does not ask for an administrator.

- **There is a warning on the way**, because the installer is not signed with a paid certificate. Edge holds it back in its list of downloads. Choose *Keep* in the three dots next to it, and then *Keep anyway* in the arrow of the *Delete* button. With other browsers, it is Windows that warns when you open it. Choose *More info* and then *Run anyway*. With *Smart App Control* on, Windows may not let it run at all.
- **To open your files with a double click**, choose the app the first time that Windows asks, and then *Always*. No program can make itself the default one. You can also do it in *Settings*, *Apps*, *Default apps*.
- **It keeps itself and the apps up to date.** It asks GitHub for a newer version when Windows starts and while its window is open, and sends nothing about you or your files. It never closes an app that you have open. If you turn off *Lightsuite Beta* in *Settings*, *Apps*, *Startup*, it only does it when you use its window.

![Doclight with a long report open](apps/doclight/docs/screenshot.png)

*Doclight, running in a browser during development.*

## State

**Doclight is at 1.0**, after five days of real work with it without losing anything. The other three and Lightsuite are in beta, so work there on copies of your files.

A file is saved by changing only what you edited. What an app does not understand stays in the file, and it tells you when it cannot show something.

| | Compared with | What is compared |
|---|---|---|
| Doclight | Microsoft Word | The pages of 51 documents, and the files that it saves |
| Sheetlight | Microsoft Excel | About 4,800 formulas, the printed pages, and the files that it saves |
| Slidelight | Microsoft PowerPoint | The slides that it draws, and the files that it saves |
| Prooflight | qpdf, MuPDF, pdf.js and Microsoft Word | What every operation does to pages, forms, links and passwords, and 51 documents printed to PDF and turned into Word again |

Installing, updating, opening, uninstalling and what a printer receives are tried in a newly installed Windows 11. Nobody has tried yet a full disk, network and cloud folders, or a screen reader. The README of each app lists what it does and its known limits.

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
