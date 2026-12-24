//! Finding a process's window and measuring it.

use serde_json::json;
use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Gdi::{
    ClientToScreen, GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow,
};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumChildWindows, EnumWindows, GW_OWNER, GWL_EXSTYLE, GetClassNameW, GetClientRect, GetCursorPos, GetWindow,
    GetWindowLongW, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible,
    SWP_NOACTIVATE, SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_NOZORDER, SetWindowPos, WS_EX_TOPMOST,
};
use windows::core::BOOL;

use crate::geometry::{Edges, beside_pointer, covers, scale_of_dpi};
use crate::protocol::{Failure, Reply, Request};
use crate::uia_retry::owner_chain_reaches;

/// Whether `hwnd` still refers to a live window (`IsWindow(hwnd)`).
pub fn is_alive(hwnd: HWND) -> bool {
    unsafe { IsWindow(Some(hwnd)) }.as_bool()
}

/// The window a request names with `hwnd`.
pub fn of(request: &Request) -> Result<HWND, Failure> {
    let hwnd = HWND(request.handle("hwnd")? as *mut _);
    if is_alive(hwnd) {
        Ok(hwnd)
    } else {
        Err(Failure::new("no-window", "`hwnd`: no such window (the app closed it or exited)"))
    }
}

unsafe extern "system" fn collect_child(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let children = unsafe { &mut *(lparam.0 as *mut Vec<HWND>) };
    children.push(hwnd);
    true.into()
}

struct OwnedSearch {
    main_hwnd: HWND,
    main_pid: u32,
    found: Vec<HWND>,
}

unsafe extern "system" fn collect_owned(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let search = unsafe { &mut *(lparam.0 as *mut OwnedSearch) };
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if pid == search.main_pid
        && owner_chain_reaches(hwnd, search.main_hwnd, |h| {
            unsafe { GetWindow(h, GW_OWNER) }.ok().filter(|owner| !owner.0.is_null())
        })
    {
        search.found.push(hwnd);
    }
    true.into()
}

/// All live child HWNDs (`WS_CHILD`) and owned dialog/popup HWNDs (plus their child controls)
/// belonging to `main_hwnd`. Used to detect a child/dialog HWND closing mid-`uia-tree` walk.
pub fn related_child_windows(main_hwnd: HWND) -> Vec<HWND> {
    let mut main_pid = 0u32;
    unsafe { GetWindowThreadProcessId(main_hwnd, Some(&mut main_pid)) };
    let mut related = Vec::new();
    unsafe {
        let _ = EnumChildWindows(Some(main_hwnd), Some(collect_child), LPARAM(&mut related as *mut Vec<HWND> as isize));
    }
    if main_pid != 0 {
        let mut owned = OwnedSearch { main_hwnd, main_pid, found: Vec::new() };
        unsafe {
            let _ = EnumWindows(Some(collect_owned), LPARAM(&mut owned as *mut OwnedSearch as isize));
        }
        for dialog in owned.found {
            related.push(dialog);
            unsafe {
                let _ = EnumChildWindows(Some(dialog), Some(collect_child), LPARAM(&mut related as *mut Vec<HWND> as isize));
            }
        }
    }
    related
}

/// Physical pixels per DIP of the window.
pub fn scale(hwnd: HWND) -> f64 {
    scale_of_dpi(unsafe { GetDpiForWindow(hwnd) })
}

/// Where the top left of the window's client area is on the screen, in pixels.
pub fn client_origin(hwnd: HWND) -> (i32, i32) {
    let mut origin = POINT::default();
    unsafe {
        let _ = ClientToScreen(hwnd, &mut origin);
    }
    (origin.x, origin.y)
}

/// The size of the window's client area in pixels.
pub fn client_size(hwnd: HWND) -> (i32, i32) {
    let mut rect = RECT::default();
    unsafe {
        let _ = GetClientRect(hwnd, &mut rect);
    }
    (rect.right, rect.bottom)
}

/// How far beside the pointer a window is placed: more than the invisible border Windows adds for resizing.
const POINTER_GAP: i32 = 16;

fn edges(rect: RECT) -> Edges {
    (rect.left, rect.top, rect.right, rect.bottom)
}

