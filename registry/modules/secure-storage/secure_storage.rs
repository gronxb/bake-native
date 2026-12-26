// SecureStorage on Windows: generic credentials in the user's Credential Manager (CredWriteW /
// CredReadW / CredDeleteW), which Windows encrypts with the user's logon secret (DPAPI). Spec:
// SecureStorage.native.ts next to this file. Copied into the app by `bake add secure-storage`
// (registry/modules/secure-storage); the app owns it.
//
// One credential per key: target name "<service>/<key>" (service default
// "bakenative.secure-storage.<app id>": all apps of a user share the store), the value's UTF-8
// bytes as its blob (at most 2560 bytes, CRED_MAX_CREDENTIAL_BLOB_SIZE), persisted on this machine for this user. Windows has one layout:
// `format`, `accessible` and `accessGroup` are ignored (expo-secure-store has no Windows store).

use crate::secure_storage_spec::*;
use bake_runtime::app_directories::APP_ID;
use bake_runtime::modules::ModuleError;

const MAX_BLOB: usize = 5 * 512;

#[derive(Default)]
pub struct SecureStorageModule;

/// The credential's target name for `key`.
fn target(key: &str, options: &Option<SecureStorageOptions>) -> Result<String, ModuleError> {
    if key.is_empty() {
        return Err(ModuleError::new("E_ARGUMENT", "SecureStorage: the key is empty"));
    }
    let named = options.as_ref().and_then(|o| o.service.clone());
    let service = named.or_else(|| APP_ID.map(|id| format!("bakenative.secure-storage.{id}")));
    let service = service.ok_or_else(|| {
        ModuleError::new("E_FAILED", "SecureStorage: this program has no app id, so pass options.service")
    })?;
    Ok(format!("{service}/{key}"))
}

impl SecureStorageSpec for SecureStorageModule {
    fn get_item(&self, key: String, options: Option<SecureStorageOptions>) -> Result<Option<String>, ModuleError> {
        self.get_item_sync(key, options)
    }

    fn get_item_sync(&self, key: String, options: Option<SecureStorageOptions>) -> Result<Option<String>, ModuleError> {
        let name = target(&key, &options)?;
        match win32::read(&name).map_err(|e| ModuleError::new("E_FAILED", format!("SecureStorage could not read \"{key}\": {e}")))? {
            None => Ok(None),
            Some(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
        }
    }

    fn set_item(&self, key: String, value: String, options: Option<SecureStorageOptions>) -> Result<(), ModuleError> {
        let name = target(&key, &options)?;
        if value.len() > MAX_BLOB {
            return Err(ModuleError::new("E_ARGUMENT", format!("SecureStorage: the value of \"{key}\" is {} bytes; Credential Manager keeps at most {MAX_BLOB}", value.len())));
        }
        win32::write(&name, value.as_bytes()).map_err(|e| ModuleError::new("E_FAILED", format!("SecureStorage could not write \"{key}\": {e}")))
    }

    fn delete_item(&self, key: String, options: Option<SecureStorageOptions>) -> Result<(), ModuleError> {
        let name = target(&key, &options)?;
        win32::delete(&name).map_err(|e| ModuleError::new("E_FAILED", format!("SecureStorage could not delete \"{key}\": {e}")))
    }
}

mod win32 {
    use std::ffi::c_void;

    const CRED_TYPE_GENERIC: u32 = 1;
    const CRED_PERSIST_LOCAL_MACHINE: u32 = 2;
    const ERROR_NOT_FOUND: u32 = 1168;

    #[repr(C)]
    struct FileTime {
        low: u32,
        high: u32,
    }

    #[repr(C)]
    struct CredentialW {
        flags: u32,
        kind: u32,
        target_name: *mut u16,
        comment: *mut u16,
        last_written: FileTime,
        blob_size: u32,
        blob: *mut u8,
        persist: u32,
        attribute_count: u32,
        attributes: *mut c_void,
        target_alias: *mut u16,
        user_name: *mut u16,
    }

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn CredWriteW(credential: *const CredentialW, flags: u32) -> i32;
        fn CredReadW(target: *const u16, kind: u32, flags: u32, credential: *mut *mut CredentialW) -> i32;
        fn CredDeleteW(target: *const u16, kind: u32, flags: u32) -> i32;
        fn CredFree(buffer: *mut c_void);
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetLastError() -> u32;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn write(target: &str, value: &[u8]) -> Result<(), String> {
        let mut name = wide(target);
        let mut user = wide("bakenative");
        let mut blob = value.to_vec();
        let cred = CredentialW {
            flags: 0,
            kind: CRED_TYPE_GENERIC,
            target_name: name.as_mut_ptr(),
            comment: std::ptr::null_mut(),
            last_written: FileTime { low: 0, high: 0 },
            blob_size: blob.len() as u32,
            blob: if blob.is_empty() { std::ptr::null_mut() } else { blob.as_mut_ptr() },
            persist: CRED_PERSIST_LOCAL_MACHINE,
            attribute_count: 0,
            attributes: std::ptr::null_mut(),
            target_alias: std::ptr::null_mut(),
            user_name: user.as_mut_ptr(),
        };
        if unsafe { CredWriteW(&cred, 0) } == 0 {
            return Err(format!("CredWriteW: error {}", unsafe { GetLastError() }));
        }
        Ok(())
    }

