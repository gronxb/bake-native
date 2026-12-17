//! WHATWG URL Living Standard parser, serializer, origin serializer, and component setters.
//!
//! Delegates domain/IPv4/IPv6/IDNA (UTS #46) and opaque host parsing to `url::Host` (`servo/rust-url`),
//! while implementing the current WHATWG URL state machine directly so opaque-path trailing spaces,
//! `file:` multi-slash paths, Windows drive letters, `/.` serialization prefixes, and state-override
//! setters achieve 100% WPT parity with `packages/core/src/web-url.js`.

use std::borrow::Cow;
use url::Host;

const HEX: &[u8; 16] = b"0123456789ABCDEF";

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UrlPath {
    Opaque(String),
    List(Vec<String>),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WhatwgUrl {
    pub scheme: String,
    pub username: String,
    pub password: String,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub path: UrlPath,
    pub query: Option<String>,
    pub fragment: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum State {
    SchemeStart,
    Scheme,
    NoScheme,
    SpecialRelativeOrAuthority,
    PathOrAuthority,
    Relative,
    RelativeSlash,
    SpecialAuthoritySlashes,
    SpecialAuthorityIgnoreSlashes,
    Authority,
    Host,
    Hostname,
    Port,
    File,
    FileSlash,
    FileHost,
    PathStart,
    Path,
    OpaquePath,
    Query,
    Fragment,
}

fn default_port(scheme: &str) -> Option<u16> {
    match scheme {
        "http" | "ws" => Some(80),
        "https" | "wss" => Some(443),
        "ftp" => Some(21),
        _ => None,
    }
}

fn is_special(scheme: &str) -> bool {
    matches!(scheme, "http" | "https" | "ws" | "wss" | "ftp" | "file")
}

fn is_origin_special(scheme: &str) -> bool {
    matches!(scheme, "http" | "https" | "ws" | "wss" | "ftp")
}

fn is_c0_control_encode(b: u8) -> bool {
    b <= 0x1F || b > 0x7E
}

fn is_fragment_encode(b: u8) -> bool {
    b <= 0x20 || b > 0x7E || matches!(b, b'"' | b'<' | b'>' | b'`')
}

fn is_query_encode(b: u8) -> bool {
    b <= 0x20 || b > 0x7E || matches!(b, b'"' | b'#' | b'<' | b'>')
}

fn is_special_query_encode(b: u8) -> bool {
    is_query_encode(b) || b == b'\''
}

fn is_path_encode(b: u8) -> bool {
    is_query_encode(b) || matches!(b, b'?' | b'^' | b'`' | b'{' | b'}')
}

fn is_userinfo_encode(b: u8) -> bool {
    is_path_encode(b)
        || matches!(
            b,
            b'/' | b':' | b';' | b'=' | b'@' | b'[' | b'\\' | b']' | b'|'
        )
}

fn append_percent_encoded_char(out: &mut String, ch: char, pred: fn(u8) -> bool) {
    let mut buf = [0u8; 4];
    let bytes = ch.encode_utf8(&mut buf).as_bytes();
    for &b in bytes {
        if pred(b) {
            out.push('%');
            out.push(HEX[(b >> 4) as usize] as char);
            out.push(HEX[(b & 0x0F) as usize] as char);
        } else {
            out.push(b as char);
        }
    }
}

fn percent_encode_str(s: &str, pred: fn(u8) -> bool) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        append_percent_encoded_char(&mut out, ch, pred);
    }
    out
}

fn strip_leading_trailing_c0_space(s: &str) -> &str {
    let bytes = s.as_bytes();
    let mut start = 0usize;
    let mut end = bytes.len();
    while start < end && bytes[start] <= 0x20 {
        start += 1;
    }
    while end > start && bytes[end - 1] <= 0x20 {
        end -= 1;
    }
    &s[start..end]
}

