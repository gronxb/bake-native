// SecureStorage on Windows. Spec: SecureStorage.native.ts next to this file. Copied into the app by
// `bake add secure-storage` (registry/modules/secure-storage); the app owns it.
//
// One generic credential per key in the user's Credential Manager (CredWriteW / CredReadW / CredDeleteW), which
// Windows encrypts for the user. Its name is "<service>/<key>" (service default "bakenative.secure-storage.<app id>":
// all apps of a user share the store), its blob the value's UTF-8 bytes. Windows has one layout: `format`,
// `accessible` and `accessGroup` are ignored (expo-secure-store has no Windows store).
//
// What a credential cannot hold is in a file of this app, encrypted for the user (CryptProtectData): a value above
// 2560 bytes, and a key whose name another key has already taken, because Credential Manager takes `Token` and `token`
// for one name. One rule makes every order of the steps safe: the file, when it is there, is the value.
// Writes of all processes of the app take turns. Only a read during a write of another process can find neither place.

use crate::secure_storage_spec::*;
use bake_runtime::app_directories::{APP_ID, AppDirectories};
use bake_runtime::modules::ModuleError;
use std::fs;
use std::io::{self, Write as _};
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

/// CRED_MAX_CREDENTIAL_BLOB_SIZE.
const MAX_BLOB: usize = 5 * 512;
/// CRED_MAX_GENERIC_TARGET_NAME_LENGTH.
const MAX_NAME: usize = 32767;

/// What the store needs from Windows. The tests have one in memory.
trait Machine {
    /// The credential that Windows finds under `name`, with the name that it was written with.
    fn read_credential(&self, name: &str) -> Result<Option<(String, Vec<u8>)>, String>;
    fn write_credential(&self, name: &str, value: &[u8]) -> Result<(), String>;
    fn delete_credential(&self, name: &str) -> Result<(), String>;

    /// SHA-256.
    fn digest(&self, bytes: &[u8]) -> Result<[u8; 32], String>;
    /// Encrypts for this user. `open` needs the same `name`.
    fn seal(&self, plain: &[u8], name: &str) -> Result<Vec<u8>, String>;
    fn open(&self, sealed: &[u8], name: &str) -> Result<Vec<u8>, String>;

    fn read_file(&self, file: &str) -> Result<Option<Vec<u8>>, String>;
    /// Writes the bytes next to `file`, down to the disk. No call reads them there.
    fn write_part(&self, file: &str, bytes: &[u8]) -> Result<(), String>;
    /// Puts what `write_part` wrote in the place of `file`, in one step.
    fn put_part(&self, file: &str) -> Result<(), String>;
    fn delete_file(&self, file: &str) -> Result<(), String>;

    /// Until the file is dropped, no other process of this app writes. None where there can be no lock file: that stops
    /// no write, because most apps are one process. An error when another process holds it for too long.
    fn lock(&self) -> Result<Option<fs::File>, String>;
    /// How many values went from their credential into a file.
    fn moved(&self) -> &AtomicUsize;
}

enum Credential {
    Own(Vec<u8>),
    Free,
    /// The name is no credential's name, or a key that differs only in letter case has it.
    Taken,
}

fn credential(m: &impl Machine, name: &str) -> Result<Credential, String> {
    if name.contains('\0') || name.encode_utf16().count() > MAX_NAME {
        return Ok(Credential::Taken);
    }
    Ok(match m.read_credential(name)? {
        Some((found, value)) if found == name => Credential::Own(value),
        Some(_) => Credential::Taken,
        None => Credential::Free,
    })
}

