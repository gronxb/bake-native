//! Pointer, wheel and keyboard input as window messages: no `SendInput`, so the window need not
//! be in front and the real pointer and keyboard stay where they are.

use std::thread::sleep;
use std::time::Duration;

use serde_json::json;
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyboardState, MAPVK_VK_TO_VSC, MapVirtualKeyW, SetKeyboardState, VkKeyScanW};
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowThreadProcessId, MSG, PM_NOREMOVE, PeekMessageW, PostMessageW, SMTO_ABORTIFHUNG, SendMessageTimeoutW,
};

use super::window;
use crate::geometry::{path_points, to_px};
use crate::messages::{
    Button, Modifiers, WM_CHAR, WM_KEYDOWN, WM_KEYUP, WM_MOUSEHWHEEL, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_NULL, WM_SYSKEYDOWN, WM_SYSKEYUP,
    is_extended_key, key_lparam, point_lparam, wheel_wparam,
};
use crate::protocol::{Failure, Reply, Request};

/// How long a sent key may take before the window counts as hung.
const SEND_TIMEOUT_MS: u32 = 5000;

/// How many posted messages `settle` lets the window take first: more than one command posts
/// without a pause, except a long `text`.
const SETTLE_ROUNDS: usize = 32;

fn post(hwnd: HWND, message: u32, wparam: usize, lparam: isize) -> Result<(), String> {
    unsafe { PostMessageW(Some(hwnd), message, WPARAM(wparam), LPARAM(lparam)) }
        .map_err(|e| format!("the window did not take message {message:#06x}: {e}"))
}

fn pause(request: &Request, key: &str, default_ms: f64) -> Result<Duration, String> {
    let ms = request.opt_num(key)?.unwrap_or(default_ms);
    Ok(Duration::from_secs_f64(ms.clamp(0.0, 10_000.0) / 1000.0))
}

/// A point of the request in client pixels.
fn client_point(hwnd: HWND, (x, y): (f64, f64)) -> (i32, i32) {
    let scale = window::scale(hwnd);
    (to_px(x, scale), to_px(y, scale))
}

/// `click`: the pointer moves to (x, y), then the button goes down and up `count` times. Two
/// presses in the system's double-click time are a double click to the window.
pub fn click(request: &Request) -> Reply {
    let hwnd = window::of(request)?;
    window::expect_no_pointer(hwnd)?;
    let (x, y) = client_point(hwnd, (request.num("x")?, request.num("y")?));
    let button = Button::parse(request.opt_text("button")?)?;
    let count = request.opt_num("count")?.unwrap_or(1.0).clamp(1.0, 3.0) as u32;
    let hold = pause(request, "holdMs", 0.0)?;
    let at = point_lparam(x, y);
    post(hwnd, WM_MOUSEMOVE, 0, at)?;
    for _ in 0..count {
        post(hwnd, button.down(), button.held(), at)?;
        sleep(hold);
        post(hwnd, button.up(), 0, at)?;
        window::expect_no_pointer(hwnd)?;
    }
    Ok(json!({ "px": [x, y] }))
}

/// `move`: the pointer moves to (x, y) with no button down.
pub fn pointer_move(request: &Request) -> Reply {
    let hwnd = window::of(request)?;
    window::expect_no_pointer(hwnd)?;
    let (x, y) = client_point(hwnd, (request.num("x")?, request.num("y")?));
    post(hwnd, WM_MOUSEMOVE, 0, point_lparam(x, y))?;
    Ok(json!({ "px": [x, y] }))
}

/// `drag`: the left button goes down at the first point of `path`, stays there `holdMs`, moves
/// through the other points a few DIPs every `stepMs`, and comes up at the last.
pub fn drag(request: &Request) -> Reply {
    let hwnd = window::of(request)?;
    window::expect_no_pointer(hwnd)?;
    let corners = request.points("path")?;
    if corners.len() < 2 {
        return Err("`path`: a drag needs at least two points".into());
    }
    let hold = pause(request, "holdMs", 0.0)?;
    let step = pause(request, "stepMs", 8.0)?;
    let points: Vec<(i32, i32)> = path_points(&corners, 8.0).into_iter().map(|p| client_point(hwnd, p)).collect();
    let (first, last) = (points[0], points[points.len() - 1]);
    let held = Button::Left.held();
    post(hwnd, WM_MOUSEMOVE, 0, point_lparam(first.0, first.1))?;
    post(hwnd, Button::Left.down(), held, point_lparam(first.0, first.1))?;
    sleep(hold);
    let mut alone = window::expect_no_pointer(hwnd);
    for (x, y) in &points[1..] {
        if alone.is_err() {
            break;
        }
        post(hwnd, WM_MOUSEMOVE, held, point_lparam(*x, *y))?;
        sleep(step);
        alone = window::expect_no_pointer(hwnd);
    }
    // The button comes up in any case: a drag that failed leaves no press behind.
    post(hwnd, Button::Left.up(), 0, point_lparam(last.0, last.1))?;
    alone?;
    Ok(json!({ "from": [first.0, first.1], "to": [last.0, last.1], "moves": points.len() - 1 }))
}

/// `wheel`: `WM_MOUSEWHEEL` (`dy`) and `WM_MOUSEHWHEEL` (`dx`) over (x, y), 120 a notch.
pub fn wheel(request: &Request) -> Reply {
    let hwnd = window::of(request)?;
    window::expect_no_pointer(hwnd)?;
    let (x, y) = client_point(hwnd, (request.num("x")?, request.num("y")?));
    // Wheel messages carry screen coordinates.
    let origin = window::client_origin(hwnd);
    let at = point_lparam(origin.0 + x, origin.1 + y);
    let (dx, dy) = (request.opt_num("dx")?.unwrap_or(0.0) as i32, request.opt_num("dy")?.unwrap_or(0.0) as i32);
    if dy != 0 {
        post(hwnd, WM_MOUSEWHEEL, wheel_wparam(dy), at)?;
    }
    if dx != 0 {
        post(hwnd, WM_MOUSEHWHEEL, wheel_wparam(dx), at)?;
    }
    Ok(json!({ "screen": [origin.0 + x, origin.1 + y] }))
}