fn strip_tabs_and_newlines(s: &str) -> Cow<'_, str> {
    if s.bytes().any(|b| matches!(b, b'\t' | b'\n' | b'\r')) {
        Cow::Owned(
            s.chars()
                .filter(|&c| !matches!(c, '\t' | '\n' | '\r'))
                .collect(),
        )
    } else {
        Cow::Borrowed(s)
    }
}

fn is_windows_drive_letter(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 2 && b[0].is_ascii_alphabetic() && matches!(b[1], b':' | b'|')
}

fn is_normalized_windows_drive_letter(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 2 && b[0].is_ascii_alphabetic() && b[1] == b':'
}

fn starts_with_windows_drive_letter(chars: &[char], idx: usize) -> bool {
    if idx + 1 >= chars.len() {
        return false;
    }
    if !chars[idx].is_ascii_alphabetic() {
        return false;
    }
    if !matches!(chars[idx + 1], ':' | '|') {
        return false;
    }
    if idx + 2 >= chars.len() {
        return true;
    }
    matches!(chars[idx + 2], '/' | '\\' | '?' | '#')
}

fn is_single_dot_segment(s: &str) -> bool {
    s == "." || s.eq_ignore_ascii_case("%2e")
}

fn is_double_dot_segment(s: &str) -> bool {
    s == ".."
        || s.eq_ignore_ascii_case(".%2e")
        || s.eq_ignore_ascii_case("%2e.")
        || s.eq_ignore_ascii_case("%2e%2e")
}

fn parse_host(input: &str, is_opaque: bool) -> Option<String> {
    if is_opaque {
        Host::parse_opaque(input).ok().map(|h| h.to_string())
    } else {
        Host::parse(input).ok().map(|h| h.to_string())
    }
}

impl WhatwgUrl {
    fn empty() -> Self {
        Self {
            scheme: String::new(),
            username: String::new(),
            password: String::new(),
            host: None,
            port: None,
            path: UrlPath::List(Vec::new()),
            query: None,
            fragment: None,
        }
    }

    pub fn parse(input: &str, base: Option<&Self>) -> Option<Self> {
        let mut url = Self::empty();
        if basic_url_parse(input, base, &mut url, None) {
            Some(url)
        } else {
            None
        }
    }

    fn has_opaque_path(&self) -> bool {
        matches!(self.path, UrlPath::Opaque(_))
    }

    fn includes_credentials(&self) -> bool {
        !self.username.is_empty() || !self.password.is_empty()
    }

    fn cannot_have_username_password_port(&self) -> bool {
        matches!(self.host.as_deref(), None | Some("")) || self.scheme == "file"
    }

    fn shorten_path(&mut self) {
        if let UrlPath::List(ref mut segs) = self.path {
            if segs.is_empty() {
                return;
            }
            if self.scheme == "file"
                && segs.len() == 1
                && is_normalized_windows_drive_letter(&segs[0])
            {
                return;
            }
            segs.pop();
        }
    }

    pub fn serialize_path(&self) -> String {
        match &self.path {
            UrlPath::Opaque(s) => s.clone(),
            UrlPath::List(segs) => {
                if segs.is_empty() {
                    return String::new();
                }
                let cap: usize = segs.iter().map(|s| s.len() + 1).sum();
                let mut out = String::with_capacity(cap);
                for seg in segs {
                    out.push('/');
                    out.push_str(seg);
                }
                out
            }
        }
    }

    pub fn serialize_href(&self) -> String {
        let mut out = String::with_capacity(self.scheme.len() + 32);
        out.push_str(&self.scheme);
        out.push(':');
        if let Some(ref host) = self.host {
            out.push_str("//");
            if self.includes_credentials() {
                out.push_str(&self.username);
                if !self.password.is_empty() {
                    out.push(':');
                    out.push_str(&self.password);
                }
                out.push('@');
            }
            out.push_str(host);
            if let Some(port) = self.port {
                out.push(':');
                out.push_str(&port.to_string());
            }
        }
        if self.host.is_none() {
            if let UrlPath::List(ref segs) = self.path {
                if segs.len() > 1 && segs[0].is_empty() {
                    out.push_str("/.");
                }
            }
        }
        out.push_str(&self.serialize_path());
        if let Some(ref q) = self.query {
            out.push('?');
            out.push_str(q);
        }
        if let Some(ref f) = self.fragment {
            out.push('#');
            out.push_str(f);
        }
        out
    }

