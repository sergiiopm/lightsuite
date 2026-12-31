# The window of an app that has only one

`window.rs`, `snap.rs` and `browser.rs` as Doclight had them until 1.0.1. The launcher, Slidelight and Prooflight compile the three from here, and Sheetlight the last two, with `#[path]`.

Since 1.1.0 Doclight has several windows, and its own three files, in `apps/doclight/src-tauri/src`, take the label of the one they work on. A fault of one side can be in the other as well.
