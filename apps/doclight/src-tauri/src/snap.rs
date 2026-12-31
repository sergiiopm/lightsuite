//! Snap Layouts over the maximize button that the interface draws.
//!
//! Windows offers them when the pointer is over something that says it is a maximize
//! button. The page cannot say it, so an invisible child window over the button does,
//! and passes on what the mouse does. Windows Terminal works the same way.

use std::cell::RefCell;

use serde::Deserialize;
use tauri::{AppHandle, Emitter};
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::KeyboardAndMouse::{TrackMouseEvent, TME_LEAVE, TME_NONCLIENT, TRACKMOUSEEVENT};
use windows::Win32::UI::WindowsAndMessaging::*;

const CLASS: PCWSTR = w!("DoclightMaximizeButton");

/// In CSS pixels.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

struct Button {
    app: AppHandle,
    /// Of the window it is in.
    label: String,
    hwnd: HWND,
    parent: HWND,
    area: Area,
    scale: f64,
    /// Distance to the right edge, which stays the same while the window is resized.
    from_right: i32,
    hover: bool,
    pressed: bool,
}

thread_local! {
    /// One for each window. Only on the main thread, which owns the windows.
    static BUTTONS: RefCell<Vec<Button>> = const { RefCell::new(Vec::new()) };
}

fn with<T>(is_it: impl Fn(&Button) -> bool, act: impl FnOnce(&mut Button) -> T) -> Option<T> {
    BUTTONS.with_borrow_mut(|all| all.iter_mut().find(|b| is_it(b)).map(act))
}

fn client_width(hwnd: HWND) -> i32 {
    let mut rect = RECT::default();
    let _ = unsafe { GetClientRect(hwnd, &mut rect) };
    rect.right
}

/// Creates or moves the button. Call it on the main thread.
pub fn set(app: &AppHandle, label: &str, parent: HWND, scale: f64, area: Area) -> windows::core::Result<()> {
    let from_right = client_width(parent) - (area.x * scale).round() as i32;
    let moved = with(|b| b.label == label, |b| (b.area, b.scale, b.from_right) = (area, scale, from_right));
    if moved.is_none() {
        let hwnd = create(parent)?;
        let button = Button { app: app.clone(), label: label.into(), hwnd, parent, area, scale, from_right, hover: false, pressed: false };
        BUTTONS.with_borrow_mut(|all| all.push(button));
    }
    place(label, None);
    Ok(())
}

fn create(parent: HWND) -> windows::core::Result<HWND> {
    unsafe {
        let instance = HINSTANCE(GetModuleHandleW(None)?.0);
        let class = WNDCLASSW { lpfnWndProc: Some(procedure), hInstance: instance, lpszClassName: CLASS, ..Default::default() };
        // Fails harmlessly when a reload registers it again.
        RegisterClassW(&class);
        let style = WS_EX_LAYERED | WS_EX_NOREDIRECTIONBITMAP;
        let hwnd = CreateWindowExW(style, CLASS, w!(""), WS_CHILD | WS_VISIBLE, 0, 0, 0, 0, Some(parent), None, Some(instance), None)?;
        SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA)?;
        Ok(hwnd)
    }
}

/// Follows the window after a change of size or of scale.
pub fn place(label: &str, scale: Option<f64>) {
    // Moving a window can send messages back here, so nothing stays borrowed.
    let target = with(|b| b.label == label, |b| {
        if let Some(scale) = scale {
            b.from_right = (f64::from(b.from_right) * scale / b.scale).round() as i32;
            b.scale = scale;
        }
        let px = |v: f64| (v * b.scale).round() as i32;
        (b.hwnd, client_width(b.parent) - b.from_right, px(b.area.y), px(b.area.width), px(b.area.height))
    });
    if let Some((hwnd, x, y, width, height)) = target {
        let _ = unsafe { SetWindowPos(hwnd, Some(HWND_TOP), x, y, width, height, SWP_NOACTIVATE) };
    }
}

/// Also when its window is gone, which took the button with it.
pub fn remove(label: &str) {
    let gone = BUTTONS.with_borrow_mut(|all| all.iter().position(|b| b.label == label).map(|at| all.swap_remove(at)));
    if let Some(button) = gone {
        let _ = unsafe { DestroyWindow(button.hwnd) };
    }
}

/// Changes the state, tells the interface, and returns whether it was pressed.
fn update(hwnd: HWND, hover: bool, pressed: bool) -> bool {
    let change = |b: &mut Button| {
        let was = b.pressed;
        if (b.hover, b.pressed) != (hover, pressed) {
            (b.hover, b.pressed) = (hover, pressed);
            let state = match (hover, pressed) {
                (_, true) => "pressed",
                (true, false) => "hover",
                (false, false) => "idle",
            };
            let _ = b.app.emit_to(b.label.as_str(), "maximize-button", state);
        }
        was
    };
    with(|b| b.hwnd == hwnd, change).unwrap_or(false)
}

fn is_pressed(hwnd: HWND) -> bool {
    with(|b| b.hwnd == hwnd, |b| b.pressed).unwrap_or(false)
}

unsafe extern "system" fn procedure(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match message {
        WM_NCHITTEST => return LRESULT(HTMAXBUTTON as isize),
        WM_NCMOUSEMOVE => {
            let mut track = TRACKMOUSEEVENT {
                cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                dwFlags: TME_LEAVE | TME_NONCLIENT,
                hwndTrack: hwnd,
                dwHoverTime: 0,
            };
            let _ = unsafe { TrackMouseEvent(&mut track) };
            update(hwnd, true, is_pressed(hwnd));
        }
        WM_NCMOUSELEAVE => {
            update(hwnd, false, false);
        }
        // The default would run the classic button, with its own drawing and message loop.
        WM_NCLBUTTONDOWN | WM_NCLBUTTONDBLCLK => {
            update(hwnd, true, true);
            return LRESULT(0);
        }
        WM_NCLBUTTONUP => {
            if update(hwnd, true, false) {
                if let Ok(parent) = unsafe { GetParent(hwnd) } {
                    let command = if unsafe { IsZoomed(parent) }.as_bool() { SC_RESTORE } else { SC_MAXIMIZE };
                    let _ = unsafe { PostMessageW(Some(parent), WM_SYSCOMMAND, WPARAM(command as usize), LPARAM(0)) };
                }
            }
            return LRESULT(0);
        }
        _ => {}
    }
    unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
}
