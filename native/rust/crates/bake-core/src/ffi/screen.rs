//! Launch screen resolution and prefetch manifest queries.
use std::os::raw::c_char;

/// What the host knows about the user's language when a root opens. Every pointer may be null.
#[repr(C)]
pub struct BakeLanguages {
    pub host: *const c_char,
    pub saved: *const c_char,
    pub system: *const *const c_char,
    pub system_count: usize,
}

/// The app's language (`bake_core::locale::AppLocale`), NUL-terminated.
#[repr(C)]
pub struct BakeAppLocale {
    pub tag: [c_char; 64],
    pub dir: [c_char; 4],
    pub intl: [c_char; 64],
    pub host_unmatched: [c_char; 512],
}

impl From<&crate::locale::AppLocale> for BakeAppLocale {
    fn from(locale: &crate::locale::AppLocale) -> Self {
        fn text<const N: usize>(value: &str) -> [c_char; N] {
            let mut out = [0; N];
            unsafe { write_c_string_buf(value, out.as_mut_ptr(), N) };
            out
        }
        Self {
            tag: text(&locale.tag),
            dir: text(locale.dir),
            intl: text(&locale.intl),
            host_unmatched: text(locale.host_unmatched.as_deref().unwrap_or("")),
        }
    }
}

unsafe fn str_or_empty<'a>(ptr: *const c_char) -> &'a str {
    if ptr.is_null() {
        return "";
    }
    std::ffi::CStr::from_ptr(ptr).to_str().unwrap_or("")
}

/// The key the host saves the app's own language under (`setLocale`), or `NULL` when there is
/// nothing to save. Free with `bake_core_string_free`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_saved_locale_key(
    manifest_json: *const c_char,
    manifest_len: usize,
) -> *mut c_char {
    if manifest_json.is_null() || manifest_len == 0 {
        return std::ptr::null_mut();
    }
    let bytes = std::slice::from_raw_parts(manifest_json as *const u8, manifest_len);
    std::str::from_utf8(bytes)
        .ok()
        .and_then(crate::screen::saved_locale_key)
        .and_then(|key| std::ffi::CString::new(key).ok())
        .map_or(std::ptr::null_mut(), |key| key.into_raw())
}

unsafe fn write_c_string_buf(s: &str, out_buf: *mut c_char, out_cap: usize) {
    if out_buf.is_null() || out_cap == 0 {
        return;
    }
    let bytes = s.as_bytes();
    // Never half a character: the reader would get no valid text at all.
    let copy_len = s.floor_char_boundary(out_cap - 1);
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), out_buf as *mut u8, copy_len);
    *out_buf.add(copy_len) = 0;
}

/// Resolve launch screen/route, active group, safe relative `.baked` frame path, and merged
/// `params.*`/`search.*` JSON fail-closed from `manifest.json`, and the app's language
/// (`out_locale`, filled in on every result).
/// Returns `0` on success (including intentional `bake: false` screens where `out_frame_path` is `""`),
/// or non-zero when fail-closed (`out_screen`, `out_frame_path`, and `out_params_json` are set to `""`).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_resolve_screen(
    manifest_json: *const c_char,
    manifest_len: usize,
    explicit_screen: *const c_char,
    saved_group: *const c_char,
    explicit_params_json: *const c_char,
    languages: *const BakeLanguages,
    out_screen: *mut c_char,
    out_screen_cap: usize,
    out_group: *mut c_char,
    out_group_cap: usize,
    out_frame_path: *mut c_char,
    out_frame_path_cap: usize,
    out_params_json: *mut c_char,
    out_params_json_cap: usize,
    out_locale: *mut BakeAppLocale,
) -> i32 {
    write_c_string_buf("", out_screen, out_screen_cap);
    write_c_string_buf("", out_group, out_group_cap);
    write_c_string_buf("", out_frame_path, out_frame_path_cap);
    write_c_string_buf("", out_params_json, out_params_json_cap);

    let manifest_opt = if manifest_json.is_null() || manifest_len == 0 {
        None
    } else {
        let slice = std::slice::from_raw_parts(manifest_json as *const u8, manifest_len);
        match std::str::from_utf8(slice) {
            Ok(s) => Some(s),
            // Not JSON either: the same result, with a language.
            Err(_) => Some(""),
        }
    };

    let explicit_opt = if explicit_screen.is_null() {
        None
    } else {
        std::ffi::CStr::from_ptr(explicit_screen).to_str().ok()
    };

    let saved_group_opt = if saved_group.is_null() {
        None
    } else {
        std::ffi::CStr::from_ptr(saved_group).to_str().ok()
    };

    let query_params = if explicit_params_json.is_null() {
        Vec::new()
    } else {
        std::ffi::CStr::from_ptr(explicit_params_json)
            .to_str()
            .ok()
            .map(crate::screen::parse_screen_params_json)
            .unwrap_or_default()
    };

    let languages = languages.as_ref();
    let system: Vec<&str> = match languages {
        Some(l) if !l.system.is_null() => std::slice::from_raw_parts(l.system, l.system_count)
            .iter()
            .map(|tag| str_or_empty(*tag))
            .collect(),
        _ => Vec::new(),
    };
    let saved = crate::locale::saved_for_launch(
        manifest_opt.and_then(crate::screen::saved_locale_key),
        || {
            languages
                .filter(|l| !l.saved.is_null())
                .map(|l| str_or_empty(l.saved).to_owned())
        },
    );
    let languages = crate::locale::Languages {
        host: languages.map_or("", |l| str_or_empty(l.host)),
        saved: saved.as_deref().unwrap_or(""),
        system: &system,
    };
    let resolved =
        crate::screen::resolve_screen(explicit_opt, saved_group_opt, manifest_opt, languages);
    if !out_locale.is_null() {
        out_locale.write(BakeAppLocale::from(&resolved.locale));
    }
    if let Some(ref s) = resolved.screen {
        write_c_string_buf(s, out_screen, out_screen_cap);
    }
    if let Some(ref g) = resolved.group {
        write_c_string_buf(g, out_group, out_group_cap);
    }
    if let Some(ref p) = resolved.frame_rel_path {
        write_c_string_buf(p, out_frame_path, out_frame_path_cap);
    }
    let merged = crate::screen::build_frame_params(&resolved, &query_params);
    if !merged.is_empty() {
        let json = crate::screen::params_to_json(&merged);
        write_c_string_buf(&json, out_params_json, out_params_json_cap);
    }
    match resolved.error {
        None => 0,
        Some(crate::screen::ScreenResolveError::InvalidManifest) => 1,
        Some(crate::screen::ScreenResolveError::UnknownScreen(_)) => 2,
        Some(crate::screen::ScreenResolveError::InvalidFramePath(_)) => 3,
        Some(crate::screen::ScreenResolveError::NoFrameDeclared) => 4,
        Some(crate::screen::ScreenResolveError::InactiveGroup(_)) => 5,
    }
}

