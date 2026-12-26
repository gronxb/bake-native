// FileSystem on Windows: std::fs sandboxed file I/O, temp handoff, pure-Rust base64 and WinInet
// HTTP downloads. Spec: FileSystem.native.ts next to this file. Copied into the app by
// `bake add file-system` (registry/modules/file-system); the app owns it.

use crate::file_system_spec::*;
use bake_runtime::app_directories::{create_folders, AppDirectories};
use bake_runtime::modules::ModuleError;
use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub struct FileSystemModule {
    documents: PathBuf,
    cache: PathBuf,
    temp: PathBuf,
}

impl FileSystemModule {
    pub fn with_dirs(documents: PathBuf, cache: PathBuf, temp: PathBuf) -> Self {
        Self { documents, cache, temp }
    }

    /// An app never loses a folder that it has from the start: neither the folder nor one above it is deleted,
    /// moved or replaced.
    fn keep_app_folders(&self, path: &Path, call: &str, uri: &str) -> Result<(), ModuleError> {
        if self.has_app_folder(path) {
            let why = "is a folder of the app, or has one in it";
            return Err(ModuleError::new("E_ARGUMENT", format!("FileSystem.{call}: \"{uri}\" {why}")));
        }
        Ok(())
    }

    /// `path` is a folder of the app or one above it. Follows links, and only looks.
    fn has_app_folder(&self, path: &Path) -> bool {
        [&self.documents, &self.cache, &self.temp].iter().any(|folder| is_descendant(path, &folder.join("in it")))
    }

    /// Where `uri` is. An app finds its folders there from the start, so a call that names something in one
    /// makes that folder first. When that fails, the call itself says why.
    fn path(&self, uri: &str) -> Result<PathBuf, ModuleError> {
        let path = resolve_path(uri)?;
        let _ = create_folders(&[&self.documents, &self.cache, &self.temp], &path);
        Ok(path)
    }
}

impl Default for FileSystemModule {
    fn default() -> Self {
        let own = AppDirectories::current();
        Self::with_dirs(own.documents.clone(), own.cache.clone(), own.temporary.clone())
    }
}

impl FileSystemSpec for FileSystemModule {
    fn document_directory(&self) -> String {
        dir_uri(&self.documents)
    }

    fn cache_directory(&self) -> String {
        dir_uri(&self.cache)
    }

    fn temp_directory(&self) -> String {
        dir_uri(&self.temp)
    }

    fn to_temp_file(&self, uri: String) -> Result<FileInfo, ModuleError> {
        let handoff = self.temp.join("handoff");
        fs::create_dir_all(&handoff)
            .map_err(|e| ModuleError::new("E_FAILED", format!("FileSystem.toTempFile: {e}")))?;
        let stamp = unique_stamp();
        let lower = uri.to_ascii_lowercase();
        if lower.starts_with("http://") || lower.starts_with("https://") {
            let ext = url_extension(&uri);
            let name = if ext.is_empty() { stamp } else { format!("{stamp}.{ext}") };
            let dest = handoff.join(name);
            let result = self.download_file(uri, path_to_uri(&dest), None)?;
            if result.status < 200 || result.status >= 300 {
                let _ = fs::remove_file(&dest);
                return Err(ModuleError::new(
                    "E_FAILED",
                    format!("FileSystem.toTempFile: HTTP {}", result.status),
                ));
            }
            return Ok(file_info(&dest));
        }
        let source = self.path(&uri)?;
        if !source.exists() {
            return Err(ModuleError::new("E_NOT_FOUND", format!("FileSystem.toTempFile: \"{uri}\" does not exist")));
        }
        if source.is_dir() {
            return Err(ModuleError::new("E_ARGUMENT", format!("FileSystem.toTempFile: \"{uri}\" is a directory")));
        }
        let ext = source.extension().and_then(|e| e.to_str()).unwrap_or("");
        let name = if ext.is_empty() { stamp } else { format!("{stamp}.{ext}") };
        let dest = handoff.join(name);
        fs::copy(&source, &dest)
            .map_err(|e| ModuleError::new("E_FAILED", format!("FileSystem.toTempFile: {e}")))?;
        Ok(file_info(&dest))
    }

    fn get_info(&self, uri: String) -> Result<FileInfo, ModuleError> {
        let path = self.path(&uri)?;
        Ok(file_info(&path))
    }

    fn read_as_string(&self, uri: String, options: Option<ReadOptions>) -> Result<String, ModuleError> {
        let path = self.path(&uri)?;
        if !path.exists() {
            return Err(ModuleError::new("E_NOT_FOUND", format!("FileSystem.readAsString: \"{uri}\" does not exist")));
        }
        let bytes = fs::read(&path)
            .map_err(|e| ModuleError::new("E_FAILED", format!("FileSystem.readAsString: {e}")))?;
        match options.and_then(|o| o.encoding).unwrap_or(FileEncoding::Utf8) {
            FileEncoding::Utf8 => String::from_utf8(bytes)
                .map_err(|e| ModuleError::new("E_FAILED", format!("FileSystem.readAsString: invalid UTF-8: {e}"))),
            FileEncoding::Base64 => Ok(base64_encode(&bytes)),
        }
    }

    fn write_as_string(&self, uri: String, content: String, options: Option<WriteOptions>) -> Result<(), ModuleError> {
        let path = self.path(&uri)?;
        let bytes = match options.and_then(|o| o.encoding).unwrap_or(FileEncoding::Utf8) {
            FileEncoding::Utf8 => content.into_bytes(),
            FileEncoding::Base64 => base64_decode(&content)
                .map_err(|msg| ModuleError::new("E_ARGUMENT", format!("FileSystem.writeAsString: {msg}")))?,
        };
        self.keep_app_folders(&path, "writeAsString", &uri)?;
        replace(&path, |part| fs::write(part, bytes))
            .map_err(|e| ModuleError::new("E_FAILED", format!("FileSystem.writeAsString: {e}")))
    }

    fn delete(&self, uri: String, options: Option<DeleteOptions>) -> Result<(), ModuleError> {
        let path = self.path(&uri)?;
        if !path.exists() {
            if options.and_then(|o| o.idempotent).unwrap_or(false) {
                return Ok(());
            }
            return Err(ModuleError::new("E_NOT_FOUND", format!("FileSystem.delete: \"{uri}\" does not exist")));
        }
        self.keep_app_folders(&path, "delete", &uri)?;
        remove(&path).map_err(|e| ModuleError::new("E_FAILED", format!("FileSystem.delete: {e}")))
    }