    pub fn serialize_origin(&self) -> String {
        if self.scheme == "blob" {
            let path = self.serialize_path();
            if let Some(inner) = Self::parse(&path, None) {
                if inner.scheme == "http" || inner.scheme == "https" {
                    return inner.serialize_origin();
                }
            }
            return "null".to_owned();
        }
        if is_origin_special(&self.scheme) {
            let host = self.host.as_deref().unwrap_or("");
            if let Some(port) = self.port {
                format!("{}://{host}:{port}", self.scheme)
            } else {
                format!("{}://{host}", self.scheme)
            }
        } else {
            "null".to_owned()
        }
    }

    pub fn protocol(&self) -> String {
        format!("{}:", self.scheme)
    }

    pub fn host(&self) -> String {
        let Some(ref host) = self.host else {
            return String::new();
        };
        if let Some(port) = self.port {
            format!("{host}:{port}")
        } else {
            host.clone()
        }
    }

    pub fn hostname(&self) -> &str {
        self.host.as_deref().unwrap_or("")
    }

    pub fn port(&self) -> String {
        self.port.map_or_else(String::new, |p| p.to_string())
    }

    pub fn search(&self) -> String {
        match self.query.as_deref() {
            Some(q) if !q.is_empty() => format!("?{q}"),
            _ => String::new(),
        }
    }

    pub fn hash(&self) -> String {
        match self.fragment.as_deref() {
            Some(f) if !f.is_empty() => format!("#{f}"),
            _ => String::new(),
        }
    }

    pub fn set_href(&mut self, value: &str) -> bool {
        if let Some(next) = Self::parse(value, None) {
            *self = next;
            true
        } else {
            false
        }
    }

    pub fn set_protocol(&mut self, value: &str) {
        let mut with_colon = String::with_capacity(value.len() + 1);
        with_colon.push_str(value);
        with_colon.push(':');
        basic_url_parse(&with_colon, None, self, Some(State::SchemeStart));
    }

    pub fn set_username(&mut self, value: &str) {
        if self.cannot_have_username_password_port() {
            return;
        }
        self.username = percent_encode_str(value, is_userinfo_encode);
    }

    pub fn set_password(&mut self, value: &str) {
        if self.cannot_have_username_password_port() {
            return;
        }
        self.password = percent_encode_str(value, is_userinfo_encode);
    }

    pub fn set_host(&mut self, value: &str) {
        if self.has_opaque_path() {
            return;
        }
        basic_url_parse(value, None, self, Some(State::Host));
    }

    pub fn set_hostname(&mut self, value: &str) {
        if self.has_opaque_path() {
            return;
        }
        basic_url_parse(value, None, self, Some(State::Hostname));
    }

    pub fn set_port(&mut self, value: &str) {
        if self.cannot_have_username_password_port() {
            return;
        }
        if value.is_empty() {
            self.port = None;
            return;
        }
        basic_url_parse(value, None, self, Some(State::Port));
    }

    pub fn set_pathname(&mut self, value: &str) {
        if self.has_opaque_path() {
            return;
        }
        self.path = UrlPath::List(Vec::new());
        basic_url_parse(value, None, self, Some(State::PathStart));
    }

    pub fn set_search(&mut self, value: &str) {
        if value.is_empty() {
            self.query = None;
            return;
        }
        let rest = value.strip_prefix('?').unwrap_or(value);
        self.query = Some(String::new());
        basic_url_parse(rest, None, self, Some(State::Query));
    }

