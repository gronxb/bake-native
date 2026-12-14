//! Windows HWND window capture via `DwmFlush` + `PrintWindow(PW_RENDERFULLCONTENT)` + `GetDIBits`.

use std::ffi::c_void;
use std::path::Path;

pub fn sync_tab_toolbar(_tab_bar: &bake_host_gpui::TabBarPaint) -> Option<serde_json::Value> {
    None
}

pub fn make_window_borderless(_width: f64, _height: f64) {}

#[repr(C)]
#[derive(Default, Copy, Clone)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[repr(C)]
#[derive(Default, Copy, Clone)]
struct Point {
    x: i32,
    y: i32,
}

#[repr(C)]
struct BitmapInfoHeader {
    bi_size: u32,
    bi_width: i32,
    bi_height: i32,
    bi_planes: u16,
    bi_bit_count: u16,
    bi_compression: u32,
    bi_size_image: u32,
    bi_x_pels_per_meter: i32,
    bi_y_pels_per_meter: i32,
    bi_clr_used: u32,
    bi_clr_important: u32,
}

#[repr(C)]
struct BitmapInfo {
    header: BitmapInfoHeader,
    colors: [u32; 1],
}

#[link(name = "user32")]
unsafe extern "system" {
    fn EnumWindows(cb: unsafe extern "system" fn(*mut c_void, isize) -> i32, lparam: isize) -> i32;
    fn GetWindowThreadProcessId(hwnd: *mut c_void, pid: *mut u32) -> u32;
    fn IsWindowVisible(hwnd: *mut c_void) -> i32;
    fn GetWindowRect(hwnd: *mut c_void, rect: *mut Rect) -> i32;
    fn GetClientRect(hwnd: *mut c_void, rect: *mut Rect) -> i32;
    fn ClientToScreen(hwnd: *mut c_void, pt: *mut Point) -> i32;
    fn PrintWindow(hwnd: *mut c_void, hdc: *mut c_void, flags: u32) -> i32;
    fn GetDC(hwnd: *mut c_void) -> *mut c_void;
    fn ReleaseDC(hwnd: *mut c_void, hdc: *mut c_void) -> i32;
}

#[link(name = "gdi32")]
unsafe extern "system" {
    fn CreateCompatibleDC(hdc: *mut c_void) -> *mut c_void;
    fn CreateCompatibleBitmap(hdc: *mut c_void, cx: i32, cy: i32) -> *mut c_void;
    fn SelectObject(hdc: *mut c_void, obj: *mut c_void) -> *mut c_void;
    fn GetDIBits(
        hdc: *mut c_void,
        hbm: *mut c_void,
        start: u32,
        lines: u32,
        bits: *mut u8,
        info: *mut BitmapInfo,
        usage: u32,
    ) -> i32;
    fn DeleteObject(obj: *mut c_void) -> i32;
    fn DeleteDC(hdc: *mut c_void) -> i32;
}

#[link(name = "dwmapi")]
unsafe extern "system" {
    fn DwmFlush() -> i32;
}

struct Search {
    pid: u32,
    found: *mut c_void,
}

unsafe extern "system" fn enum_cb(hwnd: *mut c_void, lparam: isize) -> i32 {
    unsafe {
        let s = &mut *(lparam as *mut Search);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == s.pid && IsWindowVisible(hwnd) != 0 {
            let mut cr = Rect::default();
            if GetClientRect(hwnd, &mut cr) != 0 && cr.right > 0 && cr.bottom > 0 {
                s.found = hwnd;
                return 0;
            }
        }
        1
    }
}

pub fn capture_own_window(path: &Path) -> Result<(), String> {
    unsafe {
        let _ = DwmFlush();
        let mut search = Search {
            pid: std::process::id(),
            found: std::ptr::null_mut(),
        };
        EnumWindows(enum_cb, (&mut search as *mut Search) as isize);
        let hwnd = search.found;
        if hwnd.is_null() {
            return Err("no visible HWND found for current process".into());
        }
        let mut wr = Rect::default();
        let mut cr = Rect::default();
        let mut origin = Point::default();
        GetWindowRect(hwnd, &mut wr);
        GetClientRect(hwnd, &mut cr);
        ClientToScreen(hwnd, &mut origin);

        let ww = (wr.right - wr.left).max(1);
        let wh = (wr.bottom - wr.top).max(1);
        let cw = cr.right.max(1);
        let ch = cr.bottom.max(1);
        let ox = (origin.x - wr.left).clamp(0, ww - 1);
        let oy = (origin.y - wr.top).clamp(0, wh - 1);

        let screen_dc = GetDC(std::ptr::null_mut());
        let mem_dc = CreateCompatibleDC(screen_dc);
        let bmp = CreateCompatibleBitmap(screen_dc, ww, wh);
        let old = SelectObject(mem_dc, bmp);
        // PW_RENDERFULLCONTENT = 2 captures DirectComposition / DirectX 11 swapchains
        let ok = PrintWindow(hwnd, mem_dc, 2);
        if ok == 0 {
            let _ = PrintWindow(hwnd, mem_dc, 0);
        }

        let mut bi = BitmapInfo {
            header: BitmapInfoHeader {
                bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
                bi_width: ww,
                bi_height: -wh, // top-down DIB
                bi_planes: 1,
                bi_bit_count: 32,
                bi_compression: 0, // BI_RGB
                bi_size_image: 0,
                bi_x_pels_per_meter: 0,
                bi_y_pels_per_meter: 0,
                bi_clr_used: 0,
                bi_clr_important: 0,
            },
            colors: [0],
        };
        let mut bgra = vec![0u8; (ww as usize) * (wh as usize) * 4];
        GetDIBits(mem_dc, bmp, 0, wh as u32, bgra.as_mut_ptr(), &mut bi, 0);

        SelectObject(mem_dc, old);
        DeleteObject(bmp);
        DeleteDC(mem_dc);
        ReleaseDC(std::ptr::null_mut(), screen_dc);

        let crop_w = cw.min(ww - ox) as usize;
        let crop_h = ch.min(wh - oy) as usize;
        let mut rgba_buf = Vec::with_capacity(crop_w * crop_h * 4);
        for y in 0..crop_h {
            let row = ((oy as usize + y) * (ww as usize) + (ox as usize)) * 4;
            for x in 0..crop_w {
                let p = row + x * 4;
                rgba_buf.push(bgra[p + 2]);
                rgba_buf.push(bgra[p + 1]);
                rgba_buf.push(bgra[p]);
                rgba_buf.push(255);
            }
        }
        image::save_buffer_with_format(
            path,
            &rgba_buf,
            crop_w as u32,
            crop_h as u32,
            image::ColorType::Rgba8,
            image::ImageFormat::Png,
        )
        .map_err(|e| format!("save png {}: {e}", path.display()))
    }
}
