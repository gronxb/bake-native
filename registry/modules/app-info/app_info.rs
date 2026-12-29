// AppInfo on Windows: the executable's version resource, the package identity, the computer name,
// the BIOS product name and RtlGetVersion. Spec: AppInfo.native.ts next to this file. Copied into
// the app by `bake add app-info` (registry/modules/app-info); the app owns it. The next bake build
// makes it a module of the generated crate (.bake/native/windows).
//
// The constants are read once, when the module is created (`Default`), and returned on the JS
// thread. Set the version in the executable's VERSIONINFO resource (ProductVersion, FILEVERSION):
// `appVersion` is ProductVersion, `buildNumber` the last part of FILEVERSION.

use crate::app_info_spec::*;

/// `native.AppInfo`: the values read when the module was created.
pub struct AppInfoModule {
    values: Values,
}

/// The values the module reports (tests pass their own).
#[derive(Clone, Debug, PartialEq)]
pub struct Values {
    pub app_version: Option<String>,
    pub build_number: Option<String>,
    pub bundle_id: Option<String>,
    pub device_model: Option<String>,
    pub device_name: Option<String>,
    pub os_name: String,
    pub os_version: String,
}

impl AppInfoModule {
    pub fn with_values(values: Values) -> Self {
        AppInfoModule { values }
    }
}

impl Default for AppInfoModule {
    fn default() -> Self {
        AppInfoModule { values: win32::current() }
    }
}

impl AppInfoSpec for AppInfoModule {
    fn app_version(&self) -> Option<String> {
        self.values.app_version.clone()
    }
    fn build_number(&self) -> Option<String> {
        self.values.build_number.clone()
    }
    fn bundle_id(&self) -> Option<String> {
        self.values.bundle_id.clone()
    }
    fn device_model(&self) -> Option<String> {
        self.values.device_model.clone()
    }
    fn device_name(&self) -> Option<String> {
        self.values.device_name.clone()
    }
    fn os_name(&self) -> String {
        self.values.os_name.clone()
    }
    fn os_version(&self) -> String {
        self.values.os_version.clone()
    }
    fn android_api_level(&self) -> Option<f64> {
        None
    }
}

/// `1.4.2` from a VS_FIXEDFILEINFO version (the trailing `.0` parts dropped, at least two kept).
fn dotted(ms: u32, ls: u32) -> String {
    let mut parts = vec![ms >> 16, ms & 0xffff, ls >> 16, ls & 0xffff];
    while parts.len() > 2 && parts.last() == Some(&0) {
        parts.pop();
    }
    parts.iter().map(|p| p.to_string()).collect::<Vec<_>>().join(".")
}

/// A NUL-terminated UTF-16 buffer as a String (None when empty).
fn wide(buf: &[u16]) -> Option<String> {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    let s = String::from_utf16_lossy(&buf[..len]).trim().to_string();
    (!s.is_empty()).then_some(s)
}

/// Extracts the executable name without a trailing `.exe` (case-insensitive).
fn exe_stem_str(path: &str) -> Option<String> {
    let file = path.rsplit(['\\', '/']).next()?;
    let stem = if file.len() >= 4 && file[file.len() - 4..].eq_ignore_ascii_case(".exe") {
        &file[..file.len() - 4]
    } else {
        file
    };
    (!stem.is_empty()).then(|| stem.to_string())
}

mod win32 {
    use super::{dotted, exe_stem_str, wide, Values};
    use std::ffi::c_void;

    const ERROR_SUCCESS: i32 = 0;
    const ERROR_INSUFFICIENT_BUFFER: i32 = 122;
    const COMPUTER_NAME_DNS_HOSTNAME: i32 = 1;
    const RRF_RT_REG_SZ: u32 = 0x2;
    const HKEY_LOCAL_MACHINE: isize = 0x8000_0002u32 as i32 as isize;

    #[repr(C)]
    struct OsVersionInfoW {
        size: u32,
        major: u32,
        minor: u32,
        build: u32,
        platform: u32,
        csd: [u16; 128],
    }