/// The virtual key and modifiers a request's `vk` or `char` names.
fn key_of(request: &Request) -> Result<(u16, Modifiers), Failure> {
    let modifiers = Modifiers::parse(&request.strings("modifiers")?)?;
    if let Some(vk) = request.opt_num("vk")? {
        return Ok((vk as u16, modifiers));
    }
    let text = request.opt_text("char")?.ok_or("`vk` (a virtual key) or `char` (one character) is required")?;
    let mut units = text.encode_utf16();
    let (Some(unit), None) = (units.next(), units.next()) else {
        return Err(Failure::new("no-key", format!("`char`: {text:?} is not one UTF-16 unit, so no key types it")));
    };
    let scanned = unsafe { VkKeyScanW(unit) };
    if scanned == -1 {
        return Err(Failure::new("no-key", format!("`char`: no key types {text:?} on this keyboard layout")));
    }
    let [vk, shift_state] = scanned.to_le_bytes();
    Ok((u16::from(vk), modifiers.with_shift_state(shift_state)))
}

/// `key`: one key down and up. The window turns the key into a character itself, so none is
/// posted after it.
pub fn key(request: &Request) -> Reply {
    let hwnd = window::of(request)?;
    let (vk, modifiers) = key_of(request)?;
    let scan = unsafe { MapVirtualKeyW(u32::from(vk), MAPVK_VK_TO_VSC) };
    let extended = is_extended_key(vk);
    // With Alt and not Control, a keyboard sends the system key messages.
    let system = modifiers.alt && !modifiers.control;
    let (down, up) = if system { (WM_SYSKEYDOWN, WM_SYSKEYUP) } else { (WM_KEYDOWN, WM_KEYUP) };
    let (pressed, released) = (key_lparam(scan, extended, false, system), key_lparam(scan, extended, true, system));
    if modifiers.needs_keyboard_state(vk) {
        settle(hwnd)?;
        with_modifiers(hwnd, modifiers, || {
            send(hwnd, down, usize::from(vk), pressed)?;
            send(hwnd, up, usize::from(vk), released)
        })?;
    } else {
        post(hwnd, down, usize::from(vk), pressed)?;
        post(hwnd, up, usize::from(vk), released)?;
    }
    Ok(json!({ "vk": vk, "shift": modifiers.shift, "control": modifiers.control, "alt": modifiers.alt }))
}

/// `text`: one `WM_CHAR` per UTF-16 unit, as an input method commits text. The window gives them
/// to the text field that has focus, and drops them when none has.
pub fn text(request: &Request) -> Reply {
    let hwnd = window::of(request)?;
    let text = request.text("text")?;
    let mut units = 0;
    for unit in text.encode_utf16() {
        post(hwnd, WM_CHAR, usize::from(unit), 1)?;
        units += 1;
    }
    Ok(json!({ "units": units }))
}

/// Deliver a message and wait until the window has handled it.
fn send(hwnd: HWND, message: u32, wparam: usize, lparam: isize) -> Result<(), String> {
    let mut result = 0usize;
    let sent =
        unsafe { SendMessageTimeoutW(hwnd, message, WPARAM(wparam), LPARAM(lparam), SMTO_ABORTIFHUNG, SEND_TIMEOUT_MS, Some(&mut result)) };
    if sent.0 == 0 { Err(format!("the window did not handle message {message:#06x} in {SEND_TIMEOUT_MS} ms")) } else { Ok(()) }
}

/// Let the window take the messages posted before now. A window handles a sent message before the
/// posted ones it has not read yet, so a sent key would overtake a click or text posted just
/// before it. Each round trip here ends after the window read at least one more posted message.
fn settle(hwnd: HWND) -> Result<(), String> {
    for _ in 0..SETTLE_ROUNDS {
        send(hwnd, WM_NULL, 0, 0)?;
    }
    Ok(())
}

/// Run `keys` while the window's thread sees `modifiers` held.
///
/// A window reads modifiers from its thread's key state (`GetKeyState`), which posted messages do
/// not change. Attached to that thread's input, this thread shares the state and can set it; the
/// keys are then sent, not posted, so the state is still set when the window reads it.
fn with_modifiers(hwnd: HWND, modifiers: Modifiers, keys: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    unsafe {
        let window_thread = GetWindowThreadProcessId(hwnd, None);
        let this_thread = GetCurrentThreadId();
        // A thread has input to attach once it has asked for a message.
        let mut message = MSG::default();
        let _ = PeekMessageW(&mut message, None, 0, 0, PM_NOREMOVE);
        if !AttachThreadInput(this_thread, window_thread, true).as_bool() {
            return Err("could not attach to the window's input to set modifiers".to_owned());
        }
        let mut before = [0u8; 256];
        let result = GetKeyboardState(&mut before).map_err(|e| format!("could not save keyboard state: {e}")).and_then(|()| {
            SetKeyboardState(&modifiers.keyboard_state(before)).map_err(|e| format!("could not set modifiers: {e}"))?;
            let sent = keys();
            SetKeyboardState(&before).map_err(|e| format!("could not restore keyboard state: {e}"))?;
            sent
        });
        if !AttachThreadInput(this_thread, window_thread, false).as_bool() {
            return Err("could not detach from the window's input".to_owned());
        }
        result
    }
}
