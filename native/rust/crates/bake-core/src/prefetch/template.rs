//! Pure template interpolation, JS-compatible `encodeURIComponent`, canonical URL
//! normalization, and fail-closed security guards for Frame-0 prefetches.

use super::{
    PrefetchInputKeys, PrefetchSpec, ResolvedPrefetch, DEFAULT_TTL_MS, MAX_PREFETCH_BODY_BYTES,
    MAX_TTL_MS, MIN_TTL_MS,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SlotKind {
    Prop,
    Param,
    Search,
    Storage,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SlotEncode {
    Raw,
    UriComponent,
    JsonString,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TemplateKind {
    Url,
    Header,
    Body,
}

pub(crate) struct ParsedSlot<'a> {
    pub(crate) kind: SlotKind,
    pub(crate) key: &'a str,
    pub(crate) encode: SlotEncode,
    pub(crate) default: Option<&'a str>,
}

pub(crate) fn parse_slot(raw: &str) -> Option<ParsedSlot<'_>> {
    let (encode, rest) = if let Some(r) = raw.strip_prefix("enc:") {
        (SlotEncode::UriComponent, r)
    } else if let Some(r) = raw.strip_prefix("json:") {
        (SlotEncode::JsonString, r)
    } else {
        (SlotEncode::Raw, raw)
    };
    let (kind, after_kind) = if let Some(r) = rest.strip_prefix("prop:") {
        (SlotKind::Prop, r)
    } else if let Some(r) = rest.strip_prefix("param:") {
        (SlotKind::Param, r)
    } else if let Some(r) = rest.strip_prefix("search:") {
        (SlotKind::Search, r)
    } else if let Some(r) = rest.strip_prefix("storage:") {
        (SlotKind::Storage, r)
    } else {
        return None;
    };
    let (key, default) = match after_kind.find('=') {
        Some(idx) => (&after_kind[..idx], Some(&after_kind[idx + 1..])),
        None => (after_kind, None),
    };
    if key.is_empty() {
        return None;
    }
    Some(ParsedSlot {
        kind,
        key,
        encode,
        default,
    })
}

fn lookup_kv<'a>(map: &'a [(String, String)], key: &str) -> Option<&'a str> {
    map.iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.as_str())
        .filter(|v| !v.is_empty())
}

pub(crate) fn lookup_slot<'a>(
    slot: &ParsedSlot<'a>,
    params: &'a [(String, String)],
    props: &'a [(String, String)],
    storage: &'a [(String, String)],
) -> Option<&'a str> {
    let found = match slot.kind {
        SlotKind::Prop => lookup_kv(props, slot.key),
        SlotKind::Param => lookup_kv(params, &format!("params.{}", slot.key)).or_else(|| {
            if lookup_kv(params, &format!("search.{}", slot.key)).is_some() {
                None
            } else {
                lookup_kv(params, slot.key)
            }
        }),
        SlotKind::Search => lookup_kv(params, &format!("search.{}", slot.key)).or_else(|| {
            if lookup_kv(params, &format!("params.{}", slot.key)).is_some() {
                None
            } else {
                lookup_kv(params, slot.key)
            }
        }),
        SlotKind::Storage => lookup_kv(storage, slot.key),
    };
    found.or_else(|| slot.default.filter(|d| !d.is_empty()))
}

/// JS `encodeURIComponent`-identical UTF-8 percent encoding.
pub fn encode_uri_component(input: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(input.len());
    for &b in input.as_bytes() {
        let keep = matches!(
            b,
            b'A'..=b'Z'
                | b'a'..=b'z'
                | b'0'..=b'9'
                | b'-'
                | b'_'
                | b'.'
                | b'!'
                | b'~'
                | b'*'
                | b'\''
                | b'('
                | b')'
        );
        if keep {
            out.push(b as char);
        } else {
            out.push('%');
            out.push(HEX[(b >> 4) as usize] as char);
            out.push(HEX[(b & 0x0F) as usize] as char);
        }
    }
    out
}

/// JS `JSON.stringify(input).slice(1, -1)`-identical escaping for JSON string body slots.
pub fn encode_json_string(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{0008}' => out.push_str("\\b"),
            '\u{000C}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                use std::fmt::Write;
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out
}

pub(crate) fn has_crlf_or_nul(s: &str) -> bool {
    s.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0)
}

fn has_nul(s: &str) -> bool {
    s.bytes().any(|b| b == 0)
}

pub(crate) fn is_valid_header_name(name: &str) -> bool {
    !name.is_empty()
        && name.bytes().all(|b| {
            matches!(
                b,
                b'!' | b'#' | b'$' | b'%' | b'&' | b'\'' | b'*' | b'+' | b'-' | b'.' | b'^'
                    | b'_' | b'`' | b'|' | b'~' | b'0'..=b'9' | b'A'..=b'Z' | b'a'..=b'z'
            )
        })
}

