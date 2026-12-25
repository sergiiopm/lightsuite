# Doclight

A light word processor for Windows. It opens and saves `.docx`, `.md` and `.txt` files on your own computer, with no account and no cloud.

![Doclight with a long report open](docs/screenshot.png)

*The picture comes from the development version in a browser.*

## State

**Beta. Work on copies of your files.** Version 1.0 is a new app that replaces the simple editor of 0.2.

| | |
| --- | --- |
| Tested in the real Windows app, by automatic tests | Opening, editing and saving, tracked changes, mail merge, the clipboard, PDF export, opening the print dialog, window controls, files changed or locked by other programs, and recovery after a crash |
| Compared with Word | The pages of 51 documents, and the files that Doclight saves. The last full comparison of those files was with 1.0.0-beta.2 |
| Not tested | Installing, updating and uninstalling, "Open with", printing on paper, network and cloud folders, a full disk, and screen readers |

There is no download of the beta yet. The [releases page](https://github.com/sergiiopm/doclight/releases) still has 0.2, which loses images, headers and comments when it saves a Word file.

## What it does

- Real pages while you write, with headers, footers, footnotes, endnotes, columns and sections
- Styles, lists, tables, images, shapes, equations, links and a table of contents
- Comments and tracked changes, shown beside the page
- Find and replace, an outline of the headings, and a palette with every command
- Several documents in tabs, a light and a dark theme, Spanish and English

A Word file is saved by changing only the parts you edited. What Doclight does not understand stays in the file, and it tells you when it finds something it cannot show.

## Known limits

- It is compared with Word on a set of test files, not on every kind of document, and pages can break at different places.
- It does not open old `.doc` files or files with a password.
- Charts, SmartArt, groups of shapes, WordArt, old text boxes and previews of embedded files are drawn, but cannot be edited. They stay in the Word file.
- Some of them look simpler than in Word, for example without the 3D effect or the trendline of a chart. Doclight says so before printing or exporting.
- Images in EMF, WMF and TIFF are not shown, and Doclight says that too. A table with text around it goes on its own line.
- A PDF has its pictures at 200 pixels per inch, as those that Word makes. "Export to PDF with the original images", in the palette, keeps them whole.
- Saving as `.md` or `.txt` leaves out the formatting those files cannot hold.
- Fonts that Office downloads for itself, such as Aptos, are used only if Office has them on that PC. Without a font, the closest one is used, and pages can break elsewhere. When that happens in a Word file, a notice names the font.
- Spelling uses the languages that Windows has installed.

## Shortcuts

They follow Word in each language, so some letters change. `Ctrl+S`, `Ctrl+N` and `Ctrl+B` always save, start a document and make bold, although Spanish Word uses other letters. In Spanish `Ctrl+G` saves too. Press `Ctrl+K` to search any command and see its keys.

| Action | Spanish | English |
| --- | --- | --- |
| Save | `Ctrl+S` or `Ctrl+G` | `Ctrl+S` |
| Command palette | `Ctrl+K` | `Ctrl+K` |
| Go from the text to the bar and the other areas | `F6` | `F6` |
| Insert a link | `Ctrl+Shift+K` | `Ctrl+Shift+K` |
| Find, replace | `Ctrl+F`, `Ctrl+H` | `Ctrl+F`, `Ctrl+H` |
| Align left, center, right | `Ctrl+Q`, `Ctrl+T`, `Ctrl+D` | `Ctrl+L`, `Ctrl+E`, `Ctrl+R` |
| Insert a footnote | `Ctrl+Alt+O` | `Ctrl+Alt+F` |
| Change case | `Shift+F3` | `Shift+F3` |
| Copy without colors | `Ctrl+Shift+C` | `Ctrl+Shift+C` |

`Shift+F3` goes to the previous match while the search is open.

## Development

You need Node.js 24, stable Rust with the MSVC toolchain, and Visual Studio Build Tools with C++.

```bash
npm install
npm run dev          # interface in a browser, with sample documents
npm run tauri dev    # the Windows app
npx playwright install chromium
npm test
```

| Folder | Contents |
| --- | --- |
| `src/app` | Open documents, files, commands, settings and languages |
| `src/editor/core` | The editor, on Tiptap and ProseMirror |
| `src/layout` | Pages on the screen and on paper |
| `src/features` | Comments, changes, find, styles, equations and dialogs |
| `src/shell`, `src/ui` | The interface and its controls |
| `src-tauri` | The Windows side, with files and the window |

## License

[MIT](LICENSE) © sergiiopm
