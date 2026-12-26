// ActivityResult on Windows: Win32 GetOpenFileNameW for media and document pickers, and
// ShellExecuteW for browser and auth URLs. Spec: ActivityResult.native.ts next to this file.
// Copied into the app by `bake add activity-result` (registry/modules/activity-result); the app owns it.

use crate::activity_result_spec::*;
use bake_runtime::app_directories::AppDirectories;
use bake_runtime::modules::ModuleError;
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub type AuthSessionHandler =
    Box<dyn Fn(String, String) -> Result<AuthSessionResult, ModuleError> + Send + Sync>;

trait ActivityBackend: Send + Sync {
    fn open_file_dialog(&self, filter: &[u16], multiple: bool) -> Result<Vec<PathBuf>, ModuleError>;
    fn shell_open(&self, url: &str) -> bool;
}

struct Win32ActivityBackend;

impl ActivityBackend for Win32ActivityBackend {
    fn open_file_dialog(&self, filter: &[u16], multiple: bool) -> Result<Vec<PathBuf>, ModuleError> {
        win32::open_file_dialog(filter, multiple)
    }

    fn shell_open(&self, url: &str) -> bool {
        win32::shell_open(url)
    }
}

pub struct ActivityResultModule {
    auth_handler: Option<AuthSessionHandler>,
    backend: Arc<dyn ActivityBackend>,
}

impl Default for ActivityResultModule {
    fn default() -> Self {
        Self {
            auth_handler: None,
            backend: Arc::new(Win32ActivityBackend),
        }
    }
}

impl ActivityResultModule {
    #[allow(dead_code)]
    pub fn with_auth_handler(handler: AuthSessionHandler) -> Self {
        Self {
            auth_handler: Some(handler),
            backend: Arc::new(Win32ActivityBackend),
        }
    }

    #[cfg(test)]
    fn with_backend(backend: Arc<dyn ActivityBackend>, auth_handler: Option<AuthSessionHandler>) -> Self {
        Self { auth_handler, backend }
    }
}

impl ActivityResultSpec for ActivityResultModule {
    fn pick_media(&self, options: Option<MediaPickerOptions>) -> Result<PickerResult, ModuleError> {
        validate_media_options(options.as_ref())?;
        let kind = options.as_ref().and_then(|o| o.kind.clone()).unwrap_or(MediaKind::All);
        let multiple = options.as_ref().and_then(|o| o.multiple).unwrap_or(false);
        let limit = options.as_ref().and_then(|o| o.selectionLimit);
        let filter = media_filter(&kind);
        let mut paths = self.backend.open_file_dialog(&filter, multiple)?;
        if paths.is_empty() {
            return Ok(PickerResult { canceled: true, assets: Vec::new() });
        }
        if let Some(max) = limit {
            paths.truncate(max as usize);
        }
        let assets = paths.iter().map(|p| asset_from_path(p)).collect();
        Ok(PickerResult { canceled: false, assets })
    }

    fn capture_media(&self, options: Option<CameraCaptureOptions>) -> Result<PickerResult, ModuleError> {
        validate_quality(options.as_ref().and_then(|o| o.quality), "ActivityResult.captureMedia")?;
        Err(ModuleError::new(
            "E_UNAVAILABLE",
            "ActivityResult.captureMedia: Windows desktop has no modal camera capture dialog",
        ))
    }

    fn pick_document(&self, options: Option<DocumentPickerOptions>) -> Result<DocumentPickerResult, ModuleError> {
        let multiple = options.as_ref().and_then(|o| o.multiple).unwrap_or(false);
        let copy_to_cache = options.as_ref().and_then(|o| o.copyToCache).unwrap_or(false);
        let mimes = options.as_ref().and_then(|o| o.mimeTypes.clone()).unwrap_or_default();
        let filter = document_filter(&mimes);
        let paths = self.backend.open_file_dialog(&filter, multiple)?;
        if paths.is_empty() {
            return Ok(DocumentPickerResult { canceled: true, assets: Vec::new() });
        }
        let mut docs = Vec::with_capacity(paths.len());
        for path in paths {
            docs.push(document_from_path(&path, copy_to_cache)?);
        }
        Ok(DocumentPickerResult { canceled: false, assets: docs })
    }

