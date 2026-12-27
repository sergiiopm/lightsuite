//! Reading and writing in processes apart. PDFium is C++ and opens files from strangers: if one breaks it or asks for all
//! the memory, only the child dies, and the app says so and goes on. Writing is Rust, but a hostile file can still ask for
//! more memory or more depth than there is.
//!
//! - The files go in, and the pixels come out, by memory shared between both. Small answers and results go by pipe.
//! - A child gets the handles of its own document, by name, and not one more. The document is for reading only.
//! - A job object limits its memory, forbids it to start programs and ends it with its parent.
//! - Before it sees one byte of the file, the child gives up its own rights (see [`Lock`]).

#![cfg(windows)]

use crate::check::{Known, Originals};
use crate::facts::{Bookmark, Facts, Finding, Info, Shot};
use crate::pdfium::{Bitmap, Engine, Reader, Seen};
use crate::scan::Paper;
use crate::word::read::{Page, Portrait};
use crate::work::Work;
use crate::{limits, Error, Outcome, Result};
use std::ffi::c_void;
use std::fs::File;
use std::io::{Read, Write};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::FromRawHandle;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::sync::Mutex;
use std::time::Duration;
use windows_sys::Win32::Foundation::{CloseHandle, DuplicateHandle, GetLastError, DUPLICATE_SAME_ACCESS, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Security::*;
use windows_sys::Win32::System::JobObjects::*;
use windows_sys::Win32::System::Memory::*;
use windows_sys::Win32::System::Pipes::CreatePipe;
use windows_sys::Win32::System::SystemServices::SECURITY_DESCRIPTOR_REVISION;
use windows_sys::Win32::System::Threading::*;

/// Shared pixels. A page that does not fit is drawn smaller.
const CANVAS: usize = 256 << 20;

const DRAW: u8 = 1;
const DRAW_BY_PIPE: u8 = 2;
const TEXT: u8 = 3;
const FIND: u8 = 4;
const PROBE: u8 = 5;
const CRASH: u8 = 6;
const SEEN: u8 = 7;
const INFO: u8 = 8;
const FACTS: u8 = 9;
const OUTLINE: u8 = 10;
const SEARCH: u8 = 11;
const SHOOT: u8 = 12;
const SHEET: u8 = 13;
const PORTRAIT: u8 = 14;
const PAPER: u8 = 15;

/// Shared pixels of the readers of the app, which draw a large page in parts.
const PART: usize = 64 << 20;
/// How long a search keeps the reader before letting others in.
const TURN: Duration = Duration::from_millis(120);

struct Owned(HANDLE);
// SAFETY: a handle of the kernel can be used from any thread.
unsafe impl Send for Owned {}

impl Drop for Owned {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

fn os(what: &str) -> Error {
    Error::Engine(format!("{what}: Windows error {}", unsafe { GetLastError() }))
}

/// Memory both processes see. It has no name, and no child inherits it unless [`Process::start`] gives it. Whoever holds
/// a handle for reading cannot turn it into one for writing: the empty list of rights lets nobody ask for more.
struct Shared {
    handle: Owned,
    view: *mut u8,
    size: usize,
}
unsafe impl Send for Shared {}

impl Shared {
    fn new(size: usize) -> Result<Shared> {
        let (mut nobody, mut rights): (ACL, SECURITY_DESCRIPTOR) = unsafe { std::mem::zeroed() };
        let rights_ptr = (&raw mut rights).cast::<c_void>();
        let made = unsafe {
            InitializeAcl(&mut nobody, size_of::<ACL>() as u32, ACL_REVISION) != 0
                && InitializeSecurityDescriptor(rights_ptr, SECURITY_DESCRIPTOR_REVISION) != 0
                && SetSecurityDescriptorDacl(rights_ptr, 1, &nobody, 0) != 0
        };
        if !made {
            return Err(os("shared memory"));
        }
        let own =
            SECURITY_ATTRIBUTES { nLength: size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: rights_ptr, bInheritHandle: 0 };
        let handle = unsafe {
            CreateFileMappingW(INVALID_HANDLE_VALUE, &own, PAGE_READWRITE, (size as u64 >> 32) as u32, size as u32, std::ptr::null())
        };
        if handle.is_null() {
            return Err(os("shared memory"));
        }
        Shared::map(Owned(handle), size, FILE_MAP_ALL_ACCESS)
    }

    fn map(handle: Owned, size: usize, access: u32) -> Result<Shared> {
        let view = unsafe { MapViewOfFile(handle.0, access, 0, 0, size) };
        if view.Value.is_null() {
            return Err(os("shared memory"));
        }
        Ok(Shared { handle, view: view.Value.cast(), size })
    }

    fn bytes(&mut self) -> &mut [u8] {
        // SAFETY: the view lives as long as self. Parent and child take turns: a request, an answer.
        unsafe { std::slice::from_raw_parts_mut(self.view, self.size) }
    }
}

impl Drop for Shared {
    fn drop(&mut self) {
        unsafe { UnmapViewOfFile(MEMORY_MAPPED_VIEW_ADDRESS { Value: self.view.cast::<c_void>() }) };
    }
}

/// One process with a job around it, and pipes to talk.
struct Process {
    handle: Owned,
    input: File,
    output: Option<File>,
    _job: Owned,
}

impl Drop for Process {
    fn drop(&mut self) {
        self.kill();
        self.wait();
    }
}

impl Process {
    /// Starts `program` with `words`, and after them the number of each handle in `share`, which are the only ones of this
    /// process that it gets. `std::process::Command` would give it every handle that can be inherited at that moment.
    fn start(program: &Path, words: &[&std::ffi::OsStr], share: &[(HANDLE, u32)], memory: usize) -> Result<Process> {
        // Between making the copies and closing them they could reach a child started from another thread.
        static ONE: Mutex<()> = Mutex::new(());
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        let job = job(memory)?;
        let pipe = || {
            let (mut read, mut write) = (std::ptr::null_mut(), std::ptr::null_mut());
            if unsafe { CreatePipe(&mut read, &mut write, std::ptr::null(), 0) } == 0 {
                return Err(os("pipe"));
            }
            Ok((Owned(read), Owned(write)))
        };
        // Copies that can be inherited, with the rights asked for or the same ones (0).
        let copy = |handle: HANDLE, rights: u32| {
            let (mut new, me) = (std::ptr::null_mut(), unsafe { GetCurrentProcess() });
            let options = if rights == 0 { DUPLICATE_SAME_ACCESS } else { 0 };
            if unsafe { DuplicateHandle(me, handle, me, &mut new, rights, 1, options) } == 0 {
                return Err(os("handle for the process"));
            }
            Ok(Owned(new))
        };
        let ((their_input, input), (output, their_output)) = (pipe()?, pipe()?);
        let given = [copy(their_input.0, 0)?, copy(their_output.0, 0)?];
        let shared = share.iter().map(|&(h, rights)| copy(h, rights)).collect::<Result<Vec<Owned>>>()?;
        let list: Vec<HANDLE> = given.iter().chain(&shared).map(|h| h.0).collect();

        let mut line: Vec<u16> = Vec::new();
        let numbers: Vec<std::ffi::OsString> = shared.iter().map(|h| (h.0 as usize).to_string().into()).collect();
        for word in std::iter::once(program.as_os_str()).chain(words.iter().copied()).chain(numbers.iter().map(|n| n.as_os_str())) {
            quote(&mut line, word);
        }
        line.push(0);
        let program: Vec<u16> = program.as_os_str().encode_wide().chain([0]).collect();
        let mut made: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
        unsafe {
            let mut size = 0;
            InitializeProcThreadAttributeList(std::ptr::null_mut(), 1, 0, &mut size);
            let mut room = vec![0usize; size.div_ceil(size_of::<usize>())];
            let attributes: LPPROC_THREAD_ATTRIBUTE_LIST = room.as_mut_ptr().cast();
            if InitializeProcThreadAttributeList(attributes, 1, 0, &mut size) == 0 {
                return Err(os("process"));
            }
            let bytes = size_of_val(&list[..]);
            let only = PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize;
            let (null, null_mut) = (std::ptr::null(), std::ptr::null_mut());
            let set = UpdateProcThreadAttribute(attributes, 0, only, list.as_ptr().cast(), bytes, null_mut, null);
            let mut start: STARTUPINFOEXW = std::mem::zeroed();
            start.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
            start.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
            start.StartupInfo.hStdInput = given[0].0;
            start.StartupInfo.hStdOutput = given[1].0;
            start.lpAttributeList = attributes;
            // It waits, without having run anything, until it is inside the job.
            let flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | DETACHED_PROCESS;
            let done = set != 0
                && CreateProcessW(
                    program.as_ptr(),
                    line.as_mut_ptr(),
                    std::ptr::null(),
                    std::ptr::null(),
                    1,
                    flags,
                    std::ptr::null(),
                    std::ptr::null(),
                    (&raw const start).cast(),
                    &mut made,
                ) != 0;
            let error = os("process");
            DeleteProcThreadAttributeList(attributes);
            if !done {
                return Err(error);
            }
        }
        let thread = Owned(made.hThread);
        let file = |pipe: Owned| {
            let handle = pipe.0;
            std::mem::forget(pipe);
            // SAFETY: the file is now the only owner of the handle.
            unsafe { File::from_raw_handle(handle) }
        };
        let process = Process { handle: Owned(made.hProcess), input: file(input), output: Some(file(output)), _job: job };
        if unsafe { AssignProcessToJobObject(process._job.0, process.handle.0) == 0 || ResumeThread(thread.0) == u32::MAX } {
            return Err(os("job"));
        }
        Ok(process)
    }

    fn kill(&self) {
        unsafe { TerminateProcess(self.handle.0, 1) };
    }

    /// Waits until it ends, and says with which code.
    fn wait(&self) -> Option<i32> {
        let mut code = 0;
        unsafe {
            (WaitForSingleObject(self.handle.0, 10_000) == 0 && GetExitCodeProcess(self.handle.0, &mut code) != 0).then_some(code as i32)
        }
    }
}

/// One word of a command line, as the programs of Windows take it apart.
fn quote(line: &mut Vec<u16>, word: &std::ffi::OsStr) {
    if !line.is_empty() {
        line.push(b' '.into());
    }
    line.push(b'"'.into());
    let mut slashes = 0;
    for unit in word.encode_wide() {
        if unit == u16::from(b'"') {
            line.extend(std::iter::repeat_n(u16::from(b'\\'), slashes + 1));
        }
        slashes = if unit == u16::from(b'\\') { slashes + 1 } else { 0 };
        line.push(unit);
    }
    line.extend(std::iter::repeat_n(u16::from(b'\\'), slashes));
    line.push(b'"'.into());
}

/// How the child ends when it does not answer.
#[derive(Debug)]
pub enum Fall {
    Crashed(Option<i32>),
    TooSlow,
}

pub struct Child {
    process: Process,
    answers: Receiver<Vec<u8>>,
    canvas: Shared,
    pub pages: usize,
    pub patience: Duration,
    _file: Shared,
}

impl Child {
    /// `program` is the one that calls [`serve`] when its first argument is `child`.
    pub fn open(program: &Path, dll: &Path, file: &[u8], password: Option<&str>, lock: Lock, memory: usize) -> Result<Child> {
        Child::with(program, dll, file, password, lock, memory, CANVAS)
    }

    /// One that never draws, and so takes no memory for it.
    pub fn reader(program: &Path, dll: &Path, file: &[u8], password: Option<&str>, lock: Lock, memory: usize) -> Result<Child> {
        Child::with(program, dll, file, password, lock, memory, 4096)
    }

    /// One for the window: it draws pages in parts and tells what there is on them.
    pub fn viewer(program: &Path, dll: &Path, file: &[u8], password: Option<&str>) -> Result<Child> {
        Child::with(program, dll, file, password, Lock::Low, limits::MEMORY, PART)
    }

    fn with(program: &Path, dll: &Path, file: &[u8], password: Option<&str>, lock: Lock, memory: usize, room: usize) -> Result<Child> {
        let mut shared = Shared::new(file.len().max(1))?;
        shared.bytes()[..file.len()].copy_from_slice(file);
        let canvas = Shared::new(room)?;
        let size = format!("{},{room}", file.len());
        let words = ["child".as_ref(), "read".as_ref(), dll.as_os_str(), lock.name().as_ref(), size.as_ref()];
        let mut process = Process::start(program, &words, &[(shared.handle.0, FILE_MAP_READ), (canvas.handle.0, 0)], memory)?;
        let mut output = process.output.take().expect("just started");
        let (send, answers) = channel();
        std::thread::spawn(move || {
            while let Ok(frame) = receive(&mut output, CANVAS * 2) {
                if send.send(frame).is_err() {
                    break;
                }
            }
        });
        let mut child = Child { process, answers, canvas, pages: 0, patience: Duration::from_secs(20), _file: shared };
        let hello = child.ask(password.map_or(vec![0], |p| [&[1], p.as_bytes()].concat()))?;
        child.pages = number(&hello, 0);
        Ok(child)
    }

    fn ask(&mut self, request: Vec<u8>) -> Result<Vec<u8>> {
        let sent = send(&mut self.process.input, &request);
        let answer = if sent.is_ok() { self.answers.recv_timeout(self.patience) } else { Err(RecvTimeoutError::Disconnected) };
        match answer {
            Ok(frame) if frame.first() == Some(&0) => Ok(frame[1..].to_vec()),
            Ok(frame) => Err(told(&frame)),
            Err(why) => {
                let fall = if why == RecvTimeoutError::Timeout {
                    self.process.kill();
                    Fall::TooSlow
                } else {
                    Fall::Crashed(self.process.wait())
                };
                Err(Error::Engine(format!("the reading process fell: {fall:?}")))
            }
        }
    }

    fn told<T: serde::de::DeserializeOwned>(&mut self, kind: u8, page: usize, rest: &[u8]) -> Result<T> {
        let answer = self.ask(request(kind, page, rest))?;
        serde_json::from_slice(&answer).map_err(|e| Error::Engine(format!("the reading process gave half an answer: {e}")))
    }

    pub fn info(&mut self) -> Result<Info> {
        self.told(INFO, 0, &[])
    }

    pub fn facts(&mut self, page: usize) -> Result<Facts> {
        self.told(FACTS, page, &[])
    }

    pub fn paper(&mut self, page: usize) -> Result<Paper> {
        self.told(PAPER, page, &[])
    }

    pub fn outline(&mut self) -> Result<Vec<Bookmark>> {
        self.told(OUTLINE, 0, &[])
    }

    /// Some of the places where `words` are, from a page on, and where to go on.
    pub fn search(&mut self, words: &str, from: usize) -> Result<Finding> {
        self.told(SEARCH, from, words.as_bytes())
    }

    /// A page or a part of it, as blue, green, red and one unused.
    pub fn shoot(&mut self, shot: &Shot) -> Result<Bitmap> {
        let size = self.ask(request(SHOOT, 0, &serde_json::to_vec(shot).unwrap_or_default()))?;
        self.canvas_of(&size)
    }

    /// Everything on a page, to pass it to Word.
    pub fn sheet(&mut self, page: usize) -> Result<Page> {
        self.told(SHEET, page, &[])
    }

    /// Some objects of a page drawn alone, as blue, green, red and how opaque. Or the JPEG that was in the file.
    pub fn portrait(&mut self, what: &Portrait) -> Result<std::result::Result<Bitmap, Vec<u8>>> {
        let mut answer = self.ask(request(PORTRAIT, 0, &serde_json::to_vec(what).unwrap_or_default()))?;
        if answer.first() == Some(&1) {
            return Ok(Err(answer.split_off(1)));
        }
        self.canvas_of(answer.get(1..).unwrap_or_default()).map(Ok)
    }

    fn canvas_of(&mut self, size: &[u8]) -> Result<Bitmap> {
        let (width, height) = (number(size, 0), number(size, 1));
        // The numbers come from a process that a hostile file may control.
        let length = width.checked_mul(height).and_then(|n| n.checked_mul(4)).filter(|n| *n <= self.canvas.size);
        let length = length.ok_or_else(|| Error::Engine("the reading process gave a false size".into()))?;
        Ok(Bitmap { width, height, pixels: self.canvas.bytes()[..length].to_vec() })
    }

    pub fn draw(&mut self, page: usize, scale: f32) -> Result<Bitmap> {
        let size = self.ask(request(DRAW, page, &scale.to_le_bytes()))?;
        self.canvas_of(&size)
    }

    /// The same with the pixels by the pipe, only to compare its cost.
    pub fn draw_by_pipe(&mut self, page: usize, scale: f32) -> Result<Bitmap> {
        let mut answer = self.ask(request(DRAW_BY_PIPE, page, &scale.to_le_bytes()))?;
        let (width, height) = (number(&answer, 0), number(&answer, 1));
        Ok(Bitmap { width, height, pixels: answer.split_off(16) })
    }

    pub fn text(&mut self, page: usize) -> Result<String> {
        self.ask(request(TEXT, page, &[])).map(|t| String::from_utf8_lossy(&t).into_owned())
    }

    /// What there is on a page: its text, its notes and where its links lead.
    pub fn seen(&mut self, page: usize) -> Result<Seen> {
        let answer = self.ask(request(SEEN, page, &[]))?;
        let mut numbers = answer.as_chunks::<8>().0.iter().map(|n| u64::from_le_bytes(*n));
        let mut next = || numbers.next().ok_or_else(|| Error::Engine("the reading process gave half an answer".into()));
        let mut seen = Seen { text: next()?, letters: next()?, loose: next()?, ..Seen::default() };
        for _ in 0..next()? {
            seen.notes.insert(next()? as i64, next()?);
        }
        seen.leads = numbers.map(|n| n as i64).collect();
        Ok(seen)
    }

    /// How many times `needle` is in the whole file.
    pub fn count(&mut self, needle: &str) -> Result<usize> {
        self.ask(request(FIND, 0, needle.as_bytes())).map(|a| number(&a, 0))
    }

    /// What the child can still do: write a file at `path`, start a program, open the network.
    pub fn probe(&mut self, path: &Path) -> Result<String> {
        self.ask(request(PROBE, 0, path.to_string_lossy().as_bytes())).map(|t| String::from_utf8_lossy(&t).into_owned())
    }

    /// Writes on a null address, as a fault of PDFium would.
    pub fn crash(&mut self) -> Result<()> {
        self.ask(request(CRASH, 0, &[])).map(drop)
    }

    /// Most memory the child has used, in bytes.
    pub fn peak(&self) -> usize {
        peak_of(self.process.handle.0)
    }
}

/// Does [`Work`] in a process apart and gives each result as soon as it is ready and PDFium has compared it with the
/// originals (see [`crate::check`]). This is the only way by which the app gets a changed file: one that is not as it had to
/// be never comes out. The originals are read while the result is being made, so what it costs is reading the result.
pub fn write(program: &Path, mut work: Work, mut ready: impl FnMut(Outcome) -> Result<()>) -> Result<()> {
    let files = std::mem::take(&mut work.files);
    let (words, password, pdfium) = (work.words.clone(), work.password.clone(), work.pdfium);
    let stop = AtomicBool::new(false);
    std::thread::scope(|s| {
        let read = s.spawn(|| Originals::read(program, pdfium, &words, &files, password.as_deref(), &stop));
        let (mut read, mut known, mut index) = (Some(read), None, 0);
        let done = write_unchecked(program, work, &files, |mut outcome| {
            if let Some(read) = read.take() {
                known = Some(read.join().map_err(|_| Error::Engine("the check of the originals broke".into()))??);
            }
            match known.as_ref().expect("just read") {
                Known::Yes(originals) => originals.check(index, &outcome)?,
                Known::No(why) => outcome.lost.push(format!("the check of the result: PDFium cannot read the original ({why})")),
            }
            index += 1;
            ready(outcome)
        });
        stop.store(true, Ordering::Relaxed);
        done
    })
}

/// The same without comparing anything, for the tests and to measure. The process may take [`limits::writing`], gets no
/// handle of other documents, and cannot write files or start programs.
pub fn write_unchecked(program: &Path, work: Work, files: &[Vec<u8>], mut ready: impl FnMut(Outcome) -> Result<()>) -> Result<()> {
    let total: usize = files.iter().map(Vec::len).sum();
    let memory = limits::writing(total);
    let mut shared = Vec::new();
    let mut sizes = Vec::new();
    for file in files {
        let mut memory = Shared::new(file.len().max(1))?;
        memory.bytes()[..file.len()].copy_from_slice(file);
        sizes.push(file.len().to_string());
        shared.push(memory);
    }
    let sizes = sizes.join(",");
    let words = ["child".as_ref(), "write".as_ref(), work.pdfium.as_os_str(), Lock::Low.name().as_ref(), sizes.as_ref()];
    let share: Vec<_> = shared.iter().map(|s| (s.handle.0, FILE_MAP_READ)).collect();
    let mut process = Process::start(program, &words, &share, memory)?;
    send(&mut process.input, &work.password.map_or(vec![0], |p| [&[1], p.as_bytes()].concat()))?;
    send(&mut process.input, &list(work.words.iter().map(String::as_bytes)))?;
    let mut output = process.output.take().expect("just started");
    loop {
        match receive(&mut output, memory) {
            Ok(frame) if frame[..] == [0] => return Ok(()),
            Ok(frame) if frame.first() == Some(&2) => {
                let mut parts = unlist(&frame[1..]);
                let bytes = parts.pop().unwrap_or_default().to_vec();
                let lost = parts.into_iter().map(|l| String::from_utf8_lossy(l).into_owned()).collect();
                ready(Outcome { bytes, lost })?;
            }
            Ok(frame) => return Err(told(&frame)),
            Err(_) => {
                let code = process.wait().map_or(String::new(), |c| format!(", code {c:x}"));
                return Err(Error::Refused(format!(
                    "the file broke the process that writes, or asked for more than the {} MB it may take{code}",
                    memory >> 20
                )));
            }
        }
    }
}

/// Several pieces in one frame, each after its size.
fn list<'a>(parts: impl IntoIterator<Item = &'a [u8]>) -> Vec<u8> {
    parts.into_iter().flat_map(|p| [&(p.len() as u64).to_le_bytes()[..], p].concat()).collect()
}

fn unlist(mut bytes: &[u8]) -> Vec<&[u8]> {
    let mut out = Vec::new();
    while bytes.len() >= 8 {
        let size = number(bytes, 0).min(bytes.len() - 8);
        out.push(&bytes[8..8 + size]);
        bytes = &bytes[8 + size..];
    }
    out
}

pub fn own_peak() -> usize {
    peak_of(unsafe { GetCurrentProcess() })
}

fn peak_of(process: HANDLE) -> usize {
    use windows_sys::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    let mut memory: PROCESS_MEMORY_COUNTERS = unsafe { std::mem::zeroed() };
    unsafe { K32GetProcessMemoryInfo(process, &mut memory, size_of::<PROCESS_MEMORY_COUNTERS>() as u32) };
    memory.PeakWorkingSetSize
}

fn job(memory: usize) -> Result<Owned> {
    let job = Owned(unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) });
    if job.0.is_null() {
        return Err(os("job"));
    }
    let mut limit: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
    limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_PROCESS_MEMORY
        | JOB_OBJECT_LIMIT_ACTIVE_PROCESS
        | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
    limit.BasicLimitInformation.ActiveProcessLimit = 1;
    limit.ProcessMemoryLimit = memory;
    let size = size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32;
    if unsafe { SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, (&raw const limit).cast(), size) } == 0 {
        return Err(os("job"));
    }
    Ok(job)
}

