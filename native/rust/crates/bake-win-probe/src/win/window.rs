//! Finding a process's window and measuring it.

use serde_json::json;
use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Gdi::ClientToScreen;
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumChildWindows, EnumWindows, GW_OWNER, GWL_EXSTYLE, GetClassNameW, GetClientRect, GetWindow, GetWindowLongW,
    GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, WS_EX_TOPMOST,
};
use windows::core::BOOL;

use crate::geometry::scale_of_dpi;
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
