// Sqlite on Windows: dynamically loads the system winsqlite3.dll (shipped with Windows 10/11)
// via LoadLibraryW / GetProcAddress — zero external crates. Spec: Sqlite.native.ts next to this
// file. Copied into the app by `bake add sqlite` (registry/modules/sqlite); the app owns it.

use std::collections::HashMap;
use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use crate::sqlite_spec::*;
use bake_runtime::app_directories::{is_development, warn, AppDirectories};
use bake_runtime::modules::{Any, ModuleError};

struct DbPtr(*mut c_void);
unsafe impl Send for DbPtr {}

pub struct SqliteModule {
    next_id: AtomicU64,
    databases: Mutex<HashMap<String, DbPtr>>,
}

impl Default for SqliteModule {
    fn default() -> Self {
        Self {
            next_id: AtomicU64::new(1),
            databases: Mutex::new(HashMap::new()),
        }
    }
}

impl Drop for SqliteModule {
    fn drop(&mut self) {
        if let Ok(api) = winsqlite::api() {
            let mut map = self.databases.lock().unwrap();
            for (_, db) in map.drain() {
                unsafe { (api.close_v2)(db.0) };
            }
        }
    }
}

impl SqliteSpec for SqliteModule {
    fn open(&self, name: String) -> Result<String, ModuleError> {
        let dir = default_db_dir();
        let path = resolve_db_path(&name, &dir)?;
        let c_path = CString::new(path.as_str())
            .map_err(|_| ModuleError::new("E_ARGUMENT", "Sqlite.open: path has NUL byte"))?;
        let api = winsqlite::api()?;
        if path != ":memory:" {
            if let Some(shared) = AppDirectories::current().shared_databases.as_ref().filter(|_| is_development()) {
                let new = Path::new(&path);
                if new.parent() == Some(&dir) {
                    if let Some(note) = note_of_move(&shared.join(&name), new, Path::exists) {
                        warn(&note);
                    }
                }
            }
            if let Some(parent) = Path::new(&path).parent() {
                if !parent.as_os_str().is_empty() {
                    let _ = std::fs::create_dir_all(parent);
                }
            }
        }
        let mut db: *mut c_void = std::ptr::null_mut();
        let flags = winsqlite::SQLITE_OPEN_READWRITE | winsqlite::SQLITE_OPEN_CREATE | winsqlite::SQLITE_OPEN_FULLMUTEX;
        let rc = unsafe { (api.open_v2)(c_path.as_ptr(), &mut db, flags, std::ptr::null()) };
        if rc != winsqlite::SQLITE_OK || db.is_null() {
            let msg = if !db.is_null() {
                let s = winsqlite::err_msg(api, db);
                unsafe { (api.close_v2)(db) };
                s
            } else {
                format!("sqlite3_open_v2 failed ({rc})")
            };
            return Err(ModuleError::new("E_FAILED", format!("Sqlite.open: {msg}")));
        }
        let handle = format!("db-{}", self.next_id.fetch_add(1, Ordering::Relaxed));
        self.databases.lock().unwrap_or_else(|e| e.into_inner()).insert(handle.clone(), DbPtr(db));
        Ok(handle)
    }

    fn close(&self, handle: String) -> Result<(), ModuleError> {
        let api = winsqlite::api()?;
        let db = self.databases.lock().unwrap_or_else(|e| e.into_inner()).remove(&handle);
        if let Some(db) = db {
            let rc = unsafe { (api.close_v2)(db.0) };
            if rc != winsqlite::SQLITE_OK {
                return Err(ModuleError::new("E_FAILED", format!("Sqlite.close failed ({rc})")));
            }
        }
        Ok(())
    }

