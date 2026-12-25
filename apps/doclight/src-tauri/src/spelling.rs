//! Suggestions and the user's dictionary, from the spelling checker of Windows, which is
//! the one that WebView2 underlines words with. WebView2 also has them in its context
//! menu, but there it fills their text in too late to read it.

use std::collections::HashMap;
use std::sync::{mpsc, OnceLock};

use serde::Serialize;
use windows::core::{Result, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::S_OK;
use windows::Win32::Globalization::{GetUserDefaultLocaleName, ISpellChecker, ISpellCheckerFactory, SpellCheckerFactory};
use windows::Win32::System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_INPROC_SERVER};

use crate::error::Error;
use crate::system::with_com;

const MOST: usize = 5;

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Misspelled {
    /// The best first.
    pub suggestions: Vec<String>,
}

fn checker(language: Option<&str>) -> Result<ISpellChecker> {
    unsafe {
        let factory: ISpellCheckerFactory = CoCreateInstance(&SpellCheckerFactory, None, CLSCTX_INPROC_SERVER)?;
        let language = language.map(HSTRING::from).filter(|l| !l.is_empty());
        if let Some(language) = language.filter(|l| factory.IsSupported(l).is_ok_and(|supported| supported.as_bool())) {
            return factory.CreateSpellChecker(&language);
        }
        let mut own = [0u16; 85];
        GetUserDefaultLocaleName(&mut own);
        factory.CreateSpellChecker(PCWSTR(own.as_ptr()))
    }
}

fn look(checker: &ISpellChecker, word: &str) -> Result<Option<Misspelled>> {
    let word = HSTRING::from(word);
    let mut error = None;
    unsafe {
        if checker.Check(&word)?.Next(&mut error) != S_OK {
            return Ok(None);
        }
        let found = checker.Suggest(&word)?;
        let mut suggestions = Vec::new();
        while suggestions.len() < MOST {
            let mut next = [PWSTR::null()];
            if found.Next(&mut next, None) != S_OK {
                break;
            }
            suggestions.push(next[0].to_string()?);
            CoTaskMemFree(Some(next[0].as_ptr().cast()));
        }
        Ok(Some(Misspelled { suggestions }))
    }
}

type Checkers = HashMap<String, ISpellChecker>;
type Job = Box<dyn FnOnce(&mut Checkers) + Send>;

/// Runs `job` on the thread that keeps one checker for each language, because making one takes
/// about 200 ms. Checkers live in another process that Windows may end, so a failure tries a new one.
fn ask<T: Send + 'static>(language: Option<&str>, job: impl Fn(&ISpellChecker) -> Result<T> + Send + 'static) -> Option<Result<T>> {
    static THREAD: OnceLock<mpsc::Sender<Job>> = OnceLock::new();
    let thread = THREAD.get_or_init(|| {
        let (sender, jobs) = mpsc::channel::<Job>();
        std::thread::spawn(move || {
            with_com(|| {
                let mut checkers = Checkers::new();
                jobs.iter().for_each(|job| job(&mut checkers));
            })
        });
        sender
    });
    let (answer, wait) = mpsc::channel();
    let language = language.unwrap_or_default().to_string();
    let run = move |checkers: &mut Checkers| {
        let known = checkers.get(&language).and_then(|checker| job(checker).ok());
        let result = known.map_or_else(
            || {
                checkers.remove(&language);
                let checker = checker(Some(&language))?;
                let result = job(&checker);
                checkers.insert(language, checker);
                result
            },
            Ok,
        );
        let _ = answer.send(result);
    };
    thread.send(Box::new(run)).ok()?;
    wait.recv().ok()
}

/// None if the word is in the dictionary, or if Windows has no checker to ask.
pub fn check(word: &str, language: Option<&str>) -> Option<Misspelled> {
    let word = word.to_string();
    ask(language, move |checker| look(checker, &word))?.ok().flatten()
}

pub fn add(word: &str, language: Option<&str>) -> crate::error::Result<()> {
    let word = HSTRING::from(word);
    let done = ask(language, move |checker| unsafe { checker.Add(&word) });
    done.ok_or_else(|| Error::unknown("the spelling checker has ended"))?.map_err(Error::unknown)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn suggests_in_the_language_of_the_text() {
        // Which languages a PC has depends on its user.
        if with_com(|| unsafe { checker(Some("en-US")).and_then(|c| c.LanguageTag()?.to_string().map_err(Into::into)) }).ok().as_deref()
            != Some("en-US")
        {
            return;
        }
        let start = std::time::Instant::now();
        for _ in 0..50 {
            check("world", Some("en-US"));
        }
        println!("50 checks in {:?}", start.elapsed());
        assert_eq!(check("world", Some("en-US")), None);
        assert!(check("wrold", Some("en-US")).unwrap().suggestions.contains(&"world".to_string()));
    }
}
