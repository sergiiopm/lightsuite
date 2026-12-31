//! A window that the mouse holds by its only tab joins another one when it is let go over the bar of that one.
//!
//! Windows carries it, so its page does not know where it is. When the pointer gets to the bar of another window, that
//! ends: otherwise Windows would maximize it or give it half of the screen at the edges, where the bar of a maximized
//! window is. From there the pointer is followed here, the tab is seen in that bar, in the place where it would go, and
//! the window that was in the hand is not seen. Out of the bar, Windows carries it again. Nothing of the document moves
//! until the button is up, so leaving, Esc or the end of the other window have nothing to bring back.
//!
//! All of this is on the main thread, which owns the windows.

use std::cell::RefCell;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewWindow};
use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DwmSetWindowAttribute, DWMWA_CLOAK, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::Graphics::Gdi::ClientToScreen;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, IsWindowEnabled, ReleaseCapture, SetCapture, VK_ESCAPE};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::*;

use crate::moving::is_held;
use crate::snap::Area;
use crate::window::{self, pointer, scale};

/// The number of the timer, among those of the window.
const OWN: usize = 0x4a4f;
/// Between two looks at the mouse, in milliseconds, for what comes with no move: the button, Esc, and the other window.
const BEAT: u32 = 10;
/// Between two places told to a page, which are as many as the mouse has otherwise.
const PACE: Duration = Duration::from_millis(6);
/// How far out of a bar goes a tab that is in it, in CSS pixels. The same as to pull one out, in `TitleBar.tsx`.
const AWAY: f64 = 24.0;

/// Where the mouse has a window, by its only tab.
#[derive(Debug, Clone, Deserialize)]
pub struct Held {
    /// Of its page, in CSS pixels.
    pub x: f64,
    pub y: f64,
    /// Of the document, which can still be on its way.
    pub name: String,
}

/// What the page of the other window draws.
#[derive(Clone, Serialize)]
struct Guest {
    name: String,
    /// The pointer, in the page.
    x: f64,
    /// Where the pointer has the tab, as in its own page.
    held: f64,
    /// Another number each time that it comes in.
    turn: u32,
    /// The button is up, and its document comes.
    dropped: bool,
}

/// Where a window takes tabs.
struct Bar {
    label: String,
    hwnd: HWND,
    area: Area,
}

/// Where a window was when the hand took it, to go back with Esc.
#[derive(Clone, Copy)]
pub struct Start {
    place: RECT,
    maximized: bool,
}

impl Start {
    pub fn of(window: &WebviewWindow) -> Option<Self> {
        let (hwnd, mut place) = (window.hwnd().ok()?, RECT::default());
        unsafe { GetWindowRect(hwnd, &mut place) }.ok()?;
        Some(Start { place, maximized: unsafe { IsZoomed(hwnd) }.as_bool() })
    }
}

#[derive(Clone)]
struct Carry {
    label: String,
    hwnd: HWND,
    held: Held,
    /// Windows was asked to carry it, and has not begun.
    asked: bool,
    start: Option<Start>,
    /// The window over whose bar it is.
    over: Option<String>,
    turn: u32,
    /// The last place that the page knows.
    told: Option<(i32, Instant)>,
}

/// Let go over a bar, until its document is there.
struct Join {
    from: String,
    hwnd: HWND,
    to: String,
    /// The page of the window knows it.
    taken: bool,
}

#[derive(Default)]
struct State {
    bars: Vec<Bar>,
    carry: Option<Carry>,
    joins: Vec<Join>,
    turns: u32,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::default();
}
/// Since the first window is carried. Apart, because with it inside the state the tests would link all of Tauri, which
/// does not start without a manifest.
static APP: OnceLock<AppHandle> = OnceLock::new();

/// Never with a call to Windows inside, which can come back here.
fn with<T>(act: impl FnOnce(&mut State) -> T) -> T {
    STATE.with_borrow_mut(act)
}

fn carried(hwnd: HWND) -> Option<Carry> {
    with(|s| s.carry.clone()).filter(|c| c.hwnd == hwnd)
}