fn file_name(m: &impl Machine, name: &str) -> Result<String, String> {
    Ok(m.digest(name.as_bytes())?.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// The digest of the name and the value. Windows can open a damaged file without an error.
fn seal_of(m: &impl Machine, name: &str, value: &[u8]) -> Result<[u8; 32], String> {
    m.digest(&[name.as_bytes(), b"\0", value].concat())
}

/// Two writes of this program do not mix their steps. A read never waits for one: a write can stand half a second at a
/// file that another program holds open.
static ONE: Mutex<()> = Mutex::new(());
/// How often a read looks again.
const LOOKS: usize = 8;

fn get(m: &impl Machine, name: &str) -> Result<Option<Vec<u8>>, String> {
    let file = file_name(m, name)?;
    for _ in 0..LOOKS {
        let moved = m.moved().load(Ordering::SeqCst);
        if let Some(sealed) = m.read_file(&file)? {
            let mut seal = m.open(&sealed, name)?;
            let value = seal.split_off(seal.len().min(32));
            return if seal == seal_of(m, name, &value)? { Ok(Some(value)) } else { Err("its file is damaged".into()) };
        }
        if let Credential::Own(value) = credential(m, name)? {
            return Ok(Some(value));
        }
        // Neither place had it. If a value moved between the two looks, it can be this one.
        if m.moved().load(Ordering::SeqCst) == moved {
            return Ok(None);
        }
    }
    Err("other calls write all the time".into())
}

fn set(m: &impl Machine, name: &str, value: &[u8]) -> Result<(), String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let _alone = m.lock()?;
    let file = file_name(m, name)?;
    let now = credential(m, name)?;
    if value.len() <= MAX_BLOB && !matches!(now, Credential::Taken) {
        m.write_credential(name, value)?;
        // From here on the credential is the value.
        return m.delete_file(&file);
    }
    let sealed = m.seal(&[&seal_of(m, name, value)?, value].concat(), name)?;
    m.write_part(&file, &sealed)?;
    // From here on the file is the value.
    m.put_part(&file)?;
    if matches!(now, Credential::Own(_)) {
        m.moved().fetch_add(1, Ordering::SeqCst);
        // An old value that stays here is never read, and `delete` takes it away.
        let _ = m.delete_credential(name);
    }
    Ok(())
}

fn delete(m: &impl Machine, name: &str) -> Result<(), String> {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let _alone = m.lock()?;
    let file = file_name(m, name)?;
    // The credential goes first: without the file, an older value in it would come back.
    if matches!(credential(m, name)?, Credential::Own(_)) {
        m.delete_credential(name)?;
    }
    m.delete_file(&file)
}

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

/// The key is not in the text: texts of errors reach logs.
fn failed<T>(done: Result<T, String>, what: &str) -> Result<T, ModuleError> {
    done.map_err(|e| ModuleError::new("E_FAILED", format!("SecureStorage could not {what} the value: {e}")))
}

impl SecureStorageSpec for SecureStorageModule {
    fn get_item(&self, key: String, options: Option<SecureStorageOptions>) -> Result<Option<String>, ModuleError> {
        self.get_item_sync(key, options)
    }

    fn get_item_sync(&self, key: String, options: Option<SecureStorageOptions>) -> Result<Option<String>, ModuleError> {
        let value = failed(get(&Windows::current(), &target(&key, &options)?), "read")?;
        Ok(value.map(|bytes| String::from_utf8_lossy(&bytes).into_owned()))
    }

    fn set_item(&self, key: String, value: String, options: Option<SecureStorageOptions>) -> Result<(), ModuleError> {
        failed(set(&Windows::current(), &target(&key, &options)?, value.as_bytes()), "write")
    }

    fn delete_item(&self, key: String, options: Option<SecureStorageOptions>) -> Result<(), ModuleError> {
        failed(delete(&Windows::current(), &target(&key, &options)?), "delete")
    }
}

/// Credential Manager and DPAPI, and the folder of this app for the files. None when the program has no lasting folder.
struct Windows {
    folder: Option<PathBuf>,
}

impl Windows {
    fn current() -> Self {
        Self { folder: AppDirectories::current().secrets.clone() }
    }

    fn lock_within(&self, patience: Duration) -> Result<Option<fs::File>, String> {
        let open = |folder: &PathBuf| fs::create_dir_all(folder).and_then(|()| fs::File::create(folder.join("lock"))).ok();
        let Some(file) = self.folder.as_ref().and_then(open) else { return Ok(None) };
        let start = Instant::now();
        loop {
            match file.try_lock() {
                Ok(()) => return Ok(Some(file)),
                Err(fs::TryLockError::Error(_)) => return Ok(None),
                Err(fs::TryLockError::WouldBlock) if start.elapsed() >= patience => {
                    return Err("another process of this app does not finish its write".into());
                }
                Err(fs::TryLockError::WouldBlock) => std::thread::sleep(Duration::from_millis(5)),
            }
        }
    }
}

impl Machine for Windows {
    fn lock(&self) -> Result<Option<fs::File>, String> {
        self.lock_within(Duration::from_secs(5))
    }

    fn moved(&self) -> &AtomicUsize {
        static MOVED: AtomicUsize = AtomicUsize::new(0);
        &MOVED
    }

    fn read_credential(&self, name: &str) -> Result<Option<(String, Vec<u8>)>, String> {
        win32::read(name)
    }

    fn write_credential(&self, name: &str, value: &[u8]) -> Result<(), String> {
        win32::write(name, value)
    }

    fn delete_credential(&self, name: &str) -> Result<(), String> {
        win32::delete(name)
    }

    fn digest(&self, bytes: &[u8]) -> Result<[u8; 32], String> {
        win32::sha256(bytes)
    }

    fn seal(&self, plain: &[u8], name: &str) -> Result<Vec<u8>, String> {
        win32::protect(plain, name)
    }

    fn open(&self, sealed: &[u8], name: &str) -> Result<Vec<u8>, String> {
        win32::unprotect(sealed, name)
    }

    fn read_file(&self, file: &str) -> Result<Option<Vec<u8>>, String> {
        let Some(folder) = &self.folder else { return Ok(None) };
        match fs::read(folder.join(file)) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("its file: {e}")),
        }
    }

    fn write_part(&self, file: &str, bytes: &[u8]) -> Result<(), String> {
        let Some(folder) = &self.folder else {
            return Err(format!(
                "this program has no app id or no LOCALAPPDATA folder, so nothing is kept that Credential Manager cannot hold (more than {MAX_BLOB} bytes, or a key that differs only in letter case)"
            ));
        };
        let write = || -> io::Result<()> {
            fs::create_dir_all(folder)?;
            let mut part = fs::File::create(folder.join(file).with_extension("part"))?;
            part.write_all(bytes)?;
            part.sync_all()
        };
        write().map_err(|e| format!("its file: {e}"))
    }

    fn put_part(&self, file: &str) -> Result<(), String> {
        let Some(folder) = &self.folder else { return Ok(()) };
        let place = folder.join(file);
        patient(|| fs::rename(place.with_extension("part"), &place)).map_err(|e| format!("its file: {e}"))
    }

    fn delete_file(&self, file: &str) -> Result<(), String> {
        let Some(folder) = &self.folder else { return Ok(()) };
        match patient(|| fs::remove_file(folder.join(file))) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(format!("its file: {e}")),
            _ => Ok(()),
        }
    }
}

