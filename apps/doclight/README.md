# Doclight

A light word processor for Windows. It opens and saves `.docx`, `.md` and `.txt` files on your own computer, with no account and no cloud.

![Doclight with a long report open](docs/screenshot.png)

*The picture comes from the development version in a browser.*

## State

**1.0, since 31 December 2026.** It is the last beta with its printing mended, after five days of real work with it without losing anything. It is still young, so keep a copy of the originals that matter to you.

| | |
| --- | --- |
| Tested in the real Windows app, by automatic tests | Opening, editing and saving, tracked changes, mail merge, the clipboard, PDF export, window controls, documents in several windows, files changed or locked by other programs, and recovery after a crash |
| Compared with Word | The pages of 51 documents, and the files that Doclight saves. The last full comparison of those files was with 1.0.0-beta.2 |
| Tested in a newly installed Windows 11 | Installing, taking the place of the beta and of 0.2, updating, opening a document, the place in "Open with", what a printer receives, and uninstalling, which leaves the documents as they were |
| Not tested | Network and cloud folders, a full disk, and screen readers |

Install it with [Lightsuite](../../README.md#download), which also keeps it up to date. The [releases page of the old app](https://github.com/sergiiopm/doclight/releases) still has 0.2, which loses images, headers and comments when it saves a Word file.

**If you had the beta or 0.2**, 1.0 takes its place. From the beta stay your settings, the recent documents, what was not saved and the files that you open with it. If you had pinned the beta to the taskbar, the pin opens Doclight and goes on saying *Doclight Beta* until you unpin it and pin it again.

## What it does

- Real pages while you write, with headers, footers, footnotes, endnotes, columns and sections
- Styles, lists, tables, images, shapes, equations, links and a table of contents
- Comments and tracked changes, shown beside the page
- Find and replace, an outline of the headings, and a palette with every command
- Several documents in tabs. Pull a tab out of the bar and it has its own window, for example on another screen
- A light and a dark theme, Spanish and English

A Word file is saved by changing only the parts you edited. What Doclight does not understand stays in the file, and it tells you when it finds something it cannot show.

## Known limits

- It is compared with Word on a set of test files, not on every kind of document, and pages can break at different places.
- It does not open old `.doc` files or files with a password.
- Charts, SmartArt, groups of shapes, WordArt, old text boxes and previews of embedded files are drawn, but cannot be edited. They stay in the Word file.
- Some of them look simpler than in Word, for example without the 3D effect or the trendline of a chart. Doclight says so before printing or exporting.
- A table with text around it goes on its own line.
- A picture that is flipped in Word, or has other colors, blur, glow, reflection or perspective, is drawn without that, and nothing says so before a PDF.
- The letters of a dark shape stay black when their color is automatic. Word makes them white.
- Shapes sized as a part of the page keep the size that was last saved.
- Old shapes that overlap can be in another order, and some lose the grey of their sides.
- In a pie chart, two labels can be one over the other.
- A text box with its text turned, or an old one, does not grow with its text. Turned text is drawn straight, and what does not fit is missing from the PDF.
- "Replace all" does not change the text in boxes, although the search counts it.
- A file without a paper size opens in Letter.
- In a narrow window with many tabs, the open one can be out of sight. It is in the list of tabs.
- A tab goes back to another window from its menu, with the right button. Dropping it on the bar of that window does not join them.
- After inserting a text box, click inside it to write.
- On dark paper, some drawings have a white ground.
- A PDF has its pictures at 200 pixels per inch, as those that Word makes. "Export to PDF with the original images", in the palette, keeps them whole.
- Saving as `.md` or `.txt` leaves out the formatting those files cannot hold.
- Fonts that Office downloads for itself, such as Aptos, are used only if Office has them on that PC. Without a font, the closest one is used, and pages can break elsewhere. When that happens in the text of a Word file, a notice names the font. For a drawing it does in most cases, not in all.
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
