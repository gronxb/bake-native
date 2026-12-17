// ScreenUtils on Windows: kernel32 PowerCreateRequest / PowerSetRequest / PowerClearRequest for
// process-scoped display keep-awake and user32 GetSystemMetrics for display orientation.
// Spec: ScreenUtils.native.ts next to this file. Copied into the app by `bake add screen-utils`
// (registry/modules/screen-utils); the app owns it.

use std::sync::{Arc, Mutex};

use crate::screen_utils_spec::*;
use bake_runtime::modules::{ModuleError, Subscription};

trait ScreenBackend: Send + Sync {
    fn acquire_keep_awake(&self) -> Result<Box<dyn Send>, ModuleError>;
    fn release_keep_awake(&self, handle: Box<dyn Send>);
    fn screen_dimensions(&self) -> (i32, i32);
}

struct Win32Backend;

impl ScreenBackend for Win32Backend {
    fn acquire_keep_awake(&self) -> Result<Box<dyn Send>, ModuleError> {
        Ok(Box::new(win32::acquire_keep_awake()?))
    }

    fn release_keep_awake(&self, handle: Box<dyn Send>) {
        // Handle drops via its Drop impl or explicit release.
        drop(handle);
    }

    fn screen_dimensions(&self) -> (i32, i32) {
        win32::screen_dimensions()
    }
}

pub struct ScreenUtilsModule {
    power_request: Mutex<Option<Box<dyn Send>>>,
    backend: Arc<dyn ScreenBackend>,
}

impl Default for ScreenUtilsModule {
    fn default() -> Self {
        Self::with_backend(Arc::new(Win32Backend))
    }
}

impl ScreenUtilsModule {
    fn with_backend(backend: Arc<dyn ScreenBackend>) -> Self {
        Self {
            power_request: Mutex::new(None),
            backend,
        }
    }
}

impl Drop for ScreenUtilsModule {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.power_request.lock() {
            if let Some(handle) = guard.take() {
                self.backend.release_keep_awake(handle);
            }
        }
    }
}

fn orientation_from_dimensions(w: i32, h: i32) -> ScreenOrientation {
    if w <= 0 || h <= 0 {
        ScreenOrientation::Unknown
    } else if w >= h {
        ScreenOrientation::LandscapeLeft
    } else {
        ScreenOrientation::Portrait
    }
}

impl ScreenUtilsSpec for ScreenUtilsModule {
    fn set_keep_awake(&self, enabled: bool) -> Result<(), ModuleError> {
        let mut guard = self.power_request.lock().unwrap();
        if enabled {
            if guard.is_none() {
                *guard = Some(self.backend.acquire_keep_awake()?);
            }
        } else if let Some(handle) = guard.take() {
            self.backend.release_keep_awake(handle);
        }
        Ok(())
    }

    fn get_brightness(&self) -> Result<f64, ModuleError> {
        Err(ModuleError::new(
            "E_UNAVAILABLE",
            "Windows: ScreenUtils.getBrightness is not available without monitor WMI/DXVA access",
        ))
    }

    fn set_brightness(&self, value: f64) -> Result<(), ModuleError> {
        if !value.is_finite() || !(0.0..=1.0).contains(&value) {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "ScreenUtils.setBrightness: value must be finite and in [0, 1]",
            ));
        }
        Err(ModuleError::new(
            "E_UNAVAILABLE",
            "Windows: ScreenUtils.setBrightness is not available without monitor WMI/DXVA access",
        ))
    }

    fn get_orientation(&self) -> Result<ScreenOrientation, ModuleError> {
        let (w, h) = self.backend.screen_dimensions();
        Ok(orientation_from_dimensions(w, h))
    }

    fn lock_orientation(&self, _lock: OrientationLock) -> Result<(), ModuleError> {
        Err(ModuleError::new(
            "E_UNAVAILABLE",
            "Windows: ScreenUtils.lockOrientation is not supported on desktop",
        ))
    }

    fn unlock_orientation(&self) -> Result<(), ModuleError> {
        Ok(())
    }

    fn prevent_screen_capture(&self, _enabled: bool) -> Result<(), ModuleError> {
        Err(ModuleError::new(
            "E_UNAVAILABLE",
            "Windows: ScreenUtils.preventScreenCapture requires a host HWND (SetWindowDisplayAffinity)",
        ))
    }

    fn on_orientation_change(
        &self,
        _emit: Box<dyn Fn(ScreenOrientation) + Send + Sync>,
    ) -> Result<Subscription, ModuleError> {
        Ok(Box::new(|| {}))
    }
}

