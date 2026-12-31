//! Drives the real engine actor (`engine::actor::Engine`): every call runs on
//! the engine thread exactly as a Tauri command would, and every event the
//! actor emits is recorded for assertions.

use std::future::Future;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, Wake, Waker};
use std::time::{Duration, Instant};

use sheetlight_lib::engine::actor::{Engine, EngineState};
use sheetlight_lib::engine::backend::EventSink;
use sheetlight_lib::engine::types::*;

/// Minimal executor for the actor's oneshot replies (no tokio runtime needed).
pub fn block_on<F: Future>(future: F) -> F::Output {
    struct Unpark(std::thread::Thread);
    impl Wake for Unpark {
        fn wake(self: Arc<Self>) {
            self.0.unpark();
        }
    }
    let waker = Waker::from(Arc::new(Unpark(std::thread::current())));
    let mut cx = Context::from_waker(&waker);
    let mut future = std::pin::pin!(future);
    loop {
        if let Poll::Ready(v) = future.as_mut().poll(&mut cx) {
            return v;
        }
        std::thread::park();
    }
}

pub struct Actor {
    engine: Engine,
    events: Arc<Mutex<Vec<EngineEvent>>>,
}

impl Default for Actor {
    fn default() -> Self {
        Self::start()
    }
}

impl Actor {
    pub fn start() -> Self {
        Self::with(Engine::start)
    }

    /// Keeps copies of the unsaved documents in a folder.
    pub fn start_with_recoveries(folder: &Path) -> Self {
        let folder = folder.to_path_buf();
        Self::with(move |sink| Engine::start_with_recoveries(sink, folder))
    }

    fn with(start: impl FnOnce(EventSink) -> Engine) -> Self {
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink: EventSink = {
            let events = events.clone();
            Arc::new(move |e| events.lock().unwrap().push(e))
        };
        Self { engine: start(sink), events }
    }

