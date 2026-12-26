# Lightsuite

Light, fast, local office apps for Windows. No accounts, no cloud, no waiting.

| App | For | Status |
|---|---|---|
| <img src="packages/brand/marks/doclight.svg" width="20" alt=""> [Doclight](apps/doclight) | Documents: `.docx`, `.md`, `.txt` | 1.0 in beta, work on copies |
| <img src="packages/brand/marks/sheetlight.svg" width="20" alt=""> [Sheetlight](apps/sheetlight) | Spreadsheets: `.xlsx`, `.csv` | 1.0 |
| <img src="packages/brand/marks/slidelight.svg" width="20" alt=""> [Slidelight](apps/slidelight) | Presentations: `.pptx` | In development, no download yet |

[Lightsuite](apps/launcher), the launcher, installs, updates and opens them.

Each app installs and starts on its own. They share design and file code.

![Doclight with a long report open](apps/doclight/docs/screenshot.png)

*The new Doclight, running in a browser during development.*

## Doclight today

Doclight 1.0 is in **beta**, and there is no download of it yet. Its new engine
keeps images, headers and comments when it saves a Word file. Work on copies of
your files.

- **Tested in the real Windows app**, by automatic tests: opening, editing and
  saving, tracked changes, mail merge, the clipboard, PDF, the print dialog,
  several documents at once, opening Doclight a second time, and recovery after
  a crash
- **Compared with Microsoft Word**: the pages of a set of 51 documents, and the
  files that Doclight saves. The last full comparison of those files was with
  the second beta, and this is the third
- **Not drawn yet**: charts, SmartArt, embedded objects and other drawings.
  They stay in the file, and Doclight warns before it prints or makes a PDF
- **Not tested**: installing, updating and uninstalling, "Open with", printing
  on paper, network and cloud folders, a full disk, and screen readers

What it is made of:

- **`crates/docx`** reads and saves `.docx` by patching the original file, so
  whatever Doclight does not understand is kept
- **`crates/drawing`** draws the shapes, SmartArt and charts of Office files, for
  every application
- **`apps/doclight/src/editor/core`** is the editor: styles, lists, tables,
  comments, tracked changes, find and replace
- **`apps/doclight/src/shell`** and **`src/features`** are the interface and its
  dialogs
- **`apps/doclight/src/layout`** breaks text into real pages
- **`tools/word-qa`** compares the results with Microsoft Word on 51 test files

See the [plan](docs/doclight/PLAN.md), the
[architecture](docs/doclight/ARCHITECTURE.md) and the
[current state of each part](docs/doclight/handoff).

## Development

You need Node.js 24, stable Rust with the MSVC toolchain, and Visual Studio
Build Tools with C++.

```bash
cd apps/doclight        # or apps/sheetlight
npm install
npm test
npm run tauri dev
```

```bash
cd crates/docx
cargo test
```

Code, comments and docs are in English. Sheetlight is in Spanish, and Doclight
is in Spanish and English. Commits follow
[Conventional Commits](https://www.conventionalcommits.org).

## License

[MIT](LICENSE). The interface typeface, Schibsted Grotesk, is under the
[SIL Open Font License](apps/doclight/src/assets/schibsted-grotesk-OFL.txt).

Lightsuite is an independent project, not affiliated with Microsoft.