/// Returns true if `host` is a loopback or Android emulator loopback host.
pub fn is_loopback_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "localhost" | "127.0.0.1" | "[::1]" | "::1" | "10.0.2.2"
    )
}

/// Canonicalize an `http(s)://` URL: lowercase scheme & host, strip default port (`:443`/`:80`),
/// ensure `/` path when empty. Rejects whitespace, control chars, userinfo (`@` in authority),
/// and non-http(s) schemes.
pub fn canonicalize_url(raw: &str, allow_http: bool) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.bytes().any(|b| b <= 0x20 || b == 0x7F) {
        return None;
    }
    let (scheme, after_scheme) = if let Some(r) = raw.strip_prefix("https://") {
        ("https", r)
    } else if let Some(r) = raw.strip_prefix("HTTPS://") {
        ("https", r)
    } else if let Some(r) = raw.strip_prefix("http://") {
        ("http", r)
    } else if let Some(r) = raw.strip_prefix("HTTP://") {
        ("http", r)
    } else {
        // Handle mixed-case scheme
        let sep = raw.find("://")?;
        let s = raw[..sep].to_ascii_lowercase();
        if s == "https" {
            ("https", &raw[sep + 3..])
        } else if s == "http" {
            ("http", &raw[sep + 3..])
        } else {
            return None;
        }
    };

    let auth_end = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let authority = &after_scheme[..auth_end];
    let rest = &after_scheme[auth_end..];
    if authority.is_empty() || authority.contains('@') {
        return None;
    }

    let (host_raw, port_opt): (&str, Option<&str>) = if authority.starts_with('[') {
        let close = authority.find(']')?;
        let h = &authority[..=close];
        let rem = &authority[close + 1..];
        if rem.is_empty() {
            (h, None)
        } else if let Some(p) = rem.strip_prefix(':') {
            (h, Some(p))
        } else {
            return None;
        }
    } else if let Some(colon) = authority.rfind(':') {
        (&authority[..colon], Some(&authority[colon + 1..]))
    } else {
        (authority, None)
    };

    if host_raw.is_empty() {
        return None;
    }
    let host_lower = host_raw.to_ascii_lowercase();

    if scheme == "http" && !allow_http && !is_loopback_host(&host_lower) {
        return None;
    }

    let default_port = if scheme == "https" { 443u16 } else { 80u16 };
    let port_str = match port_opt {
        None | Some("") => None,
        Some(p) => {
            if !p.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            let num: u16 = p.parse().ok()?;
            if num == default_port {
                None
            } else {
                Some(num)
            }
        }
    };

    let mut out = String::with_capacity(raw.len() + 1);
    out.push_str(scheme);
    out.push_str("://");
    out.push_str(&host_lower);
    if let Some(p) = port_str {
        out.push(':');
        out.push_str(&p.to_string());
    }
    if rest.is_empty() {
        out.push('/');
    } else if rest.starts_with('?') || rest.starts_with('#') {
        out.push('/');
        out.push_str(rest);
    } else {
        out.push_str(rest);
    }
    Some(out)
}

/// True if the URL template's scheme or authority (anything before the first `/`, `?`, or `#`
/// after `://`, or at byte 0 if template begins with `${`) contains any placeholder.
pub(crate) fn url_has_dynamic_origin(template: &str) -> bool {
    if template.starts_with("${") {
        return true;
    }
    let Some(scheme_end) = template.find("://") else {
        return template.contains("${");
    };
    if template[..scheme_end].contains("${") {
        return true;
    }
    let after_scheme = &template[scheme_end + 3..];
    let origin_end = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    after_scheme[..origin_end].contains("${")
}

pub(crate) fn is_auth_header_name(lower: &str) -> bool {
    matches!(
        lower,
        "authorization" | "cookie" | "proxy-authorization" | "auth" | "x-api-key" | "x-auth-token"
    )
}

fn template_uses_storage(s: &str) -> bool {
    let mut rest = s;
    while let Some(start) = rest.find("${") {
        let after = &rest[start + 2..];
        let Some(end) = after.find('}') else {
            break;
        };
        if let Some(slot) = parse_slot(&after[..end]) {
            if slot.kind == SlotKind::Storage {
                return true;
            }
        }
        rest = &after[end + 1..];
    }
    false
}

/// True if `spec` references any `storage:` slot in URL, headers, body, or `require`.
fn spec_uses_storage(spec: &PrefetchSpec) -> bool {
    template_uses_storage(&spec.url)
        || spec.headers.iter().any(|(_, v)| template_uses_storage(v))
        || spec.body.as_deref().is_some_and(template_uses_storage)
        || spec.require.iter().any(|r| r.starts_with("storage:"))
}

