//! Optional per-module pixel stream for custom views in dynamically linked desktop apps.
//! All four functions run synchronously on the UI thread. The library outlives each mount.
use std::ffi::{CStr, c_void};
use std::ptr::NonNull;

pub(crate) type Emit = unsafe extern "C" fn(*mut c_void, u64, u32, u32, *const u8, usize);
pub(crate) type Open = unsafe extern "C" fn(*const u8, usize) -> *mut c_void;
pub(crate) type Read = unsafe extern "C" fn(*mut c_void, u64, *mut c_void, Emit) -> u32;
pub(crate) type Close = unsafe extern "C" fn(*mut c_void);

#[derive(Clone, Copy)]
pub(crate) struct Provider {
    open: Open,
    read: Read,
    close: Close,
}

impl Provider {
    /// The loader guarantees C signatures and process-lifetime symbols.
    pub(crate) unsafe fn load(
        module: &str,
        symbol: impl Fn(&[u8]) -> Result<*mut c_void, String>,
    ) -> Result<Option<(String, Self)>, String> {
        let get = |part| symbol(format!("bake_surface_{module}_v1_{part}\0").as_bytes());
        let Ok(name) = get("name") else {
            return Ok(None);
        };
        let name: unsafe extern "C" fn() -> *const std::ffi::c_char =
            unsafe { std::mem::transmute(name) };
        let name = unsafe { Self::view_name(module, name) }?;
        Ok(Some((
            name,
            Self {
                open: unsafe { std::mem::transmute::<*mut c_void, Open>(get("open")?) },
                read: unsafe { std::mem::transmute::<*mut c_void, Read>(get("read")?) },
                close: unsafe { std::mem::transmute::<*mut c_void, Close>(get("close")?) },
            },
        )))
    }

    pub(crate) unsafe fn view_name(
        module: &str,
        name: unsafe extern "C" fn() -> *const std::ffi::c_char,
    ) -> Result<String, String> {
        let ptr = unsafe { name() };
        if ptr.is_null() {
            return Err(format!("{module}: null surface name"));
        }
        let name = unsafe { CStr::from_ptr(ptr) }
            .to_str()
            .map_err(|e| e.to_string())?;
        if name.is_empty() {
            return Err(format!("{module}: empty surface name"));
        }
        Ok(name.to_owned())
    }

    pub(crate) fn linked(open: Open, read: Read, close: Close) -> Self {
        Self { open, read, close }
    }

    pub(crate) fn mount(self, props: &str) -> Option<Mount> {
        let raw = NonNull::new(unsafe { (self.open)(props.as_ptr(), props.len()) })?;
        Some(Mount {
            raw,
            api: self,
            sequence: 0,
        })
    }
}

pub(crate) struct Mount {
    raw: NonNull<c_void>,
    api: Provider,
    sequence: u64,
}

impl Drop for Mount {
    fn drop(&mut self) {
        unsafe { (self.api.close)(self.raw.as_ptr()) }
    }
}

pub(crate) struct Frame {
    pub width: u32,
    pub height: u32,
    pub bgra: Vec<u8>,
}

#[derive(Default)]
pub(crate) struct Update {
    pub frame: Option<Frame>,
    pub clear: bool,
    pub again: bool,
}

struct Receiver {
    sequence: u64,
    frame: Option<Frame>,
}

// The producer lends tightly packed BGRA bytes only during this call. Neither side
// retains a pointer into the other's allocator.
unsafe extern "C" fn receive(
    ctx: *mut c_void,
    seq: u64,
    width: u32,
    height: u32,
    ptr: *const u8,
    len: usize,
) {
    let pixels = u64::from(width) * u64::from(height);
    if ctx.is_null()
        || ptr.is_null()
        // GPUI's Metal and DirectX atlases limit each axis separately.
        || width > 16_384
        || height > 16_384
        || !(1..=32_000_000).contains(&pixels)
        || len != pixels as usize * 4
    {
        return;
    }
    let recv = unsafe { &mut *ctx.cast::<Receiver>() };
    if recv.frame.is_some() || seq == 0 || seq == recv.sequence {
        return;
    }
    let bgra = unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec();
    recv.frame = Some(Frame {
        width,
        height,
        bgra,
    });
    recv.sequence = seq;
}