fn request(kind: u8, page: usize, rest: &[u8]) -> Vec<u8> {
    [&[kind], &(page as u64).to_le_bytes()[..], rest].concat()
}

fn number(bytes: &[u8], index: usize) -> usize {
    bytes.get(index * 8..index * 8 + 8).map_or(0, |b| u64::from_le_bytes(b.try_into().expect("eight bytes")) as usize)
}

fn send(to: &mut impl Write, frame: &[u8]) -> std::io::Result<()> {
    to.write_all(&(frame.len() as u64).to_le_bytes())?;
    to.write_all(frame)?;
    to.flush()
}

fn receive(from: &mut impl Read, most: usize) -> std::io::Result<Vec<u8>> {
    let mut size = [0u8; 8];
    from.read_exact(&mut size)?;
    let size = u64::from_le_bytes(size);
    if size > most as u64 {
        return Err(std::io::ErrorKind::InvalidData.into());
    }
    let mut frame = vec![0; size as usize];
    from.read_exact(&mut frame)?;
    Ok(frame)
}

// ---------------------------------------------------------------- the child

/// Rights the child gives up before reading.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Lock {
    None,
    /// Low integrity, no code made while running, no libraries from the network.
    Low,
    /// The same without the graphics part of the Windows kernel, where many escapes were found.
    NoWin32k,
}

