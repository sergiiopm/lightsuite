# Notes of the project

**Everything is in `main` since 26 December 2026.** Many of these notes name the branch and the worktree where each part was made (`feat/…`). They were joined and deleted, so what is said of them is history.

| App | Version | Where to begin |
|---|---|---|
| Doclight | 1.0.1 | [Native side](doclight/handoff/native.md), and the other files of that folder, one for each part |
| Sheetlight | 1.1.0-beta.10 | [Handoff](sheetlight/HANDOFF.md), the review of [conditional formats](sheetlight/REVIEW-BETA8.md), and [our copy of IronCalc](sheetlight/IRONCALC.md) |
| Slidelight | 1.0.0-beta.6 | [Handoff](slidelight/HANDOFF.md) |
| Prooflight | 1.0.0-beta.8 | [Handoff](pdf/HANDOFF.md), and the reviews of [a PDF as a Word document](pdf/REVIEW-WORD.md) and of [beta 6](pdf/REVIEW-BETA6.md) |
| Lightsuite, the launcher | 1.0.0-beta.10 | [Its README](../apps/launcher/README.md) and its reviews, of [beta 1](launcher/REVIEW-BETA1.md) and of [the update](launcher/REVIEW-BETA4.md) |

- What each app does, and its known limits, is in its README. Each review says what was found and what was not looked at.
- A version is made with `node src-tauri/beta.mjs` in the folder of the app, or `candidate.mjs` in that of Doclight. The launcher carries the installers that `apps/launcher/src-tauri/apps.mjs` names, with their sums, so it is made after them.
- What people install is the launcher, from the releases of GitHub, and those who have it receive the next one by themselves. `apps/launcher/src-tauri/publish.mjs` signs it and publishes it.
- Two installers with the same version look the same to the launcher, and it does not offer to update. Raise the version when an installer changes.
