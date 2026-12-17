//! Pure fail-closed cold-start token refresh resolution and JSON dot-path extraction
//! for Frame-0 prefetches (`manifest.json#prefetchTokenRefresh`).

use super::json::{parse_nested_scalar_json, push_json_string};
use super::template::{
    canonicalize_url, collect_keys_from_template, has_crlf_or_nul, interpolate_template,
    is_valid_header_name, lookup_slot, parse_slot, url_has_dynamic_origin, TemplateKind,
};
use super::{PrefetchInputKeys, MAX_PREFETCH_BODY_BYTES};

pub const MAX_TOKEN_REFRESH_MAPPINGS: usize = 4;

/// Maps a JSON field in the token refresh response to an outgoing prefetch header
/// (and optionally a storage key to persist back into `SecureStorage` / `KvStorage`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenRefreshMapping {
    pub json_path: String,
    pub header: String,
    pub value_template: String,
    pub storage_key: Option<String>,
}

/// Declarative cold-start token refresh spec parsed from `manifest.json#prefetchTokenRefresh`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenRefreshSpec {
    pub url: String,
    pub method: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub require: Vec<String>,
    pub mappings: Vec<TokenRefreshMapping>,
    pub when: String,
    pub on_failure: String,
}

/// Fully interpolated, validated token refresh request ready for native hosts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedTokenRefresh {
    pub url: String,
    pub method: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub mappings: Vec<TokenRefreshMapping>,
    pub when: String,
    pub on_failure: String,
}

