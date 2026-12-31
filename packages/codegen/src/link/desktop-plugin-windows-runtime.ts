/**
 * Lightweight standalone Rust `cdylib` runtime + C ABI v1 bridge (`bake_app_modules.dll`) for
 * Windows prebuilt GPUI dynamic plugin loading.
 *
 * Depends ONLY on `serde` and `serde_json` — zero `bake-host-gpui`, `bake-jsi`, `gpui`, `tokio`,
 * `hermes`, or `--bakenative` checkout required.
 */

export const DESKTOP_PLUGIN_WINDOWS_MODULES_RS = `// Standalone plugin adapter for generated Windows module traits and unmodified registry Rust sources.
#![allow(dead_code)]
use std::ops::RangeInclusive;
use std::sync::{Arc, Mutex};

pub type Any = serde_json::Value;
pub type OptionalAny = Option<Any>;
pub type Subscription = Box<dyn FnOnce() + Send>;

#[derive(Debug)]
pub struct ModuleError {
    pub code: String,
    pub message: String,
}

impl ModuleError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

impl std::fmt::Display for ModuleError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

pub fn argument<T: serde::de::DeserializeOwned>(
    args: &[Any],
    index: usize,
) -> Result<T, ModuleError> {
    serde_json::from_value(args.get(index).cloned().unwrap_or(Any::Null))
        .map_err(|e| ModuleError::new("E_ARGUMENT", format!("argument {index}: {e}")))
}

pub fn encode(value: impl serde::Serialize) -> Any {
    serde_json::to_value(value).expect("serializable native spec value")
}

pub type EmitFn = Arc<dyn Fn(Result<Any, String>) + Send + Sync>;

pub enum MemberEntry {
    Constant {
        name: &'static str,
        value: Any,
    },
    Sync {
        name: &'static str,
        call: Box<dyn Fn(&[Any]) -> Result<Any, ModuleError> + Send + Sync>,
    },
    Async {
        name: &'static str,
        call: Arc<dyn Fn(&[Any]) -> Result<Any, ModuleError> + Send + Sync>,
    },
    Event {
        name: &'static str,
        active: Mutex<Option<Subscription>>,
        subscribe: Box<
            dyn Fn(Box<dyn Fn(Any) + Send + Sync>) -> Result<Subscription, ModuleError>
                + Send
                + Sync,
        >,
    },
}

pub struct PluginModule {
    pub name: &'static str,
    pub members: Vec<MemberEntry>,
}

impl PluginModule {
    pub fn new(name: &'static str) -> Self {
        Self {
            name,
            members: Vec::new(),
        }
    }

    pub fn constant(mut self, name: &'static str, value: Any) -> Self {
        self.members.push(MemberEntry::Constant { name, value });
        self
    }

    pub fn cancel_all(&self) {
        for member in &self.members {
            if let MemberEntry::Event { active, .. } = member {
                let stop = active.lock().unwrap_or_else(|e| e.into_inner()).take();
                if let Some(stop) = stop {
                    stop();
                }
            }
        }
    }
}

// App tests exercise the very same member table and argument decoders as the DLL.
#[cfg(test)]
impl PluginModule {
    pub fn invoke(&self, method: &str, args: &[Any]) -> Result<Any, ModuleError> {
        for member in &self.members {
            match member {
                MemberEntry::Constant { name, value } if *name == method && args.is_empty() => {
                    return Ok(value.clone());
                }
                MemberEntry::Sync { name, call } if *name == method => return call(args),
                _ => {}
            }
        }
        Err(ModuleError::new("E_ARGUMENT", format!("invalid call to {method}")))
    }

    pub fn invoke_async(&self, method: &str, args: &[Any]) -> Result<Any, ModuleError> {
        for member in &self.members {
            if let MemberEntry::Async { name, call } = member {
                if *name == method {
                    return call(args);
                }
            }
        }
        Err(ModuleError::new("E_ARGUMENT", format!("invalid call to {method}")))
    }
}

impl Drop for PluginModule {
    fn drop(&mut self) {
        self.cancel_all();
    }
}

pub fn function(
    mut def: PluginModule,
    name: &'static str,
    worker: bool,
    count: RangeInclusive<usize>,
    call: impl Fn(&[Any]) -> Result<Any, ModuleError> + Send + Sync + 'static,
) -> PluginModule {
    let wrapped = move |args: &[Any]| {
        if !count.contains(&args.len()) {
            return Err(ModuleError::new("E_ARGUMENT", format!("{name} expects {count:?} arguments")));
        }
        call(args)
    };
    if worker {
        def.members.push(MemberEntry::Async {
            name,
            call: Arc::new(wrapped),
        });
    } else {
        def.members.push(MemberEntry::Sync {
            name,
            call: Box::new(wrapped),
        });
    }
    def
}

pub fn event(
    mut def: PluginModule,
    name: &'static str,
    _path: &'static str,
    subscribe: impl Fn(Box<dyn Fn(Any) + Send + Sync>) -> Result<Subscription, ModuleError>
        + Send
        + Sync
        + 'static,
) -> PluginModule {
    def.members.push(MemberEntry::Event {
        name,
        active: Mutex::new(None),
        subscribe: Box::new(subscribe),
    });
    def
}
`;

