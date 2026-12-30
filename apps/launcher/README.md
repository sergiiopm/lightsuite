# Lightsuite

The launcher of the suite. It installs, updates, opens and uninstalls Doclight, Sheetlight, Slidelight and Prooflight, and shows their recent documents. Nothing else.

## State

**Beta.** `Lightsuite Beta` lives in its own folder and knows Doclight and the betas of the other three. Sheetlight 1.0, from before the suite, is another product, which it neither shows nor touches.

## How it works

- **It carries the four installers inside**, in `apps/` beside its exe. A newer Lightsuite brings newer apps, and then it offers "Update" beside those that are older. It never goes back to an older one.
- An app is installed if Windows lists it (`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall`) and its exe and its uninstaller are there. If one of them is missing it is offered to be installed again, which puts it back. Only the `uninstall.exe` beside the exe is ever run, whatever Windows says. The version is the one that the exe says, because an installer skips an exe that is in use and lists the new version all the same. What the installer answers proves nothing either, so all of it is looked at again after it.
- **An app can have had another name.** Doclight was *Doclight Beta* until 1.0, and its installer takes the place of the beta. Until that is done the beta is shown as the older version that it is, and while Windows still lists it beside the new one, the installer is run again. Doclight 0.2 has the name and the folder of 1.0, so it is an older version too.
- Each installer is compared with its SHA-256 just before it runs, and nobody can change it while it runs.
- **It never closes an open app.** The installers end the running app without asking when they run in silence, and what was not saved would be lost. If the app is open, nothing is done and the window says so. The installers look for the name of the exe, so a copy that runs without being installed counts too.
- If the PC is turned off in the middle of an installation, that app is put again the next time that Lightsuite starts, with or without a window. Only a first installation, cut before Windows lists the app, waits for its button.
- If Lightsuite is killed in the middle of an installation, the installer goes on, and the next Lightsuite waits for it before running another. What the one without a window installs is shown too, and that app is not opened until it is done.
- One piece of work at a time, also between the one with a window and the one without it. The others wait in line, and an app that is uninstalled meanwhile does not come back. If the window is closed meanwhile, the line is finished without it and then the launcher ends. Opened again before that, the window comes back.
- After uninstalling, documents, settings, recent documents and recovery copies stay.
- The recent documents are the `recent.json` that each app keeps, only of those installed. Whether a file is still there is looked at when it is opened, because a network drive that is off can take a minute.
- The page can only give the name of one of the four apps, and for a document only a path that is in those lists.

## How it keeps up to date

Only Lightsuite is looked for and downloaded, because it brings the apps.

- **When it looks.** When the user comes into Windows, a few seconds after its window opens, and every six hours while it is open. It asks GitHub for `lightsuite-beta.json` of the last release and says nothing else.
- **What it believes.** That file is signed (ECDSA P-256 with SHA-256), and what is not signed with the key whose public half is in `src/renewal.rs` is not even downloaded. It gives the version, the address, the size and the SHA-256 of the installer, which is looked at again just before it runs, while nobody can change it. So whoever got into the GitHub account could not give anything to those who already have Lightsuite.
- **What it does not bring twice.** If the network is cut, it tries again in some minutes. If the whole installer came and it is not the one that was signed, it waits 20 hours, so as not to bring 21 MB over and over. If what it had brought is not there any more, it brings it again.
- **When it is put.** With "Update" beside its name in the title bar, or by itself when the window closes. One that could not be put is not tried again by itself for 20 hours, and the window says so to whoever asked for it. If the PC is turned off in the middle, Windows runs the same installer again when the user comes in (`RunOnce`), and whatever happened between the exe and the apps, the same version is put again.
- **The apps.** After that, those that are closed are updated too. One that is open waits for its button, or for the next time.
- **Without a window.** The installer leaves `Lightsuite Beta` among what starts with Windows, with `--background`: it does all of the above and ends, without WebView2 and in a few megabytes. Who does not want it turns it off in *Settings*, *Apps*, *Startup*, and an update respects it. Then Lightsuite only looks while its window is open.
- Only the installed one looks. A copy in another folder stays as it is.

## Decided when in doubt

- The window is always light, whatever Windows is. It has no settings where another theme could be chosen.
- An app that can be updated shows both buttons, and "Open" is always in the same place.
- With a process whose path cannot be read, the app counts as open.
- An app that ends with an error in its first 30 seconds is said not to start.
- An installer that has not ended in ten minutes is left alone, and the window says that it did not finish.
- An installed version that is not understood is not updated.
- The one that runs without a window leaves Lightsuite as it is if its window is open. That one finds the newer version too, and shows the button.

## Known limits

- An app that is started from outside Lightsuite just as its update or its removal begins can be closed by its installer, or make it end halfway. The window then says that it did not finish, and trying again with the app closed puts it right.
- Of what an installer leaves, only the version of the exe is looked at, not each of its other files.
- An installation that fails for lack of space leaves its files in the folder until it is tried again.
- If an app newer than the one that Lightsuite carries loses its `uninstall.exe`, "Install" puts the older one.
- A list of recent documents with 100,000 entries takes 25 seconds to show. The apps keep 30.
- If something fails while the window is closed, nobody says it. The next time, the app is shown as it is.
- Lightsuite whose own update was cut is put right by Windows the next time that the user comes in. If another program is reading its exe at that very moment, it is not, and Windows tries again the time after.
- What an app without a window does, or one of another user of the PC, is not seen.
- The recent documents cannot be removed from here.
- The installer is not signed with a certificate that Windows knows, so Windows warns before running it the first time, and with Smart App Control on it may not run at all. The updates do not warn.
- Each version is a download of some 21 MB with the four apps, also over a mobile connection.
- On a PC that is only put to sleep, and where the window is never opened, it does not look until the user goes out and comes in again.
- Somebody who opens Lightsuite in the very second in which it is being replaced sees its window close, and has to open it again.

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
node src-tauri/publish.mjs <that folder> [notes.md]    signs it, publishes it on GitHub and downloads it to look at it again. Only what passed the tests
```

**Publishing reaches everybody who has Lightsuite**, so it goes after the review and after trying the update in a virtual machine. Raise the version in `tauri.conf.json` first. The key is `~/.lightsuite/update-key.pem`, in no repository. If it is lost, those who have Lightsuite cannot be brought up to date any more and have to install the next one by hand. The next one is looked for by the exe itself, so one that does not start can be taken back but not repaired: whoever got it has to install another by hand. Lightsuite looks at the last release of this repository, and there cannot be a later one of something else.

The tests run the real exe on a hidden desktop with false installers (`examples/pretend.rs`). `LIGHTSUITE_DATA_DIR` takes the place of `%LOCALAPPDATA%` and `LIGHTSUITE_TEST_KEY` names a key under `HKCU\Software\LightsuiteTest`, in place of the one of Windows. Alone, neither of them counts, so half a test never touches the apps of who uses the PC. A test does not go out to the network: a newer version comes only from `LIGHTSUITE_TEST_FEED`, signed with `LIGHTSUITE_TEST_SIGNER`. Installing and uninstalling the real four is tried in a virtual machine.