fn change(act: impl FnOnce(&mut Carry)) {
    with(|s| s.carry.as_mut().map(act));
}

/// What the page of a window has in its bar.
fn tell(label: &str, guest: Option<Guest>) {
    if let Some(app) = APP.get() {
        window::tell(app, label, "guest", guest);
    }
}

/// Where the tabs of a window are, and the free room after them. None while it takes no tabs.
pub fn set_bar(label: &str, hwnd: HWND, area: Option<Area>) {
    with(|s| {
        s.bars.retain(|b| b.label != label);
        s.bars.extend(area.map(|area| Bar { label: label.into(), hwnd, area }));
    });
}

/// The mouse, whose button is down, carries the window from now on.
pub fn carry(window: &WebviewWindow, held: Held, start: Option<Start>) -> tauri::Result<()> {
    let hwnd = window.hwnd()?;
    let _ = unsafe { SetWindowSubclass(hwnd, Some(procedure), OWN, 0) };
    take_in_hand(window, hwnd, held, start);
    window.start_dragging()
}

fn take_in_hand(window: &WebviewWindow, hwnd: HWND, held: Held, start: Option<Start>) {
    APP.get_or_init(|| window.app_handle().clone());
    // One of before does not count.
    is_escape();
    let label = window.label().into();
    with(|s| s.carry = Some(Carry { label, hwnd, held, asked: start.is_some(), start, over: None, turn: 0, told: None }));
}

/// The button was up before there was a window to carry. If that was over a bar, it goes there.
pub fn let_go(window: &WebviewWindow, held: Held, at: POINT) {
    let Ok(hwnd) = window.hwnd() else { return };
    let Some(over) = find(at, hwnd) else { return };
    take_in_hand(window, hwnd, held, None);
    enter(over, at);
    drop_it(hwnd);
}

unsafe extern "system" fn procedure(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM, _: usize, _: usize) -> LRESULT {
    let next = || unsafe { DefSubclassProc(hwnd, message, wparam, lparam) };
    match message {
        WM_NCLBUTTONDOWN if wparam.0 == HTCAPTION as usize && begins(hwnd) => {
            // All the time that Windows carries it is inside.
            let result = next();
            ended(hwnd);
            result
        }
        WM_MOVING => {
            let result = next();
            if reaches_a_bar(hwnd) {
                unsafe { SendMessageW(hwnd, WM_CANCELMODE, None, None) };
            }
            result
        }
        WM_TIMER if wparam.0 == OWN => {
            follow(hwnd);
            LRESULT(0)
        }
        WM_MOUSEMOVE | WM_LBUTTONUP if carried(hwnd).is_some_and(|c| c.over.is_some()) => {
            follow(hwnd);
            LRESULT(0)
        }
        WM_NCDESTROY => {
            let _ = unsafe { RemoveWindowSubclass(hwnd, Some(procedure), OWN) };
            next()
        }
        _ => next(),
    }
}

fn begins(hwnd: HWND) -> bool {
    with(|s| s.carry.as_mut().filter(|c| c.hwnd == hwnd && c.asked).map(|c| c.asked = false).is_some())
}

fn reaches_a_bar(hwnd: HWND) -> bool {
    if !carried(hwnd).is_some_and(|c| c.over.is_none() && !c.asked) {
        return false;
    }
    let at = pointer();
    let Some(over) = find(at, hwnd) else { return false };
    enter(over, at);
    true
}

/// Windows does not carry it any more.
fn ended(hwnd: HWND) {
    let Some(carry) = carried(hwnd) else { return };
    if carry.over.is_some() {
        unsafe {
            SetCapture(hwnd);
            SetTimer(Some(hwnd), OWN, BEAT, None);
        }
        return follow(hwnd);
    }
    if is_held() {
        // Windows left it where it took it from the last time, which can be next to a bar.
        if is_escape() {
            go_back(&carry);
        }
    } else {
        // A quick hand can be there with no move before.
        let at = pointer();
        if let Some(over) = find(at, hwnd) {
            enter(over, at);
            return drop_it(hwnd);
        }
    }
    with(|s| s.carry = None);
}