impl Mount {
    pub(crate) fn update(&mut self) -> Update {
        let mut recv = Receiver {
            sequence: self.sequence,
            frame: None,
        };
        let flags = unsafe {
            (self.api.read)(
                self.raw.as_ptr(),
                self.sequence,
                std::ptr::from_mut(&mut recv).cast(),
                receive,
            )
        };
        let clear = flags & 2 != 0;
        self.sequence = if clear && recv.frame.is_none() {
            0
        } else {
            recv.sequence
        };
        Update {
            frame: recv.frame,
            clear,
            again: flags & 1 != 0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    thread_local! { static CLOSED:Cell<usize>=const { Cell::new(0) }; }
    unsafe extern "C" fn open(_: *const u8, n: usize) -> *mut c_void {
        if n == 0 {
            return std::ptr::null_mut();
        }
        Box::into_raw(Box::new(0u32)).cast()
    }
    unsafe extern "C" fn read(p: *mut c_void, seq: u64, ctx: *mut c_void, emit: Emit) -> u32 {
        let step = unsafe { &mut *p.cast::<u32>() };
        *step += 1;
        let pixel = [9, 8, 7, 255];
        if *step == 3 {
            return 2;
        }
        if *step == 4 && seq != 0 {
            return 0;
        }
        unsafe {
            emit(ctx, 1, u32::MAX, u32::MAX, pixel.as_ptr(), 4);
            emit(ctx, 1, 1, 1, pixel.as_ptr(), 3);
            emit(ctx, 1, 1, 1, pixel.as_ptr(), 4);
        }
        1
    }
    unsafe extern "C" fn close(p: *mut c_void) {
        drop(unsafe { Box::from_raw(p.cast::<u32>()) });
        CLOSED.with(|c| c.set(c.get() + 1));
    }
    #[test]
    fn mounted_frames_validate_lengths_reuse_clear_and_release() {
        let provider = Provider { open, read, close };
        assert!(provider.mount("").is_none());
        let mut mount = provider.mount("{}").unwrap();
        let first = mount.update();
        assert!(first.again);
        let frame = first.frame.unwrap();
        assert_eq!((frame.width, frame.height), (1, 1));
        assert_eq!(frame.bgra, [9, 8, 7, 255]);
        assert!(mount.update().frame.is_none());
        assert!(mount.update().clear);
        assert!(mount.update().frame.is_some());
        drop(mount);
        CLOSED.with(|c| assert_eq!(c.get(), 1));
    }
    #[test]
    fn frame_edges_must_fit_the_atlas_before_accepting_a_sequence() {
        let bytes = vec![7; 16_385 * 4];
        for (width, height) in [(16_385, 1), (1, 16_385)] {
            let mut recv = Receiver { sequence: 8, frame: None };
            let ctx = std::ptr::from_mut(&mut recv).cast();
            unsafe { receive(ctx, 9, width, height, bytes.as_ptr(), bytes.len()) };
            assert!(recv.frame.is_none());
            assert_eq!(recv.sequence, 8);
            unsafe { receive(ctx, 9, width.min(16_384), height.min(16_384), bytes.as_ptr(), bytes.len() - 4) };
            assert!(recv.frame.is_some());
            assert_eq!(recv.sequence, 9);
        }
    }

    #[test]
    fn plugins_without_surfaces_need_no_new_symbols() {
        let result = unsafe { Provider::load("Player", |_| Err("missing".into())) };
        assert!(matches!(result, Ok(None)));
    }
}
