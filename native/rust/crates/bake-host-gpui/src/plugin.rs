//! Dynamic native module plugin loader (`bake_desktop_plugin_v1`) for the prebuilt GPUI host.
//!
//! Allows standard macOS (Swift `.dylib`) and Windows (Rust `.dll`) desktop apps to load custom
//! and registry native modules at runtime without recompiling `bakenative-app`, Hermes, or GPUI.
//!
//! # C ABI (`BAKE_DESKTOP_PLUGIN_ABI_VERSION = 1`)
//! Every plugin shared library exports 6 self-contained C symbols with zero link dependency on
//! `bakenative-app` or Hermes:
//! - `bake_desktop_plugin_abi_version() -> u32`
//! - `bake_desktop_plugin_manifest(out_len: *mut usize) -> *const u8`
//! - `bake_desktop_plugin_create(module_index: usize) -> *mut c_void`
//! - `bake_desktop_plugin_release(instance: *mut c_void)`
//! - `bake_desktop_plugin_call(...) -> *const u8`
//! - `bake_desktop_plugin_free_str(ptr: *const u8, len: usize)`

use std::collections::HashSet;
use std::ffi::{CStr, c_char, c_void};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{Map, Number, Value};

use crate::{DesktopHostHandle, DesktopModuleResult, JsiValue, ModuleDefinition};

pub const BAKE_DESKTOP_PLUGIN_ABI_VERSION: u32 = 1;
pub const MAC_PLUGIN_FILENAME: &str = "libBakeAppModules.dylib";
pub const WINDOWS_PLUGIN_FILENAME: &str = "bake_app_modules.dll";

const BYTES_TAG_KEY: &str = "$bakeBytes";

// --------------------------------------------------------------------------- JSON <-> JsiValue codec

/// Encode a `JsiValue` into JSON, preserving integral numbers and binary `Bytes` payloads.
pub fn encode_jsi_value(value: &JsiValue) -> Value {
    match value {
        JsiValue::Undefined | JsiValue::Null => Value::Null,
        JsiValue::Bool(b) => Value::Bool(*b),
        JsiValue::Number(n) => {
            if !n.is_finite() {
                Value::Null
            } else if n.fract() == 0.0 && *n >= (i64::MIN as f64) && *n < (i64::MAX as f64) {
                Value::Number(Number::from(*n as i64))
            } else {
                Number::from_f64(*n).map(Value::Number).unwrap_or(Value::Null)
            }
        }
        JsiValue::String(s) => Value::String(s.clone()),
        JsiValue::Bytes(bytes) => {
            let mut obj = Map::with_capacity(1);
            obj.insert(BYTES_TAG_KEY.to_owned(), Value::String(base64_encode(bytes)));
            Value::Object(obj)
        }
        JsiValue::Array(items) => Value::Array(items.iter().map(encode_jsi_value).collect()),
        JsiValue::Object(pairs) => {
            let mut obj = Map::with_capacity(pairs.len());
            for (k, v) in pairs {
                obj.insert(k.clone(), encode_jsi_value(v));
            }
            Value::Object(obj)
        }
    }
}

/// Decode JSON returned by a plugin back into a `JsiValue`, restoring tagged binary payloads.
pub fn decode_jsi_value(value: &Value) -> JsiValue {
    match value {
        Value::Null => JsiValue::Null,
        Value::Bool(b) => JsiValue::Bool(*b),
        Value::Number(n) => JsiValue::Number(n.as_f64().unwrap_or(0.0)),
        Value::String(s) => JsiValue::String(s.clone()),
        Value::Array(items) => JsiValue::Array(items.iter().map(decode_jsi_value).collect()),
        Value::Object(map) => {
            if map.len() == 1 {
                if let Some(Value::String(encoded)) = map.get(BYTES_TAG_KEY) {
                    if let Some(bytes) = base64_decode(encoded) {
                        return JsiValue::Bytes(bytes);
                    }
                }
            }
            JsiValue::Object(
                map.iter()
                    .map(|(k, v)| (k.clone(), decode_jsi_value(v)))
                    .collect(),
            )
        }
    }
}

