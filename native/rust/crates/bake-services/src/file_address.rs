//! What a `file:` address means: WHATWG URL, but an address that could reach another file than the one it was
//! made for is refused. `tests/conformance/file-address/cases.json` has the cases of every host.

use std::borrow::Cow;

const HASH: &str = "write # as %23, ? as %3F";
const BACKSLASH: &str = "write \\ as %5C";

/// The URL parser drops spaces and control characters before an address. No other file can be meant by them.
fn trimmed(address: &str) -> &str {
    address.trim_start_matches(|first: char| first <= ' ')
}

/// Whether `address` is for [`file_path`]. Everything else is a plain path or has another scheme.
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
    let mut segments = path[1..].split('/').peekable();
    while let Some(segment) = segments.next() {
        // The URL standard finds the dots before it decodes a name.
        let dots = if segment.contains('%') { Cow::Owned(segment.replace("%2E", ".").replace("%2e", ".")) } else { Cow::Borrowed(segment) };
        match &*dots {
            "." | ".." => {
                let keeps_drive = names.len() == 1 && is_drive(&names[0]);
                if dots.len() == 2 && !keeps_drive {
                    names.pop();
                }
                if segments.peek().is_none() {
                    names.push(Cow::Borrowed(""));
                }
            }
            _ if names.is_empty() && is_drive(segment) => names.push(Cow::Owned(format!("{}:", &segment[..1]))),
            _ => names.push(decode(segment, windows)?),
        }
    }
    if !windows {
        return Ok(format!("/{}", names.join("/")));
    }
    if names.len() < 2 || !is_drive(&names[0]) {
        return Err("write the drive, as in file:///C:/");
    }
    Ok(names.join("\\"))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_case_of_every_system() {
        let text = include_str!("../../../../../tests/conformance/file-address/cases.json");
        let cases: serde_json::Value = serde_json::from_str(text).unwrap();
        let mut wrong = Vec::new();
        for case in cases["read"].as_array().unwrap() {
            let address = case["address"].as_str().unwrap();
            let got = path_on(address, case["os"] == "windows");
            let right = match (&got, case["path"].as_str(), case["error"].as_str()) {
                (Ok(path), Some(want), None) => path == want,
                (Err(message), None, Some(part)) => message.contains(part),
                _ => false,
            };
            if !right {
                wrong.push(format!("{case} gave {got:?}"));
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[test]
    fn a_simple_address_is_not_copied() {
        for address in ["file:///r/a.png", "file:///r/é 한.png"] {
            assert!(matches!(path_on(address, false), Ok(Cow::Borrowed(_))), "{address}");
        }
    }

    #[test]
    fn other_sources_are_no_file_addresses() {
        for source in ["", "file", "/r/a#b", "asset://a.png", "é한:a", "files:/a"] {
            assert!(!is_file_address(source), "{source}");
        }
        assert!(is_file_address("FILE:/r/a"));
    }
}
