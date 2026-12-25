# Lightsuite

Light, fast, local office apps for Windows. No accounts, no cloud, no waiting.

| App | For | Status |
|---|---|---|
| <img src="packages/brand/marks/doclight.svg" width="20" alt=""> [Doclight](apps/doclight) | Documents: `.docx`, `.md`, `.txt` | 1.0 in pre-beta, not ready for real work |
| <img src="packages/brand/marks/sheetlight.svg" width="20" alt=""> [Sheetlight](apps/sheetlight) | Spreadsheets: `.xlsx`, `.csv` | 1.0 |
| <img src="packages/brand/marks/slidelight.svg" width="20" alt=""> Slidelight | Presentations | Planned |

Each app installs and starts on its own. They share design and file code.

![Doclight with a long report open](apps/doclight/docs/screenshot.png)

*The new Doclight, running in a browser during development.*

## Doclight today

Doclight is **pre-beta**. The app now uses the new engine, which keeps images,
headers and comments when it saves a Word file. It is tested in a browser with
sample documents, and it has not been tested yet as a Windows app. Work on
copies of your files.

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
- **`tools/word-qa`** compares the results with Microsoft Word on 46 test files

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
