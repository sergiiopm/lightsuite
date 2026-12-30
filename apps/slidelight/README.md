# Slidelight

A light app for presentations on Windows. It opens and saves `.pptx` files on your own computer, with no account and no cloud.

## State

**Beta. Work on copies of your files.** Install it with [Lightsuite](../../README.md#download), which also keeps it up to date. It has been installed, updated and uninstalled in a newly installed Windows 11, and what it sends to a printer has been looked at there. Nobody has tried yet network and cloud folders, a full disk, or a screen reader.

A deck written here is one text, the script, and its slides compose themselves from it. A deck made in PowerPoint is edited on the slide. When it is saved, only what you touched changes. What Slidelight does not understand stays in the file, and it tells you when it cannot show something.

## What it does

- Script with a live slide, compositions, looks and colors
- Letters, paragraphs and pictures on the slide, with guides, alignment and groups
- 41 shapes and 7 lines from a gallery with search, with fill and line. They are shapes of PowerPoint
- Tables: writing in their cells, rows and columns, and new ones
- Zoom, sections, find and replace, links, spelling with the dictionaries of Windows
- Copying slides between presentations, with the look of the one they come to or the one they had
- Footer, date and number, in one slide or in all of them
- Presenting on one or two screens, with the script, transitions, animations, videos and sounds
- Comments, to read
- PDF and printing, also with notes or several slides on a page
- Recovery after a crash, tabs, light and dark, Spanish and English

## Known limits

- Charts, SmartArt and embedded objects are drawn but not edited. Some kinds of chart, 3D and equations are not drawn. A box says what is missing, and the PDF and the print dialog warn before going on.
- Cells of a table cannot be merged or split. Those that already are stay as they are.
- Animations play as entrances and exits. Emphasis, paths and those that start with another object stay still, and Slidelight says how many.
- Videos and sounds play when Windows can play them in a web page, which leaves out WMV and AVI. Those linked from the network or the internet are not opened.
- Comments cannot be written or answered.
- Several slides can be copied, moved and deleted together. Duplicating and hiding is one by one.
- Slides of a strict Open XML file cannot be pasted in a normal one, or the other way round.
- In a new presentation, a click just below the title writes in the notes of who presents, and not on the slide. `Enter` after the title writes the text of the slide.
- Links can be added and changed in the script only. Those of a deck made in PowerPoint work, and cannot be edited.
- Slides that are pasted with the look of the new presentation can lose the design of a cover, or leave white text on white. "Keep the original look", right after pasting, gives it back.
- When slides are copied, links to other slides that were not copied are lost. A notice names them.
- A row added beside empty cells can come out taller than the others.
- A table inserted in a slide of the script that already has text lies over it. Move it or the text.
- Some tables that have no style in PowerPoint are drawn with color. The file does not change.
- Large photos take one or two seconds each, and longer when there are many.
- A long name of a section is cut in the list.
- When a deck opens with several notices, they take a good part of a low window until they are closed.
- It does not open old `.ppt` files or files with a password.

The whole list is in the [handoff](../../docs/slidelight/HANDOFF.md).

## Shortcuts

| Action | Keys |
| --- | --- |
| Command palette | `Ctrl+K` |
| New slide | `Ctrl+M` |
| Present from the start, from this slide | `F5`, `Shift+F5` |
| Zoom in, zoom out, see the whole slide | `Ctrl` `+`, `Ctrl` `-`, `Ctrl+0`, or `Ctrl` and the wheel |
| Copy, cut, paste slides | `Ctrl+C`, `Ctrl+X`, `Ctrl+V` in the list of slides |
| Take several slides | `Shift` or `Ctrl` and a click, `Shift+↑`, `Shift+↓`, `Ctrl+A` |
| Find, replace | `Ctrl+F`, `Ctrl+H` |
| PDF and print | `Ctrl+P` |
| Go to the next part of the window | `F6` |

## Development

See [how to build and test it](../../docs/slidelight/HANDOFF.md#build-open-and-test).
