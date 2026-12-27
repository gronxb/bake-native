//! What a `file:` address means, and the address of a path: WHATWG URL, but an address that could reach another file
//! than the one it was made for is refused. `tests/conformance/file-address/cases.json` has the cases of every host.

use std::borrow::Cow;
use std::path::Path;

const HASH: &str = "write # as %23, ? as %3F";
const BACKSLASH: &str = "write \\ as %5C";

/// The URL parser drops spaces and control characters before an address. No other file can be meant by them.
fn trimmed(address: &str) -> &str {
    address.trim_start_matches(|first: char| first <= ' ')
}

/// Whether `address` starts with the scheme `file:`. [`file_path`] says whether it is a good address.
pub fn is_file_address(address: &str) -> bool {
    trimmed(address).get(..5).is_some_and(|scheme| scheme.eq_ignore_ascii_case("file:"))
}

/// The path that a `file:` address names on this system, or why it is refused.
pub fn file_path(address: &str) -> Result<Cow<'_, str>, &'static str> {
    path_on(address, cfg!(windows))
}

/// As [`file_path`], with the system named. An address without `%`, `\` and dot segments is not copied, except on
/// Windows, where the separator changes.
pub fn path_on(address: &str, windows: bool) -> Result<Cow<'_, str>, &'static str> {
    let rest = trimmed(address).get(5..).filter(|_| is_file_address(address)).ok_or("not a file: address")?;
    let mut encoded = false; // or a `C|` that has to become `C:`
    for byte in rest.bytes() {
        match byte {
            b'#' | b'?' => return Err(HASH),
            // The URL parser drops these without a word.
            b'\t' => return Err("write a tab as %09"),
            b'\n' => return Err("write a line break as %0A"),
            b'\r' => return Err("write a line break as %0D"),
            0 => return Err("a name cannot have a NUL (%00)"),
            b'\\' if !windows => return Err(BACKSLASH),
            b'%' | b'\\' | b'|' => encoded = true,
            _ => {}
        }
    }
    if rest.ends_with(|last: char| last <= ' ') {
        return Err("write a space at the end as %20");
    }
    let slashes = if rest.contains('\\') { Cow::Owned(rest.replace('\\', "/")) } else { Cow::Borrowed(rest) };
    let at = path_start(&slashes)?;
    if !windows && !encoded && !has_dot_segment(&slashes[at..]) {
        return Ok(Cow::Borrowed(&rest[at..]));
    }
    resolve(&slashes[at..], windows).map(Cow::Owned)
}

/// Where the path starts: behind the host, which can only be this computer.
fn path_start(rest: &str) -> Result<usize, &'static str> {
    const FORM: &str = "write file:/// and an absolute path";
    let Some(behind) = rest.strip_prefix("//") else {
        return if rest.starts_with('/') { Ok(0) } else { Err(FORM) };
    };
    let host = behind.split('/').next().unwrap_or_default();
    // The URL standard takes a drive there as the first name of the path.
    if is_drive(host) {
        return Ok(1);
    }
    if !host.is_empty() && !host.eq_ignore_ascii_case("localhost") {
        return Err("a file: address cannot name another host");
    }
    if host.len() == behind.len() { Err(FORM) } else { Ok(2 + host.len()) }
}

fn has_dot_segment(path: &str) -> bool {
    path.split('/').any(|segment| matches!(segment, "." | ".."))
}

fn resolve(path: &str, windows: bool) -> Result<String, &'static str> {
    let mut names: Vec<Cow<'_, str>> = Vec::new();
    // The URL standard keeps a first name like `C:` on every system, but not one with a `%` code, like `C%3A`.
    let mut drive = false;
    let mut segments = path[1..].split('/').peekable();
    while let Some(segment) = segments.next() {
        // The URL standard finds the dots before it decodes a name.
        let dots = if segment.contains('%') { Cow::Owned(segment.replace("%2E", ".").replace("%2e", ".")) } else { Cow::Borrowed(segment) };
        match &*dots {
            "." | ".." => {
                if dots.len() == 2 && names.len() > usize::from(drive) {
                    names.pop();
                }
                if segments.peek().is_none() {
                    names.push(Cow::Borrowed(""));
                }
            }
            _ if names.is_empty() && is_drive(segment) => {
                names.push(Cow::Owned(format!("{}:", &segment[..1])));
                drive = true;
            }
            _ => names.push(decode(segment, windows)?),
        }
    }
    if !windows {
        return Ok(format!("/{}", names.join("/")));
    }
    // `C%3A` names the drive for Windows itself, `C%7C` is no name there.
    if names.len() < 2 || !is_drive(&names[0]) || names[0].ends_with('|') {
        return Err("write the drive, as in file:///C:/");
    }
    names[1..].iter().try_for_each(|name| windows_name(name))?;
    Ok(names.join("\\"))
}

