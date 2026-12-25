//! Reading in a process apart. PDFium is C++ and opens files from strangers: if one breaks it or
//! asks for all the memory, only the child dies, and the app says so and goes on.
//!
//! - The file goes in, and the pixels come out, by memory shared between both. Small answers go by pipe.
//! - A job object limits its memory, forbids it to start programs and ends it with its parent.
//! - Before it sees one byte of the file, the child gives up its own rights (see [`Lock`]).

#![cfg(windows)]

use crate::pdfium::{Bitmap, Engine, Reader};
use crate::{limits, Error, Result};
use std::ffi::c_void;
use std::io::{Read, Write};
use std::os::windows::io::AsRawHandle;
use std::path::Path;
use std::process::{ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::time::Duration;
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Security::*;
use windows_sys::Win32::System::JobObjects::*;
use windows_sys::Win32::System::Memory::*;
use windows_sys::Win32::System::Threading::*;

/// Shared pixels. A page that does not fit is drawn smaller.
const CANVAS: usize = 256 << 20;

const DRAW: u8 = 1;
const DRAW_BY_PIPE: u8 = 2;
const TEXT: u8 = 3;
const FIND: u8 = 4;
const PROBE: u8 = 5;
const CRASH: u8 = 6;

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

/// Memory both processes see. It has no name, so nobody else can open it: the child inherits it.
struct Shared {
    handle: Owned,
    view: *mut u8,
    size: usize,
}
unsafe impl Send for Shared {}

impl Shared {
    fn new(size: usize) -> Result<Shared> {
        let inherit = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: std::ptr::null_mut(),
            bInheritHandle: 1,
        };
        let handle = unsafe {
            CreateFileMappingW(INVALID_HANDLE_VALUE, &inherit, PAGE_READWRITE, (size as u64 >> 32) as u32, size as u32, std::ptr::null())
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

/// How the child ends when it does not answer.
#[derive(Debug)]
pub enum Fall {
    Crashed(Option<i32>),
    TooSlow,
}

pub struct Child {
    process: std::process::Child,
    input: ChildStdin,
    answers: Receiver<Vec<u8>>,
    canvas: Shared,
    pub pages: usize,
    pub patience: Duration,
    _file: Shared,
    _job: Owned,
}

impl Drop for Child {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

impl Child {
    /// `program` is the one that calls [`serve`] when its first argument is `child`.
    pub fn open(program: &Path, dll: &Path, file: &[u8], password: Option<&str>, lock: Lock, memory: usize) -> Result<Child> {
        let mut shared = Shared::new(file.len().max(1))?;
        shared.bytes()[..file.len()].copy_from_slice(file);
        let canvas = Shared::new(CANVAS)?;
        let job = job(memory)?;
        let mut process = Command::new(program)
            .arg("child")
            .arg(dll)
            .args([shared.handle.0 as usize, file.len(), canvas.handle.0 as usize].map(|n| n.to_string()))
            .arg(lock.name())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        // The child waits for the password before it touches the file, so it is inside the job by then.
        if unsafe { AssignProcessToJobObject(job.0, process.as_raw_handle()) } == 0 {
            let error = os("job");
            let _ = process.kill();
            return Err(error);
        }
        let (mut output, input) = (process.stdout.take().expect("piped"), process.stdin.take().expect("piped"));
        let (send, answers) = channel();
        std::thread::spawn(move || {
            while let Ok(frame) = receive(&mut output) {
                if send.send(frame).is_err() {
                    break;
                }
            }
        });
        let mut child = Child { process, input, answers, canvas, pages: 0, patience: Duration::from_secs(20), _file: shared, _job: job };
        let hello = child.ask(password.map_or(vec![0], |p| [&[1], p.as_bytes()].concat()))?;
        child.pages = number(&hello, 0);
        Ok(child)
    }

    fn ask(&mut self, request: Vec<u8>) -> Result<Vec<u8>> {
        let sent = send(&mut self.input, &request);
        let answer = if sent.is_ok() { self.answers.recv_timeout(self.patience) } else { Err(RecvTimeoutError::Disconnected) };
        match answer {
            Ok(frame) if frame.first() == Some(&0) => Ok(frame[1..].to_vec()),
            Ok(frame) if frame.get(1) == Some(&b'P') => Err(Error::Password),
            Ok(frame) => Err(Error::Engine(String::from_utf8_lossy(&frame[1..]).into_owned())),
            Err(why) => {
                let fall = if why == RecvTimeoutError::Timeout {
                    let _ = self.process.kill();
                    Fall::TooSlow
                } else {
                    Fall::Crashed(self.process.wait().ok().and_then(|s| s.code()))
                };
                Err(Error::Engine(format!("the reading process fell: {fall:?}")))
            }
        }
    }

    pub fn draw(&mut self, page: usize, scale: f32) -> Result<Bitmap> {
        let size = self.ask(request(DRAW, page, &scale.to_le_bytes()))?;
        let (width, height) = (number(&size, 0), number(&size, 1));
        // The numbers come from a process that a hostile file may control.
        let length = width.checked_mul(height).and_then(|n| n.checked_mul(4)).filter(|n| *n <= CANVAS);
        let length = length.ok_or_else(|| Error::Engine("the reading process gave a false size".into()))?;
        Ok(Bitmap { width, height, pixels: self.canvas.bytes()[..length].to_vec() })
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
        peak_of(self.process.as_raw_handle())
    }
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

fn receive(from: &mut impl Read) -> std::io::Result<Vec<u8>> {
    let mut size = [0u8; 8];
    from.read_exact(&mut size)?;
    let size = u64::from_le_bytes(size);
    if size > CANVAS as u64 * 2 {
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

    fn apply(self) -> Result<()> {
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

/// The whole life of the child. Arguments after `child`: library, file, its size, canvas, lock.
pub fn serve(arguments: &[String]) -> Result<()> {
    let [dll, file, size, canvas, lock] = arguments else { return Err(Error::Refused("only the app starts this".into())) };
    let parse = |n: &String| n.parse::<usize>().map_err(|_| Error::Refused("only the app starts this".into()));
    let (size, file, canvas) = (parse(size)?, parse(file)? as HANDLE, parse(canvas)? as HANDLE);
    let mut file = Shared::map(Owned(file), size.max(1), FILE_MAP_READ)?;
    let mut canvas = Shared::map(Owned(canvas), CANVAS, FILE_MAP_ALL_ACCESS)?;
    let engine = Engine::load(Path::new(dll))?;
    let (mut input, mut output) = (std::io::stdin().lock(), std::io::stdout().lock());
    let password = receive(&mut input)?;
    let password = (password.first() == Some(&1)).then(|| String::from_utf8_lossy(&password[1..]).into_owned());
    [Lock::None, Lock::Low, Lock::NoWin32k].into_iter().find(|l| l.name() == lock).unwrap_or(Lock::Low).apply()?;

    let bytes = file.bytes()[..size].to_vec();
    let reader = match engine.open(bytes, password.as_deref()) {
        Ok(reader) => reader,
        Err(error) => return Ok(send(&mut output, &failed(&error))?),
    };
    send(&mut output, &[&[0], &(reader.pages() as u64).to_le_bytes()[..]].concat())?;
    while let Ok(request) = receive(&mut input) {
        let answer = answer(&reader, &request, canvas.bytes()).map_or_else(|e| failed(&e), |a| [vec![0], a].concat());
        send(&mut output, &answer)?;
    }
    Ok(())
}

fn failed(error: &Error) -> Vec<u8> {
    let mark = if matches!(error, Error::Password) { "P" } else { " " };
    [&[1], mark.as_bytes(), error.to_string().as_bytes()].concat()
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
        TEXT => Ok(reader.text(page)?.into_bytes()),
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
                can(Command::new("cmd").args(["/c", "exit"]).status().is_ok()),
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
