# Review of Lightsuite beta 1

26 December 2026. Candidate built from `fe2ec63`. Installer `297f6b3e…751c`, exe `9e0e98c7…a981`: both sums match, and so do the four installers inside, which are the same bytes as the delivered candidates.

**Verdict: do not deliver yet. Deliver after fixing 5.** The first two are the ones that matter.

Tried on the exe on a hidden desktop with false installers (PC) and really, in a throwaway Windows 11 (VM). The normal round (install, update, open, recent, uninstall, close in the middle) was run in the VM by the coordinator and is not repeated here.

## Faults

### 1. GRAVE. It says that an app was updated when its program is still the old one (VM, 4 of 4)
- **With the exe in use.** Doclight Beta beta.4 installed, its exe held open for reading by another program, press "Actualizar". Twice.
- **With the app opened just as the update begins.** Press "Actualizar" and start the app from outside at once (0 ms). Twice.
- Both times: Windows lists 1.0.0-beta.8, the exe on the disk is still beta.4, the window shows 1.0.0-beta.8, says nothing and no longer offers the update. The launcher offers no way to repair it other than uninstalling.
- Why: the installer goes on when it cannot replace a file in silent mode, and writes the new version all the same. `install` in `suite.rs` believes `DisplayVersion` and only looks at whether the exe exists, not at which one it is.

### 2. ENTRA. Installing the betas changes what the normal Doclight and Sheetlight open (VM, 2 of 2)
With Doclight 0.2.6 and Sheetlight 1.0.0 installed, and no program chosen by hand in Windows for those types:

| Type | Before | With the betas | After uninstalling them |
|---|---|---|---|
| .docx | Doclight | **Doclight Beta** | Doclight |
| .md, .markdown | Doclight | **no program: Windows has to ask** | Doclight |
| .xlsx, .xls, .csv | Sheetlight | **no program: Windows has to ask** | Sheetlight |

- Seen with `AssocQueryString` in two runs, and in one of them by opening files: `a.docx` opened Doclight Beta; `a.md` and `a.xlsx` opened neither app, and in the four seconds that were watched no window appeared.
- The owner's PC is in that same state for .docx, .md, .xlsx, .xls and .csv (looked at without changing anything), so it is to be expected there too. `.txt` has a program chosen by hand there, so it should not change.
- No value of the normal apps is lost or changed in the registry. The likely cause is that Windows stops trusting the old default when a new program appears in `OpenWithProgids`, which the hooks of the betas write. It comes from the installers of the apps and not from the launcher, but the launcher is what runs them, and its LEEME says that the normal ones are not touched.
- It undoes itself on uninstalling the betas.

### 3. ENTRA. "Abrir" and then "Actualizar" quickly closes the app that was just opened (VM, 5 of 5 up to 500 ms)
- Press "Abrir Doclight" and, 0, 60, 200 (twice) or 500 ms later, "Actualizar Doclight", which is the button beside it. The app is ended, it is updated, and the window says "Doclight no arranca. Desinstálalo y vuelve a instalarlo", which is false. With 1 and 2 s it answers well, that it is open.
- On the PC, which is faster, only in the same instant (3 of 3), not from 30 ms on.
- Why: `open` does not mark the app as being opened, so `is_open` finds no process yet. Little work can be lost, because the app has just begun, but it breaks "an open app is never closed by us" and gives bad advice.

### 4. ENTRA. Ended in the middle of an installation and opened again, it runs a second installer over the first (PC, 2 of 2)
End the launcher by force while it installs. Opened again it offers "Instalar", and pressing it starts another installer of the same app while the first still runs. Closing it normally does not have this problem.

### 5. ENTRA. "Desinstalar" runs whatever `UninstallString` says (PC, 2 of 2)
With that value pointing to another program, that program is run with `/S`. The app stays "Desinstalando…" and the others in line do not start: still so after 27 s, and up to 120 s by the code. It takes a damaged key of the same user, so it is no way in for anybody new.

## Tried, without faults

- **Open apps (VM).** Minimized, with the question of saving open and unsaved text, and opened while it waited in line: not closed, not updated or uninstalled, and the window says so.
- **The normal apps (VM), other than fault 2.** Open all the time while the four betas were installed and uninstalled: never closed, the unsaved text still there, their files, data and shortcuts identical. The launcher does not show them.
- **Full disk (VM).** Installing with 3 and 14 MB of room: "no ha terminado", and it installs once there is space. Updating with 9 and 0 MB worked, because the new exe takes the place of the old one.
- **The page.** An app or action out of the list, a path that is not in the lists, and the commands of Tauri for shell, files, opener, events and windows are all refused.
- **Damaged files.** `apps.json` with garbage, another shape, a path out of its folder or 200,000 brackets: "está dañado", nothing is run. `recent.json` of 400 MB: opens in 1.7 s. With 3,000 entries: 2 s.
- **Paths** with spaces, `%`, `&`, `^`, quotes, eñes, Japanese, Arabic, emoji and a leading `-` reach the app whole. HTML in a name is shown as text.
- **Registry** with a version of 20,000 characters or a number in place of a text: nothing breaks.
- Two copies at once: the second brings back the first. The folder of an app deleted by hand: "Instalar" comes back and works.
- Defender finds nothing. No Visual C++ libraries are needed.
- **The window**, looking at pictures: light and dark, Spanish and English, 100 % and 150 %, 560 × 480 to 1400 × 900, thirty documents with long names. Nothing overflows. Lowest contrast measured 5.56. Colour only in the marks. Nothing changes size when pressed, and nothing is animated from the keyboard. Arrows, `Home`, `End`, `Enter` and `Esc` work, and the focus is seen.

## Known limits, for the README

- After pressing "Actualizar" with the keyboard the focus is lost, and the arrows begin again at the first app.
- An app started from outside just after "Desinstalar": at once, it was closed; 300 ms later it stayed open, its exe stayed on the disk, and after two minutes the window said that it was not completely uninstalled (once each).
- An installation that fails for lack of space leaves its files in the folder until it is tried again.
- If the `uninstall.exe` of an app is missing, the launcher cannot take it out, and "Vuelve a intentarlo" does not help (read in the code; the test did not reach the message).
- A `recent.json` with 100,000 entries takes 25 s to show. The apps keep 30.

## Not looked at

Screen reader, a network drive that is off, two users of Windows at once, restarting Windows in the middle of an installation, the wizard of the installer of the launcher, updating the launcher over itself, and changing the scale of Windows for real (150 % was drawn by the page).