    fn open_browser(&self, url: String, _options: Option<BrowserOptions>) -> Result<BrowserResult, ModuleError> {
        validate_http_url(&url, "ActivityResult.openBrowser")?;
        if self.backend.shell_open(&url) {
            Ok(BrowserResult::Opened {})
        } else {
            Ok(BrowserResult::Cancel {})
        }
    }

    fn open_auth_session(&self, url: String, redirect_url: String) -> Result<AuthSessionResult, ModuleError> {
        validate_http_url(&url, "ActivityResult.openAuthSession")?;
        validate_redirect_url(&redirect_url, "ActivityResult.openAuthSession")?;
        if let Some(handler) = &self.auth_handler {
            return handler(url, redirect_url);
        }
        Err(ModuleError::new(
            "E_UNAVAILABLE",
            "ActivityResult.openAuthSession: no auth session handler registered on this host",
        ))
    }
}

fn validate_media_options(options: Option<&MediaPickerOptions>) -> Result<(), ModuleError> {
    if let Some(limit) = options.and_then(|o| o.selectionLimit) {
        if limit < 1 {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "ActivityResult.pickMedia: selectionLimit must be >= 1",
            ));
        }
    }
    validate_quality(options.and_then(|o| o.quality), "ActivityResult.pickMedia")
}

fn validate_quality(quality: Option<f64>, context: &str) -> Result<(), ModuleError> {
    if let Some(q) = quality {
        if !q.is_finite() || !(0.0..=1.0).contains(&q) {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                format!("{context}: quality must be between 0 and 1"),
            ));
        }
    }
    Ok(())
}

fn validate_http_url(url: &str, context: &str) -> Result<(), ModuleError> {
    if url.chars().any(char::is_whitespace) {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            format!("{context}: \"{url}\" must be an http:// or https:// URL"),
        ));
    }
    let lower = url.to_ascii_lowercase();
    let rest = lower
        .strip_prefix("http://")
        .or_else(|| lower.strip_prefix("https://"));
    let authority = rest.and_then(|r| r.split(['/', '?', '#']).next()).unwrap_or("");
    let host_port = authority.rsplit('@').next().unwrap_or("");
    let host = if let Some(bracketed) = host_port.strip_prefix('[') {
        bracketed.split(']').next().unwrap_or("")
    } else {
        host_port.split(':').next().unwrap_or("")
    };
    if host.is_empty() {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            format!("{context}: \"{url}\" must be an http:// or https:// URL"),
        ));
    }
    Ok(())
}

fn is_valid_scheme(scheme: &str) -> bool {
    let mut bytes = scheme.bytes();
    match bytes.next() {
        Some(b) if b.is_ascii_alphabetic() => {}
        _ => return false,
    }
    bytes.all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'.' | b'-'))
}

fn validate_redirect_url(raw: &str, context: &str) -> Result<(), ModuleError> {
    if raw.chars().any(char::is_whitespace) {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            format!("{context}: invalid redirectUrl \"{raw}\""),
        ));
    }
    let Some((scheme, _)) = raw.split_once(':') else {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            format!("{context}: invalid redirectUrl \"{raw}\""),
        ));
    };
    if !is_valid_scheme(scheme) {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            format!("{context}: invalid redirectUrl \"{raw}\""),
        ));
    }
    let lower = scheme.to_ascii_lowercase();
    if matches!(lower.as_str(), "javascript" | "data" | "blob" | "about") {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            format!("{context}: disallowed redirectUrl scheme \"{lower}:\""),
        ));
    }
    Ok(())
}