    fn execute(&self, handle: String, sql: String, params: Option<Vec<Any>>) -> Result<SqliteExecuteResult, ModuleError> {
        let c_sql = validate_sql("Sqlite.execute", &sql)?;
        let api = winsqlite::api()?;
        let map = self.databases.lock().unwrap_or_else(|e| e.into_inner());
        let db = map
            .get(&handle)
            .ok_or_else(|| ModuleError::new("E_ARGUMENT", format!("Sqlite: unknown or closed handle \"{handle}\"")))?
            .0;

        let mut stmt: *mut c_void = std::ptr::null_mut();
        if unsafe { (api.prepare_v2)(db, c_sql.as_ptr(), -1, &mut stmt, std::ptr::null_mut()) } != winsqlite::SQLITE_OK {
            return Err(ModuleError::new("E_FAILED", format!("Sqlite.execute: {}", winsqlite::err_msg(api, db))));
        }
        if stmt.is_null() {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "Sqlite.execute: SQL contains no executable statement",
            ));
        }

        let res = (|| -> Result<SqliteExecuteResult, ModuleError> {
            winsqlite::bind_params(api, stmt, &params.unwrap_or_default())?;
            loop {
                let rc = unsafe { (api.step)(stmt) };
                if rc == winsqlite::SQLITE_DONE {
                    break;
                }
                if rc == winsqlite::SQLITE_ROW {
                    continue;
                }
                return Err(ModuleError::new("E_FAILED", format!("Sqlite.execute: {}", winsqlite::err_msg(api, db))));
            }
            let changes = unsafe { (api.changes)(db) } as i64;
            let row_id = unsafe { (api.last_insert_rowid)(db) };
            Ok(SqliteExecuteResult {
                changes,
                lastInsertRowId: row_id,
            })
        })();
        unsafe { (api.finalize)(stmt) };
        res
    }

    fn query(&self, handle: String, sql: String, params: Option<Vec<Any>>) -> Result<SqliteQueryResult, ModuleError> {
        let c_sql = validate_sql("Sqlite.query", &sql)?;
        let api = winsqlite::api()?;
        let map = self.databases.lock().unwrap_or_else(|e| e.into_inner());
        let db = map
            .get(&handle)
            .ok_or_else(|| ModuleError::new("E_ARGUMENT", format!("Sqlite: unknown or closed handle \"{handle}\"")))?
            .0;

        let mut stmt: *mut c_void = std::ptr::null_mut();
        if unsafe { (api.prepare_v2)(db, c_sql.as_ptr(), -1, &mut stmt, std::ptr::null_mut()) } != winsqlite::SQLITE_OK {
            return Err(ModuleError::new("E_FAILED", format!("Sqlite.query: {}", winsqlite::err_msg(api, db))));
        }
        if stmt.is_null() {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "Sqlite.query: SQL contains no executable statement",
            ));
        }

        let res = (|| -> Result<SqliteQueryResult, ModuleError> {
            winsqlite::bind_params(api, stmt, &params.unwrap_or_default())?;
            let col_count = unsafe { (api.column_count)(stmt) };
            let mut columns = Vec::with_capacity(col_count.max(0) as usize);
            for i in 0..col_count {
                let ptr = unsafe { (api.column_name)(stmt, i) };
                let name = if ptr.is_null() {
                    format!("col_{i}")
                } else {
                    unsafe { CStr::from_ptr(ptr) }.to_string_lossy().into_owned()
                };
                columns.push(name);
            }

            let mut rows = Vec::new();
            loop {
                let rc = unsafe { (api.step)(stmt) };
                if rc == winsqlite::SQLITE_DONE {
                    break;
                }
                if rc != winsqlite::SQLITE_ROW {
                    return Err(ModuleError::new("E_FAILED", format!("Sqlite.query: {}", winsqlite::err_msg(api, db))));
                }
                let mut row = Vec::with_capacity(col_count.max(0) as usize);
                for i in 0..col_count {
                    let col_type = unsafe { (api.column_type)(stmt, i) };
                    let val: Any = match col_type {
                        winsqlite::SQLITE_INTEGER => serde_json::json!(unsafe { (api.column_int64)(stmt, i) }),
                        winsqlite::SQLITE_FLOAT => serde_json::json!(unsafe { (api.column_double)(stmt, i) }),
                        winsqlite::SQLITE_TEXT => {
                            let len = unsafe { (api.column_bytes)(stmt, i) };
                            let ptr = unsafe { (api.column_text)(stmt, i) };
                            if len > 0 && !ptr.is_null() {
                                let bytes = unsafe { std::slice::from_raw_parts(ptr, len as usize) };
                                serde_json::json!(String::from_utf8_lossy(bytes))
                            } else {
                                serde_json::json!("")
                            }
                        }
                        winsqlite::SQLITE_BLOB => {
                            let len = unsafe { (api.column_bytes)(stmt, i) };
                            let ptr = unsafe { (api.column_blob)(stmt, i) };
                            if len > 0 && !ptr.is_null() {
                                let bytes = unsafe { std::slice::from_raw_parts(ptr, len as usize) };
                                serde_json::json!(encode_base64(bytes))
                            } else {
                                serde_json::json!("")
                            }
                        }
                        _ => Any::Null,
                    };
                    row.push(val);
                }
                rows.push(row);
            }
            Ok(SqliteQueryResult { columns, rows })
        })();
        unsafe { (api.finalize)(stmt) };
        res
    }

    fn execute_batch(&self, handle: String, statements: Vec<String>) -> Result<(), ModuleError> {
        for sql in &statements {
            if sql.contains('\0') {
                return Err(ModuleError::new("E_ARGUMENT", "Sqlite.executeBatch: SQL has NUL byte"));
            }
        }
        let api = winsqlite::api()?;
        let map = self.databases.lock().unwrap_or_else(|e| e.into_inner());
        let db = map
            .get(&handle)
            .ok_or_else(|| ModuleError::new("E_ARGUMENT", format!("Sqlite: unknown or closed handle \"{handle}\"")))?
            .0;

        winsqlite::exec_raw(api, db, "BEGIN IMMEDIATE")?;
        for sql in &statements {
            if let Err(err) = winsqlite::exec_raw(api, db, sql) {
                let _ = winsqlite::exec_raw(api, db, "ROLLBACK");
                return Err(err);
            }
        }
        if let Err(err) = winsqlite::exec_raw(api, db, "COMMIT") {
            let _ = winsqlite::exec_raw(api, db, "ROLLBACK");
            return Err(err);
        }
        Ok(())
    }
}