    #[repr(C)]
    struct FixedFileInfo {
        signature: u32,
        struc_version: u32,
        file_version_ms: u32,
        file_version_ls: u32,
        product_version_ms: u32,
        product_version_ls: u32,
        flags_mask: u32,
        flags: u32,
        os: u32,
        file_type: u32,
        file_subtype: u32,
        file_date_ms: u32,
        file_date_ls: u32,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetModuleFileNameW(module: *mut c_void, name: *mut u16, size: u32) -> u32;
        fn GetComputerNameExW(kind: i32, name: *mut u16, size: *mut u32) -> i32;
        fn GetCurrentPackageFamilyName(len: *mut u32, name: *mut u16) -> i32;
    }
    #[link(name = "version")]
    unsafe extern "system" {
        fn GetFileVersionInfoSizeW(file: *const u16, handle: *mut u32) -> u32;
        fn GetFileVersionInfoW(file: *const u16, handle: u32, len: u32, data: *mut c_void) -> i32;
        fn VerQueryValueW(block: *const c_void, sub: *const u16, buf: *mut *mut c_void, len: *mut u32) -> i32;
    }
    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegGetValueW(key: isize, sub: *const u16, value: *const u16, flags: u32, kind: *mut u32, data: *mut c_void, len: *mut u32) -> i32;
    }
    #[link(name = "ntdll")]
    unsafe extern "system" {
        fn RtlGetVersion(info: *mut OsVersionInfoW) -> i32;
    }

    fn z(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn current() -> Values {
        let exe = exe_path();
        let (app_version, build_number) = exe.as_deref().map(version_of).unwrap_or((None, None));
        Values {
            app_version,
            build_number,
            bundle_id: package_family().or_else(|| exe.as_deref().and_then(exe_stem)),
            device_model: bios_product(),
            device_name: computer_name(),
            os_name: "Windows".into(),
            os_version: os_version(),
        }
    }

    fn exe_path() -> Option<Vec<u16>> {
        let mut buf = vec![0u16; 32768];
        let n = unsafe { GetModuleFileNameW(std::ptr::null_mut(), buf.as_mut_ptr(), buf.len() as u32) } as usize;
        if n == 0 || n >= buf.len() {
            return None;
        }
        buf.truncate(n);
        buf.push(0);
        Some(buf)
    }

    fn exe_stem(path: &[u16]) -> Option<String> {
        exe_stem_str(&wide(path)?)
    }

    /// (ProductVersion string or the fixed product version, the last part of the file version).
    fn version_of(path: &[u16]) -> (Option<String>, Option<String>) {
        unsafe {
            let mut handle = 0u32;
            let size = GetFileVersionInfoSizeW(path.as_ptr(), &mut handle);
            if size == 0 {
                return (None, None);
            }
            let mut data = vec![0u8; size as usize];
            if GetFileVersionInfoW(path.as_ptr(), 0, size, data.as_mut_ptr().cast()) == 0 {
                return (None, None);
            }
            let block = data.as_ptr().cast::<c_void>();
            let query = |sub: &str| -> Option<(*mut c_void, u32)> {
                let mut ptr = std::ptr::null_mut();
                let mut len = 0u32;
                let sub = z(sub);
                (VerQueryValueW(block, sub.as_ptr(), &mut ptr, &mut len) != 0 && !ptr.is_null() && len > 0).then_some((ptr, len))
            };
            let fixed = query("\\").and_then(|(p, len)| {
                (len as usize >= std::mem::size_of::<FixedFileInfo>()).then(|| &*(p as *const FixedFileInfo))
            });
            // The first language of the string table (two u16s: lang and codepage).
            let product = query("\\VarFileInfo\\Translation").and_then(|(p, len)| {
                if (len as usize) < 2 * std::mem::size_of::<u16>() {
                    return None;
                }
                let lang = *(p as *const u16);
                let cp = *(p as *const u16).add(1);
                query(&format!("\\StringFileInfo\\{lang:04x}{cp:04x}\\ProductVersion"))
                    .and_then(|(s, len)| wide(std::slice::from_raw_parts(s as *const u16, len as usize)))
            });
            let app = product.or_else(|| fixed.map(|f| dotted(f.product_version_ms, f.product_version_ls)));
            let build = fixed.map(|f| (f.file_version_ls & 0xffff).to_string());
            (app, build)
        }
    }

    fn package_family() -> Option<String> {
        let mut len = 0u32;
        // APPMODEL_ERROR_NO_PACKAGE (15700) for an app without package identity.
        if unsafe { GetCurrentPackageFamilyName(&mut len, std::ptr::null_mut()) } != ERROR_INSUFFICIENT_BUFFER || len == 0 {
            return None;
        }
        let mut buf = vec![0u16; len as usize];
        if unsafe { GetCurrentPackageFamilyName(&mut len, buf.as_mut_ptr()) } != ERROR_SUCCESS {
            return None;
        }
        wide(&buf)
    }

    fn computer_name() -> Option<String> {
        let mut len = 0u32;
        unsafe { GetComputerNameExW(COMPUTER_NAME_DNS_HOSTNAME, std::ptr::null_mut(), &mut len) };
        if len == 0 {
            return None;
        }
        let mut buf = vec![0u16; len as usize + 1];
        if unsafe { GetComputerNameExW(COMPUTER_NAME_DNS_HOSTNAME, buf.as_mut_ptr(), &mut len) } == 0 {
            return None;
        }
        wide(&buf)
    }

    fn bios_product() -> Option<String> {
        let key = z("HARDWARE\\DESCRIPTION\\System\\BIOS");
        let value = z("SystemProductName");
        let mut len = 0u32;
        unsafe {
            if RegGetValueW(HKEY_LOCAL_MACHINE, key.as_ptr(), value.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), std::ptr::null_mut(), &mut len) != ERROR_SUCCESS || len == 0 {
                return None;
            }
            let mut buf = vec![0u16; (len as usize).div_ceil(2) + 1];
            if RegGetValueW(HKEY_LOCAL_MACHINE, key.as_ptr(), value.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut len) != ERROR_SUCCESS {
                return None;
            }
            wide(&buf)
        }
    }

    /// `10.0.26100`: RtlGetVersion, which (unlike GetVersionEx) is not capped by the manifest.
    fn os_version() -> String {
        let mut info = OsVersionInfoW { size: std::mem::size_of::<OsVersionInfoW>() as u32, major: 0, minor: 0, build: 0, platform: 0, csd: [0; 128] };
        if unsafe { RtlGetVersion(&mut info) } != 0 {
            return String::new();
        }
        format!("{}.{}.{}", info.major, info.minor, info.build)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::Any;

    fn values() -> Values {
        Values {
            app_version: Some("1.4.2".into()),
            build_number: Some("17".into()),
            bundle_id: Some("Example.App_8wekyb3d8bbwe".into()),
            device_model: Some("Surface Laptop 7".into()),
            device_name: Some("ADA-PC".into()),
            os_name: "Windows".into(),
            os_version: "10.0.26100".into(),
        }
    }

    #[test]
    fn constants_are_the_values_as_js_reads_them() {
        let m = app_info_module(AppInfoModule::with_values(values()));
        assert_eq!(m.invoke("appVersion", &[]).unwrap().as_str(), Some("1.4.2"));
        assert_eq!(m.invoke("buildNumber", &[]).unwrap().as_str(), Some("17"));
        assert_eq!(m.invoke("bundleId", &[]).unwrap().as_str(), Some("Example.App_8wekyb3d8bbwe"));
        assert_eq!(m.invoke("deviceModel", &[]).unwrap().as_str(), Some("Surface Laptop 7"));
        assert_eq!(m.invoke("deviceName", &[]).unwrap().as_str(), Some("ADA-PC"));
        assert_eq!(m.invoke("osName", &[]).unwrap().as_str(), Some("Windows"));
        assert_eq!(m.invoke("osVersion", &[]).unwrap().as_str(), Some("10.0.26100"));
        assert!(m.invoke("androidApiLevel", &[]).unwrap().is_null());
    }

    #[test]
    fn missing_values_are_null() {
        let m = app_info_module(AppInfoModule::with_values(Values {
            app_version: None,
            build_number: None,
            bundle_id: None,
            device_model: None,
            device_name: None,
            os_name: "Windows".into(),
            os_version: String::new(),
        }));
        assert!(m.invoke("appVersion", &[]).unwrap().is_null());
        assert!(m.invoke("buildNumber", &[]).unwrap().is_null());
        assert!(m.invoke("bundleId", &[]).unwrap().is_null());
        assert!(m.invoke("deviceModel", &[]).unwrap().is_null());
        assert!(m.invoke("deviceName", &[]).unwrap().is_null());
        assert_eq!(m.invoke("osName", &[]).unwrap().as_str(), Some("Windows"));
        assert_eq!(m.invoke("osVersion", &[]).unwrap().as_str(), Some(""));
    }

    #[test]
    fn bad_invocations_fail_closed() {
        let m = app_info_module(AppInfoModule::with_values(values()));
        assert_eq!(m.invoke("noSuchMember", &[]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke("osName", &[Any::from("extra")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("osName", &[]).unwrap_err().code, "E_ARGUMENT");
    }

    #[test]
    fn this_process_has_an_os_version_and_name() {
        let v = AppInfoModule::default().values;
        assert_eq!(v.os_name, "Windows");
        assert!(v.os_version.starts_with("10.") || v.os_version.starts_with("11."), "{}", v.os_version);
        assert!(v.bundle_id.is_some());
    }

    #[test]
    fn versions_drop_trailing_zero_parts() {
        assert_eq!(dotted(0x0001_0004, 0x0002_0000), "1.4.2");
        assert_eq!(dotted(0x0002_0000, 0), "2.0");
        assert_eq!(dotted(0x0001_0000, 0x0000_0011), "1.0.0.17");
        assert_eq!(dotted(0, 0), "0.0");
    }

    #[test]
    fn wide_and_exe_stem_parsing() {
        let hello: Vec<u16> = "  hello \0ignored".encode_utf16().collect();
        assert_eq!(wide(&hello).as_deref(), Some("hello"));
        let blank: Vec<u16> = "   \0".encode_utf16().collect();
        assert_eq!(wide(&blank), None);
        assert_eq!(wide(&[]), None);

        assert_eq!(exe_stem_str("C:\\Program Files\\App\\MyApp.exe").as_deref(), Some("MyApp"));
        assert_eq!(exe_stem_str("C:\\App\\MYAPP.EXE").as_deref(), Some("MYAPP"));
        assert_eq!(exe_stem_str("/usr/bin/MyApp.Exe").as_deref(), Some("MyApp"));
        assert_eq!(exe_stem_str("C:\\App\\bare").as_deref(), Some("bare"));
        assert_eq!(exe_stem_str(".exe"), None);
        assert_eq!(exe_stem_str(""), None);
    }
}