mod win32 {
    use std::ffi::c_void;

    use bake_runtime::modules::ModuleError;

    const POWER_REQUEST_CONTEXT_VERSION: u32 = 0;
    const POWER_REQUEST_CONTEXT_SIMPLE_STRING: u32 = 0x0000_0001;
    const POWER_REQUEST_DISPLAY_REQUIRED: u32 = 0;
    const SM_CXSCREEN: i32 = 0;
    const SM_CYSCREEN: i32 = 1;

    pub struct PowerRequestHandle(*mut c_void);
    unsafe impl Send for PowerRequestHandle {}

    impl Drop for PowerRequestHandle {
        fn drop(&mut self) {
            unsafe {
                PowerClearRequest(self.0, POWER_REQUEST_DISPLAY_REQUIRED);
                CloseHandle(self.0);
            }
        }
    }

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct ReasonContextDetailed {
        localized_reason_module: *mut c_void,
        localized_reason_id: u32,
        reason_string_count: u32,
        reason_strings: *mut *mut u16,
    }

    #[repr(C)]
    union ReasonContextReason {
        detailed: ReasonContextDetailed,
        simple_reason_string: *mut u16,
    }

    #[repr(C)]
    struct ReasonContext {
        version: u32,
        flags: u32,
        reason: ReasonContextReason,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn PowerCreateRequest(context: *const ReasonContext) -> *mut c_void;
        fn PowerSetRequest(power_request: *mut c_void, request_type: u32) -> i32;
        fn PowerClearRequest(power_request: *mut c_void, request_type: u32) -> i32;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetSystemMetrics(index: i32) -> i32;
    }

    pub fn acquire_keep_awake() -> Result<PowerRequestHandle, ModuleError> {
        let mut reason: Vec<u16> = "BakeNative ScreenUtils keep-awake\0".encode_utf16().collect();
        let ctx = ReasonContext {
            version: POWER_REQUEST_CONTEXT_VERSION,
            flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
            reason: ReasonContextReason {
                simple_reason_string: reason.as_mut_ptr(),
            },
        };
        let invalid = (-1isize) as *mut c_void;
        let handle = unsafe { PowerCreateRequest(&ctx) };
        if handle.is_null() || handle == invalid {
            return Err(ModuleError::new("E_FAILED", "PowerCreateRequest failed"));
        }
        let ok = unsafe { PowerSetRequest(handle, POWER_REQUEST_DISPLAY_REQUIRED) };
        if ok == 0 {
            unsafe { CloseHandle(handle) };
            return Err(ModuleError::new("E_FAILED", "PowerSetRequest failed"));
        }
        Ok(PowerRequestHandle(handle))
    }

