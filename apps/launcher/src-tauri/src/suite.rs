//! The four apps as the window shows them, and the work on them, one at a time and in line.

use std::collections::btree_map::{BTreeMap, Entry};
use std::fs::File;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use windows::Win32::Foundation::ERROR_SHARING_VIOLATION;

use crate::carried::{newer, Carried};
use crate::installed::{self, Id, Installed};
use crate::place::Place;
use crate::processes;
use crate::recent::RecentFiles;
use crate::renewal::{Renewal, Then, EDITION};

/// An installer that takes longer is left to itself, and the window says that it did not finish.
const INSTALL_TIME: Duration = Duration::from_secs(600);
/// The registry after the installer ended.
const REGISTRY_TIME: Duration = Duration::from_secs(5);
/// The uninstaller goes on in a copy of itself.
const UNINSTALL_TIME: Duration = Duration::from_secs(120);
/// An app that ends with an error before this did not start.
const START_TIME: Duration = Duration::from_secs(30);
const STEP: Duration = Duration::from_millis(100);

/// Mirrors `Problem` in `model.ts`, where the texts are.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Problem {
    /// The installer that Lightsuite carries is not the one that was packed.
    Damaged,
    AppOpen,
    InstallUnfinished,
    UninstallUnfinished,
    /// The document is not where it was.
    Gone,
    NoStart,
    /// There is already work on that app.
    Busy,
    /// The page can only ask for a document of the lists.
    NotListed,
    /// Of Lightsuite itself: it is still the one that it was.
    NotRenewed,
}
type Result<T> = std::result::Result<T, Problem>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Install,
    Update,
    Uninstall,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Work {
    Waiting,
    Installing,
    Updating,
    Uninstalling,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppState {
    pub id: Id,
    pub installed: Option<String>,
    pub offered: Option<String>,
    pub update: bool,
    pub work: Option<Work>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub app: Id,
    pub path: PathBuf,
    pub name: String,
    pub folder: PathBuf,
    pub opened_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Snapshot {
    pub apps: Vec<AppState>,
    pub recent: Vec<Document>,
    /// The version of a newer Lightsuite, which is here and can be put.
    pub fresh: Option<String>,
    /// The folder of the user, which the window leaves out of the paths.
    pub home: PathBuf,
}

#[derive(Debug, Clone, Serialize)]
pub struct Trouble {
    /// Without one, it is about Lightsuite.
    pub app: Option<Id>,
    pub problem: Problem,
}

pub enum News {
    Changed(Snapshot),
    Trouble(Trouble),
    /// The window was closed with work to do, and it is done.
    Finished,
}

#[derive(Default)]
struct Line {
    work: BTreeMap<Id, Work>,
    /// What was installed when its work began. While its files are changed there is nothing good to look at.
    before: BTreeMap<Id, Option<String>>,
    /// The window is closed, and the app ends when there is nothing left to do.
    leaving: bool,
}

pub struct Suite {
    place: Place,
    carried: Carried,
    renewal: Option<Renewal>,
    line: Mutex<Line>,
    /// Held while an app or its installer is started, with the look that says it can be. Nothing slow goes inside.
    launch: Mutex<()>,
    jobs: Mutex<mpsc::Sender<(Id, Action)>>,
    last: Mutex<Option<Snapshot>>,
    tell: Box<dyn Fn(News) + Send + Sync>,
}

fn wait_for(limit: Duration, mut done: impl FnMut() -> bool) -> bool {
    let begin = Instant::now();
    loop {
        if done() {
            return true;
        }
        if begin.elapsed() > limit {
            return false;
        }
        std::thread::sleep(STEP);
    }
}

fn start(program: &Path, folder: &Path, arguments: &[&Path]) -> std::io::Result<Child> {
    Command::new(program).args(arguments).current_dir(folder).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()
}

impl Suite {
    pub fn start(place: Place, carried: Carried, renewal: Option<Renewal>, tell: impl Fn(News) + Send + Sync + 'static) -> Arc<Suite> {
        let (jobs, line) = mpsc::channel();
        let suite = Arc::new(Suite {
            place,
            carried,
            renewal,
            line: Mutex::default(),
            launch: Mutex::default(),
            jobs: Mutex::new(jobs),
            last: Mutex::default(),
            tell: Box::new(tell),
        });
        let worker = suite.clone();
        std::thread::spawn(move || {
            for (id, action) in line {
                let done = worker.run(id, action);
                worker.finish(id, done);
            }
        });
        suite
    }

    fn line(&self) -> MutexGuard<'_, Line> {
        self.line.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn launch(&self) -> MutexGuard<'_, ()> {
        self.launch.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn snapshot(&self) -> Snapshot {
        self.after(None)
    }

    /// `last`: what there was. While somebody else installs an app, it is shown as it was before.
    fn after(&self, last: Option<&Snapshot>) -> Snapshot {
        let (mut work, mut before) = {
            let line = self.line();
            (line.work.clone(), line.before.clone())
        };
        for id in self.installing() {
            if let Entry::Vacant(free) = work.entry(id) {
                let was = last.and_then(|last| last.apps.iter().find(|app| app.id == id));
                let was = was.map_or_else(|| self.version(id), |app| app.installed.clone());
                free.insert(if was.is_some() { Work::Updating } else { Work::Installing });
                before.insert(id, was);
            }
        }
        let found: Vec<_> = Id::ALL.iter().map(|id| (*id, before.remove(id).unwrap_or_else(|| self.version(*id)))).collect();
        let mut recent = Vec::new();
        for (app, _) in found.iter().filter(|(_, version)| version.is_some()) {
            let app = *app;
            let list = self.recent(app).list().into_iter();
            recent.extend(list.map(|r| Document { app, path: r.path, name: r.name, folder: r.folder, opened_at: r.opened_at }));
        }
        recent.sort_by_key(|document| std::cmp::Reverse(document.opened_at));
        let apps = found.into_iter().map(|(id, installed)| {
            let offered = self.carried.get(id).map(|entry| entry.version.clone());
            let update = matches!((&offered, &installed), (Some(offered), Some(installed)) if newer(offered, installed));
            AppState { id, installed, offered, update, work: work.get(&id).copied() }
        });
        let fresh = self.renewal.as_ref().and_then(Renewal::ready);
        Snapshot { apps: apps.collect(), recent, fresh, home: std::env::var_os("USERPROFILE").unwrap_or_default().into() }
    }

    fn version(&self, id: Id) -> Option<String> {
        installed::find(&self.place, id).map(|app| app.version)
    }

    fn recent(&self, id: Id) -> RecentFiles {
        RecentFiles::new(self.place.local.join(id.data()).join("recent.json"))
    }

    /// Tells the window if something is different. Under a lock, so that an older look never comes after a newer one.
    pub fn look(&self) {
        let mut last = self.last.lock().unwrap_or_else(PoisonError::into_inner);
        let now = self.after(last.as_ref());
        if last.as_ref() != Some(&now) {
            *last = Some(now.clone());
            (self.tell)(News::Changed(now));
        }
    }

    fn is_open(&self, id: Id) -> bool {
        installed::exes(&self.place, id).any(|exe| processes::is_open(&exe, self.place.test))
    }

    /// Those that an installer is changing. It can be of the Lightsuite without a window, or of one that was killed.
    fn installing(&self) -> Vec<Id> {
        processes::installing(self.place.test.then_some(self.carried.folder.as_path()))
    }

    /// Two at once would write over each other. An installer goes on when the Lightsuite that started it is killed.
    fn wait_for_others(&self, id: Id) -> bool {
        wait_for(INSTALL_TIME, || !self.installing().contains(&id))
    }

    /// For one Lightsuite at a time, because the one without a window works on the apps too. Windows lets go of the file with whoever
    /// has it, also if it is killed.
    fn turn(&self) -> Option<File> {
        let folder = self.place.local.join(EDITION);
        let _ = std::fs::create_dir_all(&folder);
        let mut turn = None;
        wait_for(INSTALL_TIME, || {
            match File::options().write(true).create(true).truncate(true).share_mode(0).open(folder.join("work.lock")) {
                Err(error) if error.raw_os_error() == Some(ERROR_SHARING_VIOLATION.0 as i32) => return false,
                file => turn = file.ok(),
            }
            true
        });
        turn
    }

    /// It is there until the installer of that app gets to its end. If it still is the next time, the PC was turned off in the middle.
    fn unfinished(&self, id: Id) -> PathBuf {
        self.place.local.join(EDITION).join(format!("{}.unfinished", id.product()))
    }

    /// Not one that Windows does not list: it was being installed for the first time, or somebody uninstalled it. While the one
    /// whose place an app took is still there, its installer has not done all that it had to.
    fn was_cut(&self, id: Id) -> bool {
        let noted = self.unfinished(id).exists() && installed::listed(&self.place, id);
        (noted || installed::is_twice(&self.place, id)) && !self.installing().contains(&id)
    }

    /// Puts it in line. What can be known now is said now.
    pub fn act(&self, id: Id, action: Action) -> Result<()> {
        if self.line().work.contains_key(&id) {
            return Err(Problem::Busy);
        }
        if self.is_open(id) {
            return Err(Problem::AppOpen);
        }
        let before = self.version(id);
        {
            let mut line = self.line();
            if line.work.contains_key(&id) {
                return Err(Problem::Busy);
            }
            line.work.insert(id, Work::Waiting);
            line.before.insert(id, before);
        }
        // The other end lives as long as the app.
        let _ = self.jobs.lock().unwrap_or_else(PoisonError::into_inner).send((id, action));
        self.look();
        Ok(())
    }

    fn run(&self, id: Id, action: Action) -> Result<()> {
        let _turn = self.turn();
        let work = match action {
            Action::Install => Work::Installing,
            Action::Update => Work::Updating,
            Action::Uninstall => Work::Uninstalling,
        };
        self.line().work.insert(id, work);
        self.look();
        match action {
            Action::Uninstall => self.uninstall(id),
            Action::Install => self.install(id, false),
            Action::Update => self.install(id, true),
        }
    }

    fn finish(&self, id: Id, done: Result<()>) {
        let finished = {
            let mut line = self.line();
            line.work.remove(&id);
            line.before.remove(&id);
            line.leaving && line.work.is_empty()
        };
        self.look();
        if let Err(problem) = done {
            (self.tell)(News::Trouble(Trouble { app: Some(id), problem }));
        }
        if finished {
            (self.tell)(News::Finished);
        }
    }

    /// Starts what would end the app without asking, only if it is not open.
    fn start_closed(&self, id: Id, program: &Path, arguments: &[&Path], failed: Problem) -> Result<Child> {
        let _launch = self.launch();
        if self.is_open(id) {
            return Err(Problem::AppOpen);
        }
        start(program, &std::env::temp_dir(), arguments).map_err(|_| failed)
    }

    fn install(&self, id: Id, update: bool) -> Result<()> {
        let entry = self.carried.get(id).ok_or(Problem::Damaged)?;
        let cut = self.was_cut(id);
        if !self.wait_for_others(id) {
            return Err(Problem::InstallUnfinished);
        }
        // Somebody uninstalled it while this waited.
        if update && !installed::listed(&self.place, id) {
            return Ok(());
        }
        let unfinished = self.unfinished(id);
        let before = installed::find(&self.place, id);
        // Somebody else may have installed it while this waited. Never back to an older one. One that was cut can have the new exe
        // and lack the rest.
        let same = |app: &Installed| cut && app.version == entry.version;
        if before.as_ref().is_some_and(|app| !newer(&entry.version, &app.version) && !same(app)) {
            let _ = std::fs::remove_file(unfinished);
            return Ok(());
        }
        let sound = self.carried.check(entry).ok_or(Problem::Damaged)?;
        let mut arguments = vec![Path::new("/S")];
        if update || before.is_some() {
            arguments.push(Path::new("/UPDATE"));
        }
        let mut installer = self.start_closed(id, &sound.path, &arguments, Problem::InstallUnfinished)?;
        let _ = std::fs::write(&unfinished, "");
        let mut whole = false;
        wait_for(INSTALL_TIME, || {
            let ended = installer.try_wait();
            whole = matches!(ended, Ok(Some(status)) if status.success());
            !matches!(ended, Ok(None))
        });
        // When the PC is turned off, this can see it end before its own turn comes.
        if whole {
            let _ = std::fs::remove_file(unfinished);
        }
        // What it answers proves nothing, nor the version that Windows lists: it skips an exe that is in use.
        let there = || installed::find(&self.place, id).is_some_and(|app| app.version == entry.version);
        wait_for(REGISTRY_TIME, there).then_some(()).ok_or(Problem::InstallUnfinished)
    }

    fn uninstall(&self, id: Id) -> Result<()> {
        if !self.wait_for_others(id) {
            return Err(Problem::UninstallUnfinished);
        }
        while let Some(app) = installed::find(&self.place, id) {
            let mut uninstaller = self.start_closed(id, &app.uninstaller, &[Path::new("/S")], Problem::UninstallUnfinished)?;
            let process = uninstaller.id();
            let gone = || {
                let ended = uninstaller.try_wait().map_or(true, |ended| ended.is_some());
                // The copy still takes out its file types after the key. An installation then would lose its own.
                ended && !installed::is_listed(&self.place, app.edition) && !app.exe.exists() && !processes::has_children(process)
            };
            wait_for(UNINSTALL_TIME, gone).then_some(()).ok_or(Problem::UninstallUnfinished)?;
        }
        let _ = std::fs::remove_file(self.unfinished(id));
        Ok(())
    }

    pub fn open(self: &Arc<Self>, id: Id, document: Option<&Path>) -> Result<()> {
        if self.line().work.contains_key(&id) {
            return Err(Problem::Busy);
        }
        if let Some(path) = document {
            if !self.recent(id).list().iter().any(|recent| recent.path == path) {
                return Err(Problem::NotListed);
            }
            // Only a clear "no". Of a drive that does not answer, the app says it better.
            if matches!(path.try_exists(), Ok(false)) {
                return Err(Problem::Gone);
            }
        }
        let mut child = {
            let _launch = self.launch();
            // Again: the document may have taken a while.
            if self.line().work.contains_key(&id) || self.installing().contains(&id) {
                return Err(Problem::Busy);
            }
            let app = installed::find(&self.place, id).ok_or(Problem::NoStart)?;
            let folder = app.exe.parent().unwrap_or(Path::new("."));
            start(&app.exe, folder, document.as_slice()).map_err(|_| Problem::NoStart)?
        };
        let suite = self.clone();
        // Without the libraries it needs, for example, it starts and ends at once.
        std::thread::spawn(move || {
            let begin = Instant::now();
            while begin.elapsed() < START_TIME {
                match child.try_wait() {
                    Ok(None) => std::thread::sleep(STEP),
                    Ok(Some(status)) if !status.success() => {
                        return (suite.tell)(News::Trouble(Trouble { app: Some(id), problem: Problem::NoStart }))
                    }
                    _ => return,
                }
            }
        });
        Ok(())
    }

    /// Brings up to date what is closed. What is open waits for its button, or for another time.
    pub fn update_closed(&self) {
        for app in self.snapshot().apps.iter().filter(|app| app.update || self.was_cut(app.id)) {
            let _ = self.act(app.id, Action::Update);
        }
    }

    /// Puts again what was cut. With a window, what is only older waits for its button.
    pub fn repair(&self) {
        for id in Id::ALL.into_iter().filter(|id| self.was_cut(*id)) {
            let _ = self.act(id, Action::Update);
        }
    }

    /// Looks for a newer Lightsuite, and leaves it here if there is. `None` if it could not know.
    pub fn look_for_newer(&self) -> Option<()> {
        let known = self.renewal.as_ref().map_or(Some(()), Renewal::look);
        self.look();
        known
    }

    /// Puts it because somebody asked for it, and then this program has to end.
    pub fn renew(self: &Arc<Self>) -> Result<()> {
        if !self.line().work.is_empty() {
            return Err(Problem::Busy);
        }
        if self.renewal.as_ref().is_some_and(|renewal| renewal.put(Then::Window, true)) {
            return Ok(());
        }
        // What was downloaded is not there any more, so it is brought again.
        let suite = self.clone();
        std::thread::spawn(move || suite.look_for_newer());
        Err(Problem::NotRenewed)
    }

    /// This program ends. If there is a newer one, it takes its place without anybody noticing.
    pub fn renew_at_the_end(&self) {
        if let Some(renewal) = &self.renewal {
            renewal.put(Then::Background, false);
        }
    }

    /// This is the window that comes after `renew`: it goes on with the apps, or says that Lightsuite is still the one that it was.
    pub fn go_on(&self) {
        if self.renewal.as_ref().is_some_and(Renewal::failed) {
            (self.tell)(News::Trouble(Trouble { app: None, problem: Problem::NotRenewed }));
        }
        self.update_closed();
    }

    /// The window closes. Says whether there is work left, and then `News::Finished` comes.
    pub fn leave(&self) -> bool {
        let mut line = self.line();
        line.leaving = !line.work.is_empty();
        line.leaving
    }

    pub fn stay(&self) {
        self.line().leaving = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::installed::tests::Own;

    fn quiet(own: &Own) -> Arc<Suite> {
        Suite::start(own.1.clone(), Carried::read(own.1.local.join("apps")), None, |_| ())
    }
    fn recent(own: &Own, id: Id, text: &str) {
        let folder = own.1.local.join(id.data());
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("recent.json"), text).unwrap();
    }
    fn item(name: &str, time: u64) -> String {
        format!(r#"{{"path":"C:\\d\\{name}","name":"{name}","folder":"C:\\d","openedAt":{time}}}"#)
    }

    #[test]
    fn the_documents_of_what_is_installed_newest_first() {
        let own = Own::new();
        let suite = quiet(&own);
        recent(&own, Id::Doclight, &format!("[{},{}]", item("a.docx", 30), item("b.md", 10)));
        recent(&own, Id::Sheetlight, &format!("[{}]", item("c.xlsx", 20)));
        recent(&own, Id::Slidelight, &format!("[{}]", item("d.pptx", 40)));
        recent(&own, Id::Prooflight, "[{\"path\":");
        assert!(suite.snapshot().recent.is_empty());
        for id in [Id::Doclight, Id::Sheetlight, Id::Prooflight] {
            own.install(id, "1.0.0");
        }
        let names = |suite: &Suite| suite.snapshot().recent.into_iter().map(|d| d.name).collect::<Vec<_>>();
        assert_eq!(names(&suite), ["a.docx", "c.xlsx", "b.md"]);
    }

    #[test]
    fn only_a_document_of_the_list_is_opened() {
        let own = Own::new();
        let suite = quiet(&own);
        own.install(Id::Doclight, "1.0.0");
        recent(&own, Id::Doclight, &format!("[{}]", item("not there.docx", 30)));
        assert_eq!(suite.open(Id::Doclight, Some(Path::new("C:\\Windows\\win.ini"))), Err(Problem::NotListed));
        assert_eq!(suite.open(Id::Sheetlight, Some(Path::new("C:\\d\\not there.docx"))), Err(Problem::NotListed));
        assert_eq!(suite.open(Id::Doclight, Some(Path::new("C:\\d\\not there.docx"))), Err(Problem::Gone));
        // Its exe is not a program.
        assert_eq!(suite.open(Id::Doclight, None), Err(Problem::NoStart));
        assert_eq!(suite.open(Id::Prooflight, None), Err(Problem::NoStart));
    }

    #[test]
    fn an_app_and_its_installer_never_start_at_once() {
        const PING: &str = "C:\\Windows\\System32\\ping.exe";
        let own = Own::new();
        let exe = own.install(Id::Doclight, "1.0.0").join("doclight.exe");
        // An app that lasts and says that it is an old one.
        std::fs::write(&exe, [std::fs::read(PING).unwrap(), crate::version::tests::stamp("1.0.0")].concat()).unwrap();
        let apps = own.1.local.join("apps");
        std::fs::create_dir(&apps).unwrap();
        std::fs::copy(PING, apps.join("setup.exe")).unwrap();
        let bytes = std::fs::read(PING).unwrap();
        let sum: String = <sha2::Sha256 as sha2::Digest>::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
        let list = format!(r#"[{{"id":"doclight","version":"1.0.1","file":"setup.exe","size":{},"sha256":"{sum}"}}]"#, bytes.len());
        std::fs::write(apps.join("apps.json"), list).unwrap();
        let (tell, news) = mpsc::channel();
        let tell = Mutex::new(tell);
        let suite = Suite::start(own.1.clone(), Carried::read(apps), None, move |now| _ = tell.lock().unwrap().send(now));

        // Work comes when the app was about to start.
        let held = suite.launch();
        let other = suite.clone();
        let open = std::thread::spawn(move || other.open(Id::Doclight, None));
        std::thread::sleep(Duration::from_millis(500));
        suite.line().work.insert(Id::Doclight, Work::Waiting);
        drop(held);
        assert_eq!(open.join().unwrap(), Err(Problem::Busy));
        suite.line().work.clear();

        // The app starts when its installer was about to.
        let held = suite.launch();
        suite.act(Id::Doclight, Action::Update).unwrap();
        std::thread::sleep(Duration::from_millis(500));
        let mut app = Command::new(&exe).args(["-n", "30", "127.0.0.1"]).stdout(Stdio::null()).spawn().unwrap();
        drop(held);
        let problem = loop {
            if let News::Trouble(trouble) = news.recv_timeout(Duration::from_secs(20)).unwrap() {
                break trouble.problem;
            }
        };
        app.kill().unwrap();
        app.wait().unwrap();
        assert_eq!(problem, Problem::AppOpen);
    }

    #[test]
    fn what_somebody_else_installs_is_left_alone() {
        let own = Own::new();
        let suite = quiet(&own);
        own.install(Id::Doclight, "1.0.0");
        recent(&own, Id::Doclight, &format!("[{}]", item("a.docx", 30)));
        suite.look();
        let row = |id: Id| suite.last.lock().unwrap().clone().unwrap().apps.into_iter().find(|app| app.id == id).unwrap();
        assert_eq!((row(Id::Doclight).work, row(Id::Prooflight).work), (None, None));
        let apps = own.1.local.join("apps");
        std::fs::create_dir(&apps).unwrap();
        let mut others = ["Doclight_1.0.1_x64-setup.exe", "prooflight beta_1.0.1_x64-setup.exe"].map(|name| {
            std::fs::copy("C:\\Windows\\System32\\ping.exe", apps.join(name)).unwrap();
            Command::new(apps.join(name)).args(["-n", "30", "127.0.0.1"]).stdout(Stdio::null()).spawn().unwrap()
        });
        // Its exe is not there while it is changed.
        std::fs::remove_file(own.1.local.join("Doclight/doclight.exe")).unwrap();
        suite.look();
        assert_eq!((row(Id::Doclight).work, row(Id::Doclight).installed.as_deref()), (Some(Work::Updating), Some("1.0.0")));
        assert_eq!((row(Id::Prooflight).work, row(Id::Sheetlight).work), (Some(Work::Installing), None));
        assert_eq!(suite.last.lock().unwrap().as_ref().unwrap().recent.len(), 1);
        assert_eq!((suite.open(Id::Doclight, None), suite.open(Id::Sheetlight, None)), (Err(Problem::Busy), Err(Problem::NoStart)));
        for other in &mut others {
            other.kill().unwrap();
            other.wait().unwrap();
        }
        suite.look();
        assert_eq!((row(Id::Doclight).work, row(Id::Doclight).installed), (None, None));
    }

    #[test]
    fn one_thing_at_a_time_on_an_app_and_the_others_in_line() {
        let own = Own::new();
        let (tell, news) = mpsc::channel();
        let tell = Mutex::new(tell);
        // Nothing is carried, so both end in trouble, one after the other.
        let suite = Suite::start(own.1.clone(), Carried::default(), None, move |now| _ = tell.lock().unwrap().send(now));
        // The worker looks before each piece of work, and waits here.
        let held = suite.last.lock().unwrap();
        suite.line().work.insert(Id::Doclight, Work::Waiting);
        assert_eq!(suite.act(Id::Doclight, Action::Install), Err(Problem::Busy));
        assert_eq!(suite.open(Id::Doclight, None), Err(Problem::Busy));
        assert!(suite.leave());
        suite.line().work.clear();
        assert!(!suite.leave());
        drop(held);
        suite.act(Id::Sheetlight, Action::Install).unwrap();
        suite.act(Id::Prooflight, Action::Install).unwrap();
        let mut seen = Vec::new();
        while seen.len() < 2 {
            if let News::Trouble(Trouble { app: Some(app), problem }) = news.recv_timeout(Duration::from_secs(20)).unwrap() {
                seen.push((app, problem));
            }
        }
        assert_eq!(seen, [(Id::Sheetlight, Problem::Damaged), (Id::Prooflight, Problem::Damaged)]);
        assert!(!suite.leave());
    }
}