    pub fn call<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut EngineState) -> EngineResult<T> + Send + 'static,
    ) -> EngineResult<T> {
        block_on(self.engine.call(f))
    }

    /// The page starts again, and nobody has the documents.
    pub fn abandon(&self) {
        self.engine.abandon();
    }

    /// Drains the recorded events.
    pub fn take_events(&self) -> Vec<EngineEvent> {
        std::mem::take(&mut *self.events.lock().unwrap())
    }

    pub fn new_document(&self) -> DocumentInfo {
        self.call(|s| s.new_document()).expect("newDocument")
    }

    /// `openDocument`, then waits for a streaming CSV to finish loading.
    pub fn open(&self, path: &Path) -> EngineResult<DocumentInfo> {
        self.open_with(path, None)
    }

    pub fn open_with(&self, path: &Path, options: Option<OpenOptions>) -> EngineResult<DocumentInfo> {
        let p = path.to_string_lossy().into_owned();
        let info = self.call(move |s| s.open_document(&p, options))?;
        Ok(if info.loading { self.wait_loaded(info.doc, Duration::from_secs(120)) } else { info })
    }

    pub fn wait_loaded(&self, doc: DocumentId, timeout: Duration) -> DocumentInfo {
        let deadline = Instant::now() + timeout;
        loop {
            let info = self.info(doc);
            if !info.loading {
                return info;
            }
            assert!(Instant::now() < deadline, "document {doc} still loading after {timeout:?}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    pub fn info(&self, doc: DocumentId) -> DocumentInfo {
        self.call(move |s| s.document_info(doc)).expect("getDocumentInfo")
    }

    pub fn save(&self, doc: DocumentId, path: &Path, options: SaveOptions) -> EngineResult<SaveResult> {
        let p = path.to_string_lossy().into_owned();
        self.call(move |s| s.save_document(doc, &p, options))
    }

    pub fn save_as(&self, doc: DocumentId, path: &Path, format: SaveFormat) -> SaveResult {
        self.save(doc, path, SaveOptions { format, sheet: None, csv: None, agreed: vec![SaveQuestion::Losses] })
            .unwrap_or_else(|e| panic!("save {}: {e}", path.display()))
    }

    pub fn close(&self, doc: DocumentId) {
        self.call(move |s| {
            s.close_document(doc);
            Ok(())
        })
        .unwrap();
    }

    pub fn apply(&self, doc: DocumentId, ops: Vec<EngineOp>) -> EngineResult<ApplyResult> {
        self.call(move |s| s.apply(doc, &ops))
    }

    pub fn undo(&self, doc: DocumentId) -> ApplyResult {
        self.call(move |s| s.undo(doc)).expect("undo")
    }

    pub fn redo(&self, doc: DocumentId) -> ApplyResult {
        self.call(move |s| s.redo(doc)).expect("redo")
    }

    pub fn cell(&self, doc: DocumentId, sheet: SheetId, row: u32, col: u32) -> CellDetails {
        self.try_cell(doc, sheet, CellAddress { row, col }).expect("getCell")
    }

    /// How the grid gets the cells of a block.
    pub fn block_styles(&self, doc: DocumentId, sheet: SheetId, key: BlockKey) -> Vec<CellStyle> {
        let request = BlockRequest { sheet, keys: vec![key], known_versions: None, priority: 0 };
        let bytes = self.call(move |s| s.fetch_blocks(doc, &request)).unwrap();
        let number = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
        if number(16 + 12) != 0 {
            return vec![CellStyle::default(); BLOCK_SIZE];
        }
        let ids: Vec<StyleId> = (0..BLOCK_SIZE).map(|index| number(16 + 24 + (BLOCK_SIZE + 1) * 4 + index * 4)).collect();
        let asked = ids.clone();
        let styles: std::collections::HashMap<_, _> = self.call(move |s| s.styles(doc, &asked)).unwrap().into_iter().collect();
        ids.iter().map(|id| styles.get(id).cloned().unwrap_or_default()).collect()
    }

    /// How the grid gets a cell: its style and what is drawn in it.
    pub fn drawn(&self, doc: DocumentId, sheet: SheetId, row: u32, col: u32) -> (CellStyle, Option<CellMark>) {
        let request = BlockRequest { sheet, keys: vec![BlockKey { br: row / BLOCK_ROWS, bc: col / BLOCK_COLS }], known_versions: None, priority: 0 };
        let bytes = self.call(move |s| s.fetch_blocks(doc, &request)).unwrap();
        let number = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
        // The header of the answer, the one of the block, the places of the texts, and the styles.
        let (state, texts, marks) = (number(16 + 12), number(16 + 16) as usize, number(16 + 20) as usize);
        if state != 0 {
            return (CellStyle::default(), None);
        }
        let index = ((row % BLOCK_ROWS) * BLOCK_COLS + col % BLOCK_COLS) as usize;
        let styles = 16 + 24 + (BLOCK_SIZE + 1) * 4;
        let id = number(styles + index * 4);
        let after_text = (styles + BLOCK_SIZE * 6 + texts).next_multiple_of(4);
        let marks: Vec<(usize, CellMark)> = if marks == 0 { Vec::new() } else { serde_json::from_slice(&bytes[after_text..after_text + marks]).unwrap() };
        let style = self.call(move |s| s.styles(doc, &[id])).unwrap().pop().map(|(_, style)| style).unwrap_or_default();
        (style, marks.into_iter().find(|(at, _)| *at == index).map(|(_, mark)| mark))
    }

    pub fn try_cell(&self, doc: DocumentId, sheet: SheetId, at: CellAddress) -> EngineResult<CellDetails> {
        self.call(move |s| s.cell(doc, sheet, at))
    }

    pub fn sheet_info(&self, doc: DocumentId, sheet: SheetId) -> SheetInfo {
        self.call(move |s| s.sheet_info(doc, sheet)).expect("getSheetInfo")
    }

    /// Sets one cell (canonical input) as its own undo step.
    pub fn set(&self, doc: DocumentId, sheet: SheetId, row: u32, col: u32, input: &str) -> ApplyResult {
        let cells = vec![CellInput { row, col, input: input.to_string(), num_fmt: None, typed: None }];
        self.apply(doc, vec![EngineOp::SetCells { sheet, cells }]).expect("setCells")
    }
}

/// Unique scratch directory under the cargo target dir (no tempfile crate).
pub fn scratch_dir(name: &str) -> std::path::PathBuf {
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let dir = option_env!("CARGO_TARGET_TMPDIR").map_or_else(std::env::temp_dir, std::path::PathBuf::from).join(format!("{name}-{}-{stamp}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("create scratch dir");
    dir
}
