# Lightsuite

The launcher of the suite. It installs, updates, opens and uninstalls Doclight, Sheetlight, Slidelight and Prooflight, and shows their recent documents. Nothing else.

## State

**Beta.** `Lightsuite Beta` lives in its own folder and knows only the four betas. Other editions, such as Doclight 0.2 or Sheetlight 1.0, are other products: it neither shows nor touches them.

## How it works

- **It carries the four installers inside**, in `apps/` beside its exe, and never goes out to the internet. A newer Lightsuite brings newer apps, and then it offers "Update" beside those that are older. It never goes back to an older one.
- An app is installed if Windows lists it (`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall`) and its exe and its uninstaller are there. If one of them is missing it is offered to be installed again, which puts it back. Only the `uninstall.exe` beside the exe is ever run, whatever Windows says. The version is the one that the exe says, because an installer skips an exe that is in use and lists the new version all the same. What the installer answers proves nothing either, so all of it is looked at again after it.
- Each installer is compared with its SHA-256 just before it runs, and nobody can change it while it runs.
- **It never closes an open app.** The installers end the running app without asking when they run in silence, and what was not saved would be lost. If the app is open, nothing is done and the window says so. The installers look for the name of the exe, so a copy that runs without being installed counts too.
- If Lightsuite is killed in the middle of an installation, the installer goes on, and the next Lightsuite waits for it before running another.
- One piece of work at a time. The others wait in line. If the window is closed meanwhile, the line is finished without it and then the launcher ends. Opened again before that, the window comes back.
- After uninstalling, documents, settings, recent documents and recovery copies stay.
- The recent documents are the `recent.json` that each app keeps, only of those installed. Whether a file is still there is looked at when it is opened, because a network drive that is off can take a minute.
- The page can only give the name of one of the four apps, and for a document only a path that is in those lists.

## Decided when in doubt

- An app that can be updated shows both buttons, and "Open" is always in the same place.
- With a process whose path cannot be read, the app counts as open.
- An app that ends with an error in its first 30 seconds is said not to start.
- An installer that has not ended in ten minutes is left alone, and the window says that it did not finish.
- An installed version that is not understood is not updated.
- The mark is provisional: no colour has been chosen for the launcher, so it is a neutral grey that is seen on light and dark taskbars.

## Known limits

- An app that is started from outside Lightsuite just as its update or its removal begins can be closed by its installer, or make it end halfway. The window then says that it did not finish, and trying again with the app closed puts it right.
- Of what an installer leaves, only the version of the exe is looked at, not each of its other files.
- An installation that fails for lack of space leaves its files in the folder until it is tried again.
- If an app newer than the one that Lightsuite carries loses its `uninstall.exe`, "Install" puts the older one.
- A list of recent documents with 100,000 entries takes 25 seconds to show. The apps keep 30.
- If something fails while the window is closed, nobody says it. The next time, the app is shown as it is.
- What an app without a window does, or one of another user of the PC, is not seen.
- The recent documents cannot be removed from here.
- The installer is not signed, so Windows may warn before running it.

## Keys

The arrows go through the apps and the documents, left and right through the buttons of an app, `Enter` presses, `Esc` closes the menu or the question.

## Development

`src/` is the window and `src-tauri/` what talks to Windows. The title bar's looks, the controls, the tokens and the native window are Doclight's, taken from its folder.

```
npm ci
node src-tauri/apps.mjs [folder of the candidates]     the installers it carries, whose names and sums are in that file
npm run dev                                            in a browser, with a made-up suite: ?state=none, two or installing
node tests/shots.mjs <folder>                          pictures of it
node src-tauri/beta.mjs <folder for the result>        builds, looks at it, delivers it and runs every test on that exe
```

The tests run the real exe on a hidden desktop with false installers (`examples/pretend.rs`). `LIGHTSUITE_DATA_DIR` takes the place of `%LOCALAPPDATA%` and `LIGHTSUITE_TEST_KEY` names a key under `HKCU\Software\LightsuiteTest`, in place of the one of Windows. Alone, neither of them counts, so half a test never touches the apps of who uses the PC. Installing and uninstalling the real four is tried in a virtual machine.
