# Doclight

A light word processor for Windows. It opens and saves `.docx`, `.md` and `.txt` files on your own computer, with no account and no cloud.

![Doclight with a long report open](docs/screenshot.png)

*The picture comes from the development version in a browser.*

## State

**Pre-beta.** Version 1.0 is a new app that replaces the simple editor of 0.2. Its interface is tested in a browser with sample documents. It has not been tested yet as an installed Windows app, so window controls, printing, PDF export, the clipboard and "Open with" may fail there. Work on copies of your files.

The [releases page](https://github.com/sergiiopm/doclight/releases) still has 0.2, which loses images, headers and comments when it saves a Word file.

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
- Saving as `.md` or `.txt` leaves out the formatting those files cannot hold.
- Spelling suggestions come from the system menu, with Ctrl and right click.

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
