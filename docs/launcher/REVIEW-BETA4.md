# Review of Lightsuite beta 4, the update

27 December 2026. Code of `a24ce06`, against `16af0f1`. Tried on the exe of that commit on a hidden desktop, with false installers and a false server. The real installer was not run here: it is tried in a virtual machine by the coordinator.

**Verdict: do not publish yet. Publish after fixing 4.** The first two matter. The other two are a check in the script that publishes and a sentence of a README.

Nobody but the publisher was found able to make an installed Lightsuite run something.

## What the first review found

| Fault | Now |
|---|---|
| A. A wrong installer downloaded at every retry | Fixed. It is noted in `wrong.txt` and not brought again for 20 hours. Tests with one altered, shorter and longer. A download cut by the network is still tried again soon, as the README says. |
| B. The window opened an app that the one without a window was installing | Fixed for opening: it answers "busy", shows "Actualizando" and keeps the documents. **Removing an app has the same problem the other way round**, fault 2. |
| C. Cut between the exe and the apps, it never repaired itself | Fixed for that moment: the same version is put again. **Not for a cut while the exe is written**, fault 1. |
| D. The downloaded installer disappeared, and the button failed for ever | Fixed, also if the file is changed instead of deleted. It is brought again and the button comes back. |

## Faults

### 1. GRAVE. Ended while it writes its exe, the PC stays without Lightsuite
- The installer empties the old exe and then decompresses the new one into it (`File "${MAINBINARYSRCPATH}"` in the template, after `NSIS_HOOK_PREINSTALL`). If it is ended there, what is left is a piece.
- Nothing repairs it. The value of `Run`, the shortcut and the button of Windows all lead to that exe, and the repair of C is inside it (`renewal.rs`, `is_wanted`). The good installer stays in `update\` and nobody runs it. The person has to download Lightsuite again.
- Tried with a small NSIS script that has the same `File`, the same compression and the same files: ended there, 3 of 3 left 65 or 180 KB out of 7 MB. **Not tried with the real installer.**
- That moment lasted some 0.16 s on a fast PC, so it is rare for one person. It comes by itself with "close the window and turn off the PC", because closing is what starts the installer (`lib.rs`, `RunEvent::Exit`) and `is_ending` is only looked at before. It happens again with each version and each PC.
- A way out that covers any cut: `NSIS_HOOK_PREINSTALL` leaves in `RunOnce` the installer that is running (`$EXEPATH /S /UPDATE`), and `NSIS_HOOK_POSTINSTALL` takes it out.

### 2. FAULT. An app that was just uninstalled comes back by itself (2 of 2)
- Doclight and Prooflight are old. Lightsuite starts without a window, as when coming into Windows, and begins with Doclight. Meanwhile, uninstall Prooflight from the window. When its turn comes, Prooflight is installed again, without `/UPDATE`, so as new and with its shortcuts.
- Why: `update_closed` makes its list at the start, and `run` in `suite.rs` treats `Update` as `Install`. `install` only stops if there is one that is not older, and with none it goes on.
- By the code, uninstalling from Windows ends the same. Also, `wait_for_others` sees the installers and not the uninstallers, so both can work on one app at once.
- An `Update` should end without doing anything if Windows no longer lists the app (`installed::listed`).

### 3. FAULT. `publish.mjs` can publish what was not tested
- It compares the installer only with the `SHA256.txt` beside it. A made-up file with the right name and its sum was accepted and signed (with `--dry`, a copy of the script and a key of the test).
- It happens without bad will: `beta.mjs` leaves the folder ready **before** it runs the tests, and if they fail it stays there. The folder does not say from which commit it is either, and `publish.mjs` only looks at whether the checkout is `main`.
- `beta.mjs` could write the commit and "READY" in the folder at the end, and `publish.mjs` ask for both.

### 4. FAULT, of text. Turning it off does not stop it
The README of the repository says "To stop it, turn off *Lightsuite Beta* in *Settings*, *Apps*, *Startup*". Lightsuite goes on looking while its window is open, and updates itself when it closes (`lib.rs`). The README of the launcher says it well.

## Notes

- **A signed release that does not start cannot be repaired from far away**, because what would look for the next one is that same exe. The publisher can only take it back, and then those who had not put it yet leave it. It deserves a line in the known limits, and trying the update from the published version before each release.
- Opened in the moment between the new exe and its apps, the window reads its list once and says until it is closed that the installers are damaged and that Lightsuite has to be installed again. It also downloads its own version again. Closing and opening it is enough. The README only says that the window closes.
- An app whose update is cut in its exe is not repaired without a window: it counts as not installed. Its documents do not open until somebody presses "Instalar". It can now happen with nobody asking for it, on coming into Windows.
- A download does not go on from where it was. Who has the startup turned off and opens the window for less than it takes never gets it, and downloads a part each time.
- After a try that failed, the tip says "Al cerrar se actualiza solo", and for 20 hours that is not so. The button does work.
- After "Vuelve a intentarlo" the button goes away until the installer has been downloaded again.
- A disk without space during the download is noted as a wrong installer, so it waits 20 hours.
- If an antivirus takes away one of the four installers for good, Lightsuite puts itself again every 20 hours. It does not download it again.
- `releases/latest` is of the whole repository. A release of anything else there, marked as the latest, leaves everybody without updates until the next one of Lightsuite.
- With the betas in `RegisteredApplications`, Windows asks again which program to use for `.md`, `.xlsx` and `.csv` beside the normal editions, as in the review of beta 2. It is now on purpose, and the README of the repository says it.

## Tried or read, without faults

- **Tests**: the 26 of the exe and the 41 of the native side pass.
- **Signature**: looked at over the very letters before anything in them is read. Another key, no signature, another edition, an older version, one that is not a version: nothing is downloaded. The file that carries it cannot be over 64 KB, nor the installer over its signed size.
- **Between looking and running**: the installer is held, and nobody can write it, until it has started.
- **The same version again**: only with the signature, and only if the four apps are not whole.
- **Addresses**: only `https`. By the rules of Windows, a redirect cannot leave it.
- **Loops**: the attempt is noted before starting, so a failed one waits 20 hours. If it cannot be noted, it does not start.
- **Open apps**: neither updated nor closed. The window is not closed by the one without a window.
- **What the hooks delete**: in the folder that somebody chose, only `* Beta_*_x64-setup.exe` in `apps`; on uninstalling, the folder of downloads and the two values of the startup. An update does not bring the startup back.
- **Types of file, by the code**: every name comes from the product, so the normal edition and its values are not touched, and those of the beta are taken out. No default of anybody is written.
- **`publish.mjs`**: a draft until both files are there, and the address is that of its version, so an old file never points to a new installer.
- **Texts** in both languages are clear, and the button keeps its width when it is pressed.

## Not looked at

- The real installer: ended at each moment, Windows turned off in the middle, `/ARGS` with the real NSIS, another folder. **To be tried in the virtual machine: fault 1, ending it as soon as `lightsuite-beta.exe` changes its size.**
- GitHub itself, a proxy, and the real publication.
- The types of file in Windows, with Office or a type chosen by hand before uninstalling.
- The new colours of the buttons and the light theme, other than reading the changes and the test of the launcher.
- A screen reader, Windows 10, and Lightsuite run as administrator.

## What was done

The same day, before publishing. A second reviewer looked only at these corrections, on the final exe and with false installers, and found nothing against publishing.

| Fault | Correction | Tried in the virtual machine, with the real installers |
|---|---|---|
| 1. Cut while it writes its exe | While there is an older exe to write over, the installer that is running is noted in `RunOnce`, and it takes the note out at its end. Windows runs it again the next time that the user comes in | Ended with 5,357,568 of 6,956,544 bytes written, it did not start. After a restart it was whole again in 22 s, with its window and with Doclight up to date. The same ending it between the exe and the apps |
| 2. An uninstalled app came back | An `Update` does nothing if Windows no longer lists the app. One Lightsuite works at a time (`work.lock`), so that nothing is installed while something is removed | By the tests on the exe |
| 3. Publishing what was not tested | `beta.mjs` writes `TESTED.txt`, with the commit and the sum of the installer, only when everything passed. `publish.mjs` asks for it, and that nothing but documents changed since that commit | |
| 4. A sentence of the README | Corrected, there and in the README of the launcher | |

Of the notes, an app whose update is cut is now repaired too, with or without a window, and the limit of a release that does not start is in the README.

The second reviewer left two things. One is a sentence of the README, corrected. The other stays as a known limit: if the repair of fault 1 finds that another program is reading the exe that was cut, NSIS skips the file without saying so and the note goes away. It takes a cut first, and it was only seen by forcing it. Corrected in beta 5: the note only goes away when the exe on the disk is as long as the one inside.

The update was tried in a clean Windows 11, in a virtual machine, against a false GitHub with a newer version signed with the real key. Nothing failed:

- The button comes 5 s after the window. Pressed, the new one is back in 4.5 s, in the same place, and goes on with the apps.
- By itself, it takes 4 s after closing the window, and it is done 41 s after Windows starts. No other window is seen.
- An open Doclight is neither closed nor updated. It is updated the next time.
- Turned off in the list of Windows, or taken out by hand, it does not start, and an update does not bring it back.
- Uninstalled with its window open and a download waiting, nothing of it runs nor starts with Windows.
- The four apps install, open, update and uninstall. Chosen as the default ones, they still are after an update, and after uninstalling them the types go back to Office and Edge.
- Defender found nothing.
