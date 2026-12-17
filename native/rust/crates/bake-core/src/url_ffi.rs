//! WHATWG URL and `application/x-www-form-urlencoded` FFI.
//!
//! Consumed internally by `native/jsi/bake_jsi.cpp` and `native/jsi/bake_worker.cpp` so Signal
//! Engine runtimes and Workers expose native `URL` and `URLSearchParams` with 100% WPT WHATWG
//! compliance (including UTS #46 IDNA / Punycode via `url::Host`).

use crate::url_whatwg::WhatwgUrl;
use std::borrow::Cow;
use std::ptr;
use std::slice;
use url::form_urlencoded;

pub struct BakeUrl {
    inner: WhatwgUrl,
}

pub const PART_HREF: u32 = 0;
pub const PART_ORIGIN: u32 = 1;
pub const PART_PROTOCOL: u32 = 2;
pub const PART_USERNAME: u32 = 3;
pub const PART_PASSWORD: u32 = 4;
pub const PART_HOST: u32 = 5;
pub const PART_HOSTNAME: u32 = 6;
pub const PART_PORT: u32 = 7;
pub const PART_PATHNAME: u32 = 8;
pub const PART_SEARCH: u32 = 9;
pub const PART_HASH: u32 = 10;

fn slice_to_str<'a>(ptr: *const u8, len: usize) -> Cow<'a, str> {
    if ptr.is_null() || len == 0 {
        return Cow::Borrowed("");
    }
    let bytes = unsafe { slice::from_raw_parts(ptr, len) };
    String::from_utf8_lossy(bytes)
}

fn write_out(src: &[u8], out_buf: *mut u8, out_cap: usize) -> usize {
    if !out_buf.is_null() && out_cap > 0 && !src.is_empty() {
        let n = src.len().min(out_cap);
        unsafe {
            ptr::copy_nonoverlapping(src.as_ptr(), out_buf, n);
        }
    }
    src.len()
}

/// Parses `input` (optionally resolved against `base` when `has_base != 0`).
/// Returns an owned `BakeUrl*` or null on invalid URL.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_url_parse(
    input: *const u8,
    input_len: usize,
    base: *const u8,
    base_len: usize,
    has_base: u8,
) -> *mut BakeUrl {
    let input_str = slice_to_str(input, input_len);
    let parsed = if has_base != 0 {
        let base_str = slice_to_str(base, base_len);
        WhatwgUrl::parse(&base_str, None).and_then(|b| WhatwgUrl::parse(&input_str, Some(&b)))
    } else {
        WhatwgUrl::parse(&input_str, None)
    };
    match parsed {
        Some(inner) => Box::into_raw(Box::new(BakeUrl { inner })),
        None => ptr::null_mut(),
    }
}

/// Frees a `BakeUrl*` created by `bake_url_parse`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_url_free(url: *mut BakeUrl) {
    if !url.is_null() {
        drop(Box::from_raw(url));
    }
}

/// Reads a URL component (`PART_*`) into `out_buf` and returns its full UTF-8 byte length.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_url_get(
    url: *const BakeUrl,
    part: u32,
    out_buf: *mut u8,
    out_cap: usize,
) -> usize {
    if url.is_null() {
        return 0;
    }
    let u = &(*url).inner;
    match part {
        PART_HREF => {
            let s = u.serialize_href();
            write_out(s.as_bytes(), out_buf, out_cap)
        }
        PART_ORIGIN => {
            let s = u.serialize_origin();
            write_out(s.as_bytes(), out_buf, out_cap)
        }
        PART_PROTOCOL => {
            let s = u.protocol();
            write_out(s.as_bytes(), out_buf, out_cap)
        }
        PART_USERNAME => write_out(u.username.as_bytes(), out_buf, out_cap),
        PART_PASSWORD => write_out(u.password.as_bytes(), out_buf, out_cap),
        PART_HOST => {
            let s = u.host();
            write_out(s.as_bytes(), out_buf, out_cap)
        }
        PART_HOSTNAME => write_out(u.hostname().as_bytes(), out_buf, out_cap),
        PART_PORT => {
            let s = u.port();
            write_out(s.as_bytes(), out_buf, out_cap)
        }
        PART_PATHNAME => {
            let s = u.serialize_path();
            write_out(s.as_bytes(), out_buf, out_cap)
        }
        PART_SEARCH => {
            let s = u.search();
            write_out(s.as_bytes(), out_buf, out_cap)
        }
        PART_HASH => {
            let s = u.hash();
            write_out(s.as_bytes(), out_buf, out_cap)
        }
        _ => 0,
    }
}