/// True if `spec` interpolates any dynamic slot inside an auth-bearing header
/// (including `${prop:...}` in `Authorization` / `Auth` / `X-Api-Key` / `Cookie`).
fn spec_has_dynamic_auth_header(spec: &PrefetchSpec) -> bool {
    spec.headers.iter().any(|(k, v)| {
        let lk = k.trim().to_ascii_lowercase();
        is_auth_header_name(&lk) && v.contains("${")
    })
}

fn is_in_url_path(prefix_so_far: &str) -> bool {
    let Some(scheme_end) = prefix_so_far.find("://") else {
        return false;
    };
    let after_scheme = &prefix_so_far[scheme_end + 3..];
    after_scheme.contains('/') && !after_scheme.contains('?') && !after_scheme.contains('#')
}

fn is_in_url_scheme_or_authority(prefix_so_far: &str) -> bool {
    let Some(scheme_end) = prefix_so_far.find("://") else {
        return true;
    };
    let after_scheme = &prefix_so_far[scheme_end + 3..];
    !after_scheme.contains(['/', '?', '#'])
}

fn has_path_traversal_chars(val: &str) -> bool {
    val == "."
        || val == ".."
        || val.contains('/')
        || val.contains('\\')
        || val.contains('?')
        || val.contains('#')
        || val.contains('%')
        || val.contains("..")
}

fn url_has_dot_path_segment(url: &str) -> bool {
    let Some(scheme_end) = url.find("://") else {
        return false;
    };
    let after_scheme = &url[scheme_end + 3..];
    let Some(path_start) = after_scheme.find('/') else {
        return false;
    };
    let path_and_more = &after_scheme[path_start + 1..];
    let path_end = path_and_more
        .find(['?', '#'])
        .unwrap_or(path_and_more.len());
    path_and_more[..path_end]
        .split('/')
        .any(|seg| seg == "." || seg == "..")
}

pub(crate) fn interpolate_template(
    template: &str,
    params: &[(String, String)],
    props: &[(String, String)],
    storage: &[(String, String)],
    kind: TemplateKind,
    allow_http: bool,
) -> Option<String> {
    if kind == TemplateKind::Body {
        if has_nul(template) {
            return None;
        }
    } else if has_crlf_or_nul(template) {
        return None;
    }
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    let mut interpolated_path_slot = false;
    while let Some(start) = rest.find("${") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        let end = after.find('}')?;
        let token = &after[..end];
        let slot = parse_slot(token)?;
        let val = lookup_slot(&slot, params, props, storage)?;
        if kind == TemplateKind::Body {
            if has_nul(val) {
                return None;
            }
        } else if has_crlf_or_nul(val) {
            return None;
        }
        if kind == TemplateKind::Url && out.is_empty() && slot.encode == SlotEncode::Raw {
            // Origin position: must be a clean http(s) origin without query/fragment/userinfo/whitespace.
            if val
                .bytes()
                .any(|b| b <= 0x20 || b == 0x7F || b == b'?' || b == b'#' || b == b'@')
            {
                return None;
            }
            let trimmed = val.trim_end_matches('/');
            // Validate origin scheme & host via canonicalize_url.
            let _ = canonicalize_url(trimmed, allow_http)?;
            out.push_str(trimmed);
        } else if kind == TemplateKind::Url && is_in_url_scheme_or_authority(&out) {
            // Mid-scheme or mid-authority placeholder: never permit delimiters that redirect authority.
            if val.bytes().any(|b| {
                b <= 0x20
                    || b == 0x7F
                    || matches!(b, b'/' | b'\\' | b'?' | b'#' | b'@' | b'%')
            }) {
                return None;
            }
            match slot.encode {
                SlotEncode::Raw => out.push_str(val),
                SlotEncode::UriComponent => out.push_str(&encode_uri_component(val)),
                SlotEncode::JsonString => return None,
            }
        } else {
            let in_path = kind == TemplateKind::Url && is_in_url_path(&out);
            if in_path {
                interpolated_path_slot = true;
            }
            match slot.encode {
                SlotEncode::UriComponent => {
                    if in_path && (val == "." || val == "..") {
                        return None;
                    }
                    out.push_str(&encode_uri_component(val));
                }
                SlotEncode::JsonString => {
                    if kind == TemplateKind::Url {
                        return None;
                    }
                    out.push_str(&encode_json_string(val));
                }
                SlotEncode::Raw => {
                    if kind == TemplateKind::Url {
                        if val.bytes().any(|b| b <= 0x20 || b == 0x7F) {
                            return None;
                        }
                        if in_path && has_path_traversal_chars(val) {
                            return None;
                        }
                    }
                    out.push_str(val);
                }
            }
        }
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    if interpolated_path_slot && url_has_dot_path_segment(&out) {
        return None;
    }
    Some(out)
}

