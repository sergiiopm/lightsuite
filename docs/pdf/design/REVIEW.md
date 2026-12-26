# Review of the three mockups

Independent review, December 2026, of the mockups as they are in `b512a9f`. Nothing was fixed. Every finding was reproduced in a
browser without a window, by using the page and looking at the captures. "Contract", "annex" and "tender" are the three sample files.

## Verdict

**Show them after a short round of fixes, not today.** The three proposals are really different, all five flows can be
finished in each one by mouse and by keyboard, and none needs to be designed again. Two things have to go first.

- **Changes are lost without a word** (1 to 3). In an app whose promise is that it says what it does to a file, whoever
  tries the mockup and hits one of these will judge the idea by it.
- **The index argues for its choice with two reasons that are false and a price that is not the one of what it recommends**
  (4 and 5). They are what the decision is made with.

**I would also choose Página, with the table of Mesa on stepping back**, for other reasons. See "Which one".

## Findings

| # | Severity | Where | What happens and how to repeat | Proposal |
|---|---|---|---|---|
| 1 | High | Mesa | **Turning a page from the palette is not counted as a change.** Tender, Ctrl+K, "girar", Enter. The page turns, nothing warns about the digital signature, the footer says "2 archivos, sin cambios" and Ctrl+S answers "No había nada que guardar". The button does it right. The palette calls `turn` of `core.js` and not `turnThem` | One path for each action, whoever calls it |
| 2 | High | All | **Undoing after saving looks like nothing to save.** Turn a page, Ctrl+S, Ctrl+Z. The document is no longer the saved one, but there is no dot on the tab and closing it does not ask. In Mesa the footer says "sin cambios" and the name loses "(copia)". In Receta, redoing the step leaves "Guardado". `travel()` takes "nothing to undo" as "nothing to save" | Remember the point of the history that was saved and compare with it |
| 3 | High | Receta | **Saving right after signing saves another signature.** Contract, `Firmar`, draw on the paper of the step and press Ctrl+S within a second. It says "Guardado" and the page has the sample signature. The drawn one appears a moment later. Changing tab in that second loses it. `wireSlip` waits 1.1 s before keeping the stroke | Keep the stroke when the pointer goes up. The wait can only delay the drawing on the page |
| 4 | High | `index.html` | **The main reason for Página is false.** "La hoja ocupa toda la ventana". At 1440 px the sheet is 860 px wide in Página and also in Receta with its column open. At 1280 it is 752 and 744. "La columna quita 432 px a la hoja en cuanto hay un cambio" is also false, since the column is there from the start with the outline and at 1440 the sheet loses nothing | Give the real reasons. Página is the simplest, the cheapest and the one with least risk |
| 5 | High | `index.html` | **What is recommended is not what is priced.** The text recommends Página with the view of Mesa, and the table prices Página alone as "la más barata". `TOOLS.md` puts that view at 3 more points, 36 against 33. That is 9 % more, and only 2 points below Mesa | Say it in the recommendation, with the figure |
| 6 | Medium | All | **Resolving a comment in the signed file does not count as touching it.** Página gives no warning and saves over the file. Mesa says there is nothing to save, so it is lost. Receta shows the comment, offers no button and does not say why | Treat it as the other notes are treated. In Receta, a step or a sentence |
| 7 | Medium | Página | **After reducing and then joining, it cannot be reduced again.** It says "Este PDF ya está reducido" and its "Deshacer" takes away the joined file, not the reduction (62 pages go back to 20). In Mesa only if everything had been reduced | Reduce what has not been reduced yet. A button that undoes must say what it undoes |
| 8 | Medium | Mesa | **It moves when the keyboard is used**, against the closed rule. Enter starts 19 animations and Escape 218. Página and Receta start none | Pass "still" when it comes from a key |
| 9 | Medium | All | **Many tabs go over the window buttons.** With 17 open, at 1440, they cover "+" and the three buttons, and the last ones are outside the window, with no way to reach them by mouse. In Página the last ends at 1,611 px and in Receta at 3,775. Not tried in Mesa, which joins files in one tab | Shrink to a limit, then scroll or a list. The window buttons are never covered |
| 10 | Medium | All | **What is half done is lost on changing tab.** A comment being written, in the three. The strokes of a signature, in Página. No question and no way back | Keep the draft with its tab |
| 11 | Medium | All | **One click counts as a signature.** Página leaves a dot of 14 px and keeps it as "la última" for next time, over the good one. Receta makes the dot grow to 118 px on the contract. Mesa takes it as the signature to hand out | Ask for a minimum of stroke, and never replace the kept one with less |
| 12 | Medium | Reduce, all | **The figures and the preview are not those of the engine.** The mockup uses 200, 150 and 96 dpi with less quality than the 200, 150 and 100 of the spike. With the same twelve pictures, the values of the engine give 9 % more in light, 25 % in medium and 28 % in strong (824 KB against 1,057 KB). "Original 4,3 MB" is typed by hand. The picture shown is 382 KB and already has 200 dpi, so "Ligera" compares it with nothing to lose. The index says "Los pesos de las fotos sí son reales" | The values of the engine, and a real original of 300 dpi or more in at least one page. If not, say that the size before is invented |
| 13 | Medium | Reduce, Página and Receta | **"El texto sigue igual" is false in the annex**, which is only scans. The text is part of the picture and loses detail with it. The engine review found medium not safe for small print in color scans. Página says the same in other words | In scans, "El texto de estas páginas es parte de la foto y también pierde detalle" |
| 14 | Medium | Form of the tender, all | **The form calculates the tax and the total by itself.** Page 41, type 298450. 62.674,50 and 361.124,50 appear. The engine has no JavaScript and `PDF.md` says that calculated fields keep the old value. This would be promised and not delivered | Take it out, or show the notice that the app will give |
| 15 | Medium | `index.html` | **What is missing is not listed.** The first version includes opening with password, a repaired file, splitting every N pages, by bookmark or by size, and pictures to PDF. The engine also brings a refusal with its reason and reductions of up to 19 s that need progress and cancel. None is drawn and "Lo que ninguna hace todavía" does not say so. Nowhere is it said that a drawn signature proves nothing, which `PDF.md` asks for | Add them to that list. Draw at least password, refusal and progress in the chosen one |
| 16 | Low | Mesa | The tray closes after placing one signature. The index says it hands out "la firma y las iniciales por las hojas" | Leave it open until "Cerrar" |
| 17 | Low | Página, from the index | "Arrastra la pestaña" does not start the drag. It opens the keyboard way, and the bar says "Pulsa Intro" to somebody with a mouse. A click works too | Name the two ways, or say the click |
| 18 | Low | Texts | One page treated as several. "Al quitarlas de allí" and "Quitarlas de allí" with one page taken out, "1 página copiadas" in Mesa | Singular and plural |
| 19 | Low | All | "No guardar" and opening the same file again brings back the change that was thrown away, with its dot | Open it from the original |
| 20 | Low | Zoom of 200 %, 720 px | "Aplicar" of the Reduce bar is outside the window in Página (ends at 781 px) and Mesa (766). In Receta the column hides the field to write in, and with a long name, the actions of the step | Let the bar go to two lines, or shorten it |
| 21 | Low | Página, signing | By keyboard, "Usar la última" is 39 Tabs away, though it is drawn beside. Ctrl+Z does nothing while signing, only "Empezar otra vez" | Focus goes to the bar. Ctrl+Z takes off a stroke |
| 22 | Low | Receta and Página | Receta has more than 60 stops of Tab in the outline before the document. In Página, Tab onto a page number that is not on screen moves the document | One stop for each list, arrows inside |
| 23 | Low | All | A sentence cannot be selected by keyboard, so it cannot be highlighted or commented. Only Ctrl+A, everything | At least from a search result |
| 24 | Low | Página and Mesa | A very long comment makes a note longer than the window, with "Resolver" at the end. It can be reached by scrolling the page | Limit the height and scroll inside |
| 25 | Low | Receta | Repeated on a shorter file, it says "15 de ellas ya no están" of pages that never existed, and takes out 5 of 8. It does ask to check it | "Este PDF tiene 8 páginas. 15 de las que pide no existen" |
| 26 | Low | Receta | "Firmar" places a kept signature at once. The first time, when there is none, is not drawn in any mockup | Draw the first time |
| 27 | Low | Receta | The password step with no password saves without it. The step says so, the notice on saving does not | Ask for it on saving |
| 28 | Low | Names | GitHub has now 3 projects called exactly Prooflight, not 2. The newest, of 21 December, checks web pages and apps before launch. `.com` answers, but behind a wall for robots, so "en venta" could not be confirmed. Foliolight and Stamplight agree with the text | Update the figure. A search of trademarks before deciding |

