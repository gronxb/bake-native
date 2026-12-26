// KvStorage on Windows: one JSON file per store id, "<id>.json" (an object of strings) in
// %LOCALAPPDATA%\BakeNative\apps\<app id>\kv-storage\, so two apps never share a store. An earlier version
// used BakeNative\kv-storage\<name of the program>\: a packaged app copies its stores from there once and
// changes nothing there. Kept across launches; removed with the user's app data. Plain std, so its tests
// run everywhere. Spec: KvStorage.native.ts next to this file. Copied into the app by
// `bake add kv-storage` (registry/modules/kv-storage); the app owns it.
//
// Every member is synchronous and runs on the JS thread. Each file is read once per process into
// a cache shared by every root (two roots of one app see each other's writes at once); a write
// updates the cache and replaces the file whole (written next to it, then renamed over it), so a
// crash leaves the old file or the new one, never half of one. A file that is not a JSON object
// of strings fails with E_FAILED rather than being replaced.

use crate::kv_storage_spec::*;
use bake_runtime::app_directories::{is_development, AppDirectories};
use bake_runtime::modules::ModuleError;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

type Store = BTreeMap<String, String>;

/// Every store file this process has read, by path.
fn cache() -> &'static Mutex<HashMap<PathBuf, Store>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, Store>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub struct KvStorageModule {
    dir: PathBuf,
    /// Where an earlier version of this module kept the stores.
    old: Option<PathBuf>,
}

impl KvStorageModule {
    /// Stores in `dir` (tests pass a directory of their own).
    pub fn with_dir(dir: PathBuf) -> Self {
        Self { dir, old: None }
    }
}

impl Default for KvStorageModule {
    fn default() -> Self {
        let own = AppDirectories::current();
        // The name of a packaged program was the name of its folder. A program of `bake dev` has a new name each time.
        let program = std::env::current_exe().ok().and_then(|p| p.file_stem().map(PathBuf::from));
        let old = own.old_key_values.as_ref().filter(|_| !is_development()).zip(program);
        Self { dir: own.key_values.clone(), old: old.map(|(folder, name)| folder.join(name)) }
    }
}

fn checked(key: &str) -> Result<(), ModuleError> {
    if key.is_empty() {
        return Err(ModuleError::new("E_ARGUMENT", "the key is empty"));
    }
    Ok(())
}

impl KvStorageModule {
    /// The file of the store `options` names.
    fn file(&self, options: &Option<KvStorageOptions>) -> Result<PathBuf, ModuleError> {
        let id = options.as_ref().and_then(|o| o.id.clone()).unwrap_or_else(|| "default".to_string());
        let valid = (1..=64).contains(&id.len())
            && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'.' || c == b'_' || c == b'-');
        if !valid {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                format!("the id must be 1 to 64 characters of A-Z a-z 0-9 . _ -, got {id:?}"),
            ));
        }
        Ok(self.dir.join(format!("{id}.json")))
    }

    /// Once: afterwards `dir` is there, so a store that the app removed does not come back.
    fn copy_old_stores(&self) -> Result<(), ModuleError> {
        let Some(old) = self.old.as_ref().filter(|old| !self.dir.exists() && old.is_dir()) else { return Ok(()) };
        // All or nothing: the folder gets its name when every store is in it.
        let part = self.dir.with_extension(format!("{}.tmp", std::process::id()));
        let copy = || {
            fs::create_dir_all(&part)?;
            for entry in fs::read_dir(old)? {
                let from = entry?.path();
                if from.extension().is_some_and(|e| e == "json") {
                    fs::copy(&from, part.join(from.file_name().unwrap_or_default()))?;
                }
            }
            fs::rename(&part, &self.dir)
        };
        copy().or_else(|e: std::io::Error| {
            let _ = fs::remove_dir_all(&part);
            if self.dir.exists() {
                return Ok(()); // another process of this app was faster
            }
            Err(ModuleError::new("E_FAILED", format!("could not copy the stores in {}: {e}", old.display())))
        })
    }

    /// Runs `f` on the store at `path` (read from disk the first time); `f` returns whether it
    /// changed the store, which is then written back.
    fn with_store<R>(&self, path: PathBuf, f: impl FnOnce(&mut Store) -> (R, bool)) -> Result<R, ModuleError> {
        let mut all = cache().lock().unwrap_or_else(|e| e.into_inner());
        if !all.contains_key(&path) {
            self.copy_old_stores()?;
            let store = read(&path)?;
            all.insert(path.clone(), store);
        }
        let store = all.get_mut(&path).expect("inserted above");
        let before = store.clone();
        let (out, changed) = f(store);
        if changed {
            if let Err(e) = write(&path, store) {
                *store = before; // the file was not replaced: neither is the cache
                return Err(e);
            }
        }
        Ok(out)
    }
}

