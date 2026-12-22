//! The pixels of a window's client area, written as a PNG.

use std::path::Path;

use serde_json::json;
use windows::Win32::Foundation::{HWND, LPARAM, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{DWMWA_EXTENDED_FRAME_BOUNDS, DwmFlush, DwmGetWindowAttribute};
use windows::Win32::Graphics::Gdi::{
    BI_RGB, BITMAPINFO, BITMAPINFOHEADER, BitBlt, CreateCompatibleDC, CreateDIBSection, DIB_RGB_COLORS, DeleteDC, DeleteObject, GetDC,
    HDC, ReleaseDC, SRCCOPY, SelectObject,
};
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_ContainerFormatPng, GUID_WICPixelFormat32bppBGRA, IWICImagingFactory, WICBitmapEncoderNoCache,
};
use windows::Win32::Storage::Xps::{PRINT_WINDOW_FLAGS, PrintWindow};
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
use windows::Win32::UI::WindowsAndMessaging::{
    GUI_INMENUMODE, GUI_POPUPMENUMODE, GUITHREADINFO, GetGUIThreadInfo, GetWindowRect,
    GetWindowThreadProcessId, IsIconic, SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_NULL,
};
use windows::core::{GUID, HSTRING};

use super::{composed, window};
use crate::geometry::{crop_pixels, crop_within, frame_origin, lit_share, rect_px};
use crate::protocol::{Reply, Request};

/// Include what the window draws with DirectX (a swap chain), which a plain `PrintWindow` misses.
const PW_RENDERFULLCONTENT: u32 = 2;
const GENERIC_WRITE: u32 = 0x4000_0000;
/// How long a window has to take a message before its thread counts as not answering.
const ANSWER_MS: u32 = 250;

/// Top-down BGRA pixels.
struct Image {
    width: u32,
    height: u32,
    pixels: Vec<u8>,
}

/// `capture`: the window's client area, or the `rect` of it, as a PNG at `out`.
pub fn capture(request: &Request) -> Reply {
    let hwnd = window::of(request)?;
    let out = request.text("out")?;
    let rect = request.rect("rect")?;
    if unsafe { IsIconic(hwnd) }.as_bool() {
        return Err("the window is minimized: it has no pixels to capture".into());
    }
    unsafe {
        // Wait for the compositor to show the frame the window last drew.
        let _ = DwmFlush();
    }
    let (image, method) = match request.opt_text("method")? {
        Some("window") => (rendered(hwnd)?, "window"),
        Some("composed") => (composed(hwnd)?, "composed"),
        Some("screen") => (on_screen(hwnd)?, "screen"),
        Some(other) => return Err(format!("`method`: {other:?} is not window, composed or screen").into()),
        // `PrintWindow` waits for the window's thread: one that is busy or stopped is read from
        // the compositor, and from the screen where the compositor gives no frames.
        None if !answers(hwnd) => match composed(hwnd) {
            Ok(image) => (image, "composed"),
            Err(error) => (on_screen(hwnd).map_err(|_| error)?, "screen"),
        },
        // A native Win32 popup menu (`#32768`) is a separate top-level window above `hwnd`, so
        // `PrintWindow(hwnd)` omits it; read the screen pixels while menu mode is active.
        None if in_menu_mode(hwnd) => match on_screen(hwnd) {
            Ok(image) if lit_share(&image.pixels) > 0.0 => (image, "screen"),
            _ => (rendered(hwnd)?, "window"),
        },
        None => {
            let window = rendered(hwnd);
            // A swap chain can print as black: the screen then has the pixels, if it shows them.
            match (&window, on_screen_if_black(hwnd, &window)) {
                (_, Some(screen)) => (screen, "screen"),
                _ => (window?, "window"),
            }
        }
    };
    let image = match rect {
        Some(rect) => part(&image, rect_px(rect, window::scale(hwnd))).ok_or("`rect`: no part of it is in the window's client area")?,
        None => image,
    };
    write_png(Path::new(out), &image).map_err(|e| format!("could not write the PNG {out}: {e}"))?;
    Ok(json!({
        "width": image.width,
        "height": image.height,
        "scale": window::scale(hwnd),
        "nonBlack": lit_share(&image.pixels),
        "method": method,
    }))
}

/// The part of `image` inside `rect` (x, y, width, height in pixels); none when they do not meet.
fn part(image: &Image, rect: (i32, i32, i32, i32)) -> Option<Image> {
    let crop = crop_within((image.width, image.height), rect)?;
    Some(Image { width: crop.2, height: crop.3, pixels: crop_pixels(&image.pixels, image.width, crop) })
}

/// The screen's pixels for the window, when its own rendering failed or is all black and the
/// screen's is not.
fn on_screen_if_black(hwnd: HWND, window: &Result<Image, String>) -> Option<Image> {
    if window.as_ref().is_ok_and(|image| lit_share(&image.pixels) > 0.0) {
        return None;
    }
    on_screen(hwnd).ok().filter(|image| lit_share(&image.pixels) > 0.0)
}

/// What the window renders (`PrintWindow`), cropped to its client area: other windows on top of
/// it and the pointer are not in the pixels.
fn rendered(hwnd: HWND) -> Result<Image, String> {
    let mut frame = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut frame) }.map_err(|e| format!("GetWindowRect: {e}"))?;
    let (width, height) = ((frame.right - frame.left).max(0) as u32, (frame.bottom - frame.top).max(0) as u32);
    let pixels = paint(width, height, |memory, _| unsafe { PrintWindow(hwnd, memory, PRINT_WINDOW_FLAGS(PW_RENDERFULLCONTENT)) }.as_bool())
        .map_err(|e| format!("PrintWindow: {e}"))?;
    let (origin, size) = (window::client_origin(hwnd), window::client_size(hwnd));
    let crop = crop_within((width, height), (origin.0 - frame.left, origin.1 - frame.top, size.0, size.1))
        .ok_or("the window has no client area to capture")?;
    Ok(Image { width: crop.2, height: crop.3, pixels: crop_pixels(&pixels, width, crop) })
}