/// While it is over a bar.
fn follow(hwnd: HWND) {
    let Some(carry) = carried(hwnd) else { return };
    let Some(over) = &carry.over else { return };
    let (at, held) = (pointer(), is_held());
    if held && is_escape() {
        tell(over, None);
        rest(hwnd);
        with(|s| s.carry = None);
        go_back(&carry);
        return hide(hwnd, false);
    }
    if stays(over, at) {
        return if held { tell_place(&carry, at) } else { drop_it(hwnd) };
    }
    tell(over, None);
    if let Some(next) = find(at, hwnd) {
        enter(next, at);
        if !held {
            drop_it(hwnd);
        }
        return;
    }
    rest(hwnd);
    let window = APP.get().and_then(|app| app.get_webview_window(&carry.label));
    if let Some(window) = &window {
        window::bring_under(window, (carry.held.x, carry.held.y));
    }
    hide(hwnd, false);
    match window.filter(|_| held) {
        Some(window) => {
            change(|c| (c.over, c.asked) = (None, true));
            let _ = window.start_dragging();
        }
        None => with(|s| s.carry = None),
    }
}

fn enter(over: String, at: POINT) {
    let carry = with(|s| {
        s.turns += 1;
        let turn = s.turns;
        s.carry.as_mut().map(|c| {
            (c.over, c.turn, c.told) = (Some(over), turn, None);
            c.clone()
        })
    });
    if let Some(carry) = carry {
        tell_place(&carry, at);
    }
}

fn tell_place(carry: &Carry, at: POINT) {
    if carry.told.is_some_and(|(x, when)| x == at.x || when.elapsed() < PACE) {
        return;
    }
    change(|c| c.told = Some((at.x, Instant::now())));
    tell_guest(carry, at, false);
}

fn tell_guest(carry: &Carry, at: POINT, dropped: bool) {
    let Some(over) = &carry.over else { return };
    let Some(hwnd) = with(|s| s.bars.iter().find(|b| &b.label == over).map(|b| b.hwnd)) else { return };
    let x = in_page(at.x, corner(hwnd).x, scale(hwnd));
    let guest = Guest { name: carry.held.name.clone(), x, held: carry.held.x, turn: carry.turn, dropped };
    tell(over, Some(guest));
}

/// The button is up over a bar. The page of the window sends its document, which can still be coming to it.
fn drop_it(hwnd: HWND) {
    rest(hwnd);
    let Some(carry) = with(|s| s.carry.take()) else { return };
    let Some(to) = carry.over.clone() else { return };
    tell_guest(&carry, pointer(), true);
    with(|s| s.joins.push(Join { from: carry.label.clone(), hwnd, to, taken: false }));
    if let Some(app) = APP.get() {
        window::tell(app, &carry.label, "join", ());
    }
}

/// Nothing follows the mouse any more.
fn rest(hwnd: HWND) {
    unsafe {
        let _ = KillTimer(Some(hwnd), OWN);
        let _ = ReleaseCapture();
    }
}

fn go_back(carry: &Carry) {
    let Some(Start { place: RECT { left, top, right, bottom }, maximized }) = carry.start else { return };
    unsafe {
        let _ = match maximized {
            true => ShowWindow(carry.hwnd, SW_MAXIMIZE).ok(),
            false => SetWindowPos(carry.hwnd, None, left, top, right - left, bottom - top, SWP_NOZORDER | SWP_NOACTIVATE),
        };
    }
}

/// Out of sight as it is, still in front and with the keys. Hiding it would give them to another window.
fn hide(hwnd: HWND, hidden: bool) {
    let hidden = BOOL::from(hidden);
    let _ = unsafe { DwmSetWindowAttribute(hwnd, DWMWA_CLOAK, (&raw const hidden).cast(), size_of::<BOOL>() as u32) };
}

/// Whether Esc is down, or has been since the last time that this was asked.
fn is_escape() -> bool {
    unsafe { GetAsyncKeyState(VK_ESCAPE.0.into()) != 0 }
}

