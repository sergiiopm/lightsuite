# src/print

Printing and PDF with the page setup of the file. The dialog changes it for that print only.

- `PrintDialog.tsx`, `state.ts`, `texts.ts`, `print.css`: Ctrl+P, with a preview of each page.
- `job.ts`: one print. It reads each sheet once and lays it out as many times as something is changed.
- Rows whose height nobody set get it from `src/grid/geometry/heights.ts`, as on the screen.
- `content.ts`: what there is to print of a sheet without a print area.
- `pages.ts`: which rows and columns go in each page. Pure, with tests that compare it with Excel.
- `paper.ts`: papers, and how large a column and a row are in them.
- `draw.ts`: one page as an SVG. The grid's own `BaseRenderer` and the renderer of the charts draw it, through
  `svg-context.ts`, a canvas that writes SVG: the paper looks like the screen and its texts are texts.
- `headers.ts`: the codes of the headers and footers.
- `output.ts`: puts the pages in the document and prints them, with the print window of WebView2. It would write the date and its address on
  another paper than that of the sheet: `print_window.rs`, from Doclight, prevents it. The PDF is made by `src-tauri/src/print.rs`.

## What Excel does

Measured in its own PDF files, 26 December 2026:

- A column is not as wide in the paper as on the screen. Its width is a number of digits, and a digit measures
  47 dots at 600 dpi where the screen gives it 7 px: 7.4 % more with Aptos Narrow 11 and Calibri 11. The height
  of a row changes too, by the line of the Normal font: +1.6 % with the first, −3.2 % with the second.
- Without a print area it prints from A1 to the last cell with a text, a fill, a border, a chart or a picture,
  with the text that goes out of its cell.
- Fitting never makes larger. The side whose number of pages is given leaves out the breaks made by hand.
- Titles are repeated in the pages after them, not in the one that has them.
- The percentage of a fit of 2 by 2 pages was 74 or 75 where 76 fits. Here it is 76.