fn path_to_file_uri(path: &Path) -> String {
    let normalized = path.to_string_lossy().replace('\\', "/");
    if normalized.starts_with('/') {
        format!("file://{normalized}")
    } else {
        format!("file:///{normalized}")
    }
}

fn mime_for_extension(ext: &str) -> Option<String> {
    let m = match ext.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "heic" => "image/heic",
        "svg" => "image/svg+xml",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "pdf" => "application/pdf",
        "txt" => "text/plain",
        "json" => "application/json",
        "csv" => "text/csv",
        "zip" => "application/zip",
        _ => return None,
    };
    Some(m.to_string())
}

fn asset_from_path(path: &Path) -> PickedAsset {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned());
    let mime_type = path.extension().and_then(|e| mime_for_extension(&e.to_string_lossy()));
    let size = std::fs::metadata(path).ok().map(|m| m.len() as i64);
    PickedAsset {
        uri: path_to_file_uri(path),
        name,
        mimeType: mime_type,
        width: None,
        height: None,
        size,
        duration: None,
    }
}

fn document_from_path(path: &Path, copy_to_cache: bool) -> Result<PickedDocument, ModuleError> {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "document".to_string());
    let mime_type = path.extension().and_then(|e| mime_for_extension(&e.to_string_lossy()));
    let target = if copy_to_cache {
        let dir = AppDirectories::current().temporary.join("bakenative-documents");
        std::fs::create_dir_all(&dir)
            .map_err(|e| ModuleError::new("E_FAILED", format!("could not create cache dir: {e}")))?;
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dest = dir.join(format!("{stamp}-{name}"));
        std::fs::copy(path, &dest)
            .map_err(|e| ModuleError::new("E_FAILED", format!("could not copy document: {e}")))?;
        dest
    } else {
        path.to_path_buf()
    };
    let size = std::fs::metadata(&target).ok().map(|m| m.len() as i64);
    Ok(PickedDocument {
        uri: path_to_file_uri(&target),
        name,
        mimeType: mime_type,
        size,
    })
}

/// Builds a double-NUL-terminated Win32 filter spec string for `OPENFILENAMEW.lpstrFilter`.
fn build_filter(pairs: &[(&str, &str)]) -> Vec<u16> {
    let mut out = Vec::new();
    for (label, pattern) in pairs {
        out.extend(label.encode_utf16());
        out.push(0);
        out.extend(pattern.encode_utf16());
        out.push(0);
    }
    out.push(0);
    out
}

fn media_filter(kind: &MediaKind) -> Vec<u16> {
    match kind {
        MediaKind::Images => build_filter(&[("Images", "*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp"), ("All Files", "*.*")]),
        MediaKind::Videos => build_filter(&[("Videos", "*.mp4;*.mov;*.webm;*.mkv;*.avi"), ("All Files", "*.*")]),
        MediaKind::All => build_filter(&[
            ("Media Files", "*.png;*.jpg;*.jpeg;*.gif;*.webp;*.mp4;*.mov;*.webm"),
            ("All Files", "*.*"),
        ]),
    }
}

fn document_filter(mimes: &[String]) -> Vec<u16> {
    let mut exts = Vec::new();
    for m in mimes {
        match m.as_str() {
            "application/pdf" => exts.push("*.pdf"),
            "text/plain" => exts.push("*.txt"),
            "application/json" => exts.push("*.json"),
            "text/csv" => exts.push("*.csv"),
            "application/zip" => exts.push("*.zip"),
            "image\x2f*" => exts.push("*.png;*.jpg;*.jpeg;*.gif;*.webp"),
            "video\x2f*" => exts.push("*.mp4;*.mov;*.webm"),
            _ => {}
        }
    }
    if exts.is_empty() {
        build_filter(&[("All Files", "*.*")])
    } else {
        let joined = exts.join(";");
        build_filter(&[("Matching Files", &joined), ("All Files", "*.*")])
    }
}

mod win32 {
    use bake_runtime::modules::ModuleError;
    use std::ffi::c_void;
    use std::path::PathBuf;