    pub fn read(target: &str) -> Result<Option<Vec<u8>>, String> {
        let name = wide(target);
        let mut cred: *mut CredentialW = std::ptr::null_mut();
        if unsafe { CredReadW(name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut cred) } == 0 {
            let err = unsafe { GetLastError() };
            return if err == ERROR_NOT_FOUND { Ok(None) } else { Err(format!("CredReadW: error {err}")) };
        }
        let bytes = unsafe {
            let c = &*cred;
            let out = if c.blob.is_null() || c.blob_size == 0 { Vec::new() } else { std::slice::from_raw_parts(c.blob, c.blob_size as usize).to_vec() };
            CredFree(cred.cast());
            out
        };
        Ok(Some(bytes))
    }

    pub fn delete(target: &str) -> Result<(), String> {
        let name = wide(target);
        if unsafe { CredDeleteW(name.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0 {
            let err = unsafe { GetLastError() };
            if err != ERROR_NOT_FOUND {
                return Err(format!("CredDeleteW: error {err}"));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::Any;

    fn opts(service: &str) -> Option<SecureStorageOptions> {
        Some(SecureStorageOptions { service: Some(service.into()), accessible: None, accessGroup: None, format: None })
    }

    #[test]
    fn target_names() {
        let id = bake_runtime::app_directories::APP_ID.unwrap();
        assert_eq!(target("token", &None).unwrap(), format!("bakenative.secure-storage.{id}/token"));
        assert_eq!(target("token", &opts("bakenative.secure-storage")).unwrap(), "bakenative.secure-storage/token");
        assert_eq!(target("token", &opts("auth")).unwrap(), "auth/token");
        assert_eq!(target("", &None).unwrap_err().code, "E_ARGUMENT");
    }

    /// The real Credential Manager, under a service of its own (removed at the end).
    #[test]
    fn set_get_delete_in_credential_manager() {
        let m = SecureStorageModule;
        let o = opts(&format!("bakenative.tests.{}", std::process::id()));
        assert_eq!(m.get_item_sync("token".into(), o.clone()).unwrap(), None);
        m.set_item("token".into(), "s3cr3t ✓".into(), o.clone()).unwrap();
        assert_eq!(m.get_item_sync("token".into(), o.clone()).unwrap().as_deref(), Some("s3cr3t ✓"));
        m.set_item("token".into(), "second".into(), o.clone()).unwrap();
        assert_eq!(m.get_item("token".into(), o.clone()).unwrap().as_deref(), Some("second"));
        for key in ["missing", "token"] {
            use std::io::Write as _;
            let start = std::time::Instant::now();
            (0..500).for_each(|_| drop(m.get_item_sync(key.into(), o.clone()).unwrap()));
            let _ = writeln!(std::io::stderr(), "getItemSync, {key}: {} us", start.elapsed().as_micros() / 500);
        }
        m.delete_item("token".into(), o.clone()).unwrap();
        assert_eq!(m.get_item_sync("token".into(), o.clone()).unwrap(), None);
        m.delete_item("token".into(), o).unwrap();
    }

    #[test]
    fn empty_key_fails_closed_on_every_member() {
        let m = SecureStorageModule;
        assert_eq!(m.get_item(String::new(), None).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.get_item_sync(String::new(), None).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.set_item(String::new(), "v".into(), None).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.delete_item(String::new(), None).unwrap_err().code, "E_ARGUMENT");
    }

    #[test]
    fn values_over_the_blob_limit_are_refused() {
        let m = SecureStorageModule;
        let err = m.set_item("big".into(), "x".repeat(MAX_BLOB + 1), opts("bakenative.tests.big")).unwrap_err();
        assert_eq!(err.code, "E_ARGUMENT");
        // Multi-byte UTF-8: fewer than MAX_BLOB chars, but exceeds MAX_BLOB UTF-8 bytes.
        let utf8 = "✓".repeat(MAX_BLOB / 3 + 1);
        assert!(utf8.chars().count() < MAX_BLOB && utf8.len() > MAX_BLOB);
        assert_eq!(m.set_item("utf8".into(), utf8, opts("bakenative.tests.big")).unwrap_err().code, "E_ARGUMENT");
    }

    #[test]
    fn spec_invoke_rejects_bad_arguments_and_unknown_members() {
        let m = secure_storage_module(SecureStorageModule);
        assert_eq!(m.invoke("getItemSync", &[]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke("getItemSync", &[Any::from(123)]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("getItem", &[Any::from("")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("setItem", &[Any::from("k")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("setItem", &[Any::from("k"), Any::from(42)]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(
            m.invoke_async("getItem", &[Any::from("k"), serde_json::json!({ "format": "bogus" })]).unwrap_err().code,
            "E_ARGUMENT"
        );
        assert_eq!(
            m.invoke_async("setItem", &[Any::from("k"), Any::from("v"), serde_json::json!({ "accessible": "bogus" })])
                .unwrap_err()
                .code,
            "E_ARGUMENT"
        );
        // Sync vs async mismatch and unknown member.
        assert_eq!(m.invoke("getItem", &[Any::from("k")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("getItemSync", &[Any::from("k")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke("noSuchMember", &[]).unwrap_err().code, "E_ARGUMENT");
    }
}
