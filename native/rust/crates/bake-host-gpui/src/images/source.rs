//! Image/media source resolution (`data:`, `file://`, `asset://`, local paths, `http://`,
//! `https://`), base64/percent decoding, and bundle image manifest size lookup.

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use bake_services::file_address::{file_path, is_file_address};

pub fn decode_base64_str(input: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for &b in input.as_bytes() {
        let val = match b {
            b'A'..=b'Z' => (b - b'A') as u32,
            b'a'..=b'z' => (b - b'a' + 26) as u32,
            b'0'..=b'9' => (b - b'0' + 52) as u32,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' | b'\n' | b'\r' | b' ' | b'\t' => continue,
            _ => return None,
        };
        buf = (buf << 6) | val;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Some(out)
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

pub fn decode_percent(input: &str) -> Vec<u8> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

pub fn is_remote_url(src: &str) -> bool {
    let t = src.trim();
    t.starts_with("http://") || t.starts_with("https://")
}

pub(crate) fn bundle_image_sizes(dir: &Path) -> HashMap<String, (f32, f32)> {
    let manifest = std::fs::read(dir.join("manifest.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
    let Some(assets) = manifest.as_ref().and_then(|m| m["assets"].as_object()) else {
        return HashMap::new();
    };
    assets
        .iter()
        .filter_map(|(file, asset)| {
            let w = asset["width"].as_f64()? as f32;
            let h = asset["height"].as_f64()? as f32;
            (w > 0.0 && h > 0.0).then(|| (file.clone(), (w, h)))
        })
        .collect()
}

pub fn load_source_bytes(src: &str, base_dir: Option<&Path>) -> Option<Vec<u8>> {
    load_source_bytes_ex(src, base_dir, true).ok()
}

pub fn load_source_bytes_ex(
    src: &str,
    base_dir: Option<&Path>,
    allow_http: bool,
) -> Result<Vec<u8>, String> {
    let trimmed = src.trim();
    if trimmed.is_empty() {
        return Err("empty image src".to_owned());
    }
    if is_remote_url(trimmed) {
        if !allow_http {
            return Err("remote image fetch disabled on synchronous path".to_owned());
        }
        let cancel = AtomicBool::new(false);
        let resp = crate::net::fetch_request(
            trimmed,
            "GET",
            &[],
            &[],
            &cancel,
            Duration::from_secs(15),
        )?;
        if !(200..=299).contains(&resp.status) {
            return Err(format!("HTTP {} loading image {}", resp.status, trimmed));
        }
        return Ok(resp.body);
    }
    if let Some(rest) = trimmed.strip_prefix("data:") {
        let (meta, body) = rest
            .split_once(',')
            .ok_or_else(|| "malformed data: URI".to_owned())?;
        let meta_lower = meta.to_ascii_lowercase();
        if meta_lower.contains(";base64") {
            return decode_base64_str(body).ok_or_else(|| "invalid base64 data: URI".to_owned());
        }
        return Ok(decode_percent(body));
    }
    // Before the trim: the reader refuses a space at the end instead of reading another file.
    if is_file_address(src) {
        let path = file_path(src).map_err(|why| format!("{why}: {src}"))?;
        return std::fs::read(&*path).map_err(|e| format!("read {path}: {e}"));
    }
    if let Some(asset_name) = trimmed.strip_prefix("asset://") {
        let clean = asset_name.trim_start_matches('/');
        return base_dir
            .and_then(|dir| {
                std::fs::read(dir.join("assets").join(clean))
                    .ok()
                    .or_else(|| std::fs::read(dir.join(clean)).ok())
            })
            .or_else(|| std::fs::read(Path::new("assets").join(clean)).ok())
            .or_else(|| std::fs::read(clean).ok())
            .ok_or_else(|| format!("missing asset: {trimmed}"));
    }
    let p = plain_path(src);
    if !p.is_absolute() {
        let normalized = trimmed.trim_start_matches('/');
        return base_dir
            .and_then(|dir| {
                std::fs::read(dir.join(p))
                    .ok()
                    .or_else(|| std::fs::read(dir.join("assets").join(p)).ok())
                    .or_else(|| std::fs::read(dir.join(normalized)).ok())
                    .or_else(|| std::fs::read(dir.join("assets").join(normalized)).ok())
            })
            .or_else(|| std::fs::read(p).ok())
            .or_else(|| std::fs::read(Path::new("assets").join(p)).ok())
            .ok_or_else(|| format!("missing image: {trimmed}"));
    }
    std::fs::read(p).map_err(|e| format!("read {}: {e}", p.display()))
}

fn plain_path(src: &str) -> &Path {
    Path::new(src.trim().trim_start_matches("./"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As text only: asking for the file would ask the network.
    #[test]
    fn a_file_on_a_network_drive_is_read_by_the_path_that_a_picker_gives() {
        let picked = Path::new(r"\\nas\photos\a#b.png");
        let uri = bake_services::file_address::address_or_path(picked).unwrap();
        assert!(!is_file_address(&uri));
        assert_eq!(plain_path(&uri), picked);
    }

    #[test]
    fn decode_base64_handles_standard_urlsafe_whitespace_and_invalid() {
        assert_eq!(decode_base64_str("SGVsbG8=").as_deref(), Some(b"Hello".as_slice()));
        assert_eq!(decode_base64_str("SGVs\nbG8gV29ybGQ=").as_deref(), Some(b"Hello World".as_slice()));
        assert_eq!(decode_base64_str("-_8=").as_deref(), Some(&[0xFB, 0xFF][..]));
        assert!(decode_base64_str("!!!").is_none());
    }

    #[test]
    fn decode_percent_decodes_hex_and_preserves_invalid_escapes() {
        assert_eq!(decode_percent("%3Csvg%20id%3D%22a%22%3E"), b"<svg id=\"a\">");
        assert_eq!(decode_percent("100%ZZ%2"), b"100%ZZ%2");
    }

    #[test]
    fn is_remote_url_trims_and_matches_http_schemes() {
        assert!(is_remote_url("  https://example.com/a.png "));
        assert!(is_remote_url("http://localhost:8080/x"));
        assert!(!is_remote_url("data:image/png;base64,AA=="));
        assert!(!is_remote_url("asset://logo.svg"));
    }

    #[test]
    fn load_source_bytes_ex_handles_data_uris_and_sync_http_guard() {
        let bytes = load_source_bytes_ex("data:text/plain;base64,SGVsbG8=", None, false).unwrap();
        assert_eq!(bytes, b"Hello");
        let svg = load_source_bytes_ex("data:image/svg+xml,%3Csvg/%3E", None, false).unwrap();
        assert_eq!(svg, b"<svg/>");
        assert!(load_source_bytes_ex("https://example.com/x.png", None, false).is_err());
        assert!(load_source_bytes_ex("   ", None, false).is_err());
    }
    /// The WHATWG address of a file: every byte that a URL could read as something else is encoded.
    fn address(path: &Path) -> String {
        let text = path.to_str().unwrap().replace('\\', "/");
        let mut out = String::from(if text.starts_with('/') { "file://" } else { "file:///" });
        for byte in text.bytes() {
            match byte {
                b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'/' | b':' | b'.' | b'-' | b'_' | b'~' => out.push(byte.into()),
                _ => out.push_str(&format!("%{byte:02X}")),
            }
        }
        out
    }

    #[test]
    fn a_file_address_is_read_as_a_url() {
        let dir = std::env::temp_dir().join(format!("bake-image-address-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // Windows takes no `?` in a name.
        let file = dir.join(if cfg!(windows) { "a#bc%d é 한.png" } else { "a#b?c%d é 한.png" });
        std::fs::write(&file, b"picture").unwrap();
        let read = load_source_bytes_ex(&address(&file), None, false);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(read.as_deref(), Ok(b"picture".as_slice()));
    }

    #[test]
    fn a_file_address_that_names_another_file_in_a_url_says_what_to_write() {
        for (source, part) in [("file:///r/a#b.png", "%23"), ("file:///r/a?b.png", "%3F"), ("file:///r/a.png ", "%20")] {
            let error = load_source_bytes_ex(source, None, false).unwrap_err();
            assert!(error.contains(part), "{source}: {error}");
        }
    }
}