export const DESKTOP_PLUGIN_WINDOWS_ABI_RS = `// C ABI v1 exports for BakeNative Windows prebuilt GPUI dynamic plugin (bake_app_modules.dll).
use std::ffi::c_void;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Arc, Mutex, OnceLock, mpsc};

use crate::modules::{Any, MemberEntry, PluginModule};

const BYTES_TAG_KEY: &str = "$bakeBytes";

fn base64_decode(input: &str) -> Option<Vec<u8>> {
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

/// Convert host-encoded \`{"$bakeBytes":"<base64>"}\` objects into JSON byte arrays, matching
/// \`greenfield-windows-runtime.ts\` so Windows modules see identical \`serde_json::Value\` shapes.
fn decode_bake_bytes(value: Any) -> Any {
    match value {
        Any::Array(items) => Any::Array(items.into_iter().map(decode_bake_bytes).collect()),
        Any::Object(map) => {
            if map.len() == 1 {
                if let Some(Any::String(encoded)) = map.get(BYTES_TAG_KEY) {
                    if let Some(bytes) = base64_decode(encoded) {
                        return Any::from(bytes);
                    }
                }
            }
            Any::Object(
                map.into_iter()
                    .map(|(k, v)| (k, decode_bake_bytes(v)))
                    .collect(),
            )
        }
        other => other,
    }
}

type WorkerJob = Box<dyn FnOnce() + Send + 'static>;

fn worker_pool() -> &'static mpsc::Sender<WorkerJob> {
    static POOL: OnceLock<mpsc::Sender<WorkerJob>> = OnceLock::new();
    POOL.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<WorkerJob>();
        let rx = Arc::new(Mutex::new(rx));
        let workers = std::thread::available_parallelism()
            .map(|n| n.get().clamp(2, 8))
            .unwrap_or(4);
        for _ in 0..workers {
            let rx = rx.clone();
            let _ = std::thread::Builder::new()
                .name("bake-plugin-worker".into())
                .spawn(move || loop {
                    let job = {
                        let guard = rx.lock().unwrap_or_else(|e| e.into_inner());
                        guard.recv()
                    };
                    match job {
                        Ok(job) => job(),
                        Err(_) => break,
                    }
                });
        }
        tx
    })
}

type DeliverFn = unsafe extern "C" fn(*mut c_void, *const u8, usize, bool);
type ReleaseFn = unsafe extern "C" fn(*mut c_void);

struct HostCallback {
    ctx: *mut c_void,
    deliver: DeliverFn,
    release: ReleaseFn,
}

unsafe impl Send for HostCallback {}
unsafe impl Sync for HostCallback {}

impl HostCallback {
    fn send_ok(&self, value: &Any) {
        let bytes = serde_json::to_vec(value).unwrap_or_else(|_| b"null".to_vec());
        unsafe { (self.deliver)(self.ctx, bytes.as_ptr(), bytes.len(), false) };
    }

    fn send_err(&self, message: &str) {
        let bytes = message.as_bytes();
        unsafe { (self.deliver)(self.ctx, bytes.as_ptr(), bytes.len(), true) };
    }
}

impl Drop for HostCallback {
    fn drop(&mut self) {
        if !self.ctx.is_null() {
            unsafe { (self.release)(self.ctx) };
        }
    }
}

fn alloc_bytes(bytes: Vec<u8>, out_len: *mut usize) -> *const u8 {
    let boxed = bytes.into_boxed_slice();
    let len = boxed.len();
    let ptr = Box::into_raw(boxed) as *const u8;
    unsafe {
        if !out_len.is_null() {
            *out_len = len;
        }
    }
    ptr
}

#[unsafe(no_mangle)]
pub extern "C" fn bake_desktop_plugin_abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn bake_desktop_plugin_manifest(out_len: *mut usize) -> *const u8 {
    alloc_bytes(crate::PLUGIN_MANIFEST_JSON.as_bytes().to_vec(), out_len)
}

#[unsafe(no_mangle)]
pub extern "C" fn bake_desktop_plugin_create(module_index: usize) -> *mut c_void {
    match catch_unwind(|| crate::create_plugin_module(module_index)) {
        Ok(Some(module)) => Box::into_raw(Box::new(module)).cast(),
        _ => std::ptr::null_mut(),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn bake_desktop_plugin_release(instance: *mut c_void) {
    if !instance.is_null() {
        let _ = catch_unwind(AssertUnwindSafe(|| unsafe {
            drop(Box::from_raw(instance.cast::<PluginModule>()));
        }));
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn bake_desktop_plugin_call(
    instance: *mut c_void,
    member_index: usize,
    args_ptr: *const u8,
    args_len: usize,
    cb_ctx: *mut c_void,
    deliver: DeliverFn,
    release: ReleaseFn,
    out_len: *mut usize,
    out_failed: *mut bool,
) -> *const u8 {
    unsafe {
        if !out_len.is_null() {
            *out_len = 0;
        }
        if !out_failed.is_null() {
            *out_failed = false;
        }
    }
    let callback = (!cb_ctx.is_null()).then(|| {
        Arc::new(HostCallback {
            ctx: cb_ctx,
            deliver,
            release,
        })
    });
    if instance.is_null() {
        unsafe {
            if !out_failed.is_null() {
                *out_failed = true;
            }
        }
        return alloc_bytes(b"E_NATIVE: null plugin instance".to_vec(), out_len);
    }

    let args: Vec<Any> = if args_ptr.is_null() || args_len == 0 {
        Vec::new()
    } else {
        let slice = unsafe { std::slice::from_raw_parts(args_ptr, args_len) };
        serde_json::from_slice::<Vec<Any>>(slice)
            .unwrap_or_default()
            .into_iter()
            .map(decode_bake_bytes)
            .collect()
    };

    let result = catch_unwind(AssertUnwindSafe(|| {
        let module = unsafe { &*instance.cast::<PluginModule>() };
        let Some(member) = module.members.get(member_index) else {
            return Err(format!("E_NATIVE: invalid member index {member_index}"));
        };
        match member {
            MemberEntry::Constant { value, .. } => Ok(Some(value.clone())),
            MemberEntry::Sync { call, .. } => call(&args).map(Some).map_err(|e| e.to_string()),
            MemberEntry::Async { call, .. } => {
                let call = call.clone();
                if let Some(cb) = callback {
                    let _ = worker_pool().send(Box::new(move || {
                        let res = catch_unwind(AssertUnwindSafe(|| call(&args).map_err(|e| e.to_string())))
                            .unwrap_or_else(|_| Err("E_NATIVE: native module panicked".into()));
                        match res {
                            Ok(val) => cb.send_ok(&val),
                            Err(err) => cb.send_err(&err),
                        }
                    }));
                }
                Ok(None)
            }
            MemberEntry::Event {
                active, subscribe, ..
            } => {
                let start = matches!(args.first(), Some(Any::Bool(true)));
                // Drop lock before running user stop()/subscribe() callbacks to avoid deadlock or poisoning.
                let previous = active.lock().unwrap_or_else(|e| e.into_inner()).take();
                if let Some(stop) = previous {
                    stop();
                }
                if start {
                    if let Some(cb) = callback {
                        let stop = subscribe(Box::new(move |payload| cb.send_ok(&payload)))
                            .map_err(|e| e.to_string())?;
                        let replaced = active.lock().unwrap_or_else(|e| e.into_inner()).replace(stop);
                        if let Some(old) = replaced {
                            old();
                        }
                    }
                }
                Ok(Some(Any::Null))
            }
        }
    }));

    match result {
        Ok(Ok(Some(val))) => {
            let bytes = serde_json::to_vec(&val).unwrap_or_else(|_| b"null".to_vec());
            alloc_bytes(bytes, out_len)
        }
        Ok(Ok(None)) => std::ptr::null(),
        Ok(Err(msg)) => {
            unsafe {
                if !out_failed.is_null() {
                    *out_failed = true;
                }
            }
            alloc_bytes(msg.into_bytes(), out_len)
        }
        Err(_) => {
            unsafe {
                if !out_failed.is_null() {
                    *out_failed = true;
                }
            }
            alloc_bytes(b"E_NATIVE: native module panicked".to_vec(), out_len)
        }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn bake_desktop_plugin_free_str(ptr: *const u8, len: usize) {
    if !ptr.is_null() {
        unsafe {
            let slice = std::ptr::slice_from_raw_parts_mut(ptr as *mut u8, len);
            drop(Box::from_raw(slice));
        }
    }
}
`;