fn is_absolute_db_path(name: &str) -> bool {
    if name.starts_with('/') || name.starts_with("\\\\") {
        return true;
    }
    let bytes = name.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
}

fn resolve_db_path(name: &str, base_dir: &Path) -> Result<String, ModuleError> {
    if name.trim().is_empty() {
        return Err(ModuleError::new("E_ARGUMENT", "Sqlite.open: database name is empty"));
    }
    if name.contains('\0') {
        return Err(ModuleError::new("E_ARGUMENT", "Sqlite.open: database name contains NUL byte"));
    }
    if name == ":memory:" {
        return Ok(":memory:".into());
    }
    if name.split(['/', '\\']).any(|seg| seg == "..") {
        return Err(ModuleError::new("E_ARGUMENT", "Sqlite.open: database path must not contain \"..\""));
    }
    if is_absolute_db_path(name) {
        return Ok(name.to_owned());
    }
    if name == "." || name.contains('/') || name.contains('\\') || name.contains(':') {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            "Sqlite.open: relative database name must not contain path separators or colons",
        ));
    }
    Ok(base_dir.join(name).to_string_lossy().into_owned())
}

fn validate_sql(op: &str, sql: &str) -> Result<CString, ModuleError> {
    if sql.trim().is_empty() {
        return Err(ModuleError::new("E_ARGUMENT", format!("{op}: SQL statement is empty")));
    }
    CString::new(sql).map_err(|_| ModuleError::new("E_ARGUMENT", format!("{op}: SQL has NUL byte")))
}

#[derive(Debug, PartialEq)]
enum BoundValue {
    Null,
    Int(i64),
    Float(f64),
    Text(String),
}