/// The page of a window has drawn the tab in its bar, so the window that it comes from is not needed in sight. If it
/// never does, as when it hangs, the document stays in sight.
pub fn guest_shown(label: &str) {
    let hwnd = with(|s| {
        let carried = s.carry.as_ref().filter(|c| c.over.as_deref() == Some(label)).map(|c| c.hwnd);
        carried.or_else(|| s.joins.iter().find(|j| j.to == label).map(|j| j.hwnd))
    });
    if let Some(hwnd) = hwnd {
        hide(hwnd, true);
    }
}

/// For the page of a window: the one that it has to send its document to.
pub fn take(label: &str) -> Option<String> {
    with(|s| {
        s.joins.iter_mut().find(|j| j.from == label && !j.taken).map(|j| {
            j.taken = true;
            j.to.clone()
        })
    })
}

/// The window stays, because its document did not go, or because it has others.
pub fn end(label: &str) {
    for join in with(|s| s.joins.extract_if(.., |j| j.from == label).collect::<Vec<_>>()) {
        tell(&join.to, None);
        hide(join.hwnd, false);
    }
}

/// The page of a window is gone, or begins. A new one is not told yet that it has to join another.
pub fn page_gone(label: &str) {
    with(|s| s.bars.retain(|b| b.label != label));
    if with(|s| s.joins.iter().any(|j| j.from == label && j.taken)) {
        end(label);
    }
}

pub fn window_gone(label: &str) {
    page_gone(label);
    end(label);
    let gone = with(|s| s.carry.take_if(|c| c.label == label));
    if let Some(over) = gone.and_then(|c| c.over) {
        tell(&over, None);
    }
}

// ---------------------------------------------------------------- places

/// Of the page on the screen.
fn corner(hwnd: HWND) -> POINT {
    let mut corner = POINT::default();
    let _ = unsafe { ClientToScreen(hwnd, &mut corner) };
    corner
}

/// From the screen to CSS pixels of a page, which has its corner there and its own scale.
fn in_page(at: i32, corner: i32, scale: f64) -> f64 {
    f64::from(at - corner) / scale
}

/// A part of a page on the screen, with some room around in CSS pixels.
fn on_screen(area: &Area, corner: POINT, scale: f64, around: f64) -> RECT {
    let place = |css: f64, from: i32| from + (css * scale).round() as i32;
    RECT {
        left: place(area.x - around, corner.x),
        top: place(area.y - around, corner.y),
        right: place(area.x + area.width + around, corner.x),
        bottom: place(area.y + area.height + around, corner.y),
    }
}

fn contains(rect: &RECT, at: POINT) -> bool {
    at.x >= rect.left && at.x < rect.right && at.y >= rect.top && at.y < rect.bottom
}

/// Whether the pointer is over the bar of a window that can take a tab: one that is seen, and that no box of Windows blocks.
fn is_on(hwnd: HWND, area: &Area, at: POINT, around: f64) -> bool {
    let takes = unsafe { IsWindowVisible(hwnd).as_bool() && !IsIconic(hwnd).as_bool() && IsWindowEnabled(hwnd).as_bool() };
    takes && contains(&on_screen(area, corner(hwnd), scale(hwnd), around), at)
}

/// The window over whose bar the pointer is, if that is what is seen there.
fn find(at: POINT, carried: HWND) -> Option<String> {
    let front = front(at, carried)?;
    let (label, area) = with(|s| {
        // One whose document is leaving is about to go.
        let is_leaving = |label: &str| s.joins.iter().any(|j| j.from == label);
        s.bars.iter().find(|b| b.hwnd == front && !is_leaving(&b.label)).map(|b| (b.label.clone(), b.area))
    })?;
    is_on(front, &area, at, 0.0).then_some(label)
}

fn stays(label: &str, at: POINT) -> bool {
    let bar = with(|s| s.bars.iter().find(|b| b.label == label).map(|b| (b.hwnd, b.area)));
    bar.is_some_and(|(hwnd, area)| is_on(hwnd, &area, at, AWAY))
}