fn read(path: &Path) -> Result<Store, ModuleError> {
    let text = match fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Store::new()),
        Err(e) => return Err(ModuleError::new("E_FAILED", format!("could not read {}: {e}", path.display()))),
    };
    serde_json::from_str::<Store>(&text)
        .map_err(|e| ModuleError::new("E_FAILED", format!("{} is not a JSON object of strings: {e}", path.display())))
}

fn write(path: &Path, store: &Store) -> Result<(), ModuleError> {
    let fail = |what: &str, e: &dyn std::fmt::Display| ModuleError::new("E_FAILED", format!("could not {what} {}: {e}", path.display()));
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| fail("create the folder of", &e))?;
    }
    if store.is_empty() {
        return match fs::remove_file(path) {
            Err(e) if e.kind() != ErrorKind::NotFound => Err(fail("remove", &e)),
            _ => Ok(()),
        };
    }
    let text = serde_json::to_string(store).map_err(|e| fail("encode", &e))?;
    let tmp = path.with_extension(format!("json.{}.tmp", std::process::id()));
    fs::write(&tmp, text).map_err(|e| fail("write", &e))?;
    // std::fs::rename replaces an existing file on Windows too (MoveFileExW, MOVEFILE_REPLACE_EXISTING).
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        fail("replace", &e)
    })
}

impl KvStorageSpec for KvStorageModule {
    fn get_string(&self, key: String, options: Option<KvStorageOptions>) -> Result<Option<String>, ModuleError> {
        let path = self.file(&options)?;
        checked(&key)?;
        self.with_store(path, |s| (s.get(&key).cloned(), false))
    }

    fn set(&self, key: String, value: String, options: Option<KvStorageOptions>) -> Result<(), ModuleError> {
        let path = self.file(&options)?;
        checked(&key)?;
        self.with_store(path, |s| {
            let changed = s.get(&key) != Some(&value);
            s.insert(key, value);
            ((), changed)
        })
    }

    fn delete(&self, key: String, options: Option<KvStorageOptions>) -> Result<(), ModuleError> {
        let path = self.file(&options)?;
        checked(&key)?;
        self.with_store(path, |s| ((), s.remove(&key).is_some()))
    }

    fn contains(&self, key: String, options: Option<KvStorageOptions>) -> Result<bool, ModuleError> {
        let path = self.file(&options)?;
        checked(&key)?;
        self.with_store(path, |s| (s.contains_key(&key), false))
    }

    fn get_all_keys(&self, options: Option<KvStorageOptions>) -> Result<Vec<String>, ModuleError> {
        let path = self.file(&options)?;
        self.with_store(path, |s| (s.keys().cloned().collect(), false))
    }

