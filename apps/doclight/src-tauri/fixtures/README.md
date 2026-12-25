# Fixtures of the browser backend

`npm run dev` serves this folder, so in a browser `backend.open("51-proposal-en.docx")`
reads `51-proposal-en.json`. They are not part of the app. To add or refresh one,
from `crates/docx`:

```
cargo run --release --bin docx2json -- ../../tests/docx-corpus/files/<name>.docx ../../apps/doclight/src-tauri/fixtures/<name>.json --media ../../apps/doclight/src-tauri/fixtures/media/<name>
```

`60-300-pages-en.json` (1.7 MB) is ignored by git. Create it the same way for
performance tests.