    pub fn screen_dimensions() -> (i32, i32) {
        let w = unsafe { GetSystemMetrics(SM_CXSCREEN) };
        let h = unsafe { GetSystemMetrics(SM_CYSCREEN) };
        (w, h)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::Any;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    struct FakeScreen {
        acquires: AtomicUsize,
        releases: AtomicUsize,
        fail_acquire: AtomicBool,
        dims: Mutex<(i32, i32)>,
    }

    impl FakeScreen {
        fn new(w: i32, h: i32) -> Self {
            Self {
                acquires: AtomicUsize::new(0),
                releases: AtomicUsize::new(0),
                fail_acquire: AtomicBool::new(false),
                dims: Mutex::new((w, h)),
            }
        }
    }

    impl ScreenBackend for FakeScreen {
        fn acquire_keep_awake(&self) -> Result<Box<dyn Send>, ModuleError> {
            if self.fail_acquire.load(Ordering::Relaxed) {
                return Err(ModuleError::new("E_FAILED", "PowerCreateRequest failed"));
            }
            self.acquires.fetch_add(1, Ordering::Relaxed);
            Ok(Box::new(1u8))
        }

        fn release_keep_awake(&self, _handle: Box<dyn Send>) {
            self.releases.fetch_add(1, Ordering::Relaxed);
        }

        fn screen_dimensions(&self) -> (i32, i32) {
            *self.dims.lock().unwrap()
        }
    }

    #[test]
    fn keep_awake_is_idempotent_and_releases_on_disable_and_drop() {
        let fake = Arc::new(FakeScreen::new(1920, 1080));
        {
            let m = screen_utils_module(ScreenUtilsModule::with_backend(fake.clone()));
            m.invoke_async("setKeepAwake", &[Any::from(true)]).unwrap();
            m.invoke_async("setKeepAwake", &[Any::from(true)]).unwrap();
            assert_eq!(fake.acquires.load(Ordering::Relaxed), 1);
            assert_eq!(fake.releases.load(Ordering::Relaxed), 0);

            m.invoke_async("setKeepAwake", &[Any::from(false)]).unwrap();
            m.invoke_async("setKeepAwake", &[Any::from(false)]).unwrap();
            assert_eq!(fake.releases.load(Ordering::Relaxed), 1);

            // Re-enable and let Drop clean it up
            m.invoke_async("setKeepAwake", &[Any::from(true)]).unwrap();
            assert_eq!(fake.acquires.load(Ordering::Relaxed), 2);
        }
        assert_eq!(fake.releases.load(Ordering::Relaxed), 2);

        fake.fail_acquire.store(true, Ordering::Relaxed);
        let m = screen_utils_module(ScreenUtilsModule::with_backend(fake));
        assert_eq!(m.invoke_async("setKeepAwake", &[Any::from(true)]).unwrap_err().code, "E_FAILED");
    }

    #[test]
    fn brightness_validates_bounds_before_unavailable() {
        let fake = Arc::new(FakeScreen::new(1920, 1080));
        let direct = ScreenUtilsModule::with_backend(fake.clone());
        for bad in [-0.01, 1.01, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert_eq!(direct.set_brightness(bad).unwrap_err().code, "E_ARGUMENT");
        }
        let m = screen_utils_module(direct);
        for bad in [-0.01, 1.01] {
            assert_eq!(
                m.invoke_async("setBrightness", &[Any::from(bad)]).unwrap_err().code,
                "E_ARGUMENT"
            );
        }
        for valid in [0.0, 0.5, 1.0] {
            assert_eq!(
                m.invoke_async("setBrightness", &[Any::from(valid)]).unwrap_err().code,
                "E_UNAVAILABLE"
            );
        }
        assert_eq!(m.invoke_async("getBrightness", &[]).unwrap_err().code, "E_UNAVAILABLE");
    }

    #[test]
    fn orientation_lock_and_capture_prevention_contracts() {
        let fake = Arc::new(FakeScreen::new(1920, 1080));
        let m = screen_utils_module(ScreenUtilsModule::with_backend(fake.clone()));

        assert_eq!(m.invoke_async("getOrientation", &[]).unwrap(), Any::from("landscapeLeft"));
        *fake.dims.lock().unwrap() = (1080, 1920);
        assert_eq!(m.invoke_async("getOrientation", &[]).unwrap(), Any::from("portrait"));
        *fake.dims.lock().unwrap() = (0, 0);
        assert_eq!(m.invoke_async("getOrientation", &[]).unwrap(), Any::from("unknown"));

        assert_eq!(
            m.invoke_async("lockOrientation", &[Any::from("portrait")]).unwrap_err().code,
            "E_UNAVAILABLE"
        );
        assert_eq!(
            m.invoke_async("lockOrientation", &[Any::from("invalid")]).unwrap_err().code,
            "E_ARGUMENT"
        );
        m.invoke_async("unlockOrientation", &[]).unwrap();
        assert_eq!(
            m.invoke_async("preventScreenCapture", &[Any::from(true)]).unwrap_err().code,
            "E_UNAVAILABLE"
        );
    }
}