/// Refuses a name that Windows reads as another one: `a ` and `a.` are the file `a`, `a:b` is a stream of `a`, and `NUL`
/// or `NUL.txt` is a device in every folder.
fn windows_name(name: &str) -> Result<(), &'static str> {
    const DEVICES: [&str; 6] = ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"];
    if name.ends_with([' ', '.']) {
        return Err("Windows drops a space or a . at the end of a name");
    }
    if name.contains(':') {
        return Err("a : in a name means a stream of a file on Windows");
    }
    let stem = name.split('.').next().unwrap_or_default().trim_end_matches(' ');
    let port = stem.get(..3).is_some_and(|start| start.eq_ignore_ascii_case("COM") || start.eq_ignore_ascii_case("LPT"))
        && matches!(&stem[3..], "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³");
    if port || DEVICES.iter().any(|device| stem.eq_ignore_ascii_case(device)) {
        return Err("the name is one of a Windows device");
    }
    Ok(())
}

fn is_drive(name: &str) -> bool {
    matches!(name.as_bytes(), [letter, b':' | b'|'] if letter.is_ascii_alphabetic())
}

fn decode(name: &str, windows: bool) -> Result<Cow<'_, str>, &'static str> {
    if !name.contains('%') {
        return Ok(Cow::Borrowed(name));
    }
    let hex = |byte: Option<&u8>| byte.and_then(|b| char::from(*b).to_digit(16));
    let bytes = name.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let pair = (bytes[i] == b'%').then(|| hex(bytes.get(i + 1)).zip(hex(bytes.get(i + 2)))).flatten();
        let Some((high, low)) = pair else {
            out.push(bytes[i]);
            i += 1;
            continue;
        };
        match (high * 16 + low) as u8 {
            0 => return Err("a name cannot have a NUL (%00)"),
            b'/' => return Err("a name cannot have a / (%2F)"),
            b'\\' if windows => return Err("a name cannot have a \\ (%5C) on Windows"),
            byte => out.push(byte),
        }
        i += 3;
    }
    String::from_utf8(out).map(Cow::Owned).map_err(|_| "the % signs are not UTF-8 text")
}

/// The `file:` address of `path`, or why there is none.
pub fn file_address(path: &Path) -> Result<String, &'static str> {
    address_on(path.to_str().ok_or("the path is not UTF-8 text")?, cfg!(windows))
}

/// As [`file_address`], with the system named. Every host writes the same address: it encodes what the URL standard
/// encodes in a path, and five signs that it leaves: `%` starts a code, `\` is a `/` there, it reads a first name `C|`
/// as the drive `C:`, and a `[` or `]` is not valid.
pub fn address_on(path: &str, windows: bool) -> Result<String, &'static str> {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let path = if windows { Cow::Owned(path.replace('\\', "/")) } else { Cow::Borrowed(path) };
    if windows && path.starts_with("//") {
        return Err("a network path has no file: address here");
    }
    let absolute = match path.as_bytes() {
        [letter, b':', b'/', ..] if windows => letter.is_ascii_alphabetic(),
        bytes => !windows && bytes.first() == Some(&b'/'),
    };
    if !absolute {
        return Err("write an absolute path");
    }
    if path.contains('\0') {
        return Err("a name cannot have a NUL");
    }
    if has_dot_segment(&path) {
        return Err("write the path without . or .. in it");
    }
    if windows {
        path.split('/').skip(1).try_for_each(windows_name)?;
    }
    let mut address = String::with_capacity(path.len() + 16);
    address.push_str(if windows { "file:///" } else { "file://" });
    for byte in path.bytes() {
        if byte.is_ascii_graphic() && !b"\"#%<>?[\\]^`{|}".contains(&byte) {
            address.push(char::from(byte));
        } else {
            let digits = [b'%', HEX[usize::from(byte >> 4)], HEX[usize::from(byte & 15)]];
            address.extend(digits.map(char::from));
        }
    }
    Ok(address)
}

/// What a native module gives to an app for `path`: its address, or the path itself when it has none, as a file on a
/// network drive of Windows (`\\server\share`). Every reader here takes both. A name that is no text has neither, and
/// the error says which file it was.
pub fn address_or_path(path: &Path) -> Result<String, String> {
    file_address(path).or_else(|why| path.to_str().map(String::from).ok_or_else(|| format!("{why}: {}", path.display())))
}
