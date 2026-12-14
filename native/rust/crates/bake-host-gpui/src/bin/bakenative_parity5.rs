//! Unified cross-platform GPUI `parity5` test host (`bakenative-parity5`) for Windows & macOS.
//!
//! Launches a frameless GPUI window at the exact requested CSS viewport (`--size WxH`), registers
//! `<bundle>/fonts/*.ttf|*.otf` into GPUI's `TextSystem` (DirectWrite on Windows, CoreText on macOS),
//! holds the `.baked` snapshot frame for `snapshot.json`/`snapshot.png`, hydrates Hermes for
//! `hydrated.json`/`hydrated.png`, waits 400ms for `hydrated-again.json`/`hydrated-again.png`,
//! and exits cleanly.
//!
//! Usage:
//!   bakenative-parity5 --bundle <dir> --size WxH --scheme light|dark --out <dir>
//!                      [--font "Bake Parity Sans"] [--inner-scroll "root=0,400;list=0,120"]
//!                      [--external-capture]

use std::borrow::Cow;
use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::time::{Duration, Instant};

use bake_host_gpui::element::{BakeGpuiRootElement, SvgImageCache};
use bake_host_gpui::BakeDesktopHost;
use gpui::{
    App, AppContext, Application, Bounds, Context, IntoElement, ParentElement, Render, Styled, Task,
    Window, WindowBounds, WindowDecorations, WindowOptions, div, point, px, rgba, size,
};
use serde_json::{json, Value};

struct Args {
    bundle: PathBuf,
    width: f32,
    height: f32,
    scheme: String,
    out: PathBuf,
    font: String,
    inner_scroll: Vec<(String, f32, f32)>,
    actions: Vec<Value>,
    external_capture: bool,
    a11y_only: bool,
}

fn parse_args() -> Result<Args, String> {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    let mut bundle: Option<PathBuf> = None;
    let mut width = 390.0f32;
    let mut height = 844.0f32;
    let mut scheme = "light".to_owned();
    let mut out: Option<PathBuf> = None;
    let mut font = "Bake Parity Sans".to_owned();
    let mut inner_scroll = Vec::new();
    let mut actions: Vec<Value> = Vec::new();
    let mut external_capture = false;
    let mut a11y_only = false;

    let mut i = 0;
    while i < argv.len() {
        match argv[i].as_str() {
            "--bundle" => {
                i += 1;
                bundle = argv.get(i).map(PathBuf::from);
            }
            "--size" => {
                i += 1;
                if let Some(s) = argv.get(i) {
                    let parts: Vec<&str> = s.split('x').collect();
                    if parts.len() == 2 {
                        width = parts[0].parse().map_err(|_| format!("invalid width in {s}"))?;
                        height = parts[1].parse().map_err(|_| format!("invalid height in {s}"))?;
                    }
                }
            }
            "--scheme" => {
                i += 1;
                if let Some(s) = argv.get(i) {
                    scheme = s.clone();
                }
            }
            "--out" => {
                i += 1;
                out = argv.get(i).map(PathBuf::from);
            }
            "--font" => {
                i += 1;
                if let Some(s) = argv.get(i) {
                    font = s.clone();
                }
            }
            "--inner-scroll" => {
                i += 1;
                if let Some(raw) = argv.get(i) {
                    for entry in raw.split(';') {
                        if let Some((id, xy)) = entry.split_once('=') {
                            let coords: Vec<f32> =
                                xy.split(',').filter_map(|p| p.parse().ok()).collect();
                            if coords.len() == 2 {
                                inner_scroll.push((id.to_owned(), coords[0], coords[1]));
                            }
                        }
                    }
                }
            }
            "--actions" => {
                i += 1;
                if let Some(raw) = argv.get(i) {
                    actions = serde_json::from_str::<Vec<Value>>(raw)
                        .map_err(|e| format!("invalid --actions JSON: {e}"))?;
                }
            }
            "--external-capture" => {
                external_capture = true;
            }
            "--a11y-only" => {
                a11y_only = true;
            }
            _ => {}
        }
        i += 1;
    }

    let bundle = bundle.ok_or_else(|| "--bundle <dir> is required".to_owned())?;
    let out = out.ok_or_else(|| "--out <dir> is required".to_owned())?;
    Ok(Args {
        bundle,
        width,
        height,
        scheme,
        out,
        font,
        inner_scroll,
        actions,
        external_capture,
        a11y_only,
    })
}