**Suspicion, not counted.** In Mesa the start of coming closer or stepping back takes one jump of 55 to 98 ms, a third of the
movement. It was seen on a busy shared computer without a graphics card in use, so it proves nothing yet. Try it on a normal screen.

## Which one

**Página with the table of Mesa.** Most of the time a PDF is opened to be read, and there the three show the same sheet.
What Página does better is that joining, reducing and signing happen on that sheet, with nothing to learn before, and with the lowest risk (2,
against 3 and 4 in `TOOLS.md`). Its weak point is moving many pages, which the table solves for 3 points.

- **Mesa alone** asks for one more step for the most common thing, and its best part comes with the table anyway.
- **Receta alone** is the most original and the one that best protects the original, but it is too much for one signature. I would keep from it, now,
  saving as a copy whenever a digital signature would be lost. Repeating the steps on another file can come later.

So the recommendation of the index holds. Its reasons and its price have to change.

## What would be very expensive with the engine

| Idea | Why |
|---|---|
| Hundreds of live sheets that grow and shrink, Mesa and the table | A page with a plan takes about a second. It needs small pictures made before and kept on disk, and the movement done with them. This is also the risk of the recommended version |
| Three sizes and "hasta 5 MB" that answer while typing, all | A book of 125 MB took up to 19 s for one level, and a target size takes up to nine tries. It has to be an estimate that says so, or a result on request with progress |
| Before and after at once on any page, all | The page in view can be reduced alone, and that is quick. The total cannot |
| Passing over the line and seeing each page, Página | The same small pictures as the table. Heavy pages will come late, so a blank one with its number has to look fine |
| Correcting a step and everything after is done again, Receta | Every later step runs again on the whole file. With a reduction in the middle, seconds or tens of seconds for each correction |
| Fields that calculate, all | Not possible without JavaScript. Only the usual sums could be written by hand |