/// The window's edges and the real pointer, when the pointer is over the window as it is on the screen.
fn under_pointer(hwnd: HWND) -> Option<(Edges, (i32, i32))> {
    let (mut rect, mut pointer) = (RECT::default(), POINT::default());
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return None;
        }
        // Another desktop (a locked screen) has the pointer when this fails, so no window here gets its moves.
        GetCursorPos(&mut pointer).ok()?;
        GetWindowRect(hwnd, &mut rect).ok()?;
    }
    let found = (edges(rect), (pointer.x, pointer.y));
    covers(found.0, found.1).then_some(found)
}

/// Fails while the real pointer is over the window. Windows sends the window that pointer's moves too, with its own
/// position and no button: they end a press and move a drag that the posted messages began.
pub fn expect_no_pointer(hwnd: HWND) -> Result<(), Failure> {
    if under_pointer(hwnd).is_none() {
        return Ok(());
    }
    Err(Failure::new(
        "pointer-over",
        "the pointer is over the test window, and its moves would mix with the test's. \
         Move the mouse off the window, and leave free room beside it on its monitor",
    ))
}

/// `clear-pointer`: a window under the real pointer goes to the nearest free place beside it on the same monitor, so
/// its scale stays. It keeps its size and its place in the order, and is not activated. The pointer is never moved.
pub fn clear_pointer(request: &Request) -> Reply {
    let hwnd = of(request)?;
    let Some((window, pointer)) = under_pointer(hwnd) else {
        return Ok(json!({ "moved": false }));
    };
    let mut monitor = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    let known = unsafe { GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut monitor) }.as_bool();
    if let Some((x, y)) = known.then(|| beside_pointer(window, pointer, edges(monitor.rcWork), POINTER_GAP)).flatten() {
        unsafe { SetWindowPos(hwnd, None, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_NOACTIVATE) }
            .map_err(|e| format!("the window did not move off the pointer: {e}"))?;
    }
    expect_no_pointer(hwnd)?;
    Ok(json!({ "moved": true }))
}

fn class_of(hwnd: HWND) -> String {
    let mut buffer = [0u16; 128];
    let length = unsafe { GetClassNameW(hwnd, &mut buffer) };
    String::from_utf16_lossy(&buffer[..length.max(0) as usize])
}

fn title_of(hwnd: HWND) -> String {
    let mut buffer = [0u16; 256];
    let length = unsafe { GetWindowTextW(hwnd, &mut buffer) };
    String::from_utf16_lossy(&buffer[..length.max(0) as usize])
}

struct Search {
    pid: u32,
    include_hidden: bool,
    found: Vec<HWND>,
}

unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let search = unsafe { &mut *(lparam.0 as *mut Search) };
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if pid == search.pid && (search.include_hidden || unsafe { IsWindowVisible(hwnd) }.as_bool()) {
        search.found.push(hwnd);
    }
    true.into()
}

/// `window`: the top-level window of process `pid` with the largest client area. A process owns
/// other top-level windows (the input method's, a console), and they are smaller or empty.
pub fn find(request: &Request) -> Reply {
    let pid = request.num("pid")? as u32;
    let include_hidden = request.flag("includeHidden");
    let mut search = Search { pid, include_hidden, found: Vec::new() };
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&mut search as *mut Search as isize));
    }
    let area = |hwnd: &HWND| {
        let (width, height) = client_size(*hwnd);
        i64::from(width) * i64::from(height)
    };
    // The first of the largest, in the order the desktop lists them (front to back).
    let Some(hwnd) = search.found.iter().copied().rev().max_by_key(area) else {
        let which = if include_hidden { "" } else { "visible " };
        return Err(format!("no {which}top-level window of process {pid} on this desktop").into());
    };
    let (scale, (width, height), (x, y)) = (scale(hwnd), client_size(hwnd), client_origin(hwnd));
    Ok(json!({
        "hwnd": hwnd.0 as isize as i64,
        "class": class_of(hwnd),
        "title": title_of(hwnd),
        "visible": unsafe { IsWindowVisible(hwnd) }.as_bool(),
        "minimized": unsafe { IsIconic(hwnd) }.as_bool(),
        "topmost": unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32 & WS_EX_TOPMOST.0 != 0,
        "scale": scale,
        "client": { "width": f64::from(width) / scale, "height": f64::from(height) / scale },
        "screen": { "x": x, "y": y },
        "windows": search.found.len(),
    }))
}