impl Lock {
    fn name(self) -> &'static str {
        match self {
            Lock::None => "none",
            Lock::Low => "low",
            Lock::NoWin32k => "no-win32k",
        }
    }

    /// Gives them up, for good.
    pub fn apply(self) -> Result<()> {
        if self == Lock::None {
            return Ok(());
        }
        unsafe {
            let mut token = std::ptr::null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_DEFAULT | TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &mut token) == 0 {
                return Err(os("token"));
            }
            let token = Owned(token);
            let mut sid = [0u8; 68];
            let mut size = sid.len() as u32;
            if CreateWellKnownSid(WinLowLabelSid, std::ptr::null_mut(), sid.as_mut_ptr().cast(), &mut size) == 0 {
                return Err(os("low integrity"));
            }
            const INTEGRITY: u32 = 0x20;
            let label = TOKEN_MANDATORY_LABEL { Label: SID_AND_ATTRIBUTES { Sid: sid.as_mut_ptr().cast(), Attributes: INTEGRITY } };
            if SetTokenInformation(
                token.0,
                TokenIntegrityLevel,
                (&raw const label).cast(),
                size_of::<TOKEN_MANDATORY_LABEL>() as u32 + size,
            ) == 0
            {
                return Err(os("low integrity"));
            }
            AdjustTokenPrivileges(token.0, 1, std::ptr::null(), 0, std::ptr::null_mut(), std::ptr::null_mut());
            // Each of these policies is a set of bits; bit 0 is the ban in all three.
            let mut policies =
                vec![(ProcessDynamicCodePolicy, 1u32), (ProcessImageLoadPolicy, 0b11), (ProcessExtensionPointDisablePolicy, 1)];
            if self == Lock::NoWin32k {
                policies.push((ProcessSystemCallDisablePolicy, 1));
            }
            for (policy, bits) in policies {
                if SetProcessMitigationPolicy(policy, (&raw const bits).cast(), 4) == 0 {
                    return Err(os("policy"));
                }
            }
        }
        Ok(())
    }
}