pub(crate) fn collect_keys_from_template(template: &str, out: &mut PrefetchInputKeys) {
    let mut rest = template;
    while let Some(start) = rest.find("${") {
        let after = &rest[start + 2..];
        let Some(end) = after.find('}') else {
            break;
        };
        if let Some(slot) = parse_slot(&after[..end]) {
            match slot.kind {
                SlotKind::Prop => out.props.push(slot.key.to_string()),
                SlotKind::Storage => out.storage.push(slot.key.to_string()),
                SlotKind::Param | SlotKind::Search => {}
            }
        }
        rest = &after[end + 1..];
    }
}

/// Collect unique, sorted `prop:` and `storage:` key names referenced by `specs`.
pub fn collect_input_keys(specs: &[PrefetchSpec]) -> PrefetchInputKeys {
    let mut out = PrefetchInputKeys::default();
    for spec in specs {
        collect_keys_from_template(&spec.url, &mut out);
        for (_, v) in &spec.headers {
            collect_keys_from_template(v, &mut out);
        }
        if let Some(body) = &spec.body {
            collect_keys_from_template(body, &mut out);
        }
        for req in &spec.require {
            if let Some(k) = req.strip_prefix("prop:") {
                if !k.is_empty() {
                    out.props.push(k.to_string());
                }
            } else if let Some(k) = req.strip_prefix("storage:") {
                if !k.is_empty() {
                    out.storage.push(k.to_string());
                }
            }
        }
    }
    out.props.sort();
    out.props.dedup();
    out.storage.sort();
    out.storage.dedup();
    out
}

/// Resolve one `PrefetchSpec` fail-closed.
pub fn resolve_spec(
    spec: &PrefetchSpec,
    params: &[(String, String)],
    props: &[(String, String)],
    storage: &[(String, String)],
    allow_http: bool,
) -> Option<ResolvedPrefetch> {
    let method = match spec.method.trim().to_ascii_uppercase().as_str() {
        "GET" => "GET".to_string(),
        "HEAD" => "HEAD".to_string(),
        "POST" => "POST".to_string(),
        _ => return None,
    };

    if method != "POST" && spec.body.as_deref().is_some_and(|b| !b.is_empty()) {
        return None;
    }

    let credentials = match spec.credentials.as_deref() {
        Some("include") => "include".to_string(),
        Some("omit") => "omit".to_string(),
        _ => "same-origin".to_string(),
    };

    // Security invariant: never attach `${storage:...}`, dynamic auth headers, or `credentials: "include"` to a dynamic origin.
    if url_has_dynamic_origin(&spec.url)
        && (spec_uses_storage(spec) || spec_has_dynamic_auth_header(spec) || credentials == "include")
    {
        return None;
    }

    for req in &spec.require {
        let slot = parse_slot(req)?;
        lookup_slot(&slot, params, props, storage)?;
    }

    let raw_url = interpolate_template(
        &spec.url,
        params,
        props,
        storage,
        TemplateKind::Url,
        allow_http,
    )?;
    let url = canonicalize_url(&raw_url, allow_http)?;

    let mut headers: Vec<(String, String)> = Vec::with_capacity(spec.headers.len());
    let mut sensitive_headers: Vec<String> = Vec::new();
    for (k, v) in &spec.headers {
        let lower = k.trim().to_ascii_lowercase();
        if !is_valid_header_name(&lower) {
            return None;
        }
        let resolved_val =
            interpolate_template(v, params, props, storage, TemplateKind::Header, allow_http)?;
        if has_crlf_or_nul(&resolved_val) {
            return None;
        }
        if is_auth_header_name(&lower) || template_uses_storage(v) {
            sensitive_headers.push(lower.clone());
        }
        if let Some(existing) = headers.iter_mut().find(|(ek, _)| *ek == lower) {
            existing.1 = resolved_val;
        } else {
            headers.push((lower, resolved_val));
        }
    }
    sensitive_headers.sort();
    sensitive_headers.dedup();

    let body = match spec.body.as_deref() {
        Some(raw_body) if !raw_body.is_empty() => {
            let resolved_body = interpolate_template(
                raw_body,
                params,
                props,
                storage,
                TemplateKind::Body,
                allow_http,
            )?;
            if resolved_body.len() > MAX_PREFETCH_BODY_BYTES {
                return None;
            }
            if resolved_body.is_empty() {
                None
            } else {
                Some(resolved_body)
            }
        }
        _ => None,
    };

    let ttl_ms = if spec.ttl_ms == 0 {
        DEFAULT_TTL_MS
    } else {
        spec.ttl_ms.clamp(MIN_TTL_MS, MAX_TTL_MS)
    };

    Some(ResolvedPrefetch {
        method,
        url,
        headers,
        body,
        credentials,
        ttl_ms,
        sensitive_headers,
        token_refresh: None,
    })
}
