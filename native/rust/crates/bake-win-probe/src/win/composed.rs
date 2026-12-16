//! What the compositor shows of a window (Windows.Graphics.Capture): the frame it composes from,
//! which other windows on top are not in, and which needs nothing from the window's own thread.
//! The compositor rounds a window's corners and the frame has them cut off, so the corners are
//! squared while the frame is taken: the pixels are then the ones the window drew.

use std::time::{Duration, Instant};

use windows::Graphics::Capture::{Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Win32::Foundation::{HMODULE, HWND};
use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE, D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP};
use windows::Win32::Graphics::Direct3D11::{
    D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAP_READ, D3D11_MAPPED_SUBRESOURCE, D3D11_SDK_VERSION,
    D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING, D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D,
};
use windows::Win32::Graphics::Dwm::{
    DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DwmFlush, DwmGetWindowAttribute, DwmSetWindowAttribute,
};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::System::WinRT::Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
use windows::core::{Error, Interface, Result, factory};

/// How long the compositor has to hand over the frame it already shows.
const FIRST_FRAME: Duration = Duration::from_secs(3);

/// Top-down BGRA pixels of the whole window, frame and title bar included.
pub struct Frame {
    pub width: u32,
    pub height: u32,
    pub pixels: Vec<u8>,
}

/// The frame the compositor shows of the window now, with square corners.
pub fn frame(hwnd: HWND) -> std::result::Result<Frame, String> {
    let _square = SquareCorners::of(hwnd);
    grab(hwnd).map_err(|e| format!("Windows.Graphics.Capture: {e}"))
}

/// The window's corners left square for as long as this lives, then as they were.
struct SquareCorners {
    hwnd: HWND,
    before: i32,
}

impl SquareCorners {
    /// None where the corners are square already, or Windows rounds none (before Windows 11).
    fn of(hwnd: HWND) -> Option<Self> {
        let mut before = 0i32;
        unsafe {
            DwmGetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, (&raw mut before).cast(), size_of::<i32>() as u32).ok()?;
            if before == DWMWCP_DONOTROUND.0 {
                return None;
            }
            set_corners(hwnd, DWMWCP_DONOTROUND.0).ok()?;
            // The compositor shows the change with its next frame.
            let _ = DwmFlush();
        }
        Some(Self { hwnd, before })
    }
}

impl Drop for SquareCorners {
    fn drop(&mut self) {
        let _ = unsafe { set_corners(self.hwnd, self.before) };
    }
}

unsafe fn set_corners(hwnd: HWND, preference: i32) -> Result<()> {
    unsafe { DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, (&raw const preference).cast(), size_of::<i32>() as u32) }
}

fn grab(hwnd: HWND) -> Result<Frame> {
    let (device, context) = device()?;
    let dxgi: IDXGIDevice = device.cast()?;
    let shared: IDirect3DDevice = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi) }?.cast()?;
    let item: GraphicsCaptureItem = unsafe { factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?.CreateForWindow(hwnd) }?;
    let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&shared, DirectXPixelFormat::B8G8R8A8UIntNormalized, 1, item.Size()?)?;
    let session = pool.CreateCaptureSession(&item)?;
    // Neither the pointer nor the capture border belongs to the window. An older Windows has
    // neither switch, and draws its border around the window, not in the frame.
    let _ = session.SetIsCursorCaptureEnabled(false);
    let _ = session.SetIsBorderRequired(false);
    session.StartCapture()?;
    let read = first_frame(&pool).and_then(|frame| pixels(&device, &context, &frame));
    let _ = session.Close();
    let _ = pool.Close();
    read
}

/// A Direct3D device to read frames with: the graphics card's, or the software one without a card.
fn device() -> Result<(ID3D11Device, ID3D11DeviceContext)> {
    let create = |driver: D3D_DRIVER_TYPE| {
        let (mut device, mut context) = (None, None);
        unsafe {
            D3D11CreateDevice(
                None,
                driver,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
        }?;
        device.zip(context).ok_or_else(Error::empty)
    };
    create(D3D_DRIVER_TYPE_HARDWARE).or_else(|_| create(D3D_DRIVER_TYPE_WARP))
}

/// The first frame of a capture: what the window shows already, so it comes without a redraw.
fn first_frame(pool: &Direct3D11CaptureFramePool) -> Result<Direct3D11CaptureFrame> {
    let deadline = Instant::now() + FIRST_FRAME;
    loop {
        match pool.TryGetNextFrame() {
            Ok(frame) => return Ok(frame),
            Err(error) if Instant::now() >= deadline => return Err(error),
            Err(_) => std::thread::sleep(Duration::from_millis(5)),
        }
    }
}

/// The frame's texture, copied to memory this process can read.
fn pixels(device: &ID3D11Device, context: &ID3D11DeviceContext, frame: &Direct3D11CaptureFrame) -> Result<Frame> {
    let texture: ID3D11Texture2D = unsafe { frame.Surface()?.cast::<IDirect3DDxgiInterfaceAccess>()?.GetInterface() }?;
    let content = frame.ContentSize()?;
    unsafe {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        texture.GetDesc(&mut desc);
        desc.Usage = D3D11_USAGE_STAGING;
        desc.BindFlags = 0;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
        desc.MiscFlags = 0;
        let mut staging = None;
        device.CreateTexture2D(&desc, None, Some(&mut staging))?;
        let staging = staging.ok_or_else(Error::empty)?;
        context.CopyResource(&staging, &texture);
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        context.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
        // The texture is as large as the window was when the capture began; the content is what
        // the window is now.
        let (width, height) = ((content.Width.max(0) as u32).min(desc.Width), (content.Height.max(0) as u32).min(desc.Height));
        let mut pixels = Vec::with_capacity((width * height * 4) as usize);
        for row in 0..height {
            let start = mapped.pData.cast::<u8>().add((row * mapped.RowPitch) as usize);
            pixels.extend_from_slice(std::slice::from_raw_parts(start, (width * 4) as usize));
        }
        context.Unmap(&staging, 0);
        Ok(Frame { width, height, pixels })
    }
}
