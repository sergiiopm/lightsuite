//! Long work on a document, such as going over all its pages. It tells how far it is, and can be stopped between two pages.
//! One at a time for each document. See `Store::long`, and `src/app/jobs.ts` for the side of the window.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use serde::Serialize;

use crate::error::{Code, Result};

/// Pages that are ready, and how many there are.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Step {
    pub done: usize,
    pub total: usize,
    /// It is reading the text of scans, as a first part of some other work.
    pub reading: bool,
}

/// What the work has in its hands.
pub struct Progress {
    stop: Arc<AtomicBool>,
    tell: Box<dyn Fn(Step) + Send + Sync>,
}

impl Progress {
    /// Says how far it is. False when it has to stop, and then what is ready is given or [`Code::Stopped`].
    pub fn at(&self, done: usize, total: usize) -> bool {
        self.say(Step { done, total, reading: false })
    }

    /// The same while it reads the text of scans, which come first and are counted apart.
    pub fn reading(&self, done: usize, total: usize) -> bool {
        self.say(Step { done, total, reading: true })
    }

    fn say(&self, step: Step) -> bool {
        let on = !self.stopped();
        if on {
            (self.tell)(step);
        }
        on
    }

    pub fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }
}

/// The work that a document has now, by the number that the window gave it.
#[derive(Default)]
pub struct Slot(Mutex<Option<(u64, Arc<AtomicBool>)>>);

impl Slot {
    fn now(&self) -> std::sync::MutexGuard<'_, Option<(u64, Arc<AtomicBool>)>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn start(&self, number: u64, tell: impl Fn(Step) + Send + Sync + 'static) -> Result<(Progress, Running<'_>)> {
        let mut now = self.now();
        if now.is_some() {
            return Err(Code::Busy.into());
        }
        let stop = Arc::new(AtomicBool::new(false));
        *now = Some((number, stop.clone()));
        Ok((Progress { stop, tell: Box::new(tell) }, Running(self)))
    }

    /// Without a number, whatever there is. It ends when it gets to the next page.
    pub fn stop(&self, number: Option<u64>) {
        if let Some((_, stop)) = self.now().as_ref().filter(|(own, _)| number.is_none_or(|n| n == *own)) {
            stop.store(true, Ordering::Relaxed);
        }
    }
}

/// Leaves the place free when the work ends, also if it breaks.
pub struct Running<'a>(&'a Slot);

impl Drop for Running<'_> {
    fn drop(&mut self) {
        *self.0.now() = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_at_a_time_and_it_stops() {
        let (slot, told) = (Slot::default(), Arc::new(Mutex::new(Vec::new())));
        let seen = told.clone();
        let (progress, running) = slot.start(7, move |step| seen.lock().unwrap().push(step.done)).unwrap();
        assert!(progress.at(0, 3) && progress.at(1, 3));
        assert_eq!(slot.start(8, |_| ()).err().unwrap().code, Code::Busy);
        slot.stop(Some(6));
        assert!(!progress.stopped(), "another number is not this one");
        slot.stop(Some(7));
        assert!(!progress.at(2, 3));
        assert_eq!(*told.lock().unwrap(), [0, 1]);
        drop(running);
        assert!(!slot.start(9, |_| ()).unwrap().0.stopped());
    }
}