fn r3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

fn load_bundle_fonts(bundle: &Path) -> Vec<Cow<'static, [u8]>> {
    let mut out: Vec<Cow<'static, [u8]>> = Vec::new();
    let dir = bundle.join("fonts");
    if let Ok(entries) = std::fs::read_dir(&dir) {
        let mut paths: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| {
                p.extension()
                    .and_then(|e| e.to_str())
                    .map(|e| matches!(e.to_ascii_lowercase().as_str(), "ttf" | "otf"))
                    .unwrap_or(false)
            })
            .collect();
        paths.sort();
        for p in paths {
            if let Ok(bytes) = std::fs::read(&p) {
                if !out.iter().any(|existing| existing.as_ref() == bytes.as_slice()) {
                    out.push(Cow::Owned(bytes));
                }
            }
        }
    }
    out
}

fn os_label() -> String {
    #[cfg(target_os = "windows")]
    {
        "Windows GPUI (DX11)".to_owned()
    }
    #[cfg(target_os = "macos")]
    {
        "macOS GPUI (Metal)".to_owned()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        std::env::consts::OS.to_owned()
    }
}

fn capture_window_png(out_dir: &Path, name: &str, external: bool) -> Result<(), String> {
    let png_path = out_dir.join(format!("{name}.png"));
    if external {
        let wait_path = out_dir.join(format!("{name}.wait"));
        let _ = std::fs::remove_file(&png_path);
        std::fs::write(&wait_path, std::process::id().to_string())
            .map_err(|e| format!("write {}: {e}", wait_path.display()))?;
        let deadline = Instant::now() + Duration::from_secs(60);
        while Instant::now() < deadline {
            if !wait_path.exists() && png_path.exists() {
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        return Err(format!("--external-capture timed out waiting for {name}.png"));
    }
    platform_capture::capture_own_window(&png_path)
}

#[cfg(target_os = "windows")]
mod platform_capture {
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
}

#[cfg(target_os = "macos")]
mod platform_capture {
    use std::ffi::{c_char, c_void};
    use std::path::Path;
    use std::process::Command;

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGWindowListCopyWindowInfo(option: u32, relative_to_window: u32) -> *const c_void;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFArrayGetCount(array: *const c_void) -> isize;
        fn CFArrayGetValueAtIndex(array: *const c_void, idx: isize) -> *const c_void;
        fn CFDictionaryGetValue(dict: *const c_void, key: *const c_void) -> *const c_void;
        fn CFNumberGetValue(number: *const c_void, the_type: isize, value_ptr: *mut c_void) -> u8;
        fn CFStringCreateWithCString(
            alloc: *const c_void,
            c_str: *const c_char,
            encoding: u32,
        ) -> *const c_void;
        fn CFRelease(cf: *const c_void);
    }

    const K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY: u32 = 1;
    const K_CG_NULL_WINDOW_ID: u32 = 0;
    const K_CF_NUMBER_SINT64_TYPE: isize = 4;
    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;

    fn find_own_window_id(pid: i64) -> Option<u32> {
        unsafe {
            let list = CGWindowListCopyWindowInfo(
                K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY,
                K_CG_NULL_WINDOW_ID,
            );
            if list.is_null() {
                return None;
            }
            let k_pid = CFStringCreateWithCString(
                std::ptr::null(),
                c"kCGWindowOwnerPID".as_ptr(),
                K_CF_STRING_ENCODING_UTF8,
            );
            let k_layer = CFStringCreateWithCString(
                std::ptr::null(),
                c"kCGWindowLayer".as_ptr(),
                K_CF_STRING_ENCODING_UTF8,
            );
            let k_num = CFStringCreateWithCString(
                std::ptr::null(),
                c"kCGWindowNumber".as_ptr(),
                K_CF_STRING_ENCODING_UTF8,
            );

            let mut found = None;
            let count = CFArrayGetCount(list);
            for i in 0..count {
                let dict = CFArrayGetValueAtIndex(list, i);
                if dict.is_null() {
                    continue;
                }
                let pid_ref = CFDictionaryGetValue(dict, k_pid);
                let layer_ref = CFDictionaryGetValue(dict, k_layer);
                let num_ref = CFDictionaryGetValue(dict, k_num);
                if pid_ref.is_null() || num_ref.is_null() {
                    continue;
                }
                let mut w_pid: i64 = 0;
                let mut w_layer: i64 = 0;
                let mut w_num: i64 = 0;
                if CFNumberGetValue(
                    pid_ref,
                    K_CF_NUMBER_SINT64_TYPE,
                    (&mut w_pid as *mut i64).cast(),
                ) == 0
                {
                    continue;
                }
                if !layer_ref.is_null() {
                    let _ = CFNumberGetValue(
                        layer_ref,
                        K_CF_NUMBER_SINT64_TYPE,
                        (&mut w_layer as *mut i64).cast(),
                    );
                }
                if w_pid == pid && w_layer == 0 {
                    if CFNumberGetValue(
                        num_ref,
                        K_CF_NUMBER_SINT64_TYPE,
                        (&mut w_num as *mut i64).cast(),
                    ) != 0
                        && w_num > 0
                    {
                        found = Some(w_num as u32);
                        break;
                    }
                }
            }

            if !k_pid.is_null() {
                CFRelease(k_pid);
            }
            if !k_layer.is_null() {
                CFRelease(k_layer);
            }
            if !k_num.is_null() {
                CFRelease(k_num);
            }
            CFRelease(list);
            found
        }
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct NSSize {
        width: f64,
        height: f64,
    }

    /// Switch the parity5 capture window to `NSWindowStyleMaskBorderless` so macOS WindowServer
    /// does not clip the 4 outer corners of the viewport with its native window corner mask.
    pub fn make_window_borderless(width: f64, height: f64) {
        use objc::{class, msg_send, runtime::Object, sel, sel_impl};
        unsafe {
            let app: *mut Object = msg_send![class!(NSApplication), sharedApplication];
            if app.is_null() {
                return;
            }
            let windows: *mut Object = msg_send![app, windows];
            if windows.is_null() {
                return;
            }
            let count: usize = msg_send![windows, count];
            for i in 0..count {
                let win: *mut Object = msg_send![windows, objectAtIndex: i];
                if !win.is_null() {
                    let _: () = msg_send![win, setStyleMask: 0usize];
                    let _: () = msg_send![win, setHasShadow: false];
                    let _: () = msg_send![win, setOpaque: true];
                    let _: () = msg_send![win, setContentSize: NSSize { width, height }];
                }
            }
        }
    }

    /// Attach a real AppKit `NSToolbar` with a centered `NSSegmentedControl` tab group
    /// (`BakeNativeTabToolbar`) for the active `<TabBar>` and return its inspected state.
    pub fn sync_tab_toolbar(tab_bar: &bake_host_gpui::TabBarPaint) -> Option<serde_json::Value> {
        use objc::{class, msg_send, runtime::Object, sel, sel_impl};
        use std::ffi::CString;
        if tab_bar.items.is_empty() {
            return None;
        }
        unsafe {
            let make_nsstr = |s: &str| -> *mut Object {
                let c = CString::new(s).unwrap_or_else(|_| CString::new("").unwrap());
                msg_send![class!(NSString), stringWithUTF8String: c.as_ptr()]
            };
            let toolbar_id = make_nsstr("BakeNativeTabToolbar");
            let item_id = make_nsstr("BakeNativeTabGroup");
            let toolbar: *mut Object = msg_send![class!(NSToolbar), alloc];
            let toolbar: *mut Object = msg_send![toolbar, initWithIdentifier: toolbar_id];
            if toolbar.is_null() {
                return None;
            }
            let _: () = msg_send![toolbar, setAllowsUserCustomization: false];
            let _: () = msg_send![toolbar, setDisplayMode: 1usize];

            let seg: *mut Object = msg_send![class!(NSSegmentedControl), alloc];
            let seg: *mut Object = msg_send![seg, init];
            if seg.is_null() {
                return None;
            }
            let count = tab_bar.items.len() as isize;
            let _: () = msg_send![seg, setSegmentCount: count];
            let mut selected_idx: isize = 0;
            for (i, item) in tab_bar.items.iter().enumerate() {
                let label = make_nsstr(&item.title);
                let _: () = msg_send![seg, setLabel: label forSegment: i as isize];
                if item.selected {
                    selected_idx = i as isize;
                }
            }
            let _: () = msg_send![seg, setSelectedSegment: selected_idx];

            let tb_item: *mut Object = msg_send![class!(NSToolbarItem), alloc];
            let tb_item: *mut Object = msg_send![tb_item, initWithItemIdentifier: item_id];
            if !tb_item.is_null() {
                let _: () = msg_send![tb_item, setView: seg];
            }
            let centered_set: *mut Object = msg_send![class!(NSSet), setWithObject: item_id];
            let _: () = msg_send![toolbar, setCenteredItemIdentifiers: centered_set];

            let app: *mut Object = msg_send![class!(NSApplication), sharedApplication];
            if !app.is_null() {
                let windows: *mut Object = msg_send![app, windows];
                if !windows.is_null() {
                    let wcount: usize = msg_send![windows, count];
                    if wcount > 0 {
                        let win: *mut Object = msg_send![windows, objectAtIndex: 0usize];
                        if !win.is_null() {
                            let _: () = msg_send![win, setToolbar: toolbar];
                        }
                    }
                }
            }

            let actual_segments: isize = msg_send![seg, segmentCount];
            let actual_selected: isize = msg_send![seg, selectedSegment];
            let read_centered: *mut Object = msg_send![toolbar, centeredItemIdentifiers];
            let is_centered: bool = if read_centered.is_null() {
                false
            } else {
                msg_send![read_centered, containsObject: item_id]
            };
            Some(serde_json::json!({
                "segments": actual_segments,
                "centered": is_centered,
                "selected": actual_selected,
            }))
        }
    }

    pub fn capture_own_window(path: &Path) -> Result<(), String> {
        let pid = std::process::id() as i64;
        let wid = find_own_window_id(pid)
            .ok_or_else(|| format!("no on-screen CGWindowID for pid {pid}"))?;
        let st = Command::new("screencapture")
            .args(["-x", "-o", "-l", &wid.to_string()])
            .arg(path)
            .status()
            .map_err(|e| format!("screencapture failed: {e}"))?;
        if !st.success() {
            return Err(format!("screencapture exited with {st}"));
        }
        // `screencapture` writes PNGs in the host display's color space (e.g. Display P3 on
        // MacBook screens), while Chromium captures in sRGB (`--force-color-profile=srgb`) and
        // `pngjs` compares raw RGB bytes. Match the capture to sRGB via ColorSync (`sips`).
        let srgb_profile = Path::new("/System/Library/ColorSync/Profiles/sRGB Profile.icc");
        if srgb_profile.exists() {
            let _ = Command::new("sips")
                .args(["--matchTo", "/System/Library/ColorSync/Profiles/sRGB Profile.icc"])
                .arg(path)
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
        }
        Ok(())
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
mod platform_capture {
    use std::path::Path;
    pub fn make_window_borderless(_width: f64, _height: f64) {}
    pub fn sync_tab_toolbar(_tab_bar: &bake_host_gpui::TabBarPaint) -> Option<serde_json::Value> {
        None
    }
    pub fn capture_own_window(_path: &Path) -> Result<(), String> {
        Err("window capture not implemented on this platform".into())
    }
}

struct Parity5View {
    host: Rc<RefCell<BakeDesktopHost>>,
    svg_cache: Rc<RefCell<SvgImageCache>>,
    drag_origin: Rc<RefCell<Option<(f32, f32)>>>,
    bg_dark: bool,
    _driver: Task<()>,
}

impl Parity5View {
    fn new(
        host: BakeDesktopHost,
        args: Rc<Args>,
        hbc_bytes: Vec<u8>,
        baked_bytes: Option<Vec<u8>>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let shared_media = host.shared_media_cache();
        let host = Rc::new(RefCell::new(host));
        let svg_cache = Rc::new(RefCell::new(SvgImageCache::with_shared(
            Some(args.bundle.clone()),
            shared_media,
        )));
        let scale = window.scale_factor();
        let bg_dark = args.scheme == "dark";
        let mut has_baked = false;
        {
            let mut h = host.borrow_mut();
            h.ensure_text_system(window.text_system().clone());
            h.set_environment(bg_dark, scale, false, "en-US");
            h.set_viewport(args.width, args.height, scale);
            if let Some(baked) = &baked_bytes {
                if h.load_baked_first_frame(baked, Some(&hbc_bytes)).is_ok() {
                    has_baked = true;
                }
            }
            h.commit_current();
        }
        platform_capture::make_window_borderless(args.width as f64, args.height as f64);

        let driver = cx.spawn(async move |this, cx| {
            let errors: Rc<RefCell<Vec<String>>> = Rc::new(RefCell::new(Vec::new()));
            let write_json = |name: &str, v: &Value| {
                let p = args.out.join(name);
                if let Ok(s) = serde_json::to_string_pretty(v) {
                    let _ = std::fs::write(&p, s);
                }
            };

            // Give GPUI 2 frames to paint the held snapshot (or initial frame)
            cx.background_executor().timer(Duration::from_millis(350)).await;

            if has_baked {
                if let Err(e) = capture_window_png(&args.out, "snapshot", args.external_capture) {
                    errors.borrow_mut().push(e);
                }
                let snap = json!({
                    "phase": "frame",
                    "viewport": [r3(args.width as f64), r3(args.height as f64)],
                    "window": [r3(args.width as f64), r3(args.height as f64)],
                    "scale": r3(scale as f64),
                    "colorScheme": args.scheme,
                    "os": os_label(),
                    "errors": *errors.borrow(),
                });
                write_json("snapshot.json", &snap);
            }

            // Phase 2: hydrate Hermes, adopt baked tree, and apply optional innerScroll
            let mut inner_scrolled = serde_json::Map::new();
            let boot_res = this.update(cx, |view, cx| {
                let mut h = view.host.borrow_mut();
                let source_url = args.bundle.join("app.hbc").to_string_lossy().into_owned();
                if let Err(e) = h.boot_hermes_and_eval(&hbc_bytes, &source_url) {
                    errors.borrow_mut().push(format!("boot_hermes: {e}"));
                }
                for (id, x, y) in &args.inner_scroll {
                    let tid = if id == "root" { None } else { Some(id.as_str()) };
                    if let Some((ox, oy)) = h.scroll_container_for_test(tid, *x, *y) {
                        inner_scrolled.insert(id.clone(), json!([r3(ox as f64), r3(oy as f64)]));
                    } else {
                        errors
                            .borrow_mut()
                            .push(format!("--inner-scroll: no container with data-testid {id}"));
                    }
                }
                h.flush_due_timers();
                h.flush_rafs();
                h.commit_current();
                cx.notify();
            });
            if boot_res.is_err() {
                return;
            }

            if !args.actions.is_empty() {
                cx.background_executor().timer(Duration::from_millis(120)).await;
                for act in &args.actions {
                    let _ = this.update(cx, |view, cx| {
                        let mut h = view.host.borrow_mut();
                        let res = if let Some(t) = act.get("tap").and_then(|v| v.as_str()) {
                            h.run_test_action("tap", Some(t), None)
                        } else if let Some(t) = act.get("focus").and_then(|v| v.as_str()) {
                            h.run_test_action("focus", Some(t), None)
                        } else if let Some(t) = act.get("fill").and_then(|v| v.as_str()) {
                            h.run_test_action("fill", Some(t), act.get("value").and_then(|v| v.as_str()))
                        } else if let Some(k) = act.get("key").and_then(|v| v.as_str()) {
                            h.run_test_action("key", None, Some(k))
                        } else {
                            Err(format!("unknown --actions entry: {act}"))
                        };
                        if let Err(e) = res {
                            errors.borrow_mut().push(e);
                        }
                        h.flush_due_timers();
                        h.flush_rafs();
                        h.commit_current();
                        cx.notify();
                    });
                    cx.background_executor().timer(Duration::from_millis(120)).await;
                }
            }

            // Settle async dynamic imports, WebGPU device/pipeline init + first GPU readback,
            // timers, and bundled images before capturing. Static screens finish after 2 idle ticks.
            cx.background_executor().timer(Duration::from_millis(250)).await;
            let mut idle_ticks = 0u32;
            for tick in 0..10u32 {
                let mut still_busy = false;
                let _ = this.update(cx, |view, cx| {
                    let mut h = view.host.borrow_mut();
                    if tick == 0 {
                        h.wait_for_pending_images(Duration::from_secs(5));
                    }
                    h.drain_host_commands();
                    let timers = h.flush_due_timers();
                    let rafs = h.flush_rafs();
                    h.commit_current();
                    still_busy = timers > 0 || rafs > 0 || h.has_pending_rafs();
                    cx.notify();
                });
                if still_busy {
                    idle_ticks = 0;
                } else {
                    idle_ticks += 1;
                    if idle_ticks >= 2 && tick >= 2 {
                        break;
                    }
                }
                cx.background_executor().timer(Duration::from_millis(120)).await;
            }

            if let Err(e) = capture_window_png(&args.out, "hydrated", args.external_capture) {
                errors.borrow_mut().push(e);
            }
            let _ = std::fs::copy(
                args.out.join("hydrated.png"),
                args.out.join("hydrated-screen.png"),
            );

            let dump1 = this.update(cx, |view, _cx| {
                let h = view.host.borrow();
                let tree: Value =
                    serde_json::from_str(&h.layout_dump_json()).unwrap_or_else(|_| json!({"nodes": []}));
                let phase = if h.baked_loaded { "adopted" } else { "mounted" };
                let diff_count = if h.baked_loaded { h.views_created_on_adopt } else { 0 };
                let mut obj = json!({
                    "phase": phase,
                    "viewport": [r3(args.width as f64), r3(args.height as f64)],
                    "window": [r3(args.width as f64), r3(args.height as f64)],
                    "scale": r3(scale as f64),
                    "colorScheme": args.scheme,
                    "os": os_label(),
                    "tree": tree,
                    "launch": {
                        "phase": phase,
                        "matched": h.views_before_hermes,
                        "viewsCreated": h.views_created_on_adopt,
                        "detail": if diff_count == 0 { "adopted".to_owned() } else { format!("{diff_count} views created on adopt") }
                    },
                    "adoption": {
                        "visible_differences": diff_count,
                        "check": if diff_count > 0 { format!("{diff_count} view(s) created on adopt") } else { String::new() }
                    },
                    "errors": *errors.borrow(),
                });
                if !inner_scrolled.is_empty() {
                    obj["innerScrolled"] = Value::Object(inner_scrolled.clone());
                }
                #[cfg(target_os = "windows")]
                if let Some(hdr) = h.chrome_headers().first() {
                    if hdr.bounds.h > 0.0 {
                        let bh = r3(hdr.bounds.h as f64);
                        obj["header"] = json!({
                            "title": hdr.title,
                            "subtitle": hdr.subtitle,
                            "largeTitle": hdr.large_title,
                        });
                        obj["navigationBar"] = json!({
                            "frame": [0.0, 0.0, r3(hdr.bounds.w as f64), bh],
                        });
                        obj["viewportInWindow"] = json!([
                            0.0,
                            bh,
                            r3(args.width as f64),
                            r3((args.height as f64 - bh).max(0.0)),
                        ]);
                    }
                }
                if let Some(tb) = h.chrome_tab_bars().first() {
                    let ids: Vec<String> = tb.items.iter().map(|it| it.id.clone()).collect();
                    let sel = tb
                        .items
                        .iter()
                        .find(|it| it.selected)
                        .map(|it| it.id.clone())
                        .unwrap_or_default();
                    obj["coreTabBar"] = json!({
                        "items": ids,
                        "selected": sel,
                    });
                    if let Some(toolbar_state) = platform_capture::sync_tab_toolbar(tb) {
                        obj["tabToolbar"] = toolbar_state;
                    }
                }
                obj
            });
            if let Ok(d1) = dump1 {
                write_json("hydrated.json", &d1);
            }

            // Phase 3: 400ms later, capture again for determinism & stillness check
            cx.background_executor().timer(Duration::from_millis(400)).await;
            if let Err(e) = capture_window_png(&args.out, "hydrated-again", args.external_capture) {
                errors.borrow_mut().push(e);
            }
            let dump2 = this.update(cx, |view, _cx| {
                let h = view.host.borrow();
                let tree: Value =
                    serde_json::from_str(&h.layout_dump_json()).unwrap_or_else(|_| json!({"nodes": []}));
                let phase = if h.baked_loaded { "adopted" } else { "mounted" };
                json!({
                    "phase": phase,
                    "viewport": [r3(args.width as f64), r3(args.height as f64)],
                    "window": [r3(args.width as f64), r3(args.height as f64)],
                    "scale": r3(scale as f64),
                    "colorScheme": args.scheme,
                    "os": os_label(),
                    "tree": tree,
                    "errors": *errors.borrow(),
                })
            });
            if let Ok(d2) = dump2 {
                write_json("hydrated-again.json", &d2);
            }

            let _ = cx.update(|cx| cx.quit());
        });

        Self {
            host,
            svg_cache,
            drag_origin: Rc::new(RefCell::new(None)),
            bg_dark,
            _driver: driver,
        }
    }
}

impl Render for Parity5View {
    fn render(&mut self, window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        // A draw can schedule another frame to present its asynchronous GPU readback.
        let mut host = self.host.borrow_mut();
        if host.flush_rafs() > 0 {
            host.commit_current();
        }
        if host.has_pending_rafs() {
            window.request_animation_frame();
        }
        let bg = if self.bg_dark {
            rgba(0x000000FF)
        } else {
            rgba(0xFFFFFFFF)
        };
        div()
            .size_full()
            .overflow_hidden()
            .bg(bg)
            .child(BakeGpuiRootElement {
                host: self.host.clone(),
                svg_cache: self.svg_cache.clone(),
                drag_origin: self.drag_origin.clone(),
                focus_handle: None,
                ime_register: None,
            })
    }
}

fn main() {
    let args = match parse_args() {
        Ok(a) => Rc::new(a),
        Err(e) => {
            eprintln!("bakenative-parity5: {e}");
            std::process::exit(1);
        }
    };
    if let Err(e) = std::fs::create_dir_all(&args.out) {
        eprintln!("bakenative-parity5: create {}: {e}", args.out.display());
        std::process::exit(1);
    }

    let hbc_path = args.bundle.join("app.hbc");
    let hbc_bytes = std::fs::read(&hbc_path).unwrap_or_else(|e| {
        eprintln!("bakenative-parity5: read {}: {e}", hbc_path.display());
        std::process::exit(1);
    });
    let baked_bytes = std::fs::read(args.bundle.join("frame.baked"))
        .or_else(|_| std::fs::read(args.bundle.join("app.baked")))
        .ok();
    if args.a11y_only {
        let mut host = BakeDesktopHost::new(args.width, args.height, 1.0);
        host.set_bundle_dir(Some(args.bundle.clone()));
        host.set_default_font_family(Some(args.font.clone()), true);
        host.set_environment(args.scheme == "dark", 1.0, false, "en-US");
        host.set_viewport(args.width, args.height, 1.0);
        host.set_external_chrome(true, true);
        host.try_load_sibling_css(&args.bundle);
        if let Some(baked) = &baked_bytes {
            let _ = host.load_baked_first_frame(baked, Some(&hbc_bytes));
        }
        let source_url = args.bundle.join("app.hbc").to_string_lossy().into_owned();
        if let Err(e) = host.boot_hermes_and_eval(&hbc_bytes, &source_url) {
            eprintln!("bakenative-parity5 --a11y-only: boot_hermes failed: {e}");
            std::process::exit(1);
        }
        // Drain deferred lazy-chunk hydration timers (baked-tree bootloaders schedule
        // `setTimeout(wake, 1)` so the main chunk loads on the next tick) and post-hydration
        // RAF/layout passes before dumping the a11y tree.
        for _ in 0..8 {
            host.drain_host_commands();
            let timers = host.flush_due_timers();
            let rafs = host.flush_rafs();
            host.commit_current();
            if timers > 0 || rafs > 0 || host.has_pending_rafs() {
                continue;
            }
            if let Some(ms) = host.ms_until_next_timer() {
                if ms <= 50.0 {
                    std::thread::sleep(Duration::from_millis((ms.ceil() as u64).max(1) + 1));
                    continue;
                }
            }
            break;
        }
        for act in &args.actions {
            let res = if let Some(t) = act.get("tap").and_then(|v| v.as_str()) {
                host.run_test_action("tap", Some(t), None)
            } else if let Some(t) = act.get("focus").and_then(|v| v.as_str()) {
                host.run_test_action("focus", Some(t), None)
            } else if let Some(t) = act.get("fill").and_then(|v| v.as_str()) {
                host.run_test_action("fill", Some(t), act.get("value").and_then(|v| v.as_str()))
            } else if let Some(k) = act.get("key").and_then(|v| v.as_str()) {
                host.run_test_action("key", None, Some(k))
            } else {
                Ok(())
            };
            if let Err(e) = res {
                eprintln!("bakenative-parity5 --a11y-only action error: {e}");
            }
            host.flush_due_timers();
            host.flush_rafs();
            host.commit_current();
        }
        fn flatten_host(n: &bake_host_gpui::a11y::DesktopA11yNode, out: &mut Vec<Value>) {
            out.push(json!({
                "id": n.node_key,
                "role": n.role,
                "name": n.label,
                "testId": n.test_id,
                "children": n.children.iter().map(|c| c.node_key).collect::<Vec<_>>(),
            }));
            for c in &n.children {
                flatten_host(c, out);
            }
        }
        fn with_ids(n: &bake_host_gpui::a11y::DesktopA11yNode) -> Value {
            let mut v = n.to_json_value();
            if let Some(m) = v.as_object_mut() {
                m.insert("id".into(), json!(n.node_key));
                m.insert(
                    "children".into(),
                    Value::Array(n.children.iter().map(with_ids).collect()),
                );
            }
            v
        }
        let tree = host.a11y_tree();
        let mut flat = Vec::new();
        let root_val = if let Some(t) = &tree {
            flatten_host(t, &mut flat);
            with_ids(t)
        } else {
            json!({ "id": 0, "role": "generic", "name": "", "children": [] })
        };
        let payload = json!({
            "core": { "root": root_val },
            "host": flat,
        });
        let p = args.out.join("a11y.json");
        if let Err(e) = std::fs::write(&p, serde_json::to_string_pretty(&payload).unwrap_or_default()) {
            eprintln!("bakenative-parity5 --a11y-only: write {}: {e}", p.display());
            std::process::exit(1);
        }
        return;
    }
    let fonts = load_bundle_fonts(&args.bundle);
    let ellipsis_cmap_glyph = fonts
        .iter()
        .find_map(|b| bake_host_gpui::host::ttf_cmap_glyph_id(b, '\u{2026}'));

    let app_args = args.clone();
    Application::new().run(move |cx: &mut App| {
        if !fonts.is_empty() {
            if let Err(e) = cx.text_system().add_fonts(fonts) {
                eprintln!("bakenative-parity5: add_fonts failed: {e:?}");
            }
        }
        let mut host = BakeDesktopHost::new(app_args.width, app_args.height, 1.0);
        host.set_bundle_dir(Some(app_args.bundle.clone()));
        host.set_default_font_family(Some(app_args.font.clone()), true);
        host.set_ellipsis_cmap_glyph(ellipsis_cmap_glyph);
        host.set_environment(app_args.scheme == "dark", 1.0, false, "en-US");
        #[cfg(target_os = "macos")]
        host.set_external_chrome(true, true);
        host.try_load_sibling_css(&app_args.bundle);

        let bounds = Bounds {
            origin: point(px(40.0), px(40.0)),
            size: size(px(app_args.width), px(app_args.height)),
        };
        let win_args = app_args.clone();
        let _ = cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                titlebar: None,
                window_decorations: Some(WindowDecorations::Client),
                focus: false,
                show: true,
                ..Default::default()
            },
            move |window, cx| {
                cx.new(|cx| Parity5View::new(host, win_args, hbc_bytes, baked_bytes, window, cx))
            },
        );
    });
}
