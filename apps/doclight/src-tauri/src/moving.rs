//! Documents that go from a window to another. What a page knows of a document, as its unsaved changes and what can be
//! undone, goes as text that only pages read. Here the document changes hands, and it comes back if nobody takes it.
//!
//! A new window opens before that text is written down, which takes seconds for a long document, and the hand that pulls
//! a tab out has it at once. Its page waits here for the document.

use std::collections::HashMap;
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use tauri::window::Color;
use tauri::{AppHandle, Manager, WebviewWindow};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};

use crate::documents::Store;
use crate::error::{Error, Result};
use crate::joining::{self, Held};
use crate::window::{self, Windows};

/// For a new window that has to start, on a slow PC, and for a long document.
const PATIENCE: Duration = Duration::from_secs(30);
/// A new window is seen with its document already there, unless it takes longer than this.
const UNSEEN: Duration = Duration::from_millis(700);

struct Parcel {
    document: String,
    /// None if the page that sent it is gone.
    from: Option<String>,
    to: String,
    /// Until the page takes it.
    content: Option<Vec<u8>>,
    arrived: SyncSender<bool>,
}

#[derive(Default)]
struct Road {
    parcels: Vec<Parcel>,
    /// New windows without their document yet, with the one that it comes from.
    waiting: HashMap<String, String>,
}

pub struct Parcels {
    store: Arc<Store>,
    road: Mutex<Road>,
    /// Something that a window waits for is here, or will not come.
    changed: Condvar,
}

impl Parcels {
    pub fn new(store: Arc<Store>) -> Self {
        Parcels { store, road: Mutex::default(), changed: Condvar::new() }
    }

    fn road(&self) -> MutexGuard<'_, Road> {
        self.road.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The first document of a new window is on its way.
    fn announce(&self, from: &str, to: &str) {
        self.road().waiting.insert(to.into(), from.into());
    }

    /// It will not come. False if the window was not waiting.
    fn give_up(&self, to: &str) -> bool {
        let waited = self.road().waiting.remove(to).is_some();
        self.changed.notify_all();
        waited
    }

    /// Until it arrives the document belongs to no window, so that nothing that happens to either of them closes it. Says
    /// whether the window was waiting for it too.
    fn send(&self, document: &str, from: &str, to: &str, content: Vec<u8>) -> Result<(Receiver<bool>, bool)> {
        self.store.settle(document, None)?;
        let (arrived, answer) = sync_channel(1);
        let mut road = self.road();
        road.parcels.push(Parcel { document: document.into(), from: Some(from.into()), to: to.into(), content: Some(content), arrived });
        let waited = road.waiting.remove(to).is_some();
        self.changed.notify_all();
        Ok((answer, waited))
    }

    /// The next one for a window. If its first one is on its way, it waits for it.
    fn take(&self, to: &str) -> Option<Vec<u8>> {
        let ready = self.changed.wait_timeout_while(self.road(), PATIENCE, |road| road.waiting.contains_key(to));
        let (mut road, _) = ready.unwrap_or_else(PoisonError::into_inner);
        road.parcels.iter_mut().filter(|p| p.to == to).find_map(|p| p.content.take())
    }

    /// False if it took so long that the document is again where it was.
    fn arrived(&self, document: &str, to: &str) -> bool {
        self.end(|p| p.document == document && p.to == to, true)
    }

    fn end(&self, which: impl Fn(&Parcel) -> bool, arrived: bool) -> bool {
        let ended: Vec<Parcel> = self.road().parcels.extract_if(.., |p| which(p)).collect();
        for parcel in &ended {
            match if arrived { Some(&parcel.to) } else { parcel.from.as_ref() } {
                Some(home) => _ = self.store.settle(&parcel.document, Some(home)),
                None => self.store.leave(&parcel.document),
            }
            let _ = parcel.arrived.send(arrived);
        }
        !ended.is_empty()
    }