/// Return the unique `prop:` and `storage:` keys referenced by `resolved_screen`'s prefetches
/// as JSON (`{"props":[...],"storage":[...]}`), or `NULL` if no prefetches are declared.
/// Free with `bake_core_string_free`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_prefetch_input_keys_json(
    manifest_json: *const c_char,
    manifest_len: usize,
    resolved_screen: *const c_char,
) -> *mut c_char {
    if manifest_json.is_null() || manifest_len == 0 {
        return std::ptr::null_mut();
    }
    let slice = std::slice::from_raw_parts(manifest_json as *const u8, manifest_len);
    let Ok(manifest_str) = std::str::from_utf8(slice) else {
        return std::ptr::null_mut();
    };
    let screen_opt = if resolved_screen.is_null() {
        None
    } else {
        let Ok(s) = std::ffi::CStr::from_ptr(resolved_screen).to_str() else {
            return std::ptr::null_mut();
        };
        if s.is_empty() { None } else { Some(s) }
    };
    let Some(keys) = crate::prefetch::prefetch_input_keys(manifest_str, screen_opt) else {
        return std::ptr::null_mut();
    };
    let json = crate::prefetch::input_keys_to_json(&keys);
    std::ffi::CString::new(json).map_or(std::ptr::null_mut(), |cs| cs.into_raw())
}

/// Resolve Frame-0 HTTP prefetches for `resolved_screen` fail-closed from `manifest.json`,
/// returning a JSON array of validated requests (`[{"method","url","headers","credentials","ttlMs"}]`),
/// or `NULL` when none resolve. Free with `bake_core_string_free`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_resolve_prefetches_json(
    manifest_json: *const c_char,
    manifest_len: usize,
    resolved_screen: *const c_char,
    frame_params_json: *const c_char,
    initial_props_json: *const c_char,
    storage_json: *const c_char,
    allow_http: u8,
) -> *mut c_char {
    if manifest_json.is_null() || manifest_len == 0 {
        return std::ptr::null_mut();
    }
    let slice = std::slice::from_raw_parts(manifest_json as *const u8, manifest_len);
    let Ok(manifest_str) = std::str::from_utf8(slice) else {
        return std::ptr::null_mut();
    };
    let screen_opt = if resolved_screen.is_null() {
        None
    } else {
        let Ok(s) = std::ffi::CStr::from_ptr(resolved_screen).to_str() else {
            return std::ptr::null_mut();
        };
        if s.is_empty() { None } else { Some(s) }
    };
    let cstr_opt = |ptr: *const c_char| -> Option<&str> {
        if ptr.is_null() {
            None
        } else {
            std::ffi::CStr::from_ptr(ptr)
                .to_str()
                .ok()
                .filter(|s| !s.is_empty())
        }
    };
    let items = crate::prefetch::resolve_prefetches(
        manifest_str,
        screen_opt,
        cstr_opt(frame_params_json),
        cstr_opt(initial_props_json),
        cstr_opt(storage_json),
        allow_http != 0,
    );
    if items.is_empty() {
        return std::ptr::null_mut();
    }
    let json = crate::prefetch::resolved_prefetches_to_json(&items);
    std::ffi::CString::new(json).map_or(std::ptr::null_mut(), |cs| cs.into_raw())
}