fn classify_param(v: &Any) -> BoundValue {
    match v {
        Any::Null => BoundValue::Null,
        Any::Bool(b) => BoundValue::Int(if *b { 1 } else { 0 }),
        Any::Number(n) => {
            if let Some(iv) = n.as_i64() {
                BoundValue::Int(iv)
            } else if let Some(fv) = n.as_f64() {
                if fv.is_finite() && fv.fract() == 0.0 && fv >= (i64::MIN as f64) && fv < 9_223_372_036_854_775_808.0 {
                    BoundValue::Int(fv as i64)
                } else {
                    BoundValue::Float(fv)
                }
            } else {
                BoundValue::Float(0.0)
            }
        }
        Any::String(s) => BoundValue::Text(s.clone()),
        other => BoundValue::Text(other.to_string()),
    }
}

fn default_db_dir() -> PathBuf {
    AppDirectories::current().databases.clone()
}

/// All apps kept their databases in one folder before. Which app a file there belongs to is not known, so
/// `bake dev` only names it, the one time that the new file is not there yet.
fn note_of_move(old: &Path, new: &Path, exists: impl Fn(&Path) -> bool) -> Option<String> {
    if exists(new) || !exists(old) {
        return None;
    }
    let folder = new.parent().unwrap_or(new);
    Some(format!(
        "Sqlite.open: this app's databases are now in {}. The folder that all apps shared before has a database \
         with this name. If it is this app's, move it or open it by its path: {}",
        folder.display(),
        old.display()
    ))
}

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

mod winsqlite {
    use super::*;

