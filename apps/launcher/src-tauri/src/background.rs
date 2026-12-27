//! Without a window: brings everything up to date and ends. Windows starts it when the user comes in, and the installer of a newer
//! Lightsuite when it is done, so that the apps it brings are put too.

use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::{mpsc, Mutex};
use std::time::Duration;

use crate::carried::Carried;
use crate::place::Place;
use crate::renewal::{Renewal, Then};
use crate::suite::{News, Suite};
use crate::{disk, processes, system};

/// Before each time that it looks. The network can take a while to come after the user does.
const WAITS: [u64; 5] = [0, 30, 120, 300, 900];

pub fn run(place: Place) {
    let mut hash = DefaultHasher::new();
    disk::identity(&place.local).hash(&mut hash);
    if !system::take(&format!("Local\\com.lightsuite.beta.background.{:x}", hash.finish())) {
        return;
    }
    update_apps(&place);
    let Some(renewal) = Renewal::new(&place) else { return };
    let known = WAITS.iter().any(|wait| {
        std::thread::sleep(Duration::from_secs(*wait));
        renewal.look().is_some()
    });
    // The installer would end the one that has its window open, which looks for it too and says it.
    let open = || std::env::current_exe().is_ok_and(|exe| processes::is_open(&exe, place.test));
    if known && !open() && !system::is_ending() {
        renewal.put(Then::Background, false);
    }
}

fn update_apps(place: &Place) {
    let (done, wait) = mpsc::channel();
    let done = Mutex::new(done);
    let suite = Suite::start(place.clone(), Carried::of(place), None, move |news| {
        if let News::Finished = news {
            let _ = done.lock().map(|done| done.send(()));
        }
    });
    suite.update_closed();
    if suite.leave() {
        let _ = wait.recv();
    }
}