    pub fn set_hash(&mut self, value: &str) {
        if value.is_empty() {
            self.fragment = None;
            return;
        }
        let rest = value.strip_prefix('#').unwrap_or(value);
        self.fragment = Some(String::new());
        basic_url_parse(rest, None, self, Some(State::Fragment));
    }
}

fn basic_url_parse(
    raw_input: &str,
    base: Option<&WhatwgUrl>,
    url: &mut WhatwgUrl,
    state_override: Option<State>,
) -> bool {
    let trimmed = if state_override.is_none() {
        strip_leading_trailing_c0_space(raw_input)
    } else {
        raw_input
    };
    let cleaned = strip_tabs_and_newlines(trimmed);
    let chars: Vec<char> = cleaned.chars().collect();
    let len = chars.len() as isize;

    let mut state = state_override.unwrap_or(State::SchemeStart);
    let mut buffer = String::new();
    let mut at_sign_seen = false;
    let mut inside_brackets = false;
    let mut password_token_seen = false;
    let mut pointer: isize = 0;

    while pointer <= len {
        let c: Option<char> = if pointer >= 0 && pointer < len {
            Some(chars[pointer as usize])
        } else {
            None
        };

        match state {
            State::SchemeStart => {
                if let Some(ch) = c
                    && ch.is_ascii_alphabetic()
                {
                    buffer.push(ch.to_ascii_lowercase());
                    state = State::Scheme;
                } else if state_override.is_none() {
                    state = State::NoScheme;
                    pointer -= 1;
                } else {
                    return false;
                }
            }

            State::Scheme => {
                if let Some(ch) = c
                    && (ch.is_ascii_alphanumeric() || matches!(ch, '+' | '-' | '.'))
                {
                    buffer.push(ch.to_ascii_lowercase());
                } else if c == Some(':') {
                    if state_override.is_some() {
                        if is_special(&url.scheme) != is_special(&buffer) {
                            return true;
                        }
                        if (url.includes_credentials() || url.port.is_some()) && buffer == "file" {
                            return true;
                        }
                        if url.scheme == "file" && url.host.as_deref() == Some("") {
                            return true;
                        }
                    }
                    url.scheme = std::mem::take(&mut buffer);
                    if state_override.is_some() {
                        if url.port == default_port(&url.scheme) {
                            url.port = None;
                        }
                        return true;
                    }
                    if url.scheme == "file" {
                        state = State::File;
                    } else if is_special(&url.scheme)
                        && base.is_some_and(|b| b.scheme == url.scheme)
                    {
                        state = State::SpecialRelativeOrAuthority;
                    } else if is_special(&url.scheme) {
                        state = State::SpecialAuthoritySlashes;
                    } else if pointer + 1 < len && chars[(pointer + 1) as usize] == '/' {
                        state = State::PathOrAuthority;
                        pointer += 1;
                    } else {
                        url.path = UrlPath::Opaque(String::new());
                        state = State::OpaquePath;
                    }
                } else if state_override.is_none() {
                    buffer.clear();
                    state = State::NoScheme;
                    pointer = -1;
                } else {
                    return false;
                }
            }

            State::NoScheme => {
                let Some(b) = base else {
                    return false;
                };
                if b.has_opaque_path() && c != Some('#') {
                    return false;
                } else if b.has_opaque_path() && c == Some('#') {
                    url.scheme = b.scheme.clone();
                    url.path = b.path.clone();
                    url.query = b.query.clone();
                    url.fragment = Some(String::new());
                    state = State::Fragment;
                } else if b.scheme != "file" {
                    state = State::Relative;
                    pointer -= 1;
                } else {
                    state = State::File;
                    pointer -= 1;
                }
            }

            State::SpecialRelativeOrAuthority => {
                if c == Some('/') && pointer + 1 < len && chars[(pointer + 1) as usize] == '/' {
                    state = State::SpecialAuthorityIgnoreSlashes;
                    pointer += 1;
                } else {
                    state = State::Relative;
                    pointer -= 1;
                }
            }

            State::PathOrAuthority => {
                if c == Some('/') {
                    state = State::Authority;
                } else {
                    state = State::Path;
                    pointer -= 1;
                }
            }

            State::Relative => {
                let b = base.expect("relative state requires base");
                url.scheme = b.scheme.clone();
                if c == Some('/') || (is_special(&url.scheme) && c == Some('\\')) {
                    state = State::RelativeSlash;
                } else {
                    url.username = b.username.clone();
                    url.password = b.password.clone();
                    url.host = b.host.clone();
                    url.port = b.port;
                    url.path = b.path.clone();
                    url.query = b.query.clone();
                    if c == Some('?') {
                        url.query = Some(String::new());
                        state = State::Query;
                    } else if c == Some('#') {
                        url.fragment = Some(String::new());
                        state = State::Fragment;
                    } else if c.is_some() {
                        url.query = None;
                        url.shorten_path();
                        state = State::Path;
                        pointer -= 1;
                    }
                }
            }

            State::RelativeSlash => {
                let b = base.expect("relative slash state requires base");
                if is_special(&url.scheme) && matches!(c, Some('/') | Some('\\')) {
                    state = State::SpecialAuthorityIgnoreSlashes;
                } else if c == Some('/') {
                    state = State::Authority;
                } else {
                    url.username = b.username.clone();
                    url.password = b.password.clone();
                    url.host = b.host.clone();
                    url.port = b.port;
                    state = State::Path;
                    pointer -= 1;
                }
            }

            State::SpecialAuthoritySlashes => {
                if c == Some('/') && pointer + 1 < len && chars[(pointer + 1) as usize] == '/' {
                    state = State::SpecialAuthorityIgnoreSlashes;
                    pointer += 1;
                } else {
                    state = State::SpecialAuthorityIgnoreSlashes;
                    pointer -= 1;
                }
            }

            State::SpecialAuthorityIgnoreSlashes => {
                if !matches!(c, Some('/') | Some('\\')) {
                    state = State::Authority;
                    pointer -= 1;
                }
            }

            State::Authority => {
                if c == Some('@') {
                    if at_sign_seen {
                        buffer.insert_str(0, "%40");
                    }
                    at_sign_seen = true;
                    for ch in buffer.chars() {
                        if ch == ':' && !password_token_seen {
                            password_token_seen = true;
                            continue;
                        }
                        if password_token_seen {
                            append_percent_encoded_char(&mut url.password, ch, is_userinfo_encode);
                        } else {
                            append_percent_encoded_char(&mut url.username, ch, is_userinfo_encode);
                        }
                    }
                    buffer.clear();
                } else if c.is_none()
                    || matches!(c, Some('/') | Some('?') | Some('#'))
                    || (is_special(&url.scheme) && c == Some('\\'))
                {
                    if at_sign_seen && buffer.is_empty() {
                        return false;
                    }
                    let buf_chars = buffer.chars().count() as isize;
                    pointer -= buf_chars + 1;
                    buffer.clear();
                    state = State::Host;
                } else if let Some(ch) = c {
                    buffer.push(ch);
                }
            }

            State::Host | State::Hostname => {
                if state_override.is_some() && url.scheme == "file" {
                    pointer -= 1;
                    state = State::FileHost;
                } else if c == Some(':') && !inside_brackets {
                    if buffer.is_empty() {
                        return false;
                    }
                    if state_override == Some(State::Hostname) {
                        return true;
                    }
                    let Some(host) = parse_host(&buffer, !is_special(&url.scheme)) else {
                        return false;
                    };
                    url.host = Some(host);
                    buffer.clear();
                    state = State::Port;
                } else if c.is_none()
                    || matches!(c, Some('/') | Some('?') | Some('#'))
                    || (is_special(&url.scheme) && c == Some('\\'))
                {
                    pointer -= 1;
                    if is_special(&url.scheme) && buffer.is_empty() {
                        return false;
                    }
                    if state_override.is_some()
                        && buffer.is_empty()
                        && (url.includes_credentials() || url.port.is_some())
                    {
                        return true;
                    }
                    let Some(host) = parse_host(&buffer, !is_special(&url.scheme)) else {
                        return false;
                    };
                    url.host = Some(host);
                    buffer.clear();
                    state = State::PathStart;
                    if state_override.is_some() {
                        return true;
                    }
                } else if let Some(ch) = c {
                    if ch == '[' {
                        inside_brackets = true;
                    } else if ch == ']' {
                        inside_brackets = false;
                    }
                    buffer.push(ch);
                }
            }

            State::Port => {
                if let Some(ch) = c
                    && ch.is_ascii_digit()
                {
                    buffer.push(ch);
                } else if c.is_none()
                    || matches!(c, Some('/') | Some('?') | Some('#'))
                    || (is_special(&url.scheme) && c == Some('\\'))
                    || state_override.is_some()
                {
                    if !buffer.is_empty() {
                        let Ok(port) = buffer.parse::<u16>() else {
                            return false;
                        };
                        url.port = if default_port(&url.scheme) == Some(port) {
                            None
                        } else {
                            Some(port)
                        };
                        buffer.clear();
                        if state_override.is_some() {
                            return true;
                        }
                    }
                    if state_override.is_some() {
                        return false;
                    }
                    state = State::PathStart;
                    pointer -= 1;
                } else {
                    return false;
                }
            }

            State::File => {
                url.scheme = "file".to_owned();
                url.host = Some(String::new());
                if matches!(c, Some('/') | Some('\\')) {
                    state = State::FileSlash;
                } else if let Some(b) = base
                    && b.scheme == "file"
                {
                    url.host = b.host.clone();
                    url.path = b.path.clone();
                    url.query = b.query.clone();
                    if c == Some('?') {
                        url.query = Some(String::new());
                        state = State::Query;
                    } else if c == Some('#') {
                        url.fragment = Some(String::new());
                        state = State::Fragment;
                    } else if c.is_some() {
                        url.query = None;
                        if !starts_with_windows_drive_letter(&chars, pointer as usize) {
                            url.shorten_path();
                        } else {
                            url.path = UrlPath::List(Vec::new());
                        }
                        state = State::Path;
                        pointer -= 1;
                    }
                } else {
                    state = State::Path;
                    pointer -= 1;
                }
            }

            State::FileSlash => {
                if matches!(c, Some('/') | Some('\\')) {
                    state = State::FileHost;
                } else {
                    if let Some(b) = base
                        && b.scheme == "file"
                    {
                        url.host = b.host.clone();
                        if !starts_with_windows_drive_letter(&chars, pointer as usize) {
                            if let UrlPath::List(ref b_segs) = b.path {
                                if let Some(first) = b_segs.first()
                                    && is_normalized_windows_drive_letter(first)
                                {
                                    if let UrlPath::List(ref mut u_segs) = url.path {
                                        u_segs.push(first.clone());
                                    }
                                }
                            }
                        }
                    }
                    state = State::Path;
                    pointer -= 1;
                }
            }

            State::FileHost => {
                if c.is_none() || matches!(c, Some('/') | Some('\\') | Some('?') | Some('#')) {
                    pointer -= 1;
                    if state_override.is_none() && is_windows_drive_letter(&buffer) {
                        state = State::Path;
                    } else if buffer.is_empty() {
                        url.host = Some(String::new());
                        if state_override.is_some() {
                            return true;
                        }
                        state = State::PathStart;
                    } else {
                        let Some(mut host) = parse_host(&buffer, false) else {
                            return false;
                        };
                        if host == "localhost" {
                            host.clear();
                        }
                        url.host = Some(host);
                        if state_override.is_some() {
                            return true;
                        }
                        buffer.clear();
                        state = State::PathStart;
                    }
                } else if let Some(ch) = c {
                    buffer.push(ch);
                }
            }

            State::PathStart => {
                if is_special(&url.scheme) {
                    state = State::Path;
                    if !matches!(c, Some('/') | Some('\\')) {
                        pointer -= 1;
                    }
                } else if state_override.is_none() && c == Some('?') {
                    url.query = Some(String::new());
                    state = State::Query;
                } else if state_override.is_none() && c == Some('#') {
                    url.fragment = Some(String::new());
                    state = State::Fragment;
                } else if c.is_some() {
                    state = State::Path;
                    if c != Some('/') {
                        pointer -= 1;
                    }
                } else if state_override.is_some() && url.host.is_none() {
                    if let UrlPath::List(ref mut segs) = url.path {
                        segs.push(String::new());
                    }
                }
            }

            State::Path => {
                let special = is_special(&url.scheme);
                if c.is_none()
                    || c == Some('/')
                    || (special && c == Some('\\'))
                    || (state_override.is_none() && matches!(c, Some('?') | Some('#')))
                {
                    if is_double_dot_segment(&buffer) {
                        url.shorten_path();
                        if c != Some('/') && !(special && c == Some('\\')) {
                            if let UrlPath::List(ref mut segs) = url.path {
                                segs.push(String::new());
                            }
                        }
                    } else if is_single_dot_segment(&buffer)
                        && c != Some('/')
                        && !(special && c == Some('\\'))
                    {
                        if let UrlPath::List(ref mut segs) = url.path {
                            segs.push(String::new());
                        }
                    } else if !is_single_dot_segment(&buffer) {
                        if let UrlPath::List(ref mut segs) = url.path {
                            if url.scheme == "file"
                                && segs.is_empty()
                                && is_windows_drive_letter(&buffer)
                            {
                                buffer.replace_range(1..2, ":");
                            }
                            segs.push(std::mem::take(&mut buffer));
                        }
                    }
                    buffer.clear();
                    if c == Some('?') {
                        url.query = Some(String::new());
                        state = State::Query;
                    } else if c == Some('#') {
                        url.fragment = Some(String::new());
                        state = State::Fragment;
                    }
                } else if let Some(ch) = c {
                    append_percent_encoded_char(&mut buffer, ch, is_path_encode);
                }
            }

            State::OpaquePath => {
                if c == Some('?') {
                    url.query = Some(String::new());
                    state = State::Query;
                } else if c == Some('#') {
                    url.fragment = Some(String::new());
                    state = State::Fragment;
                } else if c == Some(' ') {
                    let next = if pointer + 1 < len {
                        Some(chars[(pointer + 1) as usize])
                    } else {
                        None
                    };
                    if let UrlPath::Opaque(ref mut s) = url.path {
                        if matches!(next, Some('?') | Some('#')) {
                            s.push_str("%20");
                        } else {
                            s.push(' ');
                        }
                    }
                } else if let Some(ch) = c {
                    if let UrlPath::Opaque(ref mut s) = url.path {
                        append_percent_encoded_char(s, ch, is_c0_control_encode);
                    }
                }
            }

            State::Query => {
                if state_override.is_none() && c == Some('#') {
                    url.fragment = Some(String::new());
                    state = State::Fragment;
                } else if let Some(ch) = c {
                    let pred = if is_special(&url.scheme) {
                        is_special_query_encode
                    } else {
                        is_query_encode
                    };
                    if let Some(ref mut q) = url.query {
                        append_percent_encoded_char(q, ch, pred);
                    }
                }
            }

            State::Fragment => {
                if let Some(ch) = c {
                    if let Some(ref mut f) = url.fragment {
                        append_percent_encoded_char(f, ch, is_fragment_encode);
                    }
                }
            }
        }

        pointer += 1;
    }

    true
}