/// The whole life of a child. Arguments after `child`: what it is for, library, lock, sizes of the files and the handles.
pub fn serve(arguments: &[String]) -> Result<()> {
    let only = || Error::Refused("only the app starts this".into());
    let [kind, dll, lock, sizes, handles @ ..] = arguments else { return Err(only()) };
    let parse = |n: &str| n.parse::<usize>().map_err(|_| only());
    let sizes = sizes.split(',').map(parse).collect::<Result<Vec<usize>>>()?;
    let handles = handles.iter().map(|h| parse(h)).collect::<Result<Vec<usize>>>()?;
    let lock = [Lock::None, Lock::Low, Lock::NoWin32k].into_iter().find(|l| l.name() == lock).unwrap_or(Lock::Low);
    let file = |index: usize| -> Result<Vec<u8>> {
        let (Some(&size), Some(&handle)) = (sizes.get(index), handles.get(index)) else { return Err(only()) };
        Ok(Shared::map(Owned(handle as HANDLE), size.max(1), FILE_MAP_READ)?.bytes()[..size].to_vec())
    };
    let (mut input, mut output) = (std::io::stdin().lock(), std::io::stdout().lock());
    let password = receive(&mut input, CANVAS)?;
    let password = (password.first() == Some(&1)).then(|| String::from_utf8_lossy(&password[1..]).into_owned());

    if kind == "write" {
        let words = receive(&mut input, CANVAS)?;
        let words = unlist(&words).into_iter().map(|w| String::from_utf8_lossy(w).into_owned()).collect();
        lock.apply()?;
        let files = (0..sizes.len()).map(file).collect::<Result<_>>()?;
        let work = Work { words, files, password, pdfium: Path::new(dll) };
        let done = work.run(|outcome| {
            let parts = outcome.lost.iter().map(String::as_bytes).chain([&outcome.bytes[..]]);
            Ok(send(&mut output, &[&[2], &list(parts)[..]].concat())?)
        });
        return Ok(send(&mut output, &done.map_or_else(|e| failed(&e), |()| vec![0]))?);
    }
    let room = *sizes.get(1).ok_or_else(only)?;
    let mut canvas = Shared::map(Owned(*handles.get(1).ok_or_else(only)? as HANDLE), room, FILE_MAP_ALL_ACCESS)?;
    let engine = Engine::load(Path::new(dll))?;
    lock.apply()?;
    let reader = match engine.open(file(0)?, password.as_deref()) {
        Ok(reader) => reader,
        Err(error) => return Ok(send(&mut output, &failed(&error))?),
    };
    send(&mut output, &[&[0], &(reader.pages() as u64).to_le_bytes()[..]].concat())?;
    while let Ok(request) = receive(&mut input, CANVAS) {
        let answer = answer(&reader, &request, canvas.bytes()).map_or_else(|e| failed(&e), |a| [vec![0], a].concat());
        send(&mut output, &answer)?;
    }
    Ok(())
}