    fn clear_all(&self, options: Option<KvStorageOptions>) -> Result<(), ModuleError> {
        let path = self.file(&options)?;
        self.with_store(path, |s| {
            let changed = !s.is_empty();
            s.clear();
            ((), changed)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::Any;

    fn id(id: &str) -> Option<KvStorageOptions> {
        Some(KvStorageOptions { id: Some(id.into()) })
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bakenative-kv-tests-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    /// Only compares paths: the folder of a real app is neither made nor read.
    #[test]
    fn an_app_gets_a_folder_of_its_own() {
        let own = bake_runtime::app_directories::AppDirectories::current();
        assert_eq!(KvStorageModule::default().dir, own.key_values);
    }

    #[test]
    fn the_stores_of_an_earlier_version_are_copied_once() {
        let root = temp("earlier");
        let (old, dir) = (root.join("Program"), root.join("apps/one/kv-storage"));
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("default.json"), r#"{"a":"1"}"#).unwrap();
        fs::write(old.join("more.json"), r#"{"b":"2"}"#).unwrap();
        fs::write(old.join("more.json.7.tmp"), "half").unwrap();
        let m = KvStorageModule { dir: dir.clone(), old: Some(old.clone()) };
        assert_eq!(m.get_string("a".into(), None).unwrap().as_deref(), Some("1"));
        assert_eq!(m.get_string("b".into(), id("more")).unwrap().as_deref(), Some("2"));
        let mut names: Vec<_> = fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name()).collect();
        names.sort();
        assert_eq!(names, ["default.json", "more.json"]);

        m.set("a".into(), "new".into(), None).unwrap();
        m.clear_all(id("more")).unwrap();
        cache().lock().unwrap().retain(|path, _| !path.starts_with(&root)); // as after a restart
        assert_eq!(m.get_string("a".into(), None).unwrap().as_deref(), Some("new"));
        assert_eq!(m.get_string("b".into(), id("more")).unwrap(), None, "what the app removed stays away");
        assert_eq!(fs::read_to_string(old.join("default.json")).unwrap(), r#"{"a":"1"}"#, "nothing old changes");
        assert!(old.join("more.json").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    /// Without this, the app would start empty and write over the chance to get its values.
    #[test]
    fn stores_that_cannot_be_copied_are_an_error_and_not_empty() {
        let root = temp("uncopied");
        let old = root.join("Program");
        fs::create_dir_all(old.join("default.json")).unwrap(); // a folder: no file can be read there
        fs::create_dir_all(root.join("apps")).unwrap();
        let dir = root.join("apps/kv-storage");
        let m = KvStorageModule { dir: dir.clone(), old: Some(old.clone()) };
        assert_eq!(m.get_string("a".into(), None).unwrap_err().code, "E_FAILED");
        assert_eq!(m.set("a".into(), "1".into(), None).unwrap_err().code, "E_FAILED");
        assert!(!dir.exists());
        fs::remove_dir(old.join("default.json")).unwrap();
        fs::write(old.join("default.json"), r#"{"a":"1"}"#).unwrap();
        assert_eq!(m.get_string("a".into(), None).unwrap().as_deref(), Some("1"), "the next call tries again");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn set_get_delete_contains() {
        let dir = temp("basic");
        let m = KvStorageModule::with_dir(dir.clone());
        assert_eq!(m.get_string("theme".into(), None).unwrap(), None);
        assert!(!m.contains("theme".into(), None).unwrap());
        m.set("theme".into(), "dark ✓".into(), None).unwrap();
        assert_eq!(m.get_string("theme".into(), None).unwrap().as_deref(), Some("dark ✓"));
        assert!(m.contains("theme".into(), None).unwrap());
        m.set("theme".into(), String::new(), None).unwrap();
        assert_eq!(m.get_string("theme".into(), None).unwrap().as_deref(), Some(""));
        m.delete("theme".into(), None).unwrap();
        assert_eq!(m.get_string("theme".into(), None).unwrap(), None);
        m.delete("theme".into(), None).unwrap(); // absent: not an error
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn keys_and_clear_all_per_store() {
        let dir = temp("stores");
        let m = KvStorageModule::with_dir(dir.clone());
        m.set("b".into(), "2".into(), None).unwrap();
        m.set("a".into(), "1".into(), None).unwrap();
        m.set("a".into(), "c1".into(), id("cache")).unwrap();
        assert_eq!(m.get_all_keys(None).unwrap(), vec!["a", "b"]);
        assert_eq!(m.get_all_keys(id("cache")).unwrap(), vec!["a"]);
        m.clear_all(None).unwrap();
        assert!(m.get_all_keys(None).unwrap().is_empty());
        assert!(!dir.join("default.json").exists());
        assert_eq!(m.get_string("a".into(), id("cache")).unwrap().as_deref(), Some("c1"));
        let _ = fs::remove_dir_all(dir);
    }

    /// The file on disk is what a new process (the app launched again) reads.
    #[test]
    fn values_are_on_disk() {
        let dir = temp("disk");
        let m = KvStorageModule::with_dir(dir.clone());
        m.set("token".into(), "v\"1".into(), id("other")).unwrap();
        assert_eq!(read(&dir.join("other.json")).unwrap().get("token").map(String::as_str), Some("v\"1"));
        // A file another process wrote is read the first time this process opens the store.
        fs::write(dir.join("fresh.json"), r#"{"k":"from disk"}"#).unwrap();
        assert_eq!(m.get_string("k".into(), id("fresh")).unwrap().as_deref(), Some("from disk"));
        // Not an object of strings: refused, and left as it is.
        fs::write(dir.join("broken.json"), r#"{"k":1}"#).unwrap();
        assert_eq!(m.get_string("k".into(), id("broken")).unwrap_err().code, "E_FAILED");
        assert_eq!(m.set("k".into(), "v".into(), id("broken")).unwrap_err().code, "E_FAILED");
        assert_eq!(fs::read_to_string(dir.join("broken.json")).unwrap(), r#"{"k":1}"#);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn bad_arguments_fail_closed() {
        let dir = temp("args");
        let m = KvStorageModule::with_dir(dir.clone());
        assert_eq!(m.get_string(String::new(), None).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.set(String::new(), "v".into(), None).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.delete(String::new(), None).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.contains(String::new(), None).unwrap_err().code, "E_ARGUMENT");
        for bad in ["", "a/b", "..\\x", "é", "has space"] {
            assert_eq!(m.get_all_keys(id(bad)).unwrap_err().code, "E_ARGUMENT", "{bad:?}");
            assert_eq!(m.set("k".into(), "v".into(), id(bad)).unwrap_err().code, "E_ARGUMENT", "{bad:?}");
            assert_eq!(m.delete("k".into(), id(bad)).unwrap_err().code, "E_ARGUMENT", "{bad:?}");
            assert_eq!(m.contains("k".into(), id(bad)).unwrap_err().code, "E_ARGUMENT", "{bad:?}");
            assert_eq!(m.clear_all(id(bad)).unwrap_err().code, "E_ARGUMENT", "{bad:?}");
        }
        assert_eq!(m.get_all_keys(id(&"x".repeat(65))).unwrap_err().code, "E_ARGUMENT");
        assert!(m.get_all_keys(id(&"x".repeat(64))).unwrap().is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn spec_invoke_roundtrip_and_argument_checks() {
        let dir = temp("invoke");
        let m = kv_storage_module(KvStorageModule::with_dir(dir.clone()));
        assert!(m.invoke("getString", &[Any::from("k")]).unwrap().is_null());
        assert_eq!(m.invoke("contains", &[Any::from("k")]).unwrap().as_bool(), Some(false));
        m.invoke("set", &[Any::from("k"), Any::from("v")]).unwrap();
        assert_eq!(m.invoke("getString", &[Any::from("k")]).unwrap().as_str(), Some("v"));
        assert_eq!(m.invoke("contains", &[Any::from("k")]).unwrap().as_bool(), Some(true));
        let opts = serde_json::json!({ "id": "a.b_c-1" });
        m.invoke("set", &[Any::from("k"), Any::from("v2"), opts.clone()]).unwrap();
        assert_eq!(m.invoke("getString", &[Any::from("k"), opts.clone()]).unwrap().as_str(), Some("v2"));
        m.invoke("clearAll", &[opts.clone()]).unwrap();
        assert_eq!(m.invoke("getString", &[Any::from("k")]).unwrap().as_str(), Some("v"));
        // Invalid counts, types, and unknown members fail closed.
        assert_eq!(m.invoke("getString", &[]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke("getString", &[Any::from(1)]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke("set", &[Any::from("k"), Any::from(2)]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke("set", &[Any::from("k"), Any::Null]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke("getAllKeys", &[serde_json::json!({ "id": 3 })]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke("noSuchMember", &[]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("getAllKeys", &[]).unwrap_err().code, "E_ARGUMENT");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn write_failure_rolls_back_cache() {
        let dir = temp("rollback");
        let m = KvStorageModule::with_dir(dir.clone());
        // Pre-populate a valid store, then block writing by creating a directory at the store path after removing it.
        m.set("k".into(), "before".into(), id("ro")).unwrap();
        fs::remove_file(dir.join("ro.json")).unwrap();
        fs::create_dir(dir.join("ro.json")).unwrap();
        let err = m.set("k".into(), "after".into(), id("ro")).unwrap_err();
        assert_eq!(err.code, "E_FAILED");
        // Cache must keep the previous value because the disk write failed.
        assert_eq!(m.get_string("k".into(), id("ro")).unwrap().as_deref(), Some("before"));
        let _ = fs::remove_dir_all(dir);
    }
}