    fn copy(&self, from: String, to: String) -> Result<(), ModuleError> {
        let src = self.path(&from)?;
        let dst = self.path(&to)?;
        if !src.exists() {
            return Err(ModuleError::new("E_NOT_FOUND", format!("FileSystem.copy: \"{from}\" does not exist")));
        }
        if paths_equal(&src, &dst) {
            return Ok(());
        }
        self.keep_app_folders(&dst, "copy", &to)?;
        if src.is_dir() && is_descendant(&src, &dst) {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                format!("FileSystem.copy: cannot copy directory \"{from}\" into itself \"{to}\""),
            ));
        }
        if is_descendant(&dst, &src) {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                format!("FileSystem.copy: cannot replace directory \"{to}\" by \"{from}\", which is in it"),
            ));
        }
        replace(&dst, |part| copy_recursive(&src, part))
            .map_err(|e| ModuleError::new("E_FAILED", format!("FileSystem.copy: {e}")))
    }

    fn r#move(&self, from: String, to: String) -> Result<(), ModuleError> {
        let src = self.path(&from)?;
        let dst = self.path(&to)?;
        if !src.exists() {
            return Err(ModuleError::new("E_NOT_FOUND", format!("FileSystem.move: \"{from}\" does not exist")));
        }
        if paths_equal(&src, &dst) {
            return Ok(());
        }
        self.keep_app_folders(&src, "move", &from)?;
        self.keep_app_folders(&dst, "move", &to)?;
        if src.is_dir() && is_descendant(&src, &dst) {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                format!("FileSystem.move: cannot move directory \"{from}\" into itself \"{to}\""),
            ));
        }
        if is_descendant(&dst, &src) {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                format!("FileSystem.move: cannot replace directory \"{to}\" by \"{from}\", which is in it"),
            ));
        }
        move_in(&src, &dst).map_err(|e| ModuleError::new("E_FAILED", format!("FileSystem.move: {e}")))
    }

    fn make_directory(&self, uri: String, options: Option<MakeDirOptions>) -> Result<(), ModuleError> {
        let path = self.path(&uri)?;
        if path.exists() {
            if path.is_dir() {
                return Ok(());
            }
            return Err(ModuleError::new(
                "E_FAILED",
                format!("FileSystem.makeDirectory: \"{uri}\" exists and is not a directory"),
            ));
        }
        let res = if options.and_then(|o| o.intermediates).unwrap_or(false) {
            fs::create_dir_all(&path)
        } else {
            fs::create_dir(&path)
        };
        res.map_err(|e| ModuleError::new("E_FAILED", format!("FileSystem.makeDirectory: {e}")))
    }

    fn read_directory(&self, uri: String) -> Result<Vec<String>, ModuleError> {
        let path = self.path(&uri)?;
        if !path.exists() {
            return Err(ModuleError::new("E_NOT_FOUND", format!("FileSystem.readDirectory: \"{uri}\" does not exist")));
        }
        if !path.is_dir() {
            return Err(ModuleError::new("E_ARGUMENT", format!("FileSystem.readDirectory: \"{uri}\" is not a directory")));
        }
        let mut names = Vec::new();
        let entries = fs::read_dir(&path)
            .map_err(|e| ModuleError::new("E_FAILED", format!("FileSystem.readDirectory: {e}")))?;
        for entry in entries {
            let entry = entry.map_err(|e| ModuleError::new("E_FAILED", format!("FileSystem.readDirectory: {e}")))?;
            names.push(entry.file_name().to_string_lossy().into_owned());
        }
        names.retain(|name| !name.starts_with(PART));
        names.sort();
        Ok(names)
    }

    fn download_file(
        &self,
        url: String,
        to: String,
        options: Option<DownloadOptions>,
    ) -> Result<DownloadResult, ModuleError> {
        validate_http_url(&url)?;
        let dest = self.path(&to)?;
        self.keep_app_folders(&dest, "downloadFile", &to)?;
        let headers = options.and_then(|o| o.headers).unwrap_or_default();
        let (status, resp_headers, body) = wininet::download(&url, &headers)?;
        replace(&dest, |part| fs::write(part, &body))
            .map_err(|e| ModuleError::new("E_FAILED", format!("FileSystem.downloadFile: {e}")))?;
        Ok(DownloadResult {
            uri: path_to_uri(&dest),
            status,
            headers: resp_headers,
        })
    }
}

/// How the name of a file starts that is not complete yet. An app that is killed can leave one.
const PART: &str = ".bake-part-";

/// The temporary files that calls of any module instance use now. Two places can share one, so the
/// second call waits.
static BUSY: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());
static FREE: Condvar = Condvar::new();

struct Alone<'a>(&'a Path);

impl<'a> Alone<'a> {
    fn with(part: &'a Path) -> Self {
        let mut busy = BUSY.lock().unwrap();
        while !busy.insert(part.to_path_buf()) {
            busy = FREE.wait(busy).unwrap();
        }
        Self(part)
    }
}

impl Drop for Alone<'_> {
    fn drop(&mut self) {
        BUSY.lock().unwrap().remove(self.0);
        FREE.notify_all();
    }
}

/// `fs::canonicalize`, which can name a wrong place: it opens the file and asks Windows where that is.
/// When another thread replaces the file in between, the answer is a place for deleted files.
fn real_place(path: &Path) -> io::Result<PathBuf> {
    first_real_place(|| fs::canonicalize(path))
}

/// Nothing can be opened at a wrong place. A file that others may not open still counts as there. A file
/// that is replaced again and again gets the answer of a file that is missing.
fn first_real_place(mut ask: impl FnMut() -> io::Result<PathBuf>) -> io::Result<PathBuf> {
    for _ in 0..8 {
        let place = ask()?;
        if place.exists() {
            return Ok(place);
        }
    }
    Err(io::ErrorKind::NotFound.into())
}

/// Where `path` really is, with its parent folders made.
fn place_of(path: &Path) -> io::Result<PathBuf> {
    if let Ok(place) = real_place(path) {
        return Ok(place);
    }
    let name = path.file_name().ok_or(io::ErrorKind::InvalidInput)?;
    let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    fs::create_dir_all(parent)?;
    Ok(real_place(parent)?.join(name))
}

/// Fills a file or folder beside `path` and then puts it there. A failure leaves what was there.
fn replace(path: &Path, fill: impl FnOnce(&Path) -> io::Result<()>) -> io::Result<()> {
    let place = place_of(path)?;
    let part = beside(&place, "");
    let _alone = Alone::with(&part);
    let _ = remove(&part);
    let done = fill(&part).and_then(|()| put(&part, &place));
    if done.is_err() {
        let _ = remove(&part);
    }
    done
}

fn move_in(src: &Path, path: &Path) -> io::Result<()> {
    let place = place_of(path)?;
    let renamed = {
        let part = beside(&place, "");
        let _alone = Alone::with(&part);
        put(src, &place)
    };
    if renamed.is_err() {
        // Another disk: no file can be renamed to there.
        replace(path, |part| copy_recursive(src, part))?;
        remove(src)?;
    }
    Ok(())
}

/// Another program can have the file or folder open for a moment, a virus scanner for example. Windows
/// refuses the rename then, so this tries again for about half a second. A write-protected file gives the
/// same error and fails after that time.
fn rename(from: &Path, to: &Path) -> io::Result<()> {
    const ACCESS_DENIED: i32 = 5;
    const SHARING_VIOLATION: i32 = 32;
    let mut pause = Duration::from_millis(1);
    loop {
        match fs::rename(from, to) {
            Err(e) if matches!(e.raw_os_error(), Some(ACCESS_DENIED | SHARING_VIOLATION)) && pause.as_millis() < 512 => {
                std::thread::sleep(pause);
                pause *= 2;
            }
            done => return done,
        }
    }
}