    const OFN_ALLOWMULTISELECT: u32 = 0x0000_0200;
    const OFN_EXPLORER: u32 = 0x0008_0000;
    const OFN_FILEMUSTEXIST: u32 = 0x0000_1000;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;
    const SW_SHOWNORMAL: i32 = 1;

    #[repr(C)]
    struct OpenFileNameW {
        struct_size: u32,
        hwnd_owner: *mut c_void,
        hinstance: *mut c_void,
        filter: *const u16,
        custom_filter: *mut u16,
        max_custom_filter: u32,
        filter_index: u32,
        file: *mut u16,
        max_file: u32,
        file_title: *mut u16,
        max_file_title: u32,
        initial_dir: *const u16,
        title: *const u16,
        flags: u32,
        file_offset: u16,
        file_extension: u16,
        def_ext: *const u16,
        cust_data: isize,
        hook: *mut c_void,
        template_name: *const u16,
        pv_reserved: *mut c_void,
        dw_reserved: u32,
        flags_ex: u32,
    }

    #[link(name = "comdlg32")]
    unsafe extern "system" {
        fn GetOpenFileNameW(ofn: *mut OpenFileNameW) -> i32;
    }

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            hwnd: *mut c_void,
            op: *const u16,
            file: *const u16,
            params: *const u16,
            dir: *const u16,
            show: i32,
        ) -> isize;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn open_file_dialog(filter: &[u16], multiple: bool) -> Result<Vec<PathBuf>, ModuleError> {
        let mut buf = vec![0u16; 32768];
        let mut flags = OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;
        if multiple {
            flags |= OFN_ALLOWMULTISELECT;
        }
        let mut ofn = OpenFileNameW {
            struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
            hwnd_owner: std::ptr::null_mut(),
            hinstance: std::ptr::null_mut(),
            filter: filter.as_ptr(),
            custom_filter: std::ptr::null_mut(),
            max_custom_filter: 0,
            filter_index: 1,
            file: buf.as_mut_ptr(),
            max_file: buf.len() as u32,
            file_title: std::ptr::null_mut(),
            max_file_title: 0,
            initial_dir: std::ptr::null(),
            title: std::ptr::null(),
            flags,
            file_offset: 0,
            file_extension: 0,
            def_ext: std::ptr::null(),
            cust_data: 0,
            hook: std::ptr::null_mut(),
            template_name: std::ptr::null(),
            pv_reserved: std::ptr::null_mut(),
            dw_reserved: 0,
            flags_ex: 0,
        };
        if unsafe { GetOpenFileNameW(&mut ofn) } == 0 {
            return Ok(Vec::new());
        }
        Ok(parse_multi_select(&buf))
    }

    pub fn parse_multi_select(buf: &[u16]) -> Vec<PathBuf> {
        let mut parts: Vec<String> = Vec::new();
        let mut start = 0;
        for (i, &c) in buf.iter().enumerate() {
            if c == 0 {
                if i == start {
                    break;
                }
                parts.push(String::from_utf16_lossy(&buf[start..i]));
                start = i + 1;
            }
        }
        if parts.is_empty() {
            return Vec::new();
        }
        if parts.len() == 1 {
            return vec![PathBuf::from(&parts[0])];
        }
        let dir = PathBuf::from(&parts[0]);
        parts[1..].iter().map(|name| dir.join(name)).collect()
    }

    pub fn shell_open(url: &str) -> bool {
        let op = wide("open");
        let target = wide(url);
        let rc = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                op.as_ptr(),
                target.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        rc > 32
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::Any;
    use std::sync::Mutex;

    struct FakeBackend {
        files: Mutex<Vec<PathBuf>>,
        browser_ok: Mutex<bool>,
    }

    impl FakeBackend {
        fn new(files: Vec<PathBuf>, browser_ok: bool) -> Self {
            Self {
                files: Mutex::new(files),
                browser_ok: Mutex::new(browser_ok),
            }
        }
    }

    impl ActivityBackend for FakeBackend {
        fn open_file_dialog(&self, _filter: &[u16], _multiple: bool) -> Result<Vec<PathBuf>, ModuleError> {
            Ok(self.files.lock().unwrap().clone())
        }

        fn shell_open(&self, _url: &str) -> bool {
            *self.browser_ok.lock().unwrap()
        }
    }

    // Red side only: main's module code has no such functions, so the tests get its answers in the new form.
    fn uri_of(path: &Path) -> Result<String, ModuleError> {
        Ok(path_to_file_uri(path))
    }

    fn asset_from_path(path: &Path) -> Result<PickedAsset, ModuleError> {
        Ok(super::asset_from_path(path))
    }

    #[test]
    fn validates_http_and_redirect_urls() {
        assert!(validate_http_url("https://bake-native.com", "test").is_ok());
        assert!(validate_http_url("http://localhost:3000", "test").is_ok());
        assert!(validate_http_url("http://[::1]:8080/path", "test").is_ok());
        for bad in [
            "",
            "http:foo",
            "http://",
            "https://:8080",
            "https://user@",
            "https://example.com/has space",
            "javascript:alert(1)",
            "file:///etc/passwd",
        ] {
            assert_eq!(validate_http_url(bad, "test").unwrap_err().code, "E_ARGUMENT", "url={bad}");
        }

        assert!(validate_redirect_url("myapp://callback", "test").is_ok());
        assert!(validate_redirect_url("https://app.example/cb", "test").is_ok());
        for bad in [
            "javascript:alert(1)",
            "data:text/html,hi",
            "blob:https://x/1",
            "about:blank",
            "123bad://x",
            "myapp://has space",
            "no-scheme",
        ] {
            assert_eq!(validate_redirect_url(bad, "test").unwrap_err().code, "E_ARGUMENT", "redirect={bad}");
        }
    }

    #[test]
    fn auth_session_fails_closed_without_handler_and_runs_custom_handler() {
        let m_default = activity_result_module(ActivityResultModule::default());
        assert_eq!(
            m_default
                .invoke_async(
                    "openAuthSession",
                    &[Any::from("https://auth.example/login"), Any::from("myapp://cb")],
                )
                .unwrap_err()
                .code,
            "E_UNAVAILABLE"
        );

        let with_handler = ActivityResultModule::with_auth_handler(Box::new(|url, redirect| {
            assert_eq!(url, "https://auth.example/login");
            Ok(AuthSessionResult::Success {
                url: format!("{redirect}?code=xyz"),
            })
        }));
        let m_custom = activity_result_module(with_handler);
        let res = m_custom
            .invoke_async(
                "openAuthSession",
                &[Any::from("https://auth.example/login"), Any::from("myapp://cb")],
            )
            .unwrap();
        assert_eq!(res.get("type"), Some(&Any::from("success")));
        assert_eq!(res.get("url"), Some(&Any::from("myapp://cb?code=xyz")));
    }

    /// Nothing is opened: only the text of the path is looked at.
    #[test]
    fn a_picked_file_has_its_address_and_one_on_the_network_its_path() {
        let asset = asset_from_path(Path::new(r"C:\r\a#b%20c é.png")).unwrap();
        assert_eq!(asset.uri, "file:///C:/r/a%23b%2520c%20%C3%A9.png");
        let network = r"\\nas\photos\a#b.png";
        assert_eq!(uri_of(Path::new(network)).unwrap(), network);
    }

    #[test]
    fn pickers_browser_capture_and_option_validation() {
        let tmp = std::env::temp_dir().join("bakenative-ar-test.pdf");
        std::fs::write(&tmp, b"%PDF-1.4\n").unwrap();
        let tmp2 = std::env::temp_dir().join("bakenative-ar-test.png");
        std::fs::write(&tmp2, b"pngdata").unwrap();

        let backend = Arc::new(FakeBackend::new(vec![tmp2.clone(), tmp.clone()], true));
        let m = activity_result_module(ActivityResultModule::with_backend(backend.clone(), None));

        // selectionLimit truncates returned assets
        let media = m
            .invoke_async(
                "pickMedia",
                &[serde_json::json!({
                    "kind": "images",
                    "multiple": true,
                    "selectionLimit": 1,
                    "quality": 0.8,
                })],
            )
            .unwrap();
        assert_eq!(media.get("canceled"), Some(&Any::from(false)));

        // Invalid media/capture options fail closed with E_ARGUMENT
        assert_eq!(
            m.invoke_async("pickMedia", &[serde_json::json!({ "selectionLimit": 0 })])
                .unwrap_err()
                .code,
            "E_ARGUMENT"
        );
        assert_eq!(
            m.invoke_async("pickMedia", &[serde_json::json!({ "quality": 1.5 })])
                .unwrap_err()
                .code,
            "E_ARGUMENT"
        );
        assert_eq!(
            m.invoke_async("captureMedia", &[serde_json::json!({ "quality": -0.1 })])
                .unwrap_err()
                .code,
            "E_ARGUMENT"
        );
        assert_eq!(
            m.invoke_async("captureMedia", &[serde_json::json!({ "quality": 0.9 })])
                .unwrap_err()
                .code,
            "E_UNAVAILABLE"
        );

        // pickDocument with copyToCache creates a cached copy
        *backend.files.lock().unwrap() = vec![tmp.clone()];
        let doc_res = m
            .invoke_async("pickDocument", &[serde_json::json!({ "copyToCache": true })])
            .unwrap();
        assert_eq!(doc_res.get("canceled"), Some(&Any::from(false)));
        let copy = document_from_path(&tmp, true).unwrap().uri;
        let own = &bake_runtime::app_directories::AppDirectories::current().temporary;
        assert!(copy.starts_with(&uri_of(own).unwrap()), "{copy}");

        // Cancel path when dialog returns empty
        *backend.files.lock().unwrap() = Vec::new();
        let canceled = m.invoke_async("pickDocument", &[]).unwrap();
        assert_eq!(canceled.get("canceled"), Some(&Any::from(true)));

        // openBrowser opened vs cancel
        let opened = m
            .invoke_async("openBrowser", &[Any::from("https://bake-native.com")])
            .unwrap();
        assert_eq!(opened.get("type"), Some(&Any::from("opened")));
        *backend.browser_ok.lock().unwrap() = false;
        let cancelled_browser = m
            .invoke_async("openBrowser", &[Any::from("https://bake-native.com")])
            .unwrap();
        assert_eq!(cancelled_browser.get("type"), Some(&Any::from("cancel")));

        let _ = std::fs::remove_file(&tmp);
        let _ = std::fs::remove_file(&tmp2);
    }

    #[test]
    fn parses_win32_multiselect_buffer() {
        let mut buf = Vec::new();
        for part in ["C:\\Users\\ada\\Pictures", "a.png", "b.jpg"] {
            buf.extend(part.encode_utf16());
            buf.push(0);
        }
        buf.push(0);
        let paths = win32::parse_multi_select(&buf);
        assert_eq!(paths.len(), 2);
        assert_eq!(paths[0], PathBuf::from("C:\\Users\\ada\\Pictures").join("a.png"));
        assert_eq!(paths[1], PathBuf::from("C:\\Users\\ada\\Pictures").join("b.jpg"));
    }

    #[test]
    fn maps_common_mime_extensions_and_filters() {
        assert_eq!(mime_for_extension("png").as_deref(), Some("image/png"));
        assert_eq!(mime_for_extension("PDF").as_deref(), Some("application/pdf"));
        assert_eq!(mime_for_extension("unknown"), None);
        assert!(media_filter(&MediaKind::Images).ends_with(&[0, 0]));
        assert!(document_filter(&["application/pdf".into()]).ends_with(&[0, 0]));
        assert!(document_filter(&[]).ends_with(&[0, 0]));
    }
}