## Checked, without fault

- **Files.** The four pages open by themselves with no network request and no error in the console. The links of the index open the right flow
  at the right moment. No local paths, emails or metadata in pages, sources or captures. People, town and brand are invented.
- **Five flows** finished by mouse in the three, and by keyboard alone in the three. Light and dark, 1440 and 820.
- **Done badly.** Escape in the middle of a drag, keys while dragging, dropping on "+", on the close button and outside, a signature dropped outside,
  a row dropped on a title, taking out every page. Nothing breaks and nothing is lost.
- **Interrupting.** Menus, stepping back and coming closer turn around from where they are. Five quick presses end in the right state.
  The click behind a closing menu goes through and focus goes back. Reduced motion leaves only opacity.
- **Closed design.** Neutral grays, color only in the mark, Schibsted Grotesk. In Página (21 buttons) and Mesa (18) nothing changes size on hover or press.
- **Worst data.** 1,000 pages, 9,508 results, very long names, Japanese and Arabic. They are cut with the whole name on hover.
  A signature follows its page when an earlier step changes.
- **Reading it.** Contrast of 4.5 or more in 15 states of each, light and dark. Every control has a name. The focus ring shows only by keyboard.
- **Texts.** What is said of digital signatures agrees with `PDF.md`. The 15 % and 20 % agree with `TOOLS.md`. Clear Spanish, apart from the rows above.

## Not checked

- Pen, touch and a screen reader. The names of the controls were read, not listened to.
- The mockups in a real window of Windows, or on a graphics card. No speed is given as good.
- Whether pressing changes the size of something in Receta. That test did not finish.
- Printing. The mockups only say what would happen.
- Domains in part, because the registry refused more questions. Trademarks not at all.

## Answers

What was done with each finding, December 2026. The checks are in `check-last.mjs`.

1. Fixed at the root. Button, menu, key and palette call the same `act(name)`. A check goes over every order of the palette in the three and compares it with its button and its key, and with what Ctrl+S answers.
2. Fixed. Every state has a number and saving remembers its own, also for redoing, "(copia)" and the question on closing. In Receta, with no steps left there is only the original, so there is nothing to save.
3. Fixed. The stroke is kept when the pointer goes up. The wait only delays how the page is painted.
4. Fixed. Both reasons are out of the index.
5. Fixed. The recommendation is Página with the table of Mesa, with its price.
6. Fixed. Resolving is a change like the other notes, and in Receta it is a step.
7. Fixed. It reduces what was not reduced, and the button that undoes says what and appears only when that was the last change.
8. Fixed. No key moves anything in Mesa, Enter and Escape included.
9. Fixed as in Doclight. Tabs shrink to 92 px, then they scroll with the wheel, and a button opens the list of all.
10. Fixed. The comment and the strokes stay with their tab.
11. Fixed. A stroke needs 60 px of length and 24 px of side, and less never replaces the one kept.
12. Fixed. The levels are the ones of the engine. Page 3 of the annex is a true scan at 300 dpi, and the weights before are measured on the twelve pages at 300 dpi and quality 85, no longer typed. The annex goes from 31.8 to 10.1 MB and the tender from 6.2 to 2.1 MB.
13. Fixed. In scans it says that the text is part of the picture and loses detail.
14. Fixed. The form calculates nothing and says why.
15. Added to the index, with what a drawn signature does not prove. Password on opening, refusal and progress are still to be drawn in the chosen one.
16. Fixed. The tray stays until "Cerrar".
17. Fixed. "Haz clic o pulsa Intro", and the index names the two ways.
18. Fixed.
19. Fixed. It opens as it is in the disk.
20. Fixed at 720 by 450. The bar shortens, and in Receta the field to write stays at the bottom of the column.
21. Fixed. The focus goes to the bar and Ctrl+Z takes the last stroke.
22. Fixed. One stop for each list, arrows inside.
23. Left for the app, written in `HANDOFF.md`.
24. Fixed. It has a height, and scrolls inside.
25. Fixed, with that sentence.
26. Left for the app, written in `HANDOFF.md`.
27. Fixed. It asks on saving, and one can still save without it, which is said.
28. Fixed in the text. Trademarks are still not searched.