fn put(src: &Path, place: &Path) -> io::Result<()> {
    if !place.exists() || (src.is_file() && place.is_file()) {
        return rename(src, place);
    }
    // No system call puts something in the place of a full folder.
    let old = beside(place, "-old");
    let _ = remove(&old);
    rename(place, &old)?;
    if let Err(e) = rename(src, place) {
        let _ = rename(&old, place);
        return Err(e);
    }
    let _ = remove(&old);
    Ok(())
}

/// The name has a fixed length, because the name of `place` can be as long as the disk allows.
fn beside(place: &Path, suffix: &str) -> PathBuf {
    let name = place.file_name().unwrap_or_default().to_string_lossy();
    let hash = name.bytes().fold(5381u64, |sum, byte| sum.wrapping_mul(33).wrapping_add(byte.into()));
    place.with_file_name(format!("{PART}{hash:x}{suffix}"))
}

fn remove(path: &Path) -> io::Result<()> {
    if path.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path) }
}

fn normalize_lexical(path: &Path) -> PathBuf {
    use std::path::Component;
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

fn paths_equal(a: &Path, b: &Path) -> bool {
    let ca = real_place(a).unwrap_or_else(|_| normalize_lexical(a));
    let cb = real_place(b).unwrap_or_else(|_| normalize_lexical(b));
    ca == cb
}

fn is_descendant(dir: &Path, candidate: &Path) -> bool {
    // The candidate and some of its parents may not exist yet, so look where those that do are.
    let Ok(dir) = real_place(dir) else { return false };
    normalize_lexical(candidate).ancestors().skip(1).any(|p| real_place(p).is_ok_and(|p| p.starts_with(&dir)))
}

fn validate_http_url(url: &str) -> Result<(), ModuleError> {
    let invalid = || {
        ModuleError::new(
            "E_ARGUMENT",
            format!("FileSystem.downloadFile: \"{url}\" must be an http or https URL"),
        )
    };
    let lower = url.to_ascii_lowercase();
    let rest = if lower.starts_with("http://") {
        &url[7..]
    } else if lower.starts_with("https://") {
        &url[8..]
    } else {
        return Err(invalid());
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = authority.rsplit('@').next().unwrap_or("");
    if host.is_empty() || host.starts_with(':') || host.contains(char::is_whitespace) {
        return Err(invalid());
    }
    Ok(())
}

fn copy_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    if src.is_dir() {
        fs::create_dir_all(dst)?;
        for entry in fs::read_dir(src)? {
            let entry = entry?;
            copy_recursive(&entry.path(), &dst.join(entry.file_name()))?;
        }
        Ok(())
    } else {
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::copy(src, dst)?;
        Ok(())
    }
}

fn unique_stamp() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{}-{}", std::process::id(), nanos)
}

fn url_extension(url: &str) -> &str {
    let clean = url.split(['?', '#']).next().unwrap_or(url);
    let last = clean.rsplit('/').next().unwrap_or("");
    last.rsplit_once('.').map(|(_, ext)| ext).unwrap_or("")
}

fn path_to_uri(path: &Path) -> String {
    let norm = path.to_string_lossy().replace('\\', "/");
    if norm.starts_with('/') {
        format!("file://{norm}")
    } else {
        format!("file:///{norm}")
    }
}

fn dir_uri(path: &Path) -> String {
    let u = path_to_uri(path);
    if u.ends_with('/') { u } else { format!("{u}/") }
}

fn has_uri_scheme(raw: &str) -> bool {
    let Some((scheme, _)) = raw.split_once(':') else {
        return false;
    };
    // Preserve Windows drive letters like C:\foo or C:/foo.
    if scheme.len() <= 1 {
        return false;
    }
    let mut chars = scheme.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    first.is_ascii_alphabetic() && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
}

fn resolve_path(raw: &str) -> Result<PathBuf, ModuleError> {
    if raw.is_empty() {
        return Err(ModuleError::new("E_ARGUMENT", "FileSystem: URI must not be empty"));
    }
    if raw.contains('\0') {
        return Err(ModuleError::new("E_ARGUMENT", "FileSystem: URI must not contain NUL byte"));
    }
    let lower = raw.to_ascii_lowercase();
    if lower.starts_with("file:///") {
        let rest = &raw[8..];
        if rest.is_empty() {
            return Err(ModuleError::new("E_ARGUMENT", format!("FileSystem: invalid file URI \"{raw}\"")));
        }
        // Windows drive path (file:///C:/...) vs Unix path (file:///tmp/...)
        let bytes = rest.as_bytes();
        if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            return Ok(PathBuf::from(rest.replace('/', "\\")));
        }
        return Ok(PathBuf::from(format!("/{rest}")));
    }
    if lower.starts_with("file://") {
        let rest = &raw[7..];
        if rest.is_empty() {
            return Err(ModuleError::new("E_ARGUMENT", format!("FileSystem: invalid file URI \"{raw}\"")));
        }
        return Ok(PathBuf::from(rest));
    }
    if raw.contains("://") || has_uri_scheme(raw) {
        return Err(ModuleError::new("E_ARGUMENT", format!("FileSystem: unsupported URI scheme in \"{raw}\"")));
    }
    Ok(PathBuf::from(raw))
}

fn mime_for_ext(ext: &str) -> Option<String> {
    let m = match ext.to_ascii_lowercase().as_str() {
        "txt" => "text/plain",
        "json" => "application/json",
        "html" | "htm" => "text/html",
        "css" => "text/css",
        "js" => "application/javascript",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "mp4" => "video/mp4",
        "mp3" => "audio/mpeg",
        "zip" => "application/zip",
        _ => return None,
    };
    Some(m.to_string())
}

fn file_info(path: &Path) -> FileInfo {
    match fs::metadata(path) {
        Err(_) => FileInfo {
            exists: false,
            uri: path_to_uri(path),
            isDirectory: false,
            size: None,
            modificationTime: None,
            mimeType: None,
        },
        Ok(meta) => {
            let is_dir = meta.is_dir();
            let size = if is_dir { None } else { Some(meta.len() as i64) };
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs_f64());
            let mime = if is_dir {
                None
            } else {
                path.extension().and_then(|e| mime_for_ext(&e.to_string_lossy()))
            };
            FileInfo {
                exists: true,
                uri: path_to_uri(path),
                isDirectory: is_dir,
                size,
                modificationTime: mtime,
                mimeType: mime,
            }
        }
    }
}