/// An error as bytes, and back.
fn failed(error: &Error) -> Vec<u8> {
    let (mark, text) = match error {
        Error::Password => (b'P', String::new()),
        Error::Refused(why) => (b'R', why.clone()),
        Error::Limits(what) => (b'L', what.clone()),
        Error::Damaged(why) => (b'D', why.clone()),
        Error::Engine(why) => (b'E', why.clone()),
        Error::Io(why) => (b'E', why.to_string()),
    };
    [&[1, mark], text.as_bytes()].concat()
}

fn told(frame: &[u8]) -> Error {
    let text = String::from_utf8_lossy(frame.get(2..).unwrap_or_default()).into_owned();
    match frame.get(1) {
        Some(b'P') => Error::Password,
        Some(b'R') => Error::Refused(text),
        Some(b'L') => Error::Limits(text),
        Some(b'D') => Error::Damaged(text),
        _ => Error::Engine(text),
    }
}

fn json(value: &impl serde::Serialize) -> Result<Vec<u8>> {
    serde_json::to_vec(value).map_err(|e| Error::Engine(e.to_string()))
}

fn answer(reader: &Reader, request: &[u8], canvas: &mut [u8]) -> Result<Vec<u8>> {
    let (page, rest) = (number(&request[1..], 0), request.get(9..).unwrap_or_default());
    let sizes = |w: usize, h: usize| [w as u64, h as u64].map(u64::to_le_bytes).concat();
    match request[0] {
        kind @ (DRAW | DRAW_BY_PIPE) => {
            let scale = rest.try_into().map(f32::from_le_bytes).unwrap_or(1.0);
            let (mut w, mut h) = reader.pixels(page, scale)?;
            let over = (w * h * 4) as f64 / canvas.len() as f64;
            if over > 1.0 {
                (w, h) = ((w as f64 / over.sqrt()) as usize, (h as f64 / over.sqrt()) as usize);
            }
            reader.draw_into(page, w, h, canvas)?;
            let pixels = if kind == DRAW { &[][..] } else { &canvas[..w * h * 4] };
            Ok([&sizes(w, h), pixels].concat())
        }
        SEEN => {
            let seen = reader.seen(page)?;
            let notes = seen.notes.iter().flat_map(|(&kind, &count)| [kind as u64, count]);
            let numbers = [seen.text, seen.letters, seen.loose, seen.notes.len() as u64]
                .into_iter()
                .chain(notes)
                .chain(seen.leads.iter().map(|&l| l as u64));
            Ok(numbers.flat_map(u64::to_le_bytes).collect())
        }
        TEXT => Ok(reader.text(page)?.into_bytes()),
        INFO => json(&reader.info()?),
        FACTS => json(&reader.facts(page)?),
        OUTLINE => json(&reader.outline()),
        PAPER => json(&reader.paper(page)?),
        SEARCH => json(&reader.search(&String::from_utf8_lossy(rest), page, TURN)),
        SHOOT => {
            let shot: Shot = serde_json::from_slice(rest).map_err(|e| Error::Engine(e.to_string()))?;
            let (w, h) = reader.shoot(&shot, canvas)?;
            Ok(sizes(w, h))
        }
        SHEET => json(&reader.sheet(page)?),
        PORTRAIT => {
            let what: Portrait = serde_json::from_slice(rest).map_err(|e| Error::Engine(e.to_string()))?;
            Ok(match reader.portrait(&what, canvas)? {
                Ok((w, h)) => [vec![0], sizes(w, h)].concat(),
                Err(jpeg) => [vec![1], jpeg].concat(),
            })
        }
        FIND => {
            let needle = String::from_utf8_lossy(rest).into_owned();
            let mut count = 0;
            for page in 0..reader.pages() {
                count += reader.find(page, &needle).map_or(0, |h| h.len());
            }
            Ok(sizes(count, 0))
        }
        PROBE => {
            let path = String::from_utf8_lossy(rest).into_owned();
            let can = |ok: bool| if ok { "yes" } else { "no" };
            Ok(format!(
                "write {}, read files {}, start programs {}, network {}",
                can(std::fs::write(&path, b"x").is_ok()),
                can(std::fs::read_dir(Path::new(&path).parent().unwrap_or(Path::new("."))).is_ok()),
                can(std::process::Command::new("cmd").args(["/c", "exit"]).status().is_ok()),
                // A socket is enough to know: nothing is sent.
                can(std::net::UdpSocket::bind("127.0.0.1:0").is_ok()),
            )
            .into_bytes())
        }
        CRASH => unsafe {
            std::ptr::null_mut::<u8>().write_volatile(1);
            Ok(Vec::new())
        },
        _ => Err(Error::Engine("unknown request".into())),
    }
}

/// The memory limit of a child in normal use.
pub const MEMORY: usize = limits::MEMORY;