/// The window that is seen there, without counting the one in the hand.
fn front(at: POINT, carried: HWND) -> Option<HWND> {
    struct Look {
        at: POINT,
        carried: HWND,
        shell: u32,
        found: Option<HWND>,
    }
    unsafe extern "system" fn look(hwnd: HWND, look: LPARAM) -> BOOL {
        let look = unsafe { &mut *(look.0 as *mut Look) };
        if hwnd != look.carried && is_seen(hwnd, look.shell) && contains(&frame(hwnd), look.at) {
            look.found = Some(hwnd);
        }
        look.found.is_none().into()
    }
    let mut look_ = Look { at, carried, shell: owner(unsafe { GetShellWindow() }), found: None };
    // From the front to the back. It is an error to stop.
    let _ = unsafe { EnumWindows(Some(look), LPARAM(&raw mut look_ as isize)) };
    look_.found
}

fn owner(hwnd: HWND) -> u32 {
    let mut process = 0;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut process)) };
    process
}

/// Whether a window covers those behind it. Not what the mouse goes through, nor what Windows itself puts over the
/// others while a window is carried, as its offer to divide the screen.
fn is_seen(hwnd: HWND, shell: u32) -> bool {
    let mut cloaked = 0u32;
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return false;
        }
        let _ = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, (&raw mut cloaked).cast(), size_of::<u32>() as u32);
    }
    let style = WINDOW_EX_STYLE(unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32);
    let is_help = style.contains(WS_EX_TOPMOST) && owner(hwnd) == shell;
    cloaked == 0 && !style.contains(WS_EX_TRANSPARENT) && !is_help
}

/// What is seen of a window, without the border around it that it is resized by.
fn frame(hwnd: HWND) -> RECT {
    let mut rect = RECT::default();
    unsafe {
        if DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, (&raw mut rect).cast(), size_of::<RECT>() as u32).is_err() {
            let _ = GetWindowRect(hwnd, &mut rect);
        }
    }
    rect
}

#[cfg(test)]
mod tests {
    use super::*;

    const BAR: Area = Area { x: 46.0, y: 0.0, width: 700.0, height: 40.0 };

    /// The same place of the page on screens of any scale, also on the left of the first one, where it is negative.
    #[test]
    fn a_bar_is_found_on_screens_of_any_scale() {
        for (corner, scale) in [((0, 0), 1.0), ((1920, -300), 1.5), ((-2560, 40), 1.25), ((-3840, 0), 2.0)] {
            let corner = POINT { x: corner.0, y: corner.1 };
            let screen = |x: f64, y: f64| POINT { x: corner.x + (x * scale).round() as i32, y: corner.y + (y * scale).round() as i32 };
            let bar = on_screen(&BAR, corner, scale, 0.0);
            for (x, y, inside) in [(46.0, 0.0, true), (745.0, 39.0, true), (400.0, 20.0, true), (44.0, 20.0, false), (747.0, 20.0, false), (400.0, 41.0, false)] {
                assert_eq!(contains(&bar, screen(x, y)), inside, "{x},{y} at {scale}");
            }
            // In it goes on until it is as far as to pull a tab out.
            let around = on_screen(&BAR, corner, scale, AWAY);
            assert!(contains(&around, screen(400.0, 62.0)) && !contains(&around, screen(400.0, 65.0)));
            for x in [46.0, 300.0, 745.0] {
                assert!((in_page(screen(x, 0.0).x, corner.x, scale) - x).abs() <= 0.5 / scale + 1e-9);
            }
        }
    }

    #[test]
    fn a_window_takes_tabs_only_while_its_page_says_so() {
        let hwnd = HWND(1 as _);
        set_bar("w2", hwnd, Some(BAR));
        set_bar("w2", hwnd, Some(Area { width: 500.0, ..BAR }));
        assert_eq!(with(|s| s.bars.iter().map(|b| b.area.width).collect::<Vec<_>>()), [500.0]);
        set_bar("w2", hwnd, None);
        assert!(with(|s| s.bars.is_empty()));
    }

    /// The page can begin after the button is up, and asks then.
    #[test]
    fn a_page_is_told_once_where_to_go() {
        with(|s| s.joins.push(Join { from: "w2".into(), hwnd: HWND(1 as _), to: "main".into(), taken: false }));
        assert_eq!((take("main"), take("w2").as_deref(), take("w2")), (None, Some("main"), None));
    }
}