/// Another program can have the file open for a moment, a virus scanner for example. Windows refuses the call then,
/// so this tries again for about half a second.
fn patient(work: impl Fn() -> io::Result<()>) -> io::Result<()> {
    const ACCESS_DENIED: i32 = 5;
    const SHARING_VIOLATION: i32 = 32;
    let mut pause = Duration::from_millis(1);
    loop {
        match work() {
            Err(e) if matches!(e.raw_os_error(), Some(ACCESS_DENIED | SHARING_VIOLATION)) && pause.as_millis() < 512 => {
                std::thread::sleep(pause);
                pause *= 2;
            }
            done => return done,
        }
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
        fn LocalFree(memory: *mut c_void) -> *mut c_void;
    }
    #[repr(C)]
    struct DataBlob {
        size: u32,
        data: *mut u8,
    }
    #[link(name = "crypt32")]
    unsafe extern "system" {
        fn CryptProtectData(
            input: *const DataBlob, description: *mut c_void, entropy: *const DataBlob, reserved: *mut c_void,
            prompt: *mut c_void, flags: u32, output: *mut DataBlob,
        ) -> i32;
        fn CryptUnprotectData(
            input: *const DataBlob, description: *mut c_void, entropy: *const DataBlob, reserved: *mut c_void,
            prompt: *mut c_void, flags: u32, output: *mut DataBlob,
        ) -> i32;
    }
    #[link(name = "bcrypt")]
    unsafe extern "system" {
        fn BCryptHash(
            algorithm: *mut c_void, secret: *const u8, secret_size: u32, input: *const u8, input_size: u32,
            output: *mut u8, output_size: u32,
        ) -> i32;
    }

    pub fn sha256(bytes: &[u8]) -> Result<[u8; 32], String> {
        /// BCRYPT_SHA256_ALG_HANDLE.
        const SHA256: usize = 0x41;
        let mut out = [0; 32];
        let size = u32::try_from(bytes.len()).map_err(|_| "the value is too large")?;
        let status = unsafe {
            BCryptHash(SHA256 as *mut c_void, std::ptr::null(), 0, bytes.as_ptr(), size, out.as_mut_ptr(), 32)
        };
        if status == 0 { Ok(out) } else { Err(format!("BCryptHash: status {status:#x}")) }
    }

    pub fn protect(plain: &[u8], name: &str) -> Result<Vec<u8>, String> {
        crypt(true, plain, name).map_err(|e| format!("CryptProtectData: {e}"))
    }

    pub fn unprotect(sealed: &[u8], name: &str) -> Result<Vec<u8>, String> {
        crypt(false, sealed, name)
            .map_err(|e| format!("its file is damaged, or another user or computer wrote it (CryptUnprotectData: {e})"))
    }

    fn crypt(protect: bool, input: &[u8], name: &str) -> Result<Vec<u8>, String> {
        const CRYPTPROTECT_UI_FORBIDDEN: u32 = 1;
        let blob = |bytes: &[u8]| -> Result<DataBlob, String> {
            let size = u32::try_from(bytes.len()).map_err(|_| "the value is too large")?;
            Ok(DataBlob { size, data: bytes.as_ptr().cast_mut() })
        };
        let (input, entropy) = (blob(input)?, blob(name.as_bytes())?);
        let mut out = DataBlob { size: 0, data: std::ptr::null_mut() };
        let null = std::ptr::null_mut;
        unsafe {
            let done = if protect {
                CryptProtectData(&input, null(), &entropy, null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
            } else {
                CryptUnprotectData(&input, null(), &entropy, null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
            };
            if done == 0 {
                return Err(format!("error {}", GetLastError()));
            }
            let bytes = std::slice::from_raw_parts(out.data, out.size as usize).to_vec();
            LocalFree(out.data.cast());
            Ok(bytes)
        }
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

    pub fn read(target: &str) -> Result<Option<(String, Vec<u8>)>, String> {
        let name = wide(target);
        let mut cred: *mut CredentialW = std::ptr::null_mut();
        if unsafe { CredReadW(name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut cred) } == 0 {
            let err = unsafe { GetLastError() };
            return if err == ERROR_NOT_FOUND { Ok(None) } else { Err(format!("CredReadW: error {err}")) };
        }
        let bytes = unsafe {
            let c = &*cred;
            let out = if c.blob.is_null() || c.blob_size == 0 { Vec::new() } else { std::slice::from_raw_parts(c.blob, c.blob_size as usize).to_vec() };
            let length = (0..).take_while(|&i| *c.target_name.add(i) != 0).count();
            let name = String::from_utf16_lossy(std::slice::from_raw_parts(c.target_name, length));
            CredFree(cred.cast());
            (name, out)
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
    use std::cell::{Cell, RefCell};
    use std::collections::BTreeMap;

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

    #[test]
    fn empty_key_fails_closed_on_every_member() {
        let m = SecureStorageModule;
        assert_eq!(m.get_item(String::new(), None).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.get_item_sync(String::new(), None).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.set_item(String::new(), "v".into(), None).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.delete_item(String::new(), None).unwrap_err().code, "E_ARGUMENT");
    }

    /// Windows in memory. Like Credential Manager it takes names that differ only in letter case for one, keeps the name
    /// that a credential was first written with, and refuses more than 2560 bytes.
    #[derive(Default)]
    struct Memory {
        credentials: RefCell<BTreeMap<String, (String, Vec<u8>)>>,
        files: RefCell<BTreeMap<String, Vec<u8>>>,
        parts: RefCell<BTreeMap<String, Vec<u8>>>,
        /// The program stops before this many more changes are done.
        left: Cell<Option<usize>>,
        /// The name of the call that Windows refuses.
        refused: Cell<&'static str>,
        moved: AtomicUsize,
        /// What another call does just before the call of this name.
        between: RefCell<Option<Between>>,
    }

    type Between = (&'static str, Box<dyn FnOnce(&Memory)>);

    impl Memory {
        fn meet(&self, call: &str) {
            let other = self.between.borrow_mut().take_if(|(name, _)| *name == call);
            if let Some((_, work)) = other {
                work(self);
            }
        }

        fn change(&self, call: &str) -> Result<(), String> {
            self.meet(call);
            if self.refused.get() == call {
                return Err(format!("{call} refused"));
            }
            match self.left.get() {
                Some(0) => return Err("stopped".into()),
                Some(n) => self.left.set(Some(n - 1)),
                None => {}
            }
            Ok(())
        }

        /// Runs `work` in a program that stops after `steps` changes. True when the call did not end.
        fn stopped(&self, steps: usize, work: impl FnOnce(&Self) -> Result<(), String>) -> bool {
            self.left.set(Some(steps));
            let done = work(self);
            self.left.set(None);
            done.is_err()
        }

        fn is_empty(&self) -> bool {
            self.credentials.borrow().is_empty() && self.files.borrow().is_empty()
        }
    }

    impl Machine for Memory {
        fn lock(&self) -> Result<Option<fs::File>, String> {
            self.meet("lock");
            Ok(None)
        }

        fn moved(&self) -> &AtomicUsize {
            &self.moved
        }

        fn read_credential(&self, name: &str) -> Result<Option<(String, Vec<u8>)>, String> {
            self.meet("read_credential");
            Ok(self.credentials.borrow().get(&name.to_lowercase()).cloned())
        }

        fn write_credential(&self, name: &str, value: &[u8]) -> Result<(), String> {
            self.change("write_credential")?;
            if value.len() > 2560 || name.contains('\0') || name.len() > 32767 {
                return Err("Credential Manager cannot hold this".into());
            }
            let mut all = self.credentials.borrow_mut();
            all.entry(name.to_lowercase()).or_insert_with(|| (name.into(), Vec::new())).1 = value.to_vec();
            Ok(())
        }

        fn delete_credential(&self, name: &str) -> Result<(), String> {
            self.change("delete_credential")?;
            self.credentials.borrow_mut().remove(&name.to_lowercase());
            Ok(())
        }

        fn digest(&self, bytes: &[u8]) -> Result<[u8; 32], String> {
            let mut out = [0; 32];
            for (i, chunk) in out.chunks_mut(8).enumerate() {
                let seed = 0xcbf29ce484222325 ^ i as u64;
                let hash = bytes.iter().fold(seed, |h, &b| (h ^ u64::from(b)).wrapping_mul(0x100000001b3));
                chunk.copy_from_slice(&hash.to_le_bytes());
            }
            Ok(out)
        }

        fn seal(&self, plain: &[u8], name: &str) -> Result<Vec<u8>, String> {
            Ok([name.as_bytes(), b"|", plain].concat())
        }

        fn open(&self, sealed: &[u8], name: &str) -> Result<Vec<u8>, String> {
            let plain = sealed.strip_prefix(name.as_bytes()).and_then(|rest| rest.strip_prefix(b"|"));
            plain.map(<[u8]>::to_vec).ok_or_else(|| "another name".into())
        }

        fn read_file(&self, file: &str) -> Result<Option<Vec<u8>>, String> {
            Ok(self.files.borrow().get(file).cloned())
        }

        fn write_part(&self, file: &str, bytes: &[u8]) -> Result<(), String> {
            let done = self.change("write_part");
            // A program that stops in the middle leaves half of it.
            let size = if done.is_ok() { bytes.len() } else { bytes.len() / 2 };
            self.parts.borrow_mut().insert(file.into(), bytes[..size].to_vec());
            done
        }

        fn put_part(&self, file: &str) -> Result<(), String> {
            self.change("put_part")?;
            let part = self.parts.borrow_mut().remove(file).ok_or("no part")?;
            self.files.borrow_mut().insert(file.into(), part);
            Ok(())
        }

        fn delete_file(&self, file: &str) -> Result<(), String> {
            self.change("delete_file")?;
            self.files.borrow_mut().remove(file);
            Ok(())
        }
    }

    fn text(m: &Memory, name: &str) -> Option<String> {
        get(m, name).unwrap().map(|bytes| String::from_utf8(bytes).unwrap())
    }

    #[test]
    fn a_value_of_any_size_comes_back() {
        let m = Memory::default();
        let sizes = [0, 1, 2559, 2560, 2561, 5000, 1 << 20, 2561, 2560, 0];
        for value in sizes.map(|n| "x".repeat(n)).into_iter().chain([853, 854].map(|n| "✓".repeat(n))) {
            set(&m, "s/k", value.as_bytes()).unwrap_or_else(|e| panic!("{} bytes: {e}", value.len()));
            assert!(text(&m, "s/k").as_deref() == Some(&value), "{} bytes", value.len());
            // One place holds it, and a short value is where version 1 has it.
            let short = value.len() <= 2560;
            assert_eq!((m.credentials.borrow().len(), m.files.borrow().len()), (short.into(), (!short).into()));
        }
        delete(&m, "s/k").unwrap();
        assert!(text(&m, "s/k").is_none() && m.is_empty() && m.parts.borrow().is_empty());
    }

    #[test]
    fn keys_that_differ_only_in_letter_case_are_two_keys() {
        let m = Memory::default();
        let long = "x".repeat(3000);
        for (first, second) in [("one", "two"), ("one", &long), (&long, "two"), (&long, &long)] {
            set(&m, "s/token", first.as_bytes()).unwrap();
            assert_eq!(text(&m, "s/Token"), None);
            set(&m, "s/Token", second.as_bytes()).unwrap();
            assert_eq!((text(&m, "s/token").as_deref(), text(&m, "s/Token").as_deref()), (Some(first), Some(second)));
            delete(&m, "s/token").unwrap();
            assert_eq!((text(&m, "s/token"), text(&m, "s/Token").as_deref()), (None, Some(second)));
            delete(&m, "s/Token").unwrap();
            assert!(m.is_empty());
        }
    }

    #[test]
    fn a_value_of_before_is_found_by_the_letters_of_its_key() {
        let m = Memory::default();
        m.write_credential("s/Token", b"saved by 2.0.0").unwrap();
        assert_eq!(text(&m, "s/token"), None);
        assert_eq!(text(&m, "s/Token").as_deref(), Some("saved by 2.0.0"));
    }

    /// A read looks for the file first and for the credential second, and a write can move the value in between.
    #[test]
    fn a_read_finds_a_value_that_moves_between_its_two_looks() {
        for (old, new) in [("old", "x".repeat(3000)), ("old", "new".into())] {
            let m = Memory::default();
            set(&m, "s/k", old.as_bytes()).unwrap();
            let value = new.clone();
            m.between.replace(Some(("read_credential", Box::new(move |m| set(m, "s/k", value.as_bytes()).unwrap()))));
            assert_eq!(text(&m, "s/k"), Some(new));
            assert!(m.between.borrow().is_none());
        }
    }

    /// Two processes that write one key could otherwise each take away what the other wrote.
    #[test]
    fn writes_of_two_processes_take_turns() {
        let folder = std::env::temp_dir().join(format!("bakenative-secrets-lock-{}", std::process::id()));
        let w = Windows { folder: Some(folder.join("deep")) };
        let other = || fs::File::create(folder.join("deep").join("lock")).unwrap().try_lock().is_ok();
        let held = w.lock().unwrap().unwrap();
        assert!(!other(), "another process writes at the same time");
        w.lock_within(Duration::from_millis(20)).unwrap_err();
        std::thread::scope(|scope| {
            let next = scope.spawn(|| w.lock().unwrap().is_some());
            std::thread::sleep(Duration::from_millis(50));
            drop(held);
            assert!(next.join().unwrap(), "a write goes on when the other one ends");
        });
        assert!(other());
        fs::remove_dir_all(folder).unwrap();
        assert!(Windows { folder: None }.lock().unwrap().is_none());

        // Both writes ask for it before they look at anything.
        for work in [|m: &Memory| set(m, "s/k", &[b'x'; 3000]), |m: &Memory| delete(m, "s/k")] {
            let m = Memory::default();
            m.between.replace(Some(("lock", Box::new(|m| m.write_credential("s/k", b"of another process").unwrap()))));
            work(&m).unwrap();
            assert!(m.between.borrow().is_none() && m.credentials.borrow().is_empty());
        }
    }

    /// Counted later, a read that finds the credential gone would not look again.
    #[test]
    fn a_move_is_counted_before_the_credential_goes() {
        let m = Memory::default();
        set(&m, "s/k", b"short").unwrap();
        let count = |m: &Memory| m.moved.load(Ordering::SeqCst);
        m.between.replace(Some(("delete_credential", Box::new(move |m| assert_eq!(count(m), 1)))));
        set(&m, "s/k", &[b'x'; 3000]).unwrap();
        assert!(m.between.borrow().is_none());
    }

    #[test]
    fn a_read_ends_also_when_others_write_all_the_time() {
        fn write(m: &Memory) {
            set(m, "s/other", b"short").unwrap();
            set(m, "s/other", &[b'x'; 3000]).unwrap();
            m.between.replace(Some(("read_credential", Box::new(write))));
        }
        let m = Memory::default();
        write(&m);
        get(&m, "s/k").unwrap_err();
        m.between.take();
        assert_eq!(text(&m, "s/k"), None);
    }

    /// `getItemSync` is on the JS thread, and a write can wait half a second for a program that holds its file.
    #[test]
    fn a_read_does_not_wait_for_a_write() {
        for (old, new, step) in [("old", "x".repeat(3000), "put_part"), (&*"y".repeat(3000), "new".into(), "delete_file")] {
            let m = Memory::default();
            set(&m, "s/k", old.as_bytes()).unwrap();
            let before = old.to_string();
            m.between.replace(Some((step, Box::new(move |m| assert_eq!(text(m, "s/k"), Some(before))))));
            set(&m, "s/k", new.as_bytes()).unwrap();
            assert!(m.between.borrow().is_none());
            assert_eq!(text(&m, "s/k"), Some(new));
        }
    }

    /// Texts of errors reach logs.
    #[test]
    fn no_error_names_the_key() {
        let refused = failed(Err::<(), _>("Windows said no".into()), "write").unwrap_err();
        assert_eq!(refused.code, "E_FAILED");
        assert_eq!(refused.message, "SecureStorage could not write the value: Windows said no");
    }

    #[test]
    fn a_key_that_no_credential_can_be_named_after_is_kept() {
        let m = Memory::default();
        for key in ["s/a\0b".to_string(), format!("s/{}", "k".repeat(MAX_NAME))] {
            set(&m, "s/a", b"other").unwrap();
            set(&m, &key, b"value").unwrap();
            assert_eq!((text(&m, &key).as_deref(), text(&m, "s/a").as_deref()), (Some("value"), Some("other")));
            delete(&m, &key).unwrap();
            assert_eq!((text(&m, &key), text(&m, "s/a").as_deref()), (None, Some("other")));
        }
    }

    /// Random calls on four names that share two credentials, some stopped after any number of steps, against a map.
    /// After a call that stopped, the key has the old or the new value; every other key has its own.
    #[test]
    fn a_program_that_stops_leaves_the_old_or_the_new_value() {
        const NAMES: [&str; 4] = ["s/token", "s/Token", "s/other", "s/OTHER"];
        let mut seed = 20261226u64;
        let mut random = |below: u64| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % below) as usize
        };
        let mut stops = 0;
        for _ in 0..400 {
            let (m, mut map) = (Memory::default(), BTreeMap::<&str, String>::new());
            for call in 0..30 {
                let name = NAMES[random(4)];
                let value = (random(4) > 0).then(|| format!("{call}{}", "x".repeat([0, 2500, 2600][random(3)])));
                let work = |m: &Memory| match &value {
                    Some(value) => set(m, name, value.as_bytes()),
                    None => delete(m, name),
                };
                let old = map.get(name).cloned();
                if random(2) == 0 {
                    work(&m).unwrap();
                } else if m.stopped(random(5), work) {
                    stops += 1;
                    let now = text(&m, name);
                    assert!(now == value || now == old, "{name}: neither the old nor the new value");
                    map.remove(name);
                    map.extend(now.map(|now| (name, now)));
                    continue;
                }
                map.remove(name);
                map.extend(value.map(|value| (name, value)));
                for name in NAMES {
                    assert!(text(&m, name) == map.get(name).cloned(), "{name}");
                }
            }
            for name in NAMES {
                delete(&m, name).unwrap();
            }
            assert!(m.is_empty(), "a value stays after its key is deleted");
        }
        assert!(stops > 1000, "{stops} calls stopped");
    }

    /// The two calls of the review: a short set that stops in the middle, then a delete that stops in the middle.
    #[test]
    fn a_set_and_a_delete_that_both_stop_never_bring_back_an_older_value() {
        for (first, second) in (0..3).flat_map(|a| (0..3).map(move |b| (a, b))) {
            let m = Memory::default();
            set(&m, "s/k", b"oldest").unwrap();
            m.refused.set("delete_credential");
            let long = "x".repeat(3000);
            set(&m, "s/k", long.as_bytes()).unwrap(); // "oldest" stays in the credential
            m.refused.set("");
            assert_eq!(text(&m, "s/k").as_deref(), Some(&*long));
            m.stopped(first, |m| set(m, "s/k", b"short"));
            let between = text(&m, "s/k");
            assert_eq!(between.as_deref(), Some(if first == 2 { "short" } else { &long }));
            let stopped = m.stopped(second, |m| delete(m, "s/k"));
            let now = text(&m, "s/k");
            assert!(now.is_none() || (stopped && now == between), "{first} {second}: {now:?}");
        }
    }

    #[test]
    fn a_refused_call_is_an_error_and_keeps_the_old_value() {
        let long = "x".repeat(3000);
        for (old, new, call) in [
            ("a", "b", "write_credential"),
            (&long, "b", "write_credential"),
            (&long, "b", "delete_file"),
            ("a", &long, "write_part"),
            ("a", &long, "put_part"),
        ] {
            let m = Memory::default();
            set(&m, "s/k", old.as_bytes()).unwrap();
            m.refused.set(call);
            assert_eq!(set(&m, "s/k", new.as_bytes()).unwrap_err(), format!("{call} refused"));
            assert_eq!(text(&m, "s/k").as_deref(), Some(old), "{call}");
        }
    }

    #[test]
    fn a_damaged_or_foreign_file_is_an_error_until_the_next_set_or_delete() {
        let long = "x".repeat(3000);
        for bad in [b"".to_vec(), b"s/k|".to_vec(), [b"s/k|".as_slice(), &[0; 3032]].concat(), b"s/other|x".to_vec()] {
            for next in [Some(&*long), Some("short"), None] {
                let m = Memory::default();
                set(&m, "s/k", long.as_bytes()).unwrap();
                m.files.borrow_mut().values_mut().for_each(|file| *file = bad.clone());
                get(&m, "s/k").unwrap_err();
                match next {
                    Some(value) => set(&m, "s/k", value.as_bytes()).unwrap(),
                    None => delete(&m, "s/k").unwrap(),
                }
                assert_eq!(text(&m, "s/k").as_deref(), next);
            }
        }
    }

    /// The files of a real folder, one of this test.
    #[test]
    fn a_file_is_replaced_whole() {
        let folder = std::env::temp_dir().join(format!("bakenative-secrets-{}", std::process::id()));
        let w = Windows { folder: Some(folder.join("deep")) };
        assert_eq!(w.read_file("a").unwrap(), None);
        w.delete_file("a").unwrap();
        for value in [b"one".as_slice(), b"longer", b""] {
            let before = w.read_file("a").unwrap();
            w.write_part("a", value).unwrap();
            assert_eq!(w.read_file("a").unwrap(), before);
            w.put_part("a").unwrap();
            assert_eq!(w.read_file("a").unwrap().as_deref(), Some(value));
            assert_eq!(fs::read_dir(folder.join("deep")).unwrap().count(), 1);
        }
        w.delete_file("a").unwrap();
        assert_eq!(w.read_file("a").unwrap(), None);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_program_without_a_lasting_folder_writes_no_file() {
        let w = Windows { folder: None };
        assert_eq!(w.read_file("a").unwrap(), None);
        assert!(w.write_part("a", b"x").unwrap_err().contains("no app id"));
        w.delete_file("a").unwrap();
    }

    /// Credential Manager, DPAPI and the app's folder of this computer, under a service of its own that it removes.
    /// They belong to the user, so it runs only where BAKE_TEST_USER_SECRETS is 1: on a hosted runner.
    #[test]
    fn the_real_store_keeps_what_it_is_given() {
        if std::env::var_os("BAKE_TEST_USER_SECRETS").is_none_or(|v| v != "1") {
            // Not println: Cargo hides that when a test passes.
            let _ = writeln!(io::stderr(), "SKIPPED the_real_store_keeps_what_it_is_given: BAKE_TEST_USER_SECRETS is not 1");
            return;
        }
        let m = SecureStorageModule;
        let o = opts(&format!("bakenative.tests.{}", std::process::id()));
        let get = |key: &str| m.get_item_sync(key.into(), o.clone()).unwrap();
        let set = |key: &str, value: &str| m.set_item(key.into(), value.into(), o.clone()).unwrap();
        for value in ["s3cr3t ✓".to_string(), "x".repeat(2560), "x".repeat(2561), "✓".repeat(1 << 20), "short".into()] {
            set("token", &value);
            assert!(get("token").as_deref() == Some(&value), "{} bytes", value.len());
        }
        assert_eq!(get("Token"), None);
        set("Token", "other");
        assert_eq!((get("token").as_deref(), get("Token").as_deref()), (Some("short"), Some("other")));
        set("long", &"x".repeat(5000));
        for key in ["missing", "token", "long"] {
            let start = std::time::Instant::now();
            (0..500).for_each(|_| drop(get(key)));
            let _ = writeln!(io::stderr(), "getItemSync, {key}: {} us", start.elapsed().as_micros() / 500);
        }
        for key in ["token", "Token", "long"] {
            m.delete_item(key.into(), o.clone()).unwrap();
            assert_eq!(get(key), None);
        }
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