    pub const SQLITE_OK: c_int = 0;
    pub const SQLITE_ROW: c_int = 100;
    pub const SQLITE_DONE: c_int = 101;
    pub const SQLITE_INTEGER: c_int = 1;
    pub const SQLITE_FLOAT: c_int = 2;
    pub const SQLITE_TEXT: c_int = 3;
    pub const SQLITE_BLOB: c_int = 4;
    pub const SQLITE_OPEN_READWRITE: c_int = 0x0000_0002;
    pub const SQLITE_OPEN_CREATE: c_int = 0x0000_0004;
    pub const SQLITE_OPEN_FULLMUTEX: c_int = 0x0001_0000;
    const SQLITE_TRANSIENT: isize = -1;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LoadLibraryW(name: *const u16) -> *mut c_void;
        fn GetProcAddress(module: *mut c_void, proc_name: *const u8) -> *const c_void;
    }

    pub struct Api {
        pub open_v2: unsafe extern "C" fn(*const c_char, *mut *mut c_void, c_int, *const c_char) -> c_int,
        pub close_v2: unsafe extern "C" fn(*mut c_void) -> c_int,
        pub exec: unsafe extern "C" fn(*mut c_void, *const c_char, *const c_void, *mut c_void, *mut *mut c_char) -> c_int,
        pub free: unsafe extern "C" fn(*mut c_void),
        pub errmsg: unsafe extern "C" fn(*mut c_void) -> *const c_char,
        pub prepare_v2: unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut *mut c_void, *mut *const c_char) -> c_int,
        pub finalize: unsafe extern "C" fn(*mut c_void) -> c_int,
        pub step: unsafe extern "C" fn(*mut c_void) -> c_int,
        pub changes: unsafe extern "C" fn(*mut c_void) -> c_int,
        pub last_insert_rowid: unsafe extern "C" fn(*mut c_void) -> i64,
        pub bind_null: unsafe extern "C" fn(*mut c_void, c_int) -> c_int,
        pub bind_int64: unsafe extern "C" fn(*mut c_void, c_int, i64) -> c_int,
        pub bind_double: unsafe extern "C" fn(*mut c_void, c_int, f64) -> c_int,
        pub bind_text: unsafe extern "C" fn(*mut c_void, c_int, *const c_char, c_int, isize) -> c_int,
        pub column_count: unsafe extern "C" fn(*mut c_void) -> c_int,
        pub column_name: unsafe extern "C" fn(*mut c_void, c_int) -> *const c_char,
        pub column_type: unsafe extern "C" fn(*mut c_void, c_int) -> c_int,
        pub column_int64: unsafe extern "C" fn(*mut c_void, c_int) -> i64,
        pub column_double: unsafe extern "C" fn(*mut c_void, c_int) -> f64,
        pub column_text: unsafe extern "C" fn(*mut c_void, c_int) -> *const u8,
        pub column_blob: unsafe extern "C" fn(*mut c_void, c_int) -> *const u8,
        pub column_bytes: unsafe extern "C" fn(*mut c_void, c_int) -> c_int,
    }

    static API: OnceLock<Result<Api, String>> = OnceLock::new();

    pub fn api() -> Result<&'static Api, ModuleError> {
        API.get_or_init(load_api)
            .as_ref()
            .map_err(|msg| ModuleError::new("E_UNAVAILABLE", msg.clone()))
    }

    fn load_api() -> Result<Api, String> {
        let dll: Vec<u16> = "winsqlite3.dll\0".encode_utf16().collect();
        let lib = unsafe { LoadLibraryW(dll.as_ptr()) };
        if lib.is_null() {
            return Err("Windows: winsqlite3.dll could not be loaded".into());
        }
        macro_rules! sym {
            ($name:literal) => {{
                let p = unsafe { GetProcAddress(lib, concat!($name, "\0").as_ptr()) };
                if p.is_null() {
                    return Err(format!("winsqlite3.dll is missing symbol {}", $name));
                }
                unsafe { std::mem::transmute(p) }
            }};
        }
        Ok(Api {
            open_v2: sym!("sqlite3_open_v2"),
            close_v2: sym!("sqlite3_close_v2"),
            exec: sym!("sqlite3_exec"),
            free: sym!("sqlite3_free"),
            errmsg: sym!("sqlite3_errmsg"),
            prepare_v2: sym!("sqlite3_prepare_v2"),
            finalize: sym!("sqlite3_finalize"),
            step: sym!("sqlite3_step"),
            changes: sym!("sqlite3_changes"),
            last_insert_rowid: sym!("sqlite3_last_insert_rowid"),
            bind_null: sym!("sqlite3_bind_null"),
            bind_int64: sym!("sqlite3_bind_int64"),
            bind_double: sym!("sqlite3_bind_double"),
            bind_text: sym!("sqlite3_bind_text"),
            column_count: sym!("sqlite3_column_count"),
            column_name: sym!("sqlite3_column_name"),
            column_type: sym!("sqlite3_column_type"),
            column_int64: sym!("sqlite3_column_int64"),
            column_double: sym!("sqlite3_column_double"),
            column_text: sym!("sqlite3_column_text"),
            column_blob: sym!("sqlite3_column_blob"),
            column_bytes: sym!("sqlite3_column_bytes"),
        })
    }

    pub fn err_msg(api: &Api, db: *mut c_void) -> String {
        let ptr = unsafe { (api.errmsg)(db) };
        if ptr.is_null() {
            "SQLite error".into()
        } else {
            unsafe { CStr::from_ptr(ptr) }.to_string_lossy().into_owned()
        }
    }

    pub fn exec_raw(api: &Api, db: *mut c_void, sql: &str) -> Result<(), ModuleError> {
        let c_sql = CString::new(sql).map_err(|_| ModuleError::new("E_ARGUMENT", "Sqlite: SQL has NUL byte"))?;
        let mut err_ptr: *mut c_char = std::ptr::null_mut();
        let rc = unsafe { (api.exec)(db, c_sql.as_ptr(), std::ptr::null(), std::ptr::null_mut(), &mut err_ptr) };
        if rc != SQLITE_OK {
            let msg = if !err_ptr.is_null() {
                let s = unsafe { CStr::from_ptr(err_ptr) }.to_string_lossy().into_owned();
                unsafe { (api.free)(err_ptr.cast()) };
                s
            } else {
                err_msg(api, db)
            };
            return Err(ModuleError::new("E_FAILED", format!("Sqlite: {msg}")));
        }
        Ok(())
    }

    pub fn bind_params(api: &Api, stmt: *mut c_void, params: &[Any]) -> Result<(), ModuleError> {
        for (i, v) in params.iter().enumerate() {
            let idx = (i + 1) as c_int;
            let rc = match classify_param(v) {
                BoundValue::Null => unsafe { (api.bind_null)(stmt, idx) },
                BoundValue::Int(iv) => unsafe { (api.bind_int64)(stmt, idx, iv) },
                BoundValue::Float(fv) => unsafe { (api.bind_double)(stmt, idx, fv) },
                BoundValue::Text(s) => {
                    unsafe { (api.bind_text)(stmt, idx, s.as_ptr().cast(), s.len() as c_int, SQLITE_TRANSIENT) }
                }
            };
            if rc != SQLITE_OK {
                return Err(ModuleError::new(
                    "E_ARGUMENT",
                    format!("Sqlite: failed to bind parameter at index {i}"),
                ));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_db_path_validates_names_and_blocks_traversal() {
        let base = Path::new("C:\\AppData\\BakeNative\\sqlite");
        assert_eq!(resolve_db_path(":memory:", base).unwrap(), ":memory:");
        assert_eq!(resolve_db_path("app.db", base).unwrap(), base.join("app.db").to_string_lossy());
        assert_eq!(resolve_db_path("C:\\temp\\test.db", base).unwrap(), "C:\\temp\\test.db");
        assert_eq!(resolve_db_path("/tmp/test.db", base).unwrap(), "/tmp/test.db");

        for bad in [
            "",
            "   ",
            ".",
            "..",
            "../escape.db",
            "a/../b.db",
            "sub/app.db",
            "sub\\app.db",
            "file:app.db?mode=ro",
            "bad\0name.db",
            "C:\\temp\\..\\escape.db",
        ] {
            assert_eq!(resolve_db_path(bad, base).unwrap_err().code, "E_ARGUMENT", "{bad:?}");
        }
    }

    /// Only compares paths: the folder of a real app is neither made nor read.
    #[test]
    fn an_app_gets_a_folder_of_its_own() {
        assert_eq!(default_db_dir(), AppDirectories::current().databases);
    }

    #[test]
    fn a_database_in_the_old_folder_is_named_while_the_new_one_is_missing() {
        let (old, new) = (Path::new("shared").join("app.db"), Path::new("own").join("app.db"));
        let note = |there: &[&Path]| note_of_move(&old, &new, |path| there.contains(&path));
        assert_eq!(note(&[]), None);
        assert_eq!(note(&[&new]), None);
        assert_eq!(note(&[&old, &new]), None);
        assert!(note(&[&old]).unwrap().ends_with(&format!("by its path: {}", old.display())));
    }

    #[test]
    fn validate_sql_rejects_empty_and_nul_bytes() {
        assert!(validate_sql("Sqlite.query", "SELECT 1").is_ok());
        assert_eq!(validate_sql("Sqlite.query", "").unwrap_err().code, "E_ARGUMENT");
        assert_eq!(validate_sql("Sqlite.query", "  \n\t ").unwrap_err().code, "E_ARGUMENT");
        assert_eq!(validate_sql("Sqlite.query", "SELECT 1\0; DROP TABLE x").unwrap_err().code, "E_ARGUMENT");
    }

    #[test]
    fn classify_param_and_base64_handle_all_value_types() {
        assert_eq!(classify_param(&Any::Null), BoundValue::Null);
        assert_eq!(classify_param(&serde_json::json!(true)), BoundValue::Int(1));
        assert_eq!(classify_param(&serde_json::json!(false)), BoundValue::Int(0));
        assert_eq!(classify_param(&serde_json::json!(42)), BoundValue::Int(42));
        assert_eq!(classify_param(&serde_json::json!(42.0)), BoundValue::Int(42));
        assert_eq!(classify_param(&serde_json::json!(3.5)), BoundValue::Float(3.5));
        assert_eq!(classify_param(&serde_json::json!("hello 🐙")), BoundValue::Text("hello 🐙".into()));
        assert_eq!(classify_param(&serde_json::json!([1, 2])), BoundValue::Text("[1,2]".into()));

        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(&[0x00, 0xff, 0x10]), "AP8Q");
    }

    #[test]
    fn spec_invocation_validates_arguments_before_touching_sqlite() {
        let m = sqlite_module(SqliteModule::default());
        assert_eq!(m.invoke_async("open", &[]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("open", &[serde_json::json!(123)]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("open", &[serde_json::json!("")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("open", &[serde_json::json!("../evil.db")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("execute", &[serde_json::json!("h"), serde_json::json!("   ")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("query", &[serde_json::json!("h"), serde_json::json!("SELECT 1\0")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(
            m.invoke_async("executeBatch", &[serde_json::json!("h"), serde_json::json!(["SELECT 1\0"])]).unwrap_err().code,
            "E_ARGUMENT"
        );
        assert_eq!(
            m.invoke_async("executeBatch", &[serde_json::json!("h"), serde_json::json!("not-an-array")]).unwrap_err().code,
            "E_ARGUMENT"
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn winsqlite_end_to_end_crud_transactions_and_fail_closed() {
        let m = sqlite_module(SqliteModule::default());
        let handle = m.invoke_async("open", &[serde_json::json!(":memory:")]).unwrap();
        let handle_str = handle.as_str().unwrap().to_owned();

        m.invoke_async(
            "execute",
            &[
                serde_json::json!(handle_str),
                serde_json::json!("CREATE TABLE items (id INTEGER PRIMARY KEY, n INTEGER, f REAL, s TEXT, b BLOB, opt TEXT)"),
            ],
        )
        .unwrap();

        let ins = m
            .invoke_async(
                "execute",
                &[
                    serde_json::json!(handle_str),
                    serde_json::json!("INSERT INTO items (n, f, s, b, opt) VALUES (?, ?, ?, X'6869', ?)"),
                    serde_json::json!([true, 3.25, "", null]),
                ],
            )
            .unwrap();
        assert_eq!(ins["changes"], serde_json::json!(1));
        assert_eq!(ins["lastInsertRowId"], serde_json::json!(1));

        let res = m
            .invoke_async(
                "query",
                &[
                    serde_json::json!(handle_str),
                    serde_json::json!("SELECT n, f, s, b, opt FROM items WHERE id = ?"),
                    serde_json::json!([1]),
                ],
            )
            .unwrap();
        assert_eq!(res["columns"], serde_json::json!(["n", "f", "s", "b", "opt"]));
        assert_eq!(res["rows"], serde_json::json!([[1, 3.25, "", "aGk=", null]]));

        // Batch rollback on failure leaves table unchanged.
        let batch_err = m
            .invoke_async(
                "executeBatch",
                &[
                    serde_json::json!(handle_str),
                    serde_json::json!([
                        "INSERT INTO items (n, f, s) VALUES (2, 1.0, 'rolled-back')",
                        "INVALID SQL SYNTAX"
                    ]),
                ],
            )
            .unwrap_err();
        assert_eq!(batch_err.code, "E_FAILED");
        let count = m
            .invoke_async("query", &[serde_json::json!(handle_str), serde_json::json!("SELECT COUNT(*) FROM items")])
            .unwrap();
        assert_eq!(count["rows"], serde_json::json!([[1]]));

        // Extra bound parameters -> E_ARGUMENT.
        assert_eq!(
            m.invoke_async(
                "query",
                &[serde_json::json!(handle_str), serde_json::json!("SELECT ?"), serde_json::json!([1, 2])],
            )
            .unwrap_err()
            .code,
            "E_ARGUMENT"
        );

        // Close is idempotent; closed handle fails closed with E_ARGUMENT.
        m.invoke_async("close", &[serde_json::json!(handle_str)]).unwrap();
        m.invoke_async("close", &[serde_json::json!(handle_str)]).unwrap();
        assert_eq!(
            m.invoke_async("query", &[serde_json::json!(handle_str), serde_json::json!("SELECT 1")])
                .unwrap_err()
                .code,
            "E_ARGUMENT"
        );
    }
}