    /// The window is gone. What went to it comes back.
    pub fn window_gone(&self, label: &str) {
        self.page_gone(label);
        self.give_up(label);
        self.end(|p| p.to == label, false);
    }

    /// The page of a window is gone, or begins. What it did not take yet waits for the next one.
    pub fn page_gone(&self, label: &str) {
        {
            let mut road = self.road();
            road.parcels.iter_mut().filter(|p| p.from.as_deref() == Some(label)).for_each(|p| p.from = None);
            // What it had not sent yet went with it.
            road.waiting.retain(|_, from| from != label);
        }
        self.changed.notify_all();
        self.end(|p| p.to == label && p.content.is_none(), false);
    }

    /// Waits until the document arrives.
    fn wait(&self, document: &str, to: &str, answer: &Receiver<bool>) -> Result<()> {
        let arrived = answer.recv_timeout(PATIENCE).unwrap_or_else(|_| {
            // It can have arrived right now.
            !self.end(|p| p.document == document && p.to == to, false) && answer.try_recv() == Ok(true)
        });
        if arrived { Ok(()) } else { Err(Error::unknown("no window took the document")) }
    }
}

/// Not on the main thread, because it waits until the other page has the document.
pub fn send(app: &AppHandle, from: &str, to: &str, document: &str, content: Vec<u8>) -> Result<()> {
    let parcels = app.state::<Parcels>();
    let (answer, waited) = parcels.send(document, from, to, content)?;
    if app.get_webview_window(to).is_none() {
        parcels.window_gone(to);
    } else if !waited {
        window::tell(app, to, "document-sent", ());
        window::focus(app, to);
    }
    parcels.wait(document, to, &answer)
}

/// Opens a window for a document that this one is about to send, beside it, or with the pointer over a point of its
/// page. Not on the main thread either, because it waits for the window. Answers with its label.
pub fn open(app: &AppHandle, from: &str, held: Option<Held>, background: Option<Color>) -> Result<String> {
    let label = app.state::<Windows>().new_label();
    app.state::<Parcels>().announce(from, &label);
    let opened = make(app, from, &label, held, background);
    if opened.is_err() {
        app.state::<Parcels>().give_up(&label);
    }
    opened.map(|()| label)
}

/// The document does not come, and its window goes.
pub fn give_up(app: &AppHandle, label: &str) {
    if app.state::<Parcels>().give_up(label) {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.destroy();
        }
    }
}

fn make(app: &AppHandle, from: &str, label: &str, held: Option<Held>, background: Option<Color>) -> Result<()> {
    let (done, result) = sync_channel(1);
    let (handle, from, label) = (app.clone(), from.to_string(), label.to_string());
    app.run_on_main_thread(move || {
        let opened = window::open(&handle, &label, background).map(|window| {
            let source = handle.get_webview_window(&from);
            match (source, held) {
                (Some(source), Some(held)) => {
                    let carried = is_held();
                    let pointer = window::place_under_pointer(&window, &source, (held.x, held.y), carried);
                    // At once, though its page has nothing to show yet: it is what the hand is pulling.
                    window::show(&window);
                    if carried && is_held() {
                        // Windows carries it from here, as when it is taken by its bar: to another screen, to the
                        // edges that divide the screen, or to the top to maximize it.
                        window::catch_up(&window, pointer);
                        let _ = joining::carry(&window, held, joining::Start::of(&window));
                    } else {
                        joining::let_go(&window, held, pointer);
                    }
                }
                (Some(source), None) => window::place_beside(&window, &source),
                _ => {}
            }
            window::show_after(&window, UNSEEN);
        });
        let _ = done.send(opened.map_err(Error::unknown));
    })
    .map_err(Error::unknown)?;
    result.recv().map_err(Error::unknown)?
}

/// Whether the main button of the mouse is down.
pub fn is_held() -> bool {
    // Asked as they are on the mouse, before Windows changes them for those who use it with the left hand.
    let button = if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } == 0 { VK_LBUTTON } else { VK_RBUTTON };
    unsafe { GetAsyncKeyState(button.0.into()) < 0 }
}