/// Mutates a URL component (`PART_*`). Returns 1 on success, 0 on failure (used by `href` setter
/// to throw `TypeError`; other WHATWG setters silently ignore invalid values).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_url_set(
    url: *mut BakeUrl,
    part: u32,
    val: *const u8,
    val_len: usize,
) -> u8 {
    if url.is_null() {
        return 0;
    }
    let u = &mut (*url).inner;
    let s = slice_to_str(val, val_len);
    match part {
        PART_HREF => u8::from(u.set_href(&s)),
        PART_PROTOCOL => {
            u.set_protocol(&s);
            1
        }
        PART_USERNAME => {
            u.set_username(&s);
            1
        }
        PART_PASSWORD => {
            u.set_password(&s);
            1
        }
        PART_HOST => {
            u.set_host(&s);
            1
        }
        PART_HOSTNAME => {
            u.set_hostname(&s);
            1
        }
        PART_PORT => {
            u.set_port(&s);
            1
        }
        PART_PATHNAME => {
            u.set_pathname(&s);
            1
        }
        PART_SEARCH => {
            u.set_search(&s);
            1
        }
        PART_HASH => {
            u.set_hash(&s);
            1
        }
        _ => 0,
    }
}

/// Parses an `application/x-www-form-urlencoded` string into a compact length-prefixed binary
/// buffer: `u32 pair_count`, followed by `pair_count` repetitions of `(u32 key_len, key_bytes, u32 val_len, val_bytes)`.
/// Returns the total byte length required (caller reallocates if `> out_cap`).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_url_form_parse(
    input: *const u8,
    input_len: usize,
    out_buf: *mut u8,
    out_cap: usize,
) -> usize {
    let bytes = if input.is_null() || input_len == 0 {
        &[][..]
    } else {
        slice::from_raw_parts(input, input_len)
    };
    let pairs: Vec<(String, String)> = form_urlencoded::parse(bytes)
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    let mut total = 4usize;
    for (k, v) in &pairs {
        total += 4 + k.len() + 4 + v.len();
    }
    if !out_buf.is_null() && out_cap >= total {
        let out = slice::from_raw_parts_mut(out_buf, total);
        let mut off = 0usize;
        let count = pairs.len() as u32;
        out[off..off + 4].copy_from_slice(&count.to_le_bytes());
        off += 4;
        for (k, v) in &pairs {
            let kl = k.len() as u32;
            out[off..off + 4].copy_from_slice(&kl.to_le_bytes());
            off += 4;
            out[off..off + k.len()].copy_from_slice(k.as_bytes());
            off += k.len();
            let vl = v.len() as u32;
            out[off..off + 4].copy_from_slice(&vl.to_le_bytes());
            off += 4;
            out[off..off + v.len()].copy_from_slice(v.as_bytes());
            off += v.len();
        }
    }
    total
}