fn encode_args(args: &[JsiValue]) -> Vec<u8> {
    let array = Value::Array(args.iter().map(encode_jsi_value).collect());
    serde_json::to_vec(&array).unwrap_or_else(|_| b"[]".to_vec())
}

fn decode_payload(bytes: &[u8]) -> Result<JsiValue, String> {
    if bytes.is_empty() {
        return Ok(JsiValue::Undefined);
    }
    let val: Value =
        serde_json::from_slice(bytes).map_err(|e| format!("invalid plugin JSON payload: {e}"))?;
    Ok(decode_jsi_value(&val))
}

fn decode_error(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return "E_NATIVE: plugin call failed".to_owned();
    }
    if let Ok(Value::String(s)) = serde_json::from_slice::<Value>(bytes) {
        return s;
    }
    String::from_utf8_lossy(bytes).into_owned()
}

// --------------------------------------------------------------------------- Minimal pure-Rust Base64

const B64_TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub(crate) fn base64_encode(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64_TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(B64_TABLE[((triple >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 {
            B64_TABLE[((triple >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            B64_TABLE[(triple & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

pub(crate) fn base64_decode(input: &str) -> Option<Vec<u8>> {
    let bytes: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if bytes.len() % 4 != 0 {
        return None;
    }
    let val = |b: u8| -> Option<u32> {
        match b {
            b'A'..=b'Z' => Some((b - b'A') as u32),
            b'a'..=b'z' => Some((b - b'a' + 26) as u32),
            b'0'..=b'9' => Some((b - b'0' + 52) as u32),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity((bytes.len() / 4) * 3);
    for (idx, chunk) in bytes.chunks_exact(4).enumerate() {
        let is_last = (idx + 1) * 4 == bytes.len();
        let c0 = val(chunk[0])?;
        let c1 = val(chunk[1])?;
        let pad2 = chunk[2] == b'=';
        let pad3 = chunk[3] == b'=';
        if (pad2 || pad3) && !is_last {
            return None;
        }
        if pad2 && !pad3 {
            return None;
        }
        let c2 = if pad2 { 0 } else { val(chunk[2])? };
        let c3 = if pad3 { 0 } else { val(chunk[3])? };
        let triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
        out.push(((triple >> 16) & 0xff) as u8);
        if !pad2 {
            out.push(((triple >> 8) & 0xff) as u8);
        }
        if !pad3 {
            out.push((triple & 0xff) as u8);
        }
    }
    Some(out)
}

// --------------------------------------------------------------------------- Plugin discovery

/// Resolve plugin shared-library paths to load, in deterministic order with deduplication.
///
/// Precedence:
/// 1. Explicit `--plugin` paths and `$BAKE_DESKTOP_PLUGINS` entries (missing files fail closed).
///    When any explicit/env plugin is configured (for example during `bake dev` / `bake run`),
///    the packaged plugin inside the `.app` or beside `.exe` is NOT also auto-loaded so overriding
///    a plugin never triggers duplicate module registration.
/// 2. Otherwise, the trusted packaged plugin relative to the running executable:
///    `<exe>/../Frameworks/libBakeAppModules.dylib` on macOS, or `<exe_dir>/bake_app_modules.dll`
///    on Windows (only when the file exists on disk).
///
/// Untrusted bundle / OTA update directories are never auto-loaded as native libraries.
///
/// `is_macos` picks the packaged layout only. `$BAKE_DESKTOP_PLUGINS` is a path list of the
/// system the host runs on, read by [`split_plugin_list`].
pub fn discover_plugin_paths(
    explicit: &[PathBuf],
    env_list: Option<&str>,
    exe_path: Option<&Path>,
    is_macos: bool,
) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    let mut seen = HashSet::new();

    {
        let mut push_unique = |p: PathBuf| {
            let key = std::fs::canonicalize(&p).unwrap_or_else(|_| p.clone());
            if seen.insert(key) {
                paths.push(p);
            }
        };

        for p in explicit {
            if !p.as_os_str().is_empty() {
                push_unique(p.clone());
            }
        }

        if let Some(raw) = env_list {
            for entry in split_plugin_list(raw) {
                push_unique(entry);
            }
        }
    }

    // Explicit `--plugin` flags or an explicit `BAKE_DESKTOP_PLUGINS` env var (even empty, used
    // by `bake run` when all custom module calls were removed) suppresses packaged auto-discovery.
    if !paths.is_empty() || env_list.is_some() {
        return paths;
    }

    let filename = if is_macos {
        MAC_PLUGIN_FILENAME
    } else {
        WINDOWS_PLUGIN_FILENAME
    };

    if let Some(exe) = exe_path {
        let packaged = if is_macos {
            exe.parent()
                .and_then(|p| p.parent())
                .map(|contents| contents.join("Frameworks").join(filename))
        } else {
            exe.parent().map(|dir| dir.join(filename))
        };
        if let Some(candidate) = packaged.filter(|p| p.is_file()) {
            paths.push(candidate);
        }
    }

    paths
}

/// The entries of a `$BAKE_DESKTOP_PLUGINS` value, split as the running system splits `PATH`
/// (`;` on Windows, `:` elsewhere), so a Windows path keeps its drive letter (`C:\...`). Blank
/// entries and the spaces around an entry are dropped.
pub fn split_plugin_list(raw: &str) -> Vec<PathBuf> {
    std::env::split_paths(raw)
        .filter_map(|entry| {
            let trimmed = entry.to_str()?.trim();
            (!trimmed.is_empty()).then(|| PathBuf::from(trimmed))
        })
        .collect()
}

// --------------------------------------------------------------------------- Manifest schema

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginMemberManifest {
    pub name: String,
    pub kind: PluginMemberKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PluginMemberKind {
    Function,
    AsyncFunction,
    Constant,
    Event,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginModuleManifest {
    pub name: String,
    pub members: Vec<PluginMemberManifest>,
}

/// Parse and validate the UTF-8 JSON returned by `bake_desktop_plugin_manifest`.
pub fn parse_plugin_manifest(bytes: &[u8]) -> Result<Vec<PluginModuleManifest>, String> {
    let raw: Value = serde_json::from_slice(bytes)
        .map_err(|e| format!("invalid desktop plugin manifest JSON: {e}"))?;
    let arr = raw
        .as_array()
        .ok_or_else(|| "desktop plugin manifest must be a JSON array".to_owned())?;
    let mut modules = Vec::with_capacity(arr.len());
    for (idx, item) in arr.iter().enumerate() {
        let obj = item
            .as_object()
            .ok_or_else(|| format!("plugin manifest module[{idx}] must be an object"))?;
        let name = obj
            .get("name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("plugin manifest module[{idx}] missing non-empty `name`"))?
            .to_owned();
        let members_arr = obj
            .get("members")
            .and_then(Value::as_array)
            .ok_or_else(|| format!("plugin manifest module `{name}` missing `members` array"))?;
        let mut members = Vec::with_capacity(members_arr.len());
        for (m_idx, member) in members_arr.iter().enumerate() {
            let m_obj = member.as_object().ok_or_else(|| {
                format!("plugin manifest module `{name}` member[{m_idx}] must be an object")
            })?;
            let m_name = m_obj
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    format!("plugin manifest module `{name}` member[{m_idx}] missing `name`")
                })?
                .to_owned();
            let m_kind = match m_obj.get("kind").and_then(Value::as_str) {
                Some("function") => PluginMemberKind::Function,
                Some("asyncFunction") => PluginMemberKind::AsyncFunction,
                Some("constant") => PluginMemberKind::Constant,
                Some("event") => PluginMemberKind::Event,
                other => {
                    return Err(format!(
                        "plugin manifest module `{name}` member `{m_name}` has invalid kind {other:?}"
                    ));
                }
            };
            members.push(PluginMemberManifest {
                name: m_name,
                kind: m_kind,
            });
        }
        modules.push(PluginModuleManifest { name, members });
    }
    Ok(modules)
}

// --------------------------------------------------------------------------- C ABI FFI types & loader

type AbiVersionFn = unsafe extern "C" fn() -> u32;
type ManifestFn = unsafe extern "C" fn(*mut usize) -> *const u8;
type CreateFn = unsafe extern "C" fn(usize) -> *mut c_void;
type ReleaseFn = unsafe extern "C" fn(*mut c_void);
type DeliverFn = unsafe extern "C" fn(*mut c_void, *const u8, usize, bool);
type ReleaseCbFn = unsafe extern "C" fn(*mut c_void);
type CallFn = unsafe extern "C" fn(
    *mut c_void,
    usize,
    *const u8,
    usize,
    *mut c_void,
    DeliverFn,
    ReleaseCbFn,
    *mut usize,
    *mut bool,
) -> *const u8;
type FreeStrFn = unsafe extern "C" fn(*const u8, usize);

#[derive(Clone, Copy)]
struct PluginVTable {
    create: CreateFn,
    release: ReleaseFn,
    call: CallFn,
    free_str: FreeStrFn,
}

struct PluginCallback {
    host: DesktopHostHandle,
    id: u32,
    event: Option<String>,
}

unsafe extern "C" fn deliver_trampoline(
    ctx: *mut c_void,
    payload: *const u8,
    payload_len: usize,
    failed: bool,
) {
    if ctx.is_null() {
        return;
    }
    let callback = unsafe { &*ctx.cast::<PluginCallback>() };
    let slice = if payload.is_null() || payload_len == 0 {
        &[][..]
    } else {
        unsafe { std::slice::from_raw_parts(payload, payload_len) }
    };
    if let Some(event) = &callback.event {
        if !failed {
            if let Ok(value) = decode_payload(slice) {
                callback.host.emit_host_event(event, value);
            }
        }
    } else {
        let result = if failed {
            Err(decode_error(slice))
        } else {
            decode_payload(slice)
        };
        callback.host.settle_promise(callback.id, result);
    }
}

unsafe extern "C" fn release_trampoline(ctx: *mut c_void) {
    if !ctx.is_null() {
        unsafe { drop(Box::from_raw(ctx.cast::<PluginCallback>())) };
    }
}

struct PluginInstance {
    raw: *mut c_void,
    vtable: PluginVTable,
}

// GPUI dispatches calls on the UI thread; the instance handle can be dropped on any thread.
unsafe impl Send for PluginInstance {}
unsafe impl Sync for PluginInstance {}

impl Drop for PluginInstance {
    fn drop(&mut self) {
        if !self.raw.is_null() {
            unsafe { (self.vtable.release)(self.raw) };
        }
    }
}

impl PluginInstance {
    fn call(
        &self,
        member_index: usize,
        args: &[JsiValue],
        callback: Option<PluginCallback>,
    ) -> Result<JsiValue, String> {
        let args_json = encode_args(args);
        let cb_ptr = callback.map_or(std::ptr::null_mut(), |c| Box::into_raw(Box::new(c)).cast());
        let mut out_len: usize = 0;
        let mut failed = false;
        let ptr = unsafe {
            (self.vtable.call)(
                self.raw,
                member_index,
                args_json.as_ptr(),
                args_json.len(),
                cb_ptr,
                deliver_trampoline,
                release_trampoline,
                &mut out_len,
                &mut failed,
            )
        };
        if ptr.is_null() {
            return if failed {
                Err("E_NATIVE: plugin call failed".to_owned())
            } else {
                Ok(JsiValue::Undefined)
            };
        }
        let slice = unsafe { std::slice::from_raw_parts(ptr, out_len) };
        let res = if failed {
            Err(decode_error(slice))
        } else {
            decode_payload(slice)
        };
        unsafe { (self.vtable.free_str)(ptr, out_len) };
        res
    }
}

#[cfg(unix)]
mod sys {
    use super::*;
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    const RTLD_NOW: i32 = 0x2;
    const RTLD_LOCAL: i32 = 0x4;

    unsafe extern "C" {
        fn dlopen(filename: *const c_char, flags: i32) -> *mut c_void;
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
        fn dlerror() -> *const c_char;
    }

    pub struct RawLibrary(*mut c_void);

    impl RawLibrary {
        pub fn open(path: &Path) -> Result<Self, String> {
            let cpath = CString::new(path.as_os_str().as_bytes())
                .map_err(|_| format!("invalid plugin path (NUL byte): {}", path.display()))?;
            let handle = unsafe { dlopen(cpath.as_ptr(), RTLD_NOW | RTLD_LOCAL) };
            if handle.is_null() {
                let err = unsafe {
                    let p = dlerror();
                    if p.is_null() {
                        "unknown dlopen error".to_owned()
                    } else {
                        CStr::from_ptr(p).to_string_lossy().into_owned()
                    }
                };
                return Err(format!("failed to load desktop plugin {}: {err}", path.display()));
            }
            Ok(Self(handle))
        }

        pub unsafe fn symbol(&self, name: &[u8]) -> Result<*mut c_void, String> {
            debug_assert!(name.ends_with(&[0]));
            let ptr = unsafe { dlsym(self.0, name.as_ptr().cast()) };
            if ptr.is_null() {
                let sym = CStr::from_bytes_with_nul(name)
                    .map(|c| c.to_string_lossy().into_owned())
                    .unwrap_or_default();
                return Err(format!("desktop plugin missing required symbol `{sym}`"));
            }
            Ok(ptr)
        }
    }
}

#[cfg(windows)]
mod sys {
    use super::*;
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::Foundation::HMODULE;
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    use windows::core::{PCSTR, PCWSTR};

    pub struct RawLibrary(HMODULE);

    impl RawLibrary {
        pub fn open(path: &Path) -> Result<Self, String> {
            let wide: Vec<u16> = path
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let handle = unsafe { LoadLibraryW(PCWSTR(wide.as_ptr())) }
                .map_err(|e| format!("failed to load desktop plugin {}: {e}", path.display()))?;
            Ok(Self(handle))
        }

        pub unsafe fn symbol(&self, name: &[u8]) -> Result<*mut c_void, String> {
            debug_assert!(name.ends_with(&[0]));
            let Some(func) = (unsafe { GetProcAddress(self.0, PCSTR(name.as_ptr())) }) else {
                let sym = CStr::from_bytes_with_nul(name)
                    .map(|c| c.to_string_lossy().into_owned())
                    .unwrap_or_default();
                return Err(format!("desktop plugin missing required symbol `{sym}`"));
            };
            Ok(func as *mut c_void)
        }
    }
}

/// Load a desktop native module plugin shared library and convert its modules into
/// [`ModuleDefinition`] entries ready for [`crate::DesktopAppConfig::modules`].
///
/// The shared library remains loaded for the lifetime of the process so async callbacks and
/// native subscriptions never dangle.
pub fn load_plugin_modules(path: &Path) -> Result<Vec<ModuleDefinition>, String> {
    let lib = sys::RawLibrary::open(path)?;

    let abi_version: AbiVersionFn = unsafe { std::mem::transmute(lib.symbol(b"bake_desktop_plugin_abi_version\0")?) };
    let manifest_fn: ManifestFn = unsafe { std::mem::transmute(lib.symbol(b"bake_desktop_plugin_manifest\0")?) };
    let create: CreateFn = unsafe { std::mem::transmute(lib.symbol(b"bake_desktop_plugin_create\0")?) };
    let release: ReleaseFn = unsafe { std::mem::transmute(lib.symbol(b"bake_desktop_plugin_release\0")?) };
    let call: CallFn = unsafe { std::mem::transmute(lib.symbol(b"bake_desktop_plugin_call\0")?) };
    let free_str: FreeStrFn = unsafe { std::mem::transmute(lib.symbol(b"bake_desktop_plugin_free_str\0")?) };

    let version = unsafe { abi_version() };
    if version != BAKE_DESKTOP_PLUGIN_ABI_VERSION {
        return Err(format!(
            "desktop plugin {} uses ABI v{version}, expected v{BAKE_DESKTOP_PLUGIN_ABI_VERSION}; rebuild the app bundle",
            path.display()
        ));
    }

    let mut manifest_len: usize = 0;
    let manifest_ptr = unsafe { manifest_fn(&mut manifest_len) };
    if manifest_ptr.is_null() {
        return Err(format!("desktop plugin {} returned null manifest", path.display()));
    }
    let manifest_bytes = unsafe { std::slice::from_raw_parts(manifest_ptr, manifest_len) };
    let manifest = parse_plugin_manifest(manifest_bytes);
    unsafe { free_str(manifest_ptr, manifest_len) };
    let manifest = manifest?;

    let vtable = PluginVTable {
        create,
        release,
        call,
        free_str,
    };

    let mut defs = Vec::with_capacity(manifest.len());
    for (mod_idx, module) in manifest.into_iter().enumerate() {
        let raw = unsafe { (vtable.create)(mod_idx) };
        if raw.is_null() {
            return Err(format!(
                "desktop plugin {} failed to instantiate module `{}`",
                path.display(),
                module.name
            ));
        }
        let instance = Arc::new(PluginInstance { raw, vtable });
        let mod_name = module.name;
        let mut def = ModuleDefinition::try_new(mod_name.clone())?;
        for (member_idx, member) in module.members.into_iter().enumerate() {
            match member.kind {
                PluginMemberKind::Constant => {
                    let val = instance.call(member_idx, &[], None).map_err(|e| {
                        format!("constant {mod_name}.{} failed: {e}", member.name)
                    })?;
                    def = def.try_constant(member.name, val)?;
                }
                PluginMemberKind::Function
                | PluginMemberKind::AsyncFunction
                | PluginMemberKind::Event => {
                    let instance = instance.clone();
                    let kind = member.kind;
                    let event_path = (kind == PluginMemberKind::Event)
                        .then(|| format!("{mod_name}.{}", member.name));
                    let handler = move |id: u32, args: &[JsiValue], host: &DesktopHostHandle| {
                        let promise = kind == PluginMemberKind::AsyncFunction;
                        let subscribe = kind == PluginMemberKind::Event
                            && args.first() == Some(&JsiValue::Bool(true));
                        let cb = (promise || subscribe).then(|| PluginCallback {
                            host: host.clone(),
                            id,
                            event: subscribe.then(|| event_path.clone().unwrap_or_default()),
                        });
                        let result = instance.call(member_idx, args, cb);
                        if promise {
                            if result.is_err() {
                                host.settle_promise(id, result);
                            }
                            DesktopModuleResult::AsyncPending
                        } else {
                            DesktopModuleResult::Sync(result)
                        }
                    };
                    def = if kind == PluginMemberKind::Event {
                        def.try_event_function(member.name, handler)?
                    } else {
                        def.try_raw_function(member.name, handler)?
                    };
                }
            }
        }
        defs.push(def);
    }

    // Intentionally keep `lib` loaded for process lifetime.
    std::mem::forget(lib);
    Ok(defs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_codec_roundtrips_all_jsi_value_variants() {
        let input = JsiValue::Object(vec![
            ("nil".into(), JsiValue::Null),
            ("flag".into(), JsiValue::Bool(true)),
            ("int".into(), JsiValue::Number(42.0)),
            ("float".into(), JsiValue::Number(3.25)),
            ("text".into(), JsiValue::String("hello 세계".into())),
            ("bytes".into(), JsiValue::Bytes(vec![0, 1, 2, 254, 255])),
            (
                "nested".into(),
                JsiValue::Array(vec![
                    JsiValue::Number(-7.0),
                    JsiValue::Bytes(b"bake".to_vec()),
                ]),
            ),
        ]);
        let json = encode_jsi_value(&input);
        assert_eq!(json["int"], serde_json::json!(42));
        assert!(json["int"].is_i64());
        let decoded = decode_jsi_value(&json);
        assert_eq!(decoded, input);
    }

    #[test]
    fn base64_roundtrip_handles_empty_and_all_padding_lengths() {
        for sample in [&b""[..], b"a", b"ab", b"abc", b"abcd", &[0u8, 127, 128, 255]] {
            let encoded = base64_encode(sample);
            let decoded = base64_decode(&encoded).expect("valid base64");
            assert_eq!(decoded.as_slice(), sample);
        }
        assert!(base64_decode("abc").is_none());
        assert!(base64_decode("a=bc").is_none());
    }

    #[test]
    fn parse_plugin_manifest_validates_schema() {
        let ok = br#"[
            {"name":"Crypto","members":[
                {"name":"digestString","kind":"function"},
                {"name":"hashAsync","kind":"asyncFunction"},
                {"name":"version","kind":"constant"},
                {"name":"onTick","kind":"event"}
            ]}
        ]"#;
        let parsed = parse_plugin_manifest(ok).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].name, "Crypto");
        assert_eq!(parsed[0].members.len(), 4);
        assert_eq!(parsed[0].members[3].kind, PluginMemberKind::Event);

        assert!(parse_plugin_manifest(br#"{"not":"array"}"#).is_err());
        assert!(parse_plugin_manifest(br#"[{"name":"Bad","members":[{"name":"x","kind":"bogus"}]}]"#).is_err());
    }

    #[test]
    fn discover_plugin_paths_respects_precedence_and_deduplicates() {
        let tmp = std::env::temp_dir().join(format!("bn-plugin-disc-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let mac_contents = tmp.join("App.app/Contents");
        let exe = mac_contents.join("MacOS/App");
        let frameworks_dylib = mac_contents.join("Frameworks").join(MAC_PLUGIN_FILENAME);
        let override_dylib = tmp.join("dev-override").join(MAC_PLUGIN_FILENAME);
        std::fs::create_dir_all(frameworks_dylib.parent().unwrap()).unwrap();
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::create_dir_all(override_dylib.parent().unwrap()).unwrap();
        std::fs::write(&frameworks_dylib, b"").unwrap();
        std::fs::write(&override_dylib, b"").unwrap();

        // Packaged auto-discovery when no explicit/env override is given.
        let auto = discover_plugin_paths(&[], None, Some(&exe), true);
        assert_eq!(auto, vec![frameworks_dylib.clone()]);

        // Explicit/env override suppresses packaged auto-load (prevents duplicate module crash).
        // The list is joined as this system joins `PATH`, whichever layout is asked for.
        let env_str = path_list(&[&override_dylib, &override_dylib]);
        for is_macos in [true, false] {
            let overridden = discover_plugin_paths(&[], Some(&env_str), Some(&exe), is_macos);
            assert_eq!(overridden, vec![override_dylib.clone()]);
        }

        // Explicit empty BAKE_DESKTOP_PLUGINS="" suppresses stale packaged plugin during dev watch.
        let disabled = discover_plugin_paths(&[], Some(""), Some(&exe), true);
        assert!(disabled.is_empty());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    fn path_list(paths: &[&Path]) -> String {
        std::env::join_paths(paths).unwrap().into_string().unwrap()
    }

    #[test]
    fn discover_plugin_paths_finds_the_plugin_beside_a_windows_executable() {
        let tmp = std::env::temp_dir().join(format!("bn-plugin-win-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        let exe = tmp.join("App.exe");
        assert!(discover_plugin_paths(&[], None, Some(&exe), false).is_empty());

        let packaged = tmp.join(WINDOWS_PLUGIN_FILENAME);
        std::fs::write(&packaged, b"").unwrap();
        assert_eq!(
            discover_plugin_paths(&[], None, Some(&exe), false),
            vec![packaged]
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn split_plugin_list_keeps_whole_paths_and_drops_blank_entries() {
        let first = std::env::temp_dir().join("one").join(MAC_PLUGIN_FILENAME);
        let second = std::env::temp_dir()
            .join("two")
            .join(WINDOWS_PLUGIN_FILENAME);
        let separator = if cfg!(windows) { ';' } else { ':' };

        assert_eq!(
            split_plugin_list(&path_list(&[&first, &second])),
            vec![first.clone(), second.clone()]
        );
        // Spaces around an entry and empty entries are not paths.
        let padded = format!(
            " {} {separator}{separator} {} ",
            first.display(),
            second.display()
        );
        assert_eq!(split_plugin_list(&padded), vec![first.clone(), second]);
        assert!(split_plugin_list("").is_empty());
        assert!(split_plugin_list(&format!(" {separator} ")).is_empty());
        // A Windows path's drive letter is part of the path, not a separator.
        #[cfg(windows)]
        assert_eq!(
            split_plugin_list(r"C:\plugins\a.dll"),
            vec![PathBuf::from(r"C:\plugins\a.dll")]
        );
    }

    #[test]
    fn load_plugin_modules_fails_closed_on_missing_file() {
        let missing = Path::new("/nonexistent/path/libMissingBakePlugin.dylib");
        let err = load_plugin_modules(missing).err().expect("should fail");
        assert!(err.contains("failed to load desktop plugin"));
    }
}
