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
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

struct Button {
    app: AppHandle,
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
    /// Only on the main thread, which owns the windows.
    static BUTTON: RefCell<Option<Button>> = const { RefCell::new(None) };
}

fn client_width(hwnd: HWND) -> i32 {
    let mut rect = RECT::default();
    let _ = unsafe { GetClientRect(hwnd, &mut rect) };
    rect.right
}

/// Creates or moves the button. Call it on the main thread.
pub fn set(app: &AppHandle, parent: HWND, scale: f64, area: Area) -> windows::core::Result<()> {
    let hwnd = match BUTTON.with_borrow(|b| b.as_ref().map(|b| b.hwnd)) {
        Some(hwnd) => hwnd,
        None => create(parent)?,
    };
    BUTTON.with_borrow_mut(|button| {
        let from_right = client_width(parent) - (area.x * scale).round() as i32;
        let (hover, pressed) = button.as_ref().map_or((false, false), |b| (b.hover, b.pressed));
        *button = Some(Button { app: app.clone(), hwnd, parent, area, scale, from_right, hover, pressed });
    });
    place(None);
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
pub fn place(scale: Option<f64>) {
    // Moving a window can send messages back here, so nothing stays borrowed.
    let target = BUTTON.with_borrow_mut(|button| {
        let b = button.as_mut()?;
        if let Some(scale) = scale {
            b.from_right = (f64::from(b.from_right) * scale / b.scale).round() as i32;
            b.scale = scale;
        }
        let px = |v: f64| (v * b.scale).round() as i32;
        Some((b.hwnd, client_width(b.parent) - b.from_right, px(b.area.y), px(b.area.width), px(b.area.height)))
    });
    if let Some((hwnd, x, y, width, height)) = target {
        let _ = unsafe { SetWindowPos(hwnd, Some(HWND_TOP), x, y, width, height, SWP_NOACTIVATE) };
    }
}

pub fn remove() {
    if let Some(button) = BUTTON.with_borrow_mut(Option::take) {
        let _ = unsafe { DestroyWindow(button.hwnd) };
    }
}

/// Changes the state, tells the interface, and returns whether it was pressed.
fn update(hover: bool, pressed: bool) -> bool {
    BUTTON.with_borrow_mut(|button| {
        let Some(b) = button.as_mut() else { return false };
        let was = b.pressed;
        if (b.hover, b.pressed) != (hover, pressed) {
            (b.hover, b.pressed) = (hover, pressed);
            let state = match (hover, pressed) {
                (_, true) => "pressed",
                (true, false) => "hover",
                (false, false) => "idle",
            };
            let _ = b.app.emit("maximize-button", state);
        }
        was
    })
}

fn is_pressed() -> bool {
    BUTTON.with_borrow(|b| b.as_ref().is_some_and(|b| b.pressed))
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
            update(true, is_pressed());
        }
        WM_NCMOUSELEAVE => {
            update(false, false);
        }
        // The default would run the classic button, with its own drawing and message loop.
        WM_NCLBUTTONDOWN | WM_NCLBUTTONDBLCLK => {
            update(true, true);
            return LRESULT(0);
        }
        WM_NCLBUTTONUP => {
            if update(true, false) {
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
