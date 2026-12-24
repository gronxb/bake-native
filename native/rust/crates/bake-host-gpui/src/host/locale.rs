//! The app's language on the desktop: what the system and the file `setLocale` writes say, handed to
//! `bake-core`, which decides (`bake_core::locale`), and the answer handed to the document and JS.

use std::collections::HashMap;
use std::ffi::{CStr, c_char, c_void};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

use bake_core::locale::{AppLocale, Languages};
use bake_core::screen::{ResolvedScreen, resolve_screen, saved_locale_key};
use bake_jsi::BakeRuntime;

use super::BakeDesktopHost;
use super::callbacks::{read_persisted, store_path, write_persisted};
use super::handle::SharedHostState;

/// The property an embedding app gives the language with, as `setLocale` names it.
const HOST_PROPERTY: &CStr = c"DesktopAppConfig.language";

#[derive(Default)]
pub(super) struct HostLanguage {
    /// The language the embedding app gives (`DesktopAppConfig::language`).
    given: Option<String>,
    /// The system's languages in a test, instead of this machine's.
    system: Option<Vec<String>>,
    /// The language the open document has.
    open: Option<AppLocale>,
}

impl HostLanguage {
    pub(super) fn forget_document(&mut self) {
        self.open = None;
    }
}

/// The saved choices this process has read. A choice counts from the next launch on, so every
/// window of one launch opens in the same language.
static SAVED: LazyLock<Mutex<HashMap<PathBuf, Option<String>>>> = LazyLock::new(Mutex::default);

fn saved(path: &Path) -> Option<String> {
    let mut saved = SAVED.lock().unwrap();
    saved
        .entry(path.to_owned())
        .or_insert_with(|| read_persisted(path))
        .clone()
}

fn locale_store_path(manifest_json: &str) -> Option<PathBuf> {
    Some(store_path("locale", &saved_locale_key(manifest_json)?))
}

fn read_manifest(bundle_dir: &Path) -> Option<String> {
    std::fs::read_to_string(bundle_dir.join("manifest.json")).ok()
}

/// Forget the language the app in `bundle_dir` last chose.
pub(super) fn forget_saved(bundle_dir: &Path) {
    let manifest = read_manifest(bundle_dir);
    if let Some(path) = manifest.as_deref().and_then(locale_store_path) {
        write_persisted(&path, "");
        SAVED.lock().unwrap().remove(&path);
    }
}

pub(super) unsafe extern "C" fn gpui_save_locale(ctx: *mut c_void, tag: *const c_char) {
    let state = &*(ctx as *const SharedHostState);
    if let Some(path) = &state.locale_store_path {
        write_persisted(path, CStr::from_ptr(tag).to_str().unwrap_or(""));
    }
}

impl BakeDesktopHost {
    /// The language of the app that embeds this host. It comes before the choice the bundle saved
    /// (`setLocale`) and the system's languages. Set it before the bundle loads.
    pub fn set_language(&mut self, language: Option<String>) {
        self.language.given = language.filter(|tag| !tag.is_empty());
    }

    /// The language of the open screen, one of its app's `locales`.
    pub fn locale(&self) -> Option<&str> {
        self.language
            .open
            .as_ref()
            .map(|locale| locale.tag.as_str())
    }

    /// Whether the open screen is written from right to left: from its language, never from the system.
    pub fn is_right_to_left(&self) -> bool {
        self.language
            .open
            .as_ref()
            .is_some_and(|locale| locale.dir == "rtl")
    }

    /// Resolve a screen with this host's languages, and give the document the direction.
    pub(super) fn resolve_with_languages(
        &mut self,
        manifest_json: Option<&str>,
        resolve: impl FnOnce(Languages<'_>) -> ResolvedScreen,
    ) -> ResolvedScreen {
        self.state.locale_store_path = manifest_json.and_then(locale_store_path);
        let saved = self.state.locale_store_path.as_deref().and_then(saved);
        let system = self
            .language
            .system
            .clone()
            .unwrap_or_else(system_languages);
        let system: Vec<&str> = system.iter().map(String::as_str).collect();
        let resolved = resolve(Languages {
            host: self.language.given.as_deref().unwrap_or(""),
            saved: saved.as_deref().unwrap_or(""),
            system: &system,
        });
        self.language.open = Some(resolved.locale.clone());
        let (dark, dpr, locale) = (self.doc.dark_mode, self.doc.dpr, self.doc.locale.clone());
        let rtl = self.is_right_to_left();
        unsafe { self.doc.set_environment(dark, dpr, rtl, &locale) };
        resolved
    }

    /// The language of the bundle in `bundle_dir` where the caller brings the first screen itself.
    /// Returns whether that screen is in this language.
    pub(super) fn open_locale_of(&mut self, bundle_dir: Option<&Path>) -> bool {
        let manifest = bundle_dir.and_then(read_manifest);
        let resolve =
            |languages: Languages<'_>| resolve_screen(None, None, manifest.as_deref(), languages);
        self.resolve_with_languages(manifest.as_deref(), resolve)
            .locale
            .is_default
    }

    /// Hand the language to JS, before the bundle runs.
    pub(super) fn give_locale(&self, rt: &BakeRuntime) {
        if let Some(locale) = &self.language.open {
            let property = self.language.given.as_ref().map(|_| HOST_PROPERTY);
            rt.set_locale(locale, property, self.state.locale_store_path.is_some());
        }
    }
}

/// The system's languages, most preferred first.
#[cfg(target_os = "windows")]
fn system_languages() -> Vec<String> {
    use windows::Win32::Globalization::{GetUserPreferredUILanguages, MUI_LANGUAGE_NAME};
    use windows::core::PWSTR;

    let (mut count, mut len) = (0, 0);
    if unsafe { GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &mut count, None, &mut len) }
        .is_err()
    {
        return Vec::new();
    }
    let mut names = vec![0u16; len as usize];
    let buffer = Some(PWSTR(names.as_mut_ptr()));
    if unsafe { GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &mut count, buffer, &mut len) }
        .is_err()
    {
        return Vec::new();
    }
    // Each name ends with a NUL, and the list with one more.
    names
        .split(|c| *c == 0)
        .filter(|name| !name.is_empty())
        .map(String::from_utf16_lossy)
        .collect()
}

/// The system's languages, most preferred first.
#[cfg(target_os = "macos")]
fn system_languages() -> Vec<String> {
    use objc::rc::autoreleasepool;
    use objc::runtime::Object;
    use objc::{class, msg_send, sel, sel_impl};

    autoreleasepool(|| unsafe {
        let tags: *mut Object = msg_send![class!(NSLocale), preferredLanguages];
        let count: usize = msg_send![tags, count];
        (0..count)
            .filter_map(|index| {
                let tag: *mut Object = msg_send![tags, objectAtIndex: index];
                let utf8: *const c_char = msg_send![tag, UTF8String];
                (!utf8.is_null()).then(|| CStr::from_ptr(utf8).to_string_lossy().into_owned())
            })
            .collect()
    })
}

/// No desktop system this host runs on.
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn system_languages() -> Vec<String> {
    Vec::new()
}

#[cfg(test)]
mod tests;