const B64_TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64_encode(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64_TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(B64_TABLE[((n >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 { B64_TABLE[((n >> 6) & 0x3f) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { B64_TABLE[(n & 0x3f) as usize] as char } else { '=' });
    }
    out
}

fn base64_decode(input: &str) -> Result<Vec<u8>, &'static str> {
    let filtered: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if filtered.len() % 4 != 0 {
        return Err("invalid base64 length");
    }
    let val = |b: u8| -> Result<u32, &'static str> {
        match b {
            b'A'..=b'Z' => Ok((b - b'A') as u32),
            b'a'..=b'z' => Ok((b - b'a' + 26) as u32),
            b'0'..=b'9' => Ok((b - b'0' + 52) as u32),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err("invalid base64 character"),
        }
    };
    let mut out = Vec::with_capacity((filtered.len() / 4) * 3);
    let total_chunks = filtered.len() / 4;
    for (idx, chunk) in filtered.chunks_exact(4).enumerate() {
        let is_last = idx + 1 == total_chunks;
        if chunk[0] == b'=' || chunk[1] == b'=' {
            return Err("invalid base64 padding");
        }
        if (chunk[2] == b'=' || chunk[3] == b'=') && !is_last {
            return Err("invalid base64 padding");
        }
        if chunk[2] == b'=' && chunk[3] != b'=' {
            return Err("invalid base64 padding");
        }
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        let c = if chunk[2] == b'=' { 0 } else { val(chunk[2])? };
        let d = if chunk[3] == b'=' { 0 } else { val(chunk[3])? };
        let n = (a << 18) | (b << 12) | (c << 6) | d;
        out.push(((n >> 16) & 0xff) as u8);
        if chunk[2] != b'=' {
            out.push(((n >> 8) & 0xff) as u8);
        }
        if chunk[3] != b'=' {
            out.push((n & 0xff) as u8);
        }
    }
    Ok(out)
}

/// WinInet can report a connection that broke as the end of the body, so the length is compared.
/// A 204 and a 304 have no body by the standard, but a 304 may name the length it would have. For
/// all others both numbers count the same bytes, because this file does not turn on the decoding of WinInet.
fn is_cut_off(status: u32, content_length: Option<&str>, received: usize) -> bool {
    !matches!(status, 204 | 304) && content_length.and_then(|v| v.parse::<usize>().ok()).is_some_and(|len| received < len)
}

mod wininet {
    use bake_runtime::modules::ModuleError;
    use std::collections::HashMap;
    use std::ffi::c_void;

    const INTERNET_OPEN_TYPE_PRECONFIG: u32 = 0;
    const INTERNET_FLAG_RELOAD: u32 = 0x8000_0000;
    const HTTP_QUERY_STATUS_CODE: u32 = 19;
    const HTTP_QUERY_RAW_HEADERS_CRLF: u32 = 22;
    const HTTP_QUERY_FLAG_NUMBER: u32 = 0x2000_0000;

    #[link(name = "wininet")]
    unsafe extern "system" {
        fn InternetOpenW(
            agent: *const u16,
            access_type: u32,
            proxy: *const u16,
            proxy_bypass: *const u16,
            flags: u32,
        ) -> *mut c_void;
        fn InternetOpenUrlW(
            internet: *mut c_void,
            url: *const u16,
            headers: *const u16,
            headers_len: u32,
            flags: u32,
            context: usize,
        ) -> *mut c_void;
        fn HttpQueryInfoW(
            request: *mut c_void,
            info_level: u32,
            buffer: *mut c_void,
            buffer_len: *mut u32,
            index: *mut u32,
        ) -> i32;
        fn InternetReadFile(
            file: *mut c_void,
            buffer: *mut c_void,
            to_read: u32,
            read: *mut u32,
        ) -> i32;
        fn InternetCloseHandle(handle: *mut c_void) -> i32;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn download(
        url: &str,
        headers: &HashMap<String, String>,
    ) -> Result<(i64, HashMap<String, String>, Vec<u8>), ModuleError> {
        let agent = wide("BakeNative/1.0");
        let session = unsafe {
            InternetOpenW(agent.as_ptr(), INTERNET_OPEN_TYPE_PRECONFIG, std::ptr::null(), std::ptr::null(), 0)
        };
        if session.is_null() {
            return Err(ModuleError::new("E_FAILED", "FileSystem.downloadFile: InternetOpenW failed"));
        }
        let header_str: String = headers.iter().map(|(k, v)| format!("{k}: {v}\r\n")).collect();
        let header_w = if header_str.is_empty() { None } else { Some(wide(&header_str)) };
        let url_w = wide(url);
        let req = unsafe {
            InternetOpenUrlW(
                session,
                url_w.as_ptr(),
                header_w.as_ref().map_or(std::ptr::null(), |v| v.as_ptr()),
                header_w.as_ref().map_or(0, |v| (v.len() - 1) as u32),
                INTERNET_FLAG_RELOAD,
                0,
            )
        };
        if req.is_null() {
            unsafe { InternetCloseHandle(session) };
            return Err(ModuleError::new("E_FAILED", format!("FileSystem.downloadFile: could not open \"{url}\"")));
        }

        let mut status: u32 = 200;
        let mut status_len = std::mem::size_of::<u32>() as u32;
        let mut index = 0u32;
        unsafe {
            HttpQueryInfoW(
                req,
                HTTP_QUERY_STATUS_CODE | HTTP_QUERY_FLAG_NUMBER,
                (&mut status as *mut u32).cast(),
                &mut status_len,
                &mut index,
            );
        }

        let mut resp_headers = HashMap::new();
        let mut hlen = 0u32;
        index = 0;
        unsafe {
            HttpQueryInfoW(req, HTTP_QUERY_RAW_HEADERS_CRLF, std::ptr::null_mut(), &mut hlen, &mut index);
        }
        if hlen > 0 {
            let mut hbuf = vec![0u16; (hlen as usize).div_ceil(2) + 1];
            index = 0;
            if unsafe {
                HttpQueryInfoW(req, HTTP_QUERY_RAW_HEADERS_CRLF, hbuf.as_mut_ptr().cast(), &mut hlen, &mut index)
            } != 0
            {
                let raw = String::from_utf16_lossy(&hbuf[..(hlen as usize / 2)]);
                for line in raw.lines().skip(1) {
                    if let Some((k, v)) = line.split_once(':') {
                        resp_headers.insert(k.trim().to_string(), v.trim().to_string());
                    }
                }
            }
        }

        let mut body = Vec::new();
        let mut chunk = [0u8; 16384];
        let mut broken = loop {
            let mut read = 0u32;
            let ok = unsafe { InternetReadFile(req, chunk.as_mut_ptr().cast(), chunk.len() as u32, &mut read) };
            if ok == 0 || read == 0 {
                break ok == 0;
            }
            body.extend_from_slice(&chunk[..read as usize]);
        };

        unsafe {
            InternetCloseHandle(req);
            InternetCloseHandle(session);
        }
        let length = resp_headers.iter().find(|(k, _)| k.eq_ignore_ascii_case("content-length"));
        broken |= super::is_cut_off(status, length.map(|(_, v)| v.as_str()), body.len());
        if broken {
            return Err(ModuleError::new("E_FAILED", format!("FileSystem.downloadFile: the connection to \"{url}\" broke")));
        }
        Ok((status as i64, resp_headers, body))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn temp_fs(tag: &str) -> (PathBuf, FileSystemModule) {
        let root = std::env::temp_dir().join(format!("bakenative-fs-test-{tag}-{}", unique_stamp()));
        let folders = ["docs", "cache", "tmp"].map(|name| root.join(name));
        for folder in &folders {
            fs::create_dir_all(folder).unwrap();
        }
        let [docs, cache, tmp] = folders;
        (root, FileSystemModule::with_dirs(docs, cache, tmp))
    }

    // Red side only: main's module code has no such function, so the tests get its answer in the new form.
    fn uri_of(path: &Path) -> Result<String, ModuleError> {
        Ok(path_to_uri(path))
    }

    #[test]
    fn a_folder_of_the_app_is_made_by_the_first_call_that_names_something_in_it() {
        let root = std::env::temp_dir().join(format!("bakenative-fs-test-fresh-{}", unique_stamp()));
        let fs_mod = FileSystemModule::with_dirs(root.join("docs"), root.join("cache"), root.join("tmp"));
        let (docs, cache) = (fs_mod.document_directory(), fs_mod.cache_directory());
        assert!(!fs_mod.get_info(uri_of(&root).unwrap()).unwrap().exists);
        assert!(!fs_mod.get_info(uri_of(&root.join("other")).unwrap()).unwrap().exists);
        assert!(!root.exists(), "neither a constant nor a path outside makes a folder");

        assert!(fs_mod.read_directory(docs.clone()).unwrap().is_empty());
        assert!(!root.join("cache").exists());
        fs_mod.make_directory(format!("{cache}images"), None).unwrap();
        assert_eq!(fs_mod.read_directory(cache.clone()).unwrap(), ["images"]);

        fs::remove_dir_all(root.join("cache")).unwrap();
        assert!(fs_mod.get_info(cache.clone()).unwrap().exists, "a cleaned cache folder comes back");
        fs_mod.write_as_string(format!("{cache}a.txt"), "a".into(), None).unwrap();
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_name_with_signs_of_a_url_stays_one_file() {
        let (root, fs_mod) = temp_fs("signs");
        let folder = root.join("docs");
        let (name, written) = ("a#b%20c é 한.txt", "a%23b%2520c%20%C3%A9%20%ED%95%9C.txt");
        let uri = format!("{}{written}", fs_mod.document_directory());
        fs_mod.write_as_string(uri.clone(), "text".into(), None).unwrap();
        assert_eq!(fs::read(folder.join(name)).unwrap(), b"text");
        for given in [uri.clone(), folder.join(name).to_str().unwrap().into()] {
            assert_eq!(fs_mod.get_info(given).unwrap().uri, uri);
        }
        assert_eq!(fs_mod.read_directory(fs_mod.document_directory()).unwrap(), [name]);
        let raw = format!("{}a#b", fs_mod.document_directory());
        assert_eq!(fs_mod.delete(raw, None).unwrap_err().code, "E_ARGUMENT");
        fs::remove_dir_all(&root).unwrap();
    }

    /// Nothing is opened: only the text of the path is looked at.
    #[test]
    fn a_path_without_an_address_is_given_back_as_it_is() {
        for path in [r"\\nas\photos\a#b.png", "a.txt"] {
            assert_eq!(uri_of(Path::new(path)).unwrap(), path);
            assert_eq!(resolve_path(path).unwrap(), Path::new(path));
        }
    }

    /// Only compares paths: the folders of a real app are neither made nor read.
    #[test]
    fn an_app_gets_folders_of_its_own() {
        let own = AppDirectories::current();
        let real = FileSystemModule::default();
        assert_eq!(real.document_directory(), dir_uri(&own.documents));
        assert_eq!(real.cache_directory(), dir_uri(&own.cache));
        assert_eq!(real.temp_directory(), dir_uri(&own.temporary));
    }

    #[test]
    fn round_trips_utf8_base64_copy_move_and_delete() {
        let (root, fs_mod) = temp_fs("roundtrip");

        let file_uri = format!("{}hello.txt", fs_mod.document_directory());
        fs_mod.write_as_string(file_uri.clone(), "hello world".into(), None).unwrap();
        assert_eq!(fs_mod.read_as_string(file_uri.clone(), None).unwrap(), "hello world");

        let b64 = fs_mod
            .read_as_string(file_uri.clone(), Some(ReadOptions { encoding: Some(FileEncoding::Base64) }))
            .unwrap();
        assert_eq!(b64, "aGVsbG8gd29ybGQ=");

        let bin_uri = format!("{}bin.dat", fs_mod.document_directory());
        fs_mod
            .write_as_string(bin_uri.clone(), "aGVs\nbG8=".into(), Some(WriteOptions { encoding: Some(FileEncoding::Base64) }))
            .unwrap();
        assert_eq!(fs_mod.read_as_string(bin_uri, None).unwrap(), "hello");

        let info = fs_mod.get_info(file_uri.clone()).unwrap();
        assert!(info.exists);
        assert!(!info.isDirectory);
        assert_eq!(info.size, Some(11));
        assert_eq!(info.mimeType.as_deref(), Some("text/plain"));

        let temp_info = fs_mod.to_temp_file(file_uri.clone()).unwrap();
        assert!(temp_info.exists);
        assert_eq!(fs_mod.read_as_string(temp_info.uri, None).unwrap(), "hello world");

        let copy_uri = format!("{}copy.txt", fs_mod.cache_directory());
        fs_mod.copy(file_uri.clone(), copy_uri.clone()).unwrap();
        // Self-copy and self-move must preserve the file.
        fs_mod.copy(copy_uri.clone(), copy_uri.clone()).unwrap();
        fs_mod.r#move(copy_uri.clone(), copy_uri.clone()).unwrap();
        assert_eq!(fs_mod.read_as_string(copy_uri.clone(), None).unwrap(), "hello world");

        let moved_uri = format!("{}moved.txt", fs_mod.cache_directory());
        fs_mod.r#move(copy_uri.clone(), moved_uri.clone()).unwrap();
        assert!(!fs_mod.get_info(copy_uri).unwrap().exists);
        assert!(fs_mod.get_info(moved_uri.clone()).unwrap().exists);

        fs_mod.delete(moved_uri.clone(), None).unwrap();
        assert_eq!(fs_mod.delete(moved_uri.clone(), None).unwrap_err().code, "E_NOT_FOUND");
        assert!(fs_mod.delete(moved_uri, Some(DeleteOptions { idempotent: Some(true) })).is_ok());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn directories_and_fail_closed_error_codes() {
        let (root, fs_mod) = temp_fs("dirs");

        let nested = format!("{}a/b/c", fs_mod.document_directory());
        assert_eq!(fs_mod.make_directory(nested.clone(), None).unwrap_err().code, "E_FAILED");
        fs_mod
            .make_directory(nested.clone(), Some(MakeDirOptions { intermediates: Some(true) }))
            .unwrap();
        // Idempotent on existing directory.
        fs_mod.make_directory(nested.clone(), None).unwrap();

        let file_in_dir = format!("{nested}/z.txt");
        let file_a = format!("{nested}/a.txt");
        fs_mod.write_as_string(file_in_dir.clone(), "z".into(), None).unwrap();
        fs_mod.write_as_string(file_a, "a".into(), None).unwrap();
        assert_eq!(fs_mod.read_directory(nested.clone()).unwrap(), vec!["a.txt", "z.txt"]);

        // Non-directory passed to readDirectory -> E_ARGUMENT.
        assert_eq!(fs_mod.read_directory(file_in_dir.clone()).unwrap_err().code, "E_ARGUMENT");
        // Missing dir passed to readDirectory -> E_NOT_FOUND.
        assert_eq!(fs_mod.read_directory(format!("{}missing", fs_mod.document_directory())).unwrap_err().code, "E_NOT_FOUND");
        // Directory passed to toTempFile -> E_ARGUMENT.
        assert_eq!(fs_mod.to_temp_file(nested.clone()).unwrap_err().code, "E_ARGUMENT");
        // makeDirectory on existing file -> E_FAILED.
        assert_eq!(fs_mod.make_directory(file_in_dir, None).unwrap_err().code, "E_FAILED");
        // Copy / move directory into itself -> E_ARGUMENT.
        let dir_a = format!("{}a", fs_mod.document_directory());
        assert_eq!(fs_mod.copy(dir_a.clone(), format!("{dir_a}/sub")).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(fs_mod.r#move(dir_a.clone(), format!("{dir_a}/sub")).unwrap_err().code, "E_ARGUMENT");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_invalid_uris_base64_and_download_urls() {
        let (root, fs_mod) = temp_fs("validation");

        for bad_uri in ["", "file://", "file:///", "file:///r/a", "file://nas/a", "ftp://example.com/a", "data:text/plain,hi", "bad\0path"] {
            assert_eq!(fs_mod.get_info(bad_uri.into()).unwrap_err().code, "E_ARGUMENT", "{bad_uri:?}");
        }

        let target = format!("{}bad.bin", fs_mod.document_directory());
        for bad_b64 in ["not-b64!", "abc", "=AAA", "AA=A", "AA==AAAA", "===="] {
            let err = fs_mod
                .write_as_string(
                    target.clone(),
                    bad_b64.into(),
                    Some(WriteOptions { encoding: Some(FileEncoding::Base64) }),
                )
                .unwrap_err();
            assert_eq!(err.code, "E_ARGUMENT", "{bad_b64:?}");
        }

        for bad_url in ["", "ftp://example.com/x", "file:///tmp/a", "http://", "https://", "http://bad host/a"] {
            let err = fs_mod.download_file(bad_url.into(), target.clone(), None).unwrap_err();
            assert_eq!(err.code, "E_ARGUMENT", "{bad_url:?}");
        }

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn spec_invocation_exposes_constants_and_checks_arguments() {
        let (root, fs_mod) = temp_fs("spec");
        let m = file_system_module(fs_mod);
        let docs = m.invoke("documentDirectory", &[]).unwrap();
        let docs_str = docs.as_str().unwrap();
        assert!(docs_str.ends_with('/'));
        assert!(m.invoke("cacheDirectory", &[]).unwrap().as_str().unwrap().ends_with('/'));
        assert!(m.invoke("tempDirectory", &[]).unwrap().as_str().unwrap().ends_with('/'));

        let file_uri = format!("{docs_str}spec.txt");
        m.invoke_async("writeAsString", &[serde_json::json!(file_uri), serde_json::json!("ok")]).unwrap();
        assert_eq!(
            m.invoke_async("readAsString", &[serde_json::json!(file_uri)]).unwrap(),
            serde_json::json!("ok")
        );
        assert_eq!(m.invoke_async("readAsString", &[serde_json::json!(123)]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(
            m.invoke_async(
                "writeAsString",
                &[serde_json::json!(file_uri), serde_json::json!("x"), serde_json::json!({ "encoding": "hex" })],
            )
            .unwrap_err()
            .code,
            "E_ARGUMENT"
        );

        let _ = fs::remove_dir_all(&root);
    }

    /// A folder of its own in the documents, and its URI with a slash at the end.
    fn docs(fs_mod: &FileSystemModule) -> (PathBuf, String) {
        (fs_mod.documents.clone(), fs_mod.document_directory())
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<_> =
            fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        names
    }

    #[test]
    fn a_download_that_breaks_leaves_the_old_file() {
        use std::io::{Read, Write};
        let (root, fs_mod) = temp_fs("broken-download");
        let (dir, uri) = docs(&fs_mod);
        let dest = format!("{uri}dl.txt");
        fs_mod.write_as_string(dest.clone(), "old".into(), None).unwrap();
        // Promises 100 bytes, sends 5 and hangs up.
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/a.txt", server.local_addr().unwrap());
        std::thread::spawn(move || {
            for client in server.incoming() {
                let mut client = client.unwrap();
                let _ = client.read(&mut [0; 4096]);
                let _ = client.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\nhello");
            }
        });
        assert_eq!(fs_mod.download_file(url, dest.clone(), None).unwrap_err().code, "E_FAILED");
        assert_eq!(fs_mod.read_as_string(dest, None).unwrap(), "old");
        assert_eq!(names(&dir), ["dl.txt"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn a_copy_or_move_that_fails_leaves_what_was_there() {
        use std::os::windows::fs::OpenOptionsExt;
        let (root, fs_mod) = temp_fs("failed-copy");
        let (dir, uri) = docs(&fs_mod);
        let (from, to) = (format!("{uri}from.txt"), format!("{uri}to.txt"));
        fs_mod.write_as_string(from.clone(), "new".into(), None).unwrap();
        fs_mod.write_as_string(to.clone(), "old".into(), None).unwrap();
        // Nobody else may read or move the source.
        let held = fs::OpenOptions::new().read(true).share_mode(0).open(dir.join("from.txt")).unwrap();
        assert_eq!(fs_mod.copy(from.clone(), to.clone()).unwrap_err().code, "E_FAILED");
        assert_eq!(fs_mod.read_as_string(to.clone(), None).unwrap(), "old");
        assert_eq!(fs_mod.r#move(from, to.clone()).unwrap_err().code, "E_FAILED");
        assert_eq!(fs_mod.read_as_string(to, None).unwrap(), "old");
        assert_eq!(names(&dir), ["from.txt", "to.txt"]);
        drop(held);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_reader_sees_only_whole_files_while_others_replace_them() {
        let (root, fs_mod) = temp_fs("shared");
        let (dir, uri) = docs(&fs_mod);
        let (fs_mod, uri) = (&fs_mod, uri.as_str());
        let dest = format!("{uri}shared.txt");
        let (a, b, c) = ("a".repeat(200_000), "b".repeat(300_000), "c".repeat(100_000));
        fs_mod.write_as_string(dest.clone(), a.clone(), None).unwrap();
        fs_mod.write_as_string(format!("{uri}b.txt"), b.clone(), None).unwrap();
        std::thread::scope(|scope| {
            let writers = [
                scope.spawn(|| (0..60).for_each(|_| fs_mod.write_as_string(dest.clone(), a.clone(), None).unwrap())),
                scope.spawn(|| (0..60).for_each(|_| fs_mod.copy(format!("{uri}b.txt"), dest.clone()).unwrap())),
                scope.spawn(|| {
                    for i in 0..60 {
                        let own = format!("{uri}c{i}.txt");
                        fs_mod.write_as_string(own.clone(), c.clone(), None).unwrap();
                        fs_mod.r#move(own, dest.clone()).unwrap();
                    }
                }),
            ];
            let mut partial = 0;
            while writers.iter().any(|w| !w.is_finished()) {
                let text = fs_mod.read_as_string(dest.clone(), None).unwrap_or_default();
                partial += u32::from(![&a, &b, &c].contains(&&text));
            }
            assert_eq!(partial, 0, "reads that found no whole file");
        });
        assert_eq!(names(&dir), ["b.txt", "shared.txt"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_wrong_place_is_asked_again_and_never_used() {
        use std::os::windows::fs::OpenOptionsExt;
        let (root, fs_mod) = temp_fs("replaced");
        let (dir, uri) = docs(&fs_mod);
        fs_mod.write_as_string(format!("{uri}a.txt"), "a".into(), None).unwrap();
        // What Windows answers for a file that was replaced while it was open.
        let wrong = PathBuf::from(r"\\?\C:\$Extend\$Deleted\0021000000401E7A5E21AF7B");
        let file = dir.join("a.txt");
        let mut asked = 0;
        let place = first_real_place(|| {
            asked += 1;
            Ok(if asked < 3 { wrong.clone() } else { file.clone() })
        });
        assert_eq!((place.unwrap(), asked), (file.clone(), 3));
        // Not for ever, and never the wrong place.
        assert_eq!(first_real_place(|| Ok(wrong.clone())).unwrap_err().kind(), io::ErrorKind::NotFound);
        // A file that another program keeps for itself is there.
        let held = fs::OpenOptions::new().read(true).share_mode(0).open(&file).unwrap();
        assert_eq!(real_place(&file).unwrap(), fs::canonicalize(&dir).unwrap().join("a.txt"));
        drop(held);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn writers_of_one_file_do_not_disturb_each_other() {
        let (root, fs_mod) = temp_fs("writers");
        let (dir, uri) = docs(&fs_mod);
        let (fs_mod, dest) = (&fs_mod, format!("{uri}shared.txt"));
        fs_mod.write_as_string(format!("{uri}b.txt"), "b".repeat(300_000), None).unwrap();
        std::thread::scope(|scope| {
            scope.spawn(|| (0..60).for_each(|_| fs_mod.write_as_string(dest.clone(), "a".repeat(200_000), None).unwrap()));
            scope.spawn(|| (0..60).for_each(|_| fs_mod.copy(format!("{uri}b.txt"), dest.clone()).unwrap()));
            scope.spawn(|| {
                for i in 0..60 {
                    let own = format!("{uri}c{i}.txt");
                    fs_mod.write_as_string(own.clone(), "c".repeat(100_000), None).unwrap();
                    fs_mod.r#move(own, dest.clone()).unwrap();
                }
            });
        });
        assert_eq!(names(&dir), ["b.txt", "shared.txt"]);
        let _ = fs::remove_dir_all(&root);
    }

    /// As a program that lets nobody replace what it has open.
    fn hold(path: &Path) -> io::Result<fs::File> {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_SHARE_READ: u32 = 1;
        const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000; // for folders
        let mut options = fs::OpenOptions::new();
        options.read(true).share_mode(FILE_SHARE_READ).custom_flags(FILE_FLAG_BACKUP_SEMANTICS).open(path)
    }

    #[test]
    fn a_write_waits_for_a_program_that_has_the_file_open() {
        let (root, fs_mod) = temp_fs("held");
        let (dir, uri) = docs(&fs_mod);
        let to = format!("{uri}to.txt");
        fs_mod.write_as_string(to.clone(), "old".into(), None).unwrap();
        let held = hold(&dir.join("to.txt")).unwrap();
        std::thread::scope(|scope| {
            let write = scope.spawn(|| fs_mod.write_as_string(to.clone(), "new".into(), None));
            while names(&dir).len() == 1 && !write.is_finished() {
                std::thread::yield_now();
            }
            std::thread::sleep(Duration::from_millis(50));
            drop(held);
            write.join().unwrap().unwrap();
        });
        assert_eq!(fs_mod.read_as_string(to, None).unwrap(), "new");
        assert_eq!(names(&dir), ["to.txt"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_write_that_can_never_replace_the_file_fails_in_the_end() {
        let (root, fs_mod) = temp_fs("held-for-ever");
        let (dir, uri) = docs(&fs_mod);
        let (to, file) = (format!("{uri}to.txt"), dir.join("to.txt"));
        fs_mod.write_as_string(to.clone(), "old".into(), None).unwrap();
        let fails = |why: &str| {
            let since = Instant::now();
            assert_eq!(fs_mod.write_as_string(to.clone(), "new".into(), None).unwrap_err().code, "E_FAILED", "{why}");
            assert!(since.elapsed() < Duration::from_secs(5), "{why}: {:?}", since.elapsed());
            assert_eq!(fs_mod.read_as_string(to.clone(), None).unwrap(), "old", "{why}");
            assert_eq!(names(&dir), ["to.txt"], "{why}");
        };
        let held = hold(&file).unwrap();
        fails("open in another program");
        drop(held);
        let writable = fs::metadata(&file).unwrap().permissions();
        let mut protected = writable.clone();
        protected.set_readonly(true);
        fs::set_permissions(&file, protected).unwrap();
        fails("write-protected");
        fs::set_permissions(&file, writable).unwrap();
        let _ = fs::remove_dir_all(&root);
    }

    /// The new file can never go to its place, and the old folder cannot come back at once.
    #[test]
    fn a_folder_comes_back_when_nothing_can_take_its_place() {
        let (root, fs_mod) = temp_fs("way-back");
        let (dir, uri) = docs(&fs_mod);
        fs_mod.write_as_string(format!("{uri}folder/inner"), "old".into(), None).unwrap();
        fs_mod.write_as_string(format!("{uri}new"), "new".into(), None).unwrap();
        let (src, place) = (dir.join("new"), dir.join("folder"));
        let (aside, held) = (beside(&place, "-old"), hold(&src).unwrap());
        std::thread::scope(|scope| {
            let done = scope.spawn(|| put(&src, &place));
            let mut folder = hold(&aside);
            while folder.is_err() && !done.is_finished() {
                folder = hold(&aside);
            }
            // `put` gives the new file up after half a second and needs the folder then.
            std::thread::sleep(Duration::from_millis(750));
            drop(folder);
            done.join().unwrap().unwrap_err();
        });
        assert_eq!(names(&dir), ["folder", "new"]);
        assert_eq!(fs_mod.read_as_string(format!("{uri}folder/inner"), None).unwrap(), "old");
        drop(held);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn read_directory_leaves_out_a_half_written_file() {
        let (root, fs_mod) = temp_fs("half-written");
        let (dir, uri) = docs(&fs_mod);
        fs_mod.write_as_string(format!("{uri}a.txt"), "a".into(), None).unwrap();
        fs::write(dir.join(".bake-part-1"), "left by an app that was killed").unwrap();
        assert_eq!(fs_mod.read_directory(uri).unwrap(), ["a.txt"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn copy_and_move_replace_a_folder_by_a_file_and_the_other_way_round() {
        let (root, fs_mod) = temp_fs("swap");
        let (dir, uri) = docs(&fs_mod);
        for call in ["copy", "move"] {
            let at = |name: &str| format!("{uri}{call}/{name}");
            let run = |from: &str, to: &str| {
                let done = if call == "copy" { fs_mod.copy(at(from), at(to)) } else { fs_mod.r#move(at(from), at(to)) };
                done.unwrap();
            };
            for (name, text) in
                [("file", "file"), ("dir/inner", "inner"), ("oldDir/old", "old"), ("oldFile", "old"), ("oldDir2/old", "old")]
            {
                fs_mod.write_as_string(at(name), text.into(), None).unwrap();
            }
            run("file", "oldDir");
            run("dir", "oldFile");
            assert_eq!(fs_mod.read_as_string(at("oldDir"), None).unwrap(), "file");
            assert_eq!(fs_mod.read_as_string(at("oldFile/inner"), None).unwrap(), "inner");
            run("oldFile", "oldDir2");
            assert_eq!(fs_mod.read_directory(at("oldDir2")).unwrap(), ["inner"]);
        }
        assert_eq!(names(&dir.join("move")), ["oldDir", "oldDir2"]);
        let _ = fs::remove_dir_all(&root);
    }

    /// Both names have the same short hash, so their temporary files have the same name.
    #[test]
    fn two_files_that_share_a_temporary_name_keep_their_own_text() {
        let (root, fs_mod) = temp_fs("same-hash");
        let (_, uri) = docs(&fs_mod);
        let faults = Mutex::new(BTreeSet::new());
        std::thread::scope(|scope| {
            for (name, letter) in [("idEz.txt", "a"), ("idFY.txt", "b")] {
                let (fs_mod, faults, file) = (&fs_mod, &faults, format!("{uri}{name}"));
                scope.spawn(move || {
                    let text = letter.repeat(300_000);
                    for _ in 0..200 {
                        let written = fs_mod.write_as_string(file.clone(), text.clone(), None);
                        let fault = match written.and_then(|()| fs_mod.read_as_string(file.clone(), None)) {
                            Ok(back) if back == text => continue,
                            Ok(_) => format!("{name} has another text"),
                            Err(e) => format!("{name}: {}", e.code),
                        };
                        faults.lock().unwrap().insert(fault);
                    }
                });
            }
        });
        assert_eq!(faults.into_inner().unwrap(), BTreeSet::new());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_folder_is_not_replaced_by_what_is_in_it() {
        let (root, fs_mod) = temp_fs("own-parent");
        let (_, uri) = docs(&fs_mod);
        let deep = format!("{uri}a/b/b/deep.txt");
        fs_mod.write_as_string(deep.clone(), "deep".into(), None).unwrap();
        for source in [format!("{uri}a/b"), deep.clone()] {
            assert_eq!(fs_mod.copy(source.clone(), format!("{uri}a")).unwrap_err().code, "E_ARGUMENT");
            assert_eq!(fs_mod.r#move(source, format!("{uri}a")).unwrap_err().code, "E_ARGUMENT");
        }
        for (from, to) in [("a/b", "%61/"), ("a", "%61/b/c"), ("missing", "a?b")] {
            let [from, to] = [from, to].map(|name| format!("{uri}{name}"));
            assert_eq!(fs_mod.copy(from.clone(), to.clone()).unwrap_err().code, "E_ARGUMENT", "{from}");
            assert_eq!(fs_mod.r#move(from.clone(), to).unwrap_err().code, "E_ARGUMENT", "{from}");
        }
        fs_mod.copy(format!("{uri}a"), format!("{uri}%61/")).unwrap();
        fs_mod.r#move(format!("{uri}a"), format!("{uri}%61/")).unwrap();
        assert_eq!(fs_mod.read_as_string(deep, None).unwrap(), "deep");
        let _ = fs::remove_dir_all(&root);
    }

    /// The folders an app starts with stay, and so does what is in them. `root` has all three.
    /// Every call here gets a path inside `root`: a call that is not refused deletes what it is given.
    #[test]
    fn no_call_takes_away_a_folder_of_the_app() {
        let (root, fs_mod) = temp_fs("own-folders");
        let start = [fs_mod.document_directory(), fs_mod.cache_directory(), fs_mod.temp_directory()];
        let file = format!("{}file.txt", start[0]);
        fs_mod.write_as_string(file.clone(), "file".into(), None).unwrap();
        for folder in &start {
            fs_mod.write_as_string(format!("{folder}kept.txt"), "kept".into(), None).unwrap();
        }
        let others = [dir_uri(&root), format!("{}../docs", start[0])];
        for taken in start.iter().chain(&others) {
            let moved = format!("{}moved", start[0]);
            let calls = [
                fs_mod.delete(taken.clone(), None),
                fs_mod.r#move(taken.clone(), moved),
                fs_mod.r#move(file.clone(), taken.clone()),
                fs_mod.copy(file.clone(), taken.clone()),
                fs_mod.write_as_string(taken.clone(), "x".into(), None),
                // Refused before anything is asked: nothing listens there.
                fs_mod.download_file("http://127.0.0.1:9/x".into(), taken.clone(), None).map(|_| ()),
            ];
            for (i, call) in calls.into_iter().enumerate() {
                assert_eq!(call.unwrap_err().code, "E_ARGUMENT", "call {i} of {taken}");
            }
        }
        for folder in &start {
            assert_eq!(fs_mod.read_as_string(format!("{folder}kept.txt"), None).unwrap(), "kept");
            fs_mod.delete(format!("{folder}kept.txt"), None).unwrap();
        }
        fs_mod.copy(start[1].clone(), format!("{}copy", start[0])).unwrap();
        fs_mod.delete(format!("{}copy", start[0]), None).unwrap();
        // The root of the disk is asked about and never given to a call.
        assert!(fs_mod.has_app_folder(root.ancestors().last().unwrap()));
        assert!(!fs_mod.has_app_folder(&root.join("doc")));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn an_answer_without_a_body_is_whole() {
        assert!(is_cut_off(200, Some("100"), 5));
        assert!(!is_cut_off(200, Some("5"), 5));
        assert!(!is_cut_off(200, None, 5));
        assert!(!is_cut_off(204, Some("100"), 0));
        assert!(!is_cut_off(304, Some("100"), 0));
    }
}