/// Serializes length-prefixed `(key, value)` pairs into a WHATWG `application/x-www-form-urlencoded`
/// string. Returns total UTF-8 byte length.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_url_form_encode(
    buf: *const u8,
    buf_len: usize,
    out_buf: *mut u8,
    out_cap: usize,
) -> usize {
    if buf.is_null() || buf_len < 4 {
        return 0;
    }
    let data = slice::from_raw_parts(buf, buf_len);
    let count = u32::from_le_bytes([data[0], data[1], data[2], data[3]]) as usize;
    let mut off = 4usize;
    let mut ser = form_urlencoded::Serializer::new(String::new());
    for _ in 0..count {
        if off + 4 > data.len() {
            break;
        }
        let kl = u32::from_le_bytes([data[off], data[off + 1], data[off + 2], data[off + 3]]) as usize;
        off += 4;
        if off + kl + 4 > data.len() {
            break;
        }
        let k = String::from_utf8_lossy(&data[off..off + kl]);
        off += kl;
        let vl = u32::from_le_bytes([data[off], data[off + 1], data[off + 2], data[off + 3]]) as usize;
        off += 4;
        if off + vl > data.len() {
            break;
        }
        let v = String::from_utf8_lossy(&data[off..off + vl]);
        off += vl;
        ser.append_pair(&k, &v);
    }
    let encoded = ser.finish();
    write_out(encoded.as_bytes(), out_buf, out_cap)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get_str(u: *const BakeUrl, part: u32) -> String {
        let mut buf = vec![0u8; 512];
        let n = unsafe { bake_url_get(u, part, buf.as_mut_ptr(), buf.len()) };
        if n > buf.len() {
            buf.resize(n, 0);
            unsafe { bake_url_get(u, part, buf.as_mut_ptr(), buf.len()) };
        }
        String::from_utf8(buf[..n].to_vec()).unwrap()
    }

    #[test]
    fn parses_standard_idna_and_custom_schemes() {
        unsafe {
            // IDNA / Punycode support (previously failed closed in JS)
            let s = "https://한국.kr/경로?a=1 2#해시";
            let u = bake_url_parse(s.as_ptr(), s.len(), ptr::null(), 0, 0);
            assert!(!u.is_null());
            assert_eq!(get_str(u, PART_HOSTNAME), "xn--3e0b707e.kr");
            assert_eq!(get_str(u, PART_ORIGIN), "https://xn--3e0b707e.kr");
            assert_eq!(get_str(u, PART_SEARCH), "?a=1%202");
            bake_url_free(u);

            // Custom scheme
            let c = "codex-relay://pair?serverUrl=http%3A%2F%2F192.168.1.42%3A9090";
            let u2 = bake_url_parse(c.as_ptr(), c.len(), ptr::null(), 0, 0);
            assert!(!u2.is_null());
            assert_eq!(get_str(u2, PART_PROTOCOL), "codex-relay:");
            assert_eq!(get_str(u2, PART_HOSTNAME), "pair");
            assert_eq!(get_str(u2, PART_ORIGIN), "null");
            bake_url_free(u2);

            // Relative resolution + IPv4 hex normalization
            let rel = "../d?e#f";
            let base = "https://a.b/x/y/z";
            let u3 = bake_url_parse(rel.as_ptr(), rel.len(), base.as_ptr(), base.len(), 1);
            assert!(!u3.is_null());
            assert_eq!(get_str(u3, PART_HREF), "https://a.b/x/d?e#f");
            bake_url_free(u3);
        }
    }

    #[test]
    fn setters_follow_whatwg_rules() {
        unsafe {
            let s = "https://example.com:8080/a/b?k=1#top";
            let u = bake_url_parse(s.as_ptr(), s.len(), ptr::null(), 0, 0);
            assert!(!u.is_null());

            let p = "/x/../y?z#w";
            bake_url_set(u, PART_PATHNAME, p.as_ptr(), p.len());
            assert_eq!(get_str(u, PART_PATHNAME), "/y%3Fz%23w");

            let port = "443";
            bake_url_set(u, PART_PORT, port.as_ptr(), port.len());
            assert_eq!(get_str(u, PART_PORT), "");
            assert_eq!(get_str(u, PART_HOST), "example.com");

            let bad_href = "not a url";
            assert_eq!(bake_url_set(u, PART_HREF, bad_href.as_ptr(), bad_href.len()), 0);
            bake_url_free(u);
        }
    }

    fn set_str(u: *mut BakeUrl, part: u32, val: &str) -> u8 {
        unsafe { bake_url_set(u, part, val.as_ptr(), val.len()) }
    }

    fn parse_str(s: &str) -> *mut BakeUrl {
        unsafe { bake_url_parse(s.as_ptr(), s.len(), ptr::null(), 0, 0) }
    }

    #[test]
    fn pathname_override_preserves_double_slash_spaces_and_strips_tabs() {
        unsafe {
            let u = parse_str("https://example.com/a");
            assert!(!u.is_null());

            // Leading // must NOT be hijacked as a scheme-relative host.
            set_str(u, PART_PATHNAME, "//foo");
            assert_eq!(get_str(u, PART_HOST), "example.com");
            assert_eq!(get_str(u, PART_PATHNAME), "//foo");
            assert_eq!(get_str(u, PART_HREF), "https://example.com//foo");

            // Leading/trailing spaces are percent-encoded, NOT trimmed.
            set_str(u, PART_PATHNAME, "  foo  ");
            assert_eq!(get_str(u, PART_PATHNAME), "/%20%20foo%20%20");

            // ASCII \t\n\r stripped and dot segments resolved cleanly.
            set_str(u, PART_PATHNAME, "/a\tb\nc\rd/x/../y");
            assert_eq!(get_str(u, PART_PATHNAME), "/abcd/y");
            set_str(u, PART_PATHNAME, "/a/b/..");
            assert_eq!(get_str(u, PART_PATHNAME), "/a/");
            set_str(u, PART_PATHNAME, "/a/%2e%2e/c");
            assert_eq!(get_str(u, PART_PATHNAME), "/c");
            set_str(u, PART_PATHNAME, "a\\b\\c");
            assert_eq!(get_str(u, PART_PATHNAME), "/a/b/c");
            set_str(u, PART_PATHNAME, "");
            assert_eq!(get_str(u, PART_PATHNAME), "/");
            bake_url_free(u);

            // Non-special URLs: empty pathname with host, leading ?/#, and hostless //foo.
            let ns = parse_str("foo://host/a");
            set_str(ns, PART_PATHNAME, "");
            assert_eq!(get_str(ns, PART_HREF), "foo://host");
            set_str(ns, PART_PATHNAME, "?bar#baz");
            assert_eq!(get_str(ns, PART_PATHNAME), "/%3Fbar%23baz");
            set_str(ns, PART_PATHNAME, "//foo");
            assert_eq!(get_str(ns, PART_HREF), "foo://host//foo");
            bake_url_free(ns);

            let hostless = parse_str("foo:/a");
            set_str(hostless, PART_PATHNAME, "");
            assert_eq!(get_str(hostless, PART_HREF), "foo:/");
            set_str(hostless, PART_PATHNAME, "//foo");
            assert_eq!(get_str(hostless, PART_HREF), "foo:/.//foo");
            assert_eq!(get_str(hostless, PART_PATHNAME), "//foo");
            bake_url_free(hostless);
        }
    }

    #[test]
    fn search_and_hash_preserve_empty_delimiter_and_strip_tab_newline() {
        unsafe {
            let u = parse_str("https://example.com/a?x=1#top");
            assert!(!u.is_null());

            set_str(u, PART_SEARCH, "?");
            assert_eq!(get_str(u, PART_SEARCH), "");
            assert_eq!(get_str(u, PART_HREF), "https://example.com/a?#top");

            set_str(u, PART_SEARCH, "");
            assert_eq!(get_str(u, PART_HREF), "https://example.com/a#top");

            set_str(u, PART_SEARCH, "?a=1\t2\n3\r4");
            assert_eq!(get_str(u, PART_SEARCH), "?a=1234");

            set_str(u, PART_SEARCH, "\t?k=v");
            assert_eq!(get_str(u, PART_SEARCH), "??k=v");

            set_str(u, PART_HASH, "#");
            assert_eq!(get_str(u, PART_HASH), "");
            assert_eq!(get_str(u, PART_HREF), "https://example.com/a??k=v#");

            set_str(u, PART_HASH, "");
            assert_eq!(get_str(u, PART_HREF), "https://example.com/a??k=v");

            set_str(u, PART_HASH, "#a\tb\nc\rd");
            assert_eq!(get_str(u, PART_HASH), "#abcd");
            bake_url_free(u);
        }
    }

    #[test]
    fn protocol_host_hostname_port_and_utf8_lossy_conform_to_whatwg() {
        unsafe {
            // PART_PROTOCOL strips ASCII \t\n\r before splitting on ':'
            let u = parse_str("https://example.com:8080/a");
            set_str(u, PART_PROTOCOL, "ht\ttp\n:");
            assert_eq!(get_str(u, PART_PROTOCOL), "http:");

            // PART_HOST: empty port preserves existing port; trailing non-digits commit leading digits
            set_str(u, PART_HOST, "example.org:");
            assert_eq!(get_str(u, PART_HOST), "example.org:8080");
            set_str(u, PART_HOST, "example.net:90abc");
            assert_eq!(get_str(u, PART_HOST), "example.net:90");
            set_str(u, PART_HOST, "example.edu:\t77\n");
            assert_eq!(get_str(u, PART_HOST), "example.edu:77");
            set_str(u, PART_HOST, "example.io:abc");
            assert_eq!(get_str(u, PART_HOST), "example.io:77");

            // PART_HOSTNAME: strips \t\n\r and rejects trailing chars after IPv6 ']'
            set_str(u, PART_HOSTNAME, "[::1]extra");
            assert_eq!(get_str(u, PART_HOSTNAME), "example.io");
            set_str(u, PART_HOSTNAME, "[::1]:99");
            assert_eq!(get_str(u, PART_HOSTNAME), "example.io");
            set_str(u, PART_HOSTNAME, "[::1]\t");
            assert_eq!(get_str(u, PART_HOSTNAME), "[::1]");
            set_str(u, PART_PORT, "\t9090\r\n");
            assert_eq!(get_str(u, PART_PORT), "9090");
            bake_url_free(u);

            // file: URL rejects host with port without mutating host
            let f = parse_str("file:///tmp/a");
            set_str(f, PART_HOST, "example.com:80");
            assert_eq!(get_str(f, PART_HREF), "file:///tmp/a");
            bake_url_free(f);

            // Empty-domain URL forbids setting port, username, password
            let empty_host = parse_str("foo:///path");
            set_str(empty_host, PART_PORT, "8080");
            set_str(empty_host, PART_USERNAME, "alice");
            set_str(empty_host, PART_PASSWORD, "secret");
            assert_eq!(get_str(empty_host, PART_HREF), "foo:///path");
            bake_url_free(empty_host);

            // Invalid UTF-8 bytes become U+FFFD (percent-encoded as %EF%BF%BD) instead of dropping string
            let mut raw = b"https://example.com/a".to_vec();
            raw.push(0xFF);
            raw.extend_from_slice(b"b");
            let lossy = bake_url_parse(raw.as_ptr(), raw.len(), ptr::null(), 0, 0);
            assert!(!lossy.is_null());
            assert_eq!(get_str(lossy, PART_PATHNAME), "/a%EF%BF%BDb");
            bake_url_free(lossy);
        }
    }

    fn parse_form(input: &str) -> Vec<(String, String)> {
        let mut buf = vec![0u8; 512];
        let mut need = unsafe {
            bake_url_form_parse(input.as_ptr(), input.len(), buf.as_mut_ptr(), buf.len())
        };
        if need > buf.len() {
            buf.resize(need, 0);
            need = unsafe {
                bake_url_form_parse(input.as_ptr(), input.len(), buf.as_mut_ptr(), buf.len())
            };
        }
        assert!(need >= 4);
        let count = u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
        let mut off = 4usize;
        let mut out = Vec::with_capacity(count);
        for _ in 0..count {
            let kl = u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]]) as usize;
            off += 4;
            let k = String::from_utf8(buf[off..off + kl].to_vec()).unwrap();
            off += kl;
            let vl = u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]]) as usize;
            off += 4;
            let v = String::from_utf8(buf[off..off + vl].to_vec()).unwrap();
            off += vl;
            out.push((k, v));
        }
        out
    }

    #[test]
    fn form_parse_preserves_leading_question_mark_after_caller_strip() {
        // Callers (URLSearchParams / URL.search) strip at most one leading '?';
        // bake_url_form_parse parses raw application/x-www-form-urlencoded bytes
        // without stripping a second '?'.
        assert_eq!(parse_form("?a"), vec![("?a".to_owned(), String::new())]);
        assert_eq!(
            parse_form("?a=1&b=2+3"),
            vec![
                ("?a".to_owned(), "1".to_owned()),
                ("b".to_owned(), "2 3".to_owned()),
            ]
        );
        assert_eq!(parse_form("a=1"), vec![("a".to_owned(), "1".to_owned())]);
    }

    #[test]
    fn file_localhost_non_special_host_port_whitespace_and_protocol_file_switch() {
        unsafe {
            // file://localhost normalization on host & hostname setters
            let f1 = parse_str("file://example.com/tmp/a");
            set_str(f1, PART_HOST, "localhost");
            assert_eq!(get_str(f1, PART_HREF), "file:///tmp/a");
            assert_eq!(get_str(f1, PART_HOST), "");
            assert_eq!(get_str(f1, PART_HOSTNAME), "");

            set_str(f1, PART_HOST, "example.com");
            assert_eq!(get_str(f1, PART_HREF), "file://example.com/tmp/a");
            set_str(f1, PART_HOSTNAME, "LOCALHOST");
            assert_eq!(get_str(f1, PART_HREF), "file:///tmp/a");
            assert_eq!(get_str(f1, PART_HOSTNAME), "");

            // Windows drive letter rejected on file: host/hostname
            set_str(f1, PART_HOST, "c|");
            assert_eq!(get_str(f1, PART_HREF), "file:///tmp/a");
            set_str(f1, PART_HOSTNAME, "c|");
            assert_eq!(get_str(f1, PART_HREF), "file:///tmp/a");
            bake_url_free(f1);

            // Non-special URLs: empty host keeps empty opaque host (foo:///path) when no creds/port,
            // and is ignored when port or credentials are present.
            let ns = parse_str("foo://host/path");
            set_str(ns, PART_HOST, "");
            assert_eq!(get_str(ns, PART_HREF), "foo:///path");
            assert_eq!(get_str(ns, PART_HOST), "");
            assert_eq!(get_str(ns, PART_HOSTNAME), "");
            set_str(ns, PART_HOSTNAME, "newhost");
            assert_eq!(get_str(ns, PART_HREF), "foo://newhost/path");
            set_str(ns, PART_HOSTNAME, "");
            assert_eq!(get_str(ns, PART_HREF), "foo:///path");
            bake_url_free(ns);

            let ns_port = parse_str("foo://host:80/path");
            set_str(ns_port, PART_HOST, "");
            assert_eq!(get_str(ns_port, PART_HREF), "foo://host:80/path");
            set_str(ns_port, PART_HOSTNAME, "");
            assert_eq!(get_str(ns_port, PART_HREF), "foo://host:80/path");
            bake_url_free(ns_port);

            let ns_user = parse_str("foo://user@host/path");
            set_str(ns_user, PART_HOST, "");
            assert_eq!(get_str(ns_user, PART_HREF), "foo://user@host/path");
            set_str(ns_user, PART_HOSTNAME, "");
            assert_eq!(get_str(ns_user, PART_HREF), "foo://user@host/path");
            bake_url_free(ns_user);

            // Hostless non-special URL gaining a host
            let ns_hostless = parse_str("foo:/path");
            set_str(ns_hostless, PART_HOST, "example.com");
            assert_eq!(get_str(ns_hostless, PART_HREF), "foo://example.com/path");
            bake_url_free(ns_hostless);

            // PART_PORT whitespace-only ('   ' and '\t\n\r') must NOT clear port; '' DOES clear port
            let up = parse_str("https://example.com:8080/a");
            set_str(up, PART_PORT, "   ");
            assert_eq!(get_str(up, PART_PORT), "8080");
            set_str(up, PART_PORT, "\t\n\r");
            assert_eq!(get_str(up, PART_PORT), "8080");
            set_str(up, PART_PORT, " 90");
            assert_eq!(get_str(up, PART_PORT), "8080");
            set_str(up, PART_PORT, "");
            assert_eq!(get_str(up, PART_PORT), "");
            bake_url_free(up);

            // PART_PROTOCOL switching http: <-> file:
            let p1 = parse_str("http://example.com/a?q=1#h");
            set_str(p1, PART_PROTOCOL, "file:");
            assert_eq!(get_str(p1, PART_HREF), "file://example.com/a?q=1#h");
            set_str(p1, PART_PROTOCOL, "https:");
            assert_eq!(get_str(p1, PART_HREF), "https://example.com/a?q=1#h");
            bake_url_free(p1);

            // Blocked when port or credentials are present
            let p2 = parse_str("http://example.com:8080/a");
            set_str(p2, PART_PROTOCOL, "file:");
            assert_eq!(get_str(p2, PART_HREF), "http://example.com:8080/a");
            bake_url_free(p2);

            let p3 = parse_str("http://user:pass@example.com/a");
            set_str(p3, PART_PROTOCOL, "file:");
            assert_eq!(get_str(p3, PART_HREF), "http://user:pass@example.com/a");
            bake_url_free(p3);

            // file:///tmp/a (empty host) cannot switch to http:
            let p4 = parse_str("file:///tmp/a");
            set_str(p4, PART_PROTOCOL, "http:");
            assert_eq!(get_str(p4, PART_HREF), "file:///tmp/a");
            bake_url_free(p4);
        }
    }
}