The suspicion in Mesa was true. Coming closer and stepping back stopped the page 110 to 145 ms, because the 54 sheets were taken out and made again, 40,000
elements to work out. Now they stay in a layer of their own that is moved whole, and it takes 11 to 19 ms. When coming closer there is still one frame of
50 to 70 ms, which is painting the big pages without a graphics card. It has to be tried on a normal screen.

## Second look

**They can be shown now.** Nothing high or medium is left. Points 1 to 15 were repeated with my own scripts, not with `check-last.mjs`, in every mockup they apply to.
The five flows were done again in the three, at 1440 and 820, light and dark, looking at the captures. No errors in the console and no requests to the network.

Still wrong, all of it low:

1. **Low. Closing a tab loses what is half done, without asking.** A comment being written (the three) or a signature being drawn (Página and Mesa).
   Changing tab does keep them, so point 10 is only fixed for that. `shut()` in `src/core.js` looks at saved changes and not at `draft` or `pen`.
2. **Low. Ctrl+S does nothing and says nothing** while a comment is being written, or while signing in Página.
3. **Low. Advice that cannot be followed.** Reduce a file, take pages out to a new PDF and ask to reduce that one. It says "vuelve con Ctrl Z hasta antes de reducir",
   but the new file has nothing to undo and the button is off. It should send to the file they came from.
4. **Low. The index says that a big scanned book can take 20 seconds.** `PDF.md` now says 26, for the book of 125 MB. "Cerca de medio minuto" would be true.
5. **Low. The index leaves out splitting by size**, which `TOOLS.md` puts in the first version next to every so many pages and by chapters.
6. **Low. Small texts.** A search result reads "7Plazo de ejecución", with the number stuck to the title. After "Sustituir el original", Mesa does not say what
   happened to the digital signature, and Página does.

What the changes could have broken and did not:

- **Mesa.** Coming closer and stepping back, interrupted at 40, 90, 150 and 210 ms, goes on from where it is, with no sheets repeated or left behind.
  Dragging 0, 60 and 150 ms after stepping back takes the right page. Turning a page, undoing, changing tab or changing the size of the window halfway ends well.
- **Receta.** About 240 controls in seven states, and none changes size on hover or press. This was what the first review left unchecked.

Suspicion, not counted as a fault. In captures taken halfway through the movement of Mesa some sheets are still blank or half painted. With the same movement paused
they are all there, so it looks like painting without a graphics card. When coming closer, the sheets that are not going to be read disappear at once instead of moving
away. Both have to be looked at on a normal screen.

Not checked: pen, touch, a screen reader, and a real Windows screen with its graphics card.

## Answers to the second look

The six are fixed, with checks in `check-last.mjs` that fail on the version before.

1. Fixed. Closing a tab, or the window, looks at what is half done too. A comment half written counts as a change, and the question says that it is
   kept as well. With a signature half drawn the question is another one, "¿Cerrar X sin terminar la firma?".
2. Fixed. Ctrl+S takes the comment being written and saves. While signing it says what to do first.
3. Fixed. With nothing to undo it asks for the file from before reducing.
4. Fixed. "Cerca de medio minuto".
5. Fixed. The index names the three ways of splitting among what is not drawn yet.
6. Fixed. "7. Plazo de ejecución", and Mesa says what happened to the digital signature after replacing the original.

Found by the coordinator while looking at this, and fixed:

- **The palette only had the orders of pages when some were chosen.** Writing "girar" with nothing chosen gave an empty list. Now it offers to turn, remove
  or take out the page being read, with its number.
- **It only found an order by its own name.** Now it also answers to the words that people use, such as comprimir, juntar, dividir, borrar, rotar or proteger.

The suspicion about Mesa was true, and the graphics card had nothing to do with it. The page scrolls when one comes closer, and that scroll took the table
out of the window in the first frame of the movement. Now it goes away with it. Painting it showed a second fault: the photos of the table were
the whole scans, and opening them again stopped every movement 100 to 200 ms. On the table they are small copies now. Measured with the
graphics card, four times each version in turns on a busy PC, the longest stop when stepping back goes from 130 to 30 ms, and coming closer stays as it was.
Two checks in `check-mesa.mjs` fail on the version before.
