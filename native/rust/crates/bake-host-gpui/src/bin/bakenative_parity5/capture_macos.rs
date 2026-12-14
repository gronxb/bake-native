//! macOS window borderless setup, native AppKit tab toolbar attachment, and CGWindowID
//! `screencapture` + ColorSync sRGB matching.

#![allow(unexpected_cfgs)]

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