/// Whether `hwnd`'s UI thread is currently tracking a native Win32 popup menu.
fn in_menu_mode(hwnd: HWND) -> bool {
    let tid = unsafe { GetWindowThreadProcessId(hwnd, None) };
    if tid == 0 {
        return false;
    }
    let mut info = GUITHREADINFO {
        cbSize: size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    if unsafe { GetGUIThreadInfo(tid, &mut info) }.is_err() {
        return false;
    }
    (info.flags & (GUI_INMENUMODE | GUI_POPUPMENUMODE)).0 != 0
}

/// Whether the window's thread takes messages now.
fn answers(hwnd: HWND) -> bool {
    unsafe { SendMessageTimeoutW(hwnd, WM_NULL, WPARAM(0), LPARAM(0), SMTO_ABORTIFHUNG, ANSWER_MS, None) }.0 != 0
}

/// What the compositor shows of the window (Windows.Graphics.Capture), cropped to its client
/// area: other windows on top of it are not in the pixels, and its thread is not asked.
fn composed(hwnd: HWND) -> Result<Image, String> {
    let frame = composed::frame(hwnd)?;
    let (mut drawn, mut whole) = (RECT::default(), RECT::default());
    unsafe {
        let _ = DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, (&raw mut drawn).cast(), size_of::<RECT>() as u32);
        let _ = GetWindowRect(hwnd, &mut whole);
    }
    let edges = |r: RECT| (r.left, r.top, r.right, r.bottom);
    let origin = frame_origin((frame.width, frame.height), &[edges(drawn), edges(whole)]).ok_or_else(|| {
        format!(
            "the compositor's frame is {}x{}: neither the window as drawn ({}x{}) nor its rectangle ({}x{})",
            frame.width,
            frame.height,
            drawn.right - drawn.left,
            drawn.bottom - drawn.top,
            whole.right - whole.left,
            whole.bottom - whole.top
        )
    })?;
    let (client, size) = (window::client_origin(hwnd), window::client_size(hwnd));
    let crop = crop_within((frame.width, frame.height), (client.0 - origin.0, client.1 - origin.1, size.0, size.1))
        .ok_or("the window has no client area to capture")?;
    Ok(Image { width: crop.2, height: crop.3, pixels: crop_pixels(&frame.pixels, frame.width, crop) })
}

/// What the screen shows where the window's client area is: right only while the window is
/// visible and nothing covers it.
fn on_screen(hwnd: HWND) -> Result<Image, String> {
    let (origin, size) = (window::client_origin(hwnd), window::client_size(hwnd));
    let (width, height) = (size.0.max(0) as u32, size.1.max(0) as u32);
    let pixels = paint(width, height, |memory, screen| {
        unsafe { BitBlt(memory, 0, 0, size.0, size.1, Some(screen), origin.0, origin.1, SRCCOPY) }.is_ok()
    })
    .map_err(|e| format!("screen capture: {e}"))?;
    Ok(Image { width, height, pixels })
}

/// The pixels `draw` leaves in a `width` x `height` bitmap. `draw` gets the bitmap's device
/// context and the screen's, and says whether it drew.
fn paint(width: u32, height: u32, draw: impl FnOnce(HDC, HDC) -> bool) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 {
        return Err("the window is empty".to_owned());
    }
    unsafe {
        let screen = GetDC(None);
        let memory = CreateCompatibleDC(Some(screen));
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width as i32,
                // Negative: the first row is the top one.
                biHeight: -(height as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        let result = match CreateDIBSection(Some(memory), &info, DIB_RGB_COLORS, &mut bits, None, 0) {
            Ok(bitmap) => {
                let previous = SelectObject(memory, bitmap.into());
                let drew = draw(memory, screen);
                let pixels = std::slice::from_raw_parts(bits as *const u8, (width * height * 4) as usize).to_vec();
                SelectObject(memory, previous);
                let _ = DeleteObject(bitmap.into());
                if drew { Ok(pixels) } else { Err("the window did not draw".to_owned()) }
            }
            Err(e) => Err(format!("no bitmap of {width}x{height}: {e}")),
        };
        let _ = DeleteDC(memory);
        ReleaseDC(None, screen);
        result
    }
}

/// Write the image as an opaque PNG with WIC. COM is initialized on this thread.
fn write_png(path: &Path, image: &Image) -> windows::core::Result<()> {
    let mut opaque = image.pixels.clone();
    for pixel in opaque.chunks_exact_mut(4) {
        pixel[3] = 255;
    }
    unsafe {
        let factory: IWICImagingFactory = CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
        let stream = factory.CreateStream()?;
        stream.InitializeFromFilename(&HSTRING::from(path.as_os_str()), GENERIC_WRITE)?;
        let encoder = factory.CreateEncoder(&GUID_ContainerFormatPng, std::ptr::null())?;
        encoder.Initialize(&stream, WICBitmapEncoderNoCache)?;
        let mut frame = None;
        encoder.CreateNewFrame(&mut frame, std::ptr::null_mut())?;
        let frame = frame.ok_or_else(windows::core::Error::empty)?;
        frame.Initialize(None)?;
        frame.SetSize(image.width, image.height)?;
        let mut format: GUID = GUID_WICPixelFormat32bppBGRA;
        frame.SetPixelFormat(&mut format)?;
        frame.WritePixels(image.height, image.width * 4, &opaque)?;
        frame.Commit()?;
        encoder.Commit()?;
    }
    Ok(())
}