/// Not on the main thread, because it can wait.
pub fn take(window: &WebviewWindow) -> Option<Vec<u8>> {
    window.state::<Parcels>().take(window.label())
}

pub fn arrived(window: &WebviewWindow, document: &str) -> bool {
    window.state::<Parcels>().arrived(document, window.label())
}

pub fn refused(window: &WebviewWindow, document: &str) {
    window.state::<Parcels>().end(|p| p.document == document && p.to == window.label(), false);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk::tests::Folder;
    use crate::documents::Format;

    fn place() -> (Folder, Arc<Store>, Parcels, String) {
        let folder = Folder::new();
        let store = Arc::new(Store::new(folder.0.join("recovery")));
        let id = store.new_text(Format::Txt).unwrap().id;
        store.settle(&id, Some("main")).unwrap();
        (folder, store.clone(), Parcels::new(store), id)
    }

    #[test]
    fn a_document_changes_hands_once() {
        let (_folder, store, parcels, id) = place();
        let (answer, waited) = parcels.send(&id, "main", "w2", b"text".to_vec()).unwrap();
        assert!(!waited);
        // The window it leaves can close meanwhile, and the page of the other one begins.
        store.close_all("main");
        parcels.page_gone("w2");
        store.abandon("w2");
        assert_eq!((parcels.take("main"), parcels.take("w2"), parcels.take("w2")), (None, Some(b"text".to_vec()), None));
        assert!(!parcels.arrived(&id, "main") && parcels.arrived(&id, "w2") && !parcels.arrived(&id, "w2"));
        assert!(parcels.wait(&id, "w2", &answer).is_ok());
        // It is where it went whatever happens to that window later.
        parcels.window_gone("w2");
        assert_eq!(store.home(&id).as_deref(), Some("w2"));
    }

    #[test]
    fn what_nobody_takes_comes_back() {
        let (_folder, store, parcels, id) = place();
        let (answer, _) = parcels.send(&id, "main", "w2", Vec::new()).unwrap();
        parcels.take("w2").unwrap();
        // The page that has taken it dies.
        parcels.page_gone("w2");
        store.abandon("w2");
        assert_eq!(store.home(&id).as_deref(), Some("main"));
        assert!(parcels.wait(&id, "w2", &answer).is_err());
        assert!(!parcels.arrived(&id, "w2"), "it arrives late");
        // Nor is it left open for nobody if the page that sent it is not there either.
        let (answer, _) = parcels.send(&id, "main", "w3", Vec::new()).unwrap();
        parcels.page_gone("main");
        store.abandon("main");
        assert!(store.saves(&id).is_ok());
        parcels.window_gone("w3");
        assert!(parcels.wait(&id, "w3", &answer).is_err() && store.saves(&id).is_err());
        assert!(parcels.send(&id, "main", "w2", Vec::new()).is_err());
    }

    #[test]
    fn a_new_window_waits_for_its_document() {
        let (_folder, _store, parcels, id) = place();
        let later = |act: &(dyn Fn() + Sync)| {
            parcels.announce("main", "w2");
            // Its page begins, and asks before the document is there.
            parcels.page_gone("w2");
            std::thread::scope(|scope| {
                let taken = scope.spawn(|| parcels.take("w2"));
                std::thread::sleep(Duration::from_millis(50));
                assert!(!taken.is_finished());
                act();
                taken.join().unwrap()
            })
        };
        let begin = std::time::Instant::now();
        assert_eq!(later(&|| assert!(parcels.send(&id, "main", "w2", b"text".to_vec()).unwrap().1)), Some(b"text".to_vec()));
        assert!(parcels.arrived(&id, "w2"));
        // It does not come: nobody can write it down, or its page is gone.
        assert_eq!(later(&|| assert!(parcels.give_up("w2"))), None);
        assert_eq!(later(&|| parcels.page_gone("main")), None);
        assert!(!parcels.give_up("w2") && begin.elapsed() < PATIENCE);
    }
}