pub(crate) fn collect_token_refresh_keys(spec: &TokenRefreshSpec, out: &mut PrefetchInputKeys) {
    collect_keys_from_template(&spec.url, out);
    for (_, v) in &spec.headers {
        collect_keys_from_template(v, out);
    }
    if let Some(body) = &spec.body {
        collect_keys_from_template(body, out);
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

/// Resolve `TokenRefreshSpec` fail-closed.
/// Security invariant: `url` MUST have a static origin (never dynamic origin) and HTTPS-first.
pub fn resolve_token_refresh(
    spec: &TokenRefreshSpec,
    params: &[(String, String)],
    props: &[(String, String)],
    storage: &[(String, String)],
    allow_http: bool,
) -> Option<ResolvedTokenRefresh> {
    if url_has_dynamic_origin(&spec.url) {
        return None;
    }
    let method = match spec.method.trim().to_ascii_uppercase().as_str() {
        "POST" => "POST".to_string(),
        "GET" => "GET".to_string(),
        _ => return None,
    };
    if method != "POST" && spec.body.as_deref().is_some_and(|b| !b.is_empty()) {
        return None;
    }
    let when = match spec.when.trim() {
        "" | "on401" => "on401".to_string(),
        "always" => "always".to_string(),
        _ => return None,
    };
    let on_failure = match spec.on_failure.trim() {
        "" | "useStoredHeaders" => "useStoredHeaders".to_string(),
        "skip" => "skip".to_string(),
        _ => return None,
    };
    if spec.mappings.is_empty() || spec.mappings.len() > MAX_TOKEN_REFRESH_MAPPINGS {
        return None;
    }
    let mut mappings = Vec::with_capacity(spec.mappings.len());
    for m in &spec.mappings {
        let jp = m.json_path.trim();
        let hdr = m.header.trim().to_ascii_lowercase();
        let tpl = if m.value_template.is_empty() {
            "{{value}}"
        } else {
            m.value_template.as_str()
        };
        if jp.is_empty()
            || !is_valid_header_name(&hdr)
            || has_crlf_or_nul(jp)
            || has_crlf_or_nul(tpl)
        {
            return None;
        }
        let storage_key = m
            .storage_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !has_crlf_or_nul(s))
            .map(str::to_owned);
        mappings.push(TokenRefreshMapping {
            json_path: jp.to_owned(),
            header: hdr,
            value_template: tpl.to_owned(),
            storage_key,
        });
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

    let mut headers = Vec::with_capacity(spec.headers.len());
    for (k, v) in &spec.headers {
        let lower = k.trim().to_ascii_lowercase();
        if !is_valid_header_name(&lower) {
            return None;
        }
        let val =
            interpolate_template(v, params, props, storage, TemplateKind::Header, allow_http)?;
        if has_crlf_or_nul(&val) {
            return None;
        }
        if let Some(existing) = headers.iter_mut().find(|(ek, _)| *ek == lower) {
            existing.1 = val;
        } else {
            headers.push((lower, val));
        }
    }

    let body = match spec.body.as_deref() {
        Some(raw_body) if !raw_body.is_empty() => {
            let resolved = interpolate_template(
                raw_body,
                params,
                props,
                storage,
                TemplateKind::Body,
                allow_http,
            )?;
            if resolved.len() > MAX_PREFETCH_BODY_BYTES {
                return None;
            }
            if resolved.is_empty() {
                None
            } else {
                Some(resolved)
            }
        }
        _ => None,
    };

    Some(ResolvedTokenRefresh {
        url,
        method,
        headers,
        body,
        mappings,
        when,
        on_failure,
    })
}

/// Extract a scalar string from a JSON object by dot-path (e.g. `"access_token"` or `"data.token"`).
/// Returns `None` if missing, empty, or contains CR/LF/NUL.
pub fn extract_json_path(json_body: &str, dot_path: &str) -> Option<String> {
    let key = dot_path.trim();
    if key.is_empty() {
        return None;
    }
    let scalars = parse_nested_scalar_json(json_body);
    scalars
        .into_iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v)
        .filter(|v| !v.is_empty() && !has_crlf_or_nul(v))
}

/// Format an outgoing header value from `value_template` (replacing `{{value}}`) fail-closed.
pub fn apply_value_template(template: &str, value: &str) -> Option<String> {
    if value.is_empty() || has_crlf_or_nul(value) || has_crlf_or_nul(template) {
        return None;
    }
    let out = if template.is_empty() {
        value.to_owned()
    } else if template.contains("{{value}}") {
        template.replace("{{value}}", value)
    } else {
        template.to_owned()
    };
    if out.is_empty() || has_crlf_or_nul(&out) {
        None
    } else {
        Some(out)
    }
}

pub(crate) fn push_resolved_token_refresh_json(out: &mut String, r: &ResolvedTokenRefresh) {
    out.push_str("{\"url\":");
    push_json_string(out, &r.url);
    out.push_str(",\"method\":");
    push_json_string(out, &r.method);
    out.push_str(",\"headers\":{");
    for (idx, (k, v)) in r.headers.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        push_json_string(out, k);
        out.push(':');
        push_json_string(out, v);
    }
    out.push('}');
    if let Some(body) = &r.body {
        out.push_str(",\"body\":");
        push_json_string(out, body);
    }
    out.push_str(",\"when\":");
    push_json_string(out, &r.when);
    out.push_str(",\"onFailure\":");
    push_json_string(out, &r.on_failure);
    out.push_str(",\"mappings\":[");
    for (idx, m) in r.mappings.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        out.push_str("{\"jsonPath\":");
        push_json_string(out, &m.json_path);
        out.push_str(",\"header\":");
        push_json_string(out, &m.header);
        out.push_str(",\"valueTemplate\":");
        push_json_string(out, &m.value_template);
        if let Some(sk) = &m.storage_key {
            out.push_str(",\"storageKey\":");
            push_json_string(out, sk);
        }
        out.push('}');
    }
    out.push_str("]}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_nested_json_path_and_applies_template() {
        let body = r#"{"data":{"access_token":"tok_new_123"},"expires_in":3600}"#;
        let tok = extract_json_path(body, "data.access_token").unwrap();
        assert_eq!(tok, "tok_new_123");
        assert_eq!(
            apply_value_template("Bearer {{value}}", &tok).as_deref(),
            Some("Bearer tok_new_123")
        );
        // CRLF injection rejected fail-closed
        assert!(extract_json_path(r#"{"t":"bad\r\nX: 1"}"#, "t").is_none());
    }

    #[test]
    fn rejects_dynamic_origin_token_refresh_and_resolves_static_refresh() {
        let dyn_spec = TokenRefreshSpec {
            url: "${search:api}/oauth/token".into(),
            method: "POST".into(),
            headers: vec![],
            body: Some(r#"{"rt":"${json:storage:secure:rt}"}"#.into()),
            require: vec!["storage:secure:rt".into()],
            mappings: vec![TokenRefreshMapping {
                json_path: "access_token".into(),
                header: "Authorization".into(),
                value_template: "Bearer {{value}}".into(),
                storage_key: Some("secure:accessToken".into()),
            }],
            when: "on401".into(),
            on_failure: "useStoredHeaders".into(),
        };
        assert!(resolve_token_refresh(
            &dyn_spec,
            &[("search.api".into(), "https://evil.example".into())],
            &[],
            &[("secure:rt".into(), "ref_1".into())],
            false
        )
        .is_none());

        let static_spec = TokenRefreshSpec {
            url: "https://auth.example.com/oauth/token".into(),
            ..dyn_spec
        };
        let resolved = resolve_token_refresh(
            &static_spec,
            &[],
            &[],
            &[("secure:rt".into(), "ref\"1".into())],
            false,
        )
        .unwrap();
        assert_eq!(resolved.url, "https://auth.example.com/oauth/token");
        assert_eq!(resolved.body.as_deref(), Some(r#"{"rt":"ref\"1"}"#));
        assert_eq!(resolved.mappings[0].header, "authorization");
        assert_eq!(resolved.when, "on401");
    }
}
