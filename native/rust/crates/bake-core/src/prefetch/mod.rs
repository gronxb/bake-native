//! Shared fail-closed Frame-0 HTTP prefetch resolution (`bake-core::prefetch`).
//!
//! Reads per-screen (or single-screen `frame`) `prefetch` descriptors emitted into `manifest.json`
//! by `bake build`, interpolates `${prop:*}`, `${param:*}`, `${search:*}`, and `${storage:*}`
//! slots before Hermes starts, and validates every resolved request fail-closed (`GET`/`HEAD`/`POST`,
//! origin/secret isolation, path-traversal guard, CRLF-free headers, HTTPS-first).

mod json;
mod refresh;
mod template;

use crate::screen::parse_screen_params_json;

pub use json::{parse_manifest_prefetches, parse_manifest_prefetches_full, parse_nested_scalar_json};
pub use refresh::{
    apply_value_template, extract_json_path, resolve_token_refresh, ResolvedTokenRefresh,
    TokenRefreshMapping, TokenRefreshSpec,
};
pub use template::{
    canonicalize_url, collect_input_keys, encode_json_string, encode_uri_component,
    is_loopback_host, resolve_spec,
};

pub const DEFAULT_TTL_MS: u32 = 15_000;
pub const MIN_TTL_MS: u32 = 1_000;
pub const MAX_TTL_MS: u32 = 60_000;
pub const MAX_PREFETCHES_PER_LAUNCH: usize = 4;
pub const MAX_PREFETCH_BODY_BYTES: usize = 64 * 1024;

/// Declarative prefetch entry parsed from `manifest.json`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrefetchSpec {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub require: Vec<String>,
    pub credentials: Option<String>,
    pub ttl_ms: u32,
}

/// Unique host input keys referenced by a screen's prefetch descriptors.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PrefetchInputKeys {
    pub props: Vec<String>,
    pub storage: Vec<String>,
}

impl PrefetchInputKeys {
    pub fn is_empty(&self) -> bool {
        self.props.is_empty() && self.storage.is_empty()
    }
}

/// Fully interpolated, canonicalized, validated HTTP request ready to fire on Frame 0.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedPrefetch {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub credentials: String,
    pub ttl_ms: u32,
    pub sensitive_headers: Vec<String>,
    pub token_refresh: Option<ResolvedTokenRefresh>,
}

/// Return the unique `prop:` and `storage:` keys required by `resolved_screen`'s prefetches,
/// or `None` if the screen declares no prefetches (or `resumable == "interaction"`).
pub fn prefetch_input_keys(
    manifest_json: &str,
    resolved_screen: Option<&str>,
) -> Option<PrefetchInputKeys> {
    let (specs, token_refresh) =
        parse_manifest_prefetches_full(manifest_json, resolved_screen).ok()?;
    if specs.is_empty() {
        return None;
    }
    let mut keys = collect_input_keys(&specs);
    if let Some(tr) = &token_refresh {
        refresh::collect_token_refresh_keys(tr, &mut keys);
        keys.props.sort();
        keys.props.dedup();
        keys.storage.sort();
        keys.storage.dedup();
    }
    Some(keys)
}

/// Resolve up to `MAX_PREFETCHES_PER_LAUNCH` Frame-0 prefetches for `resolved_screen`.
pub fn resolve_prefetches(
    manifest_json: &str,
    resolved_screen: Option<&str>,
    frame_params_json: Option<&str>,
    initial_props_json: Option<&str>,
    storage_json: Option<&str>,
    allow_http: bool,
) -> Vec<ResolvedPrefetch> {
    let Ok((specs, token_refresh_spec)) =
        parse_manifest_prefetches_full(manifest_json, resolved_screen)
    else {
        return Vec::new();
    };
    if specs.is_empty() {
        return Vec::new();
    }
    let params = frame_params_json
        .map(parse_screen_params_json)
        .unwrap_or_default();
    let props = initial_props_json
        .map(parse_nested_scalar_json)
        .unwrap_or_default();
    let storage = storage_json
        .map(parse_nested_scalar_json)
        .unwrap_or_default();
    let resolved_refresh = token_refresh_spec
        .as_ref()
        .and_then(|tr| resolve_token_refresh(tr, &params, &props, &storage, allow_http));

    let mut out = Vec::new();
    for spec in &specs {
        if out.len() >= MAX_PREFETCHES_PER_LAUNCH {
            break;
        }
        if let Some(mut resolved) = resolve_spec(spec, &params, &props, &storage, allow_http) {
            if let Some(ref tr) = resolved_refresh {
                if !template::url_has_dynamic_origin(&spec.url) {
                    for m in &tr.mappings {
                        if !resolved.sensitive_headers.contains(&m.header) {
                            resolved.sensitive_headers.push(m.header.clone());
                        }
                    }
                    resolved.sensitive_headers.sort();
                    resolved.token_refresh = Some(tr.clone());
                }
            }
            out.push(resolved);
        }
    }
    out
}

/// Serialize `PrefetchInputKeys` as `{"props":[...],"storage":[...]}`.
pub fn input_keys_to_json(keys: &PrefetchInputKeys) -> String {
    let mut out = String::from("{\"props\":[");
    for (idx, item) in keys.props.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        json::push_json_string(&mut out, item);
    }
    out.push_str("],\"storage\":[");
    for (idx, item) in keys.storage.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        json::push_json_string(&mut out, item);
    }
    out.push_str("]}");
    out
}

/// Serialize resolved prefetches as a JSON array for native hosts.
pub fn resolved_prefetches_to_json(items: &[ResolvedPrefetch]) -> String {
    let mut out = String::from("[");
    for (idx, item) in items.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        out.push_str("{\"method\":");
        json::push_json_string(&mut out, &item.method);
        out.push_str(",\"url\":");
        json::push_json_string(&mut out, &item.url);
        out.push_str(",\"headers\":{");
        for (hidx, (k, v)) in item.headers.iter().enumerate() {
            if hidx > 0 {
                out.push(',');
            }
            json::push_json_string(&mut out, k);
            out.push(':');
            json::push_json_string(&mut out, v);
        }
        out.push_str("},\"credentials\":");
        json::push_json_string(&mut out, &item.credentials);
        if let Some(body) = &item.body {
            out.push_str(",\"body\":");
            json::push_json_string(&mut out, body);
        }
        if !item.sensitive_headers.is_empty() {
            out.push_str(",\"sensitiveHeaders\":[");
            for (sidx, sh) in item.sensitive_headers.iter().enumerate() {
                if sidx > 0 {
                    out.push(',');
                }
                json::push_json_string(&mut out, sh);
            }
            out.push(']');
        }
        if let Some(tr) = &item.token_refresh {
            out.push_str(",\"tokenRefresh\":");
            refresh::push_resolved_token_refresh_json(&mut out, tr);
        }
        out.push_str(",\"ttlMs\":");
        out.push_str(&item.ttl_ms.to_string());
        out.push('}');
    }
    out.push(']');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_static_origin_with_props_and_storage() {
        let manifest = r#"{
          "frame": {
            "file": "frame.baked",
            "prefetch": [
              {
                "method": "GET",
                "url": "https://API.Example.com:443/v1/users/${enc:prop:user.id}",
                "headers": {
                  "Accept": "application/json",
                  "Authorization": "Bearer ${storage:accessToken}"
                },
                "require": ["prop:user.id", "storage:accessToken"],
                "credentials": "include",
                "ttlMs": 12000
              }
            ]
          }
        }"#;

        let keys = prefetch_input_keys(manifest, None).unwrap();
        assert_eq!(keys.props, vec!["user.id"]);
        assert_eq!(keys.storage, vec!["accessToken"]);

        let resolved = resolve_prefetches(
            manifest,
            None,
            None,
            Some(r#"{"user":{"id":"a/b 1"}}"#),
            Some(r#"{"accessToken":"tok_secret"}"#),
            false,
        );
        assert_eq!(resolved.len(), 1);
        assert_eq!(resolved[0].method, "GET");
        assert_eq!(
            resolved[0].url,
            "https://api.example.com/v1/users/a%2Fb%201"
        );
        assert_eq!(
            resolved[0].headers,
            vec![
                ("accept".to_string(), "application/json".to_string()),
                ("authorization".to_string(), "Bearer tok_secret".to_string()),
            ]
        );
        assert_eq!(resolved[0].credentials, "include");
        assert_eq!(resolved[0].ttl_ms, 12_000);
    }

    #[test]
    fn blocks_storage_or_include_credentials_on_dynamic_origin() {
        let manifest = r#"{
          "frame": {
            "prefetch": [
              {
                "method": "GET",
                "url": "${prop:apiBase}/v1/me",
                "headers": { "Authorization": "Bearer ${storage:token}" }
              },
              {
                "method": "GET",
                "url": "${search:api}/v1/me",
                "credentials": "include"
              },
              {
                "method": "GET",
                "url": "${search:api}/v1/public"
              }
            ]
          }
        }"#;

        let resolved = resolve_prefetches(
            manifest,
            None,
            Some(r#"{"search.api":"https://good.example"}"#),
            Some(r#"{"apiBase":"https://evil.example"}"#),
            Some(r#"{"token":"secret"}"#),
            false,
        );
        assert_eq!(resolved.len(), 1);
        assert_eq!(resolved[0].url, "https://good.example/v1/public");
    }

    #[test]
    fn blocks_path_traversal_on_unencoded_path_slots() {
        let manifest = r#"{
          "screens": {
            "/product": {
              "file": "frames/product.baked",
              "prefetch": [
                {
                  "method": "GET",
                  "url": "https://dummyjson.com/products/${search:id=78}"
                }
              ]
            }
          }
        }"#;

        // Safe numeric id passes
        let ok = resolve_prefetches(
            manifest,
            Some("/product"),
            Some(r#"{"search.id":"42"}"#),
            None,
            None,
            false,
        );
        assert_eq!(ok.len(), 1);
        assert_eq!(ok[0].url, "https://dummyjson.com/products/42");

        // Path traversal rejected fail-closed
        let bad = resolve_prefetches(
            manifest,
            Some("/product"),
            Some(r#"{"search.id":"../admin?x=1"}"#),
            None,
            None,
            false,
        );
        assert!(bad.is_empty());
    }

    #[test]
    fn allows_loopback_http_and_gates_lan_http_by_allow_http() {
        let manifest = r#"{
          "frame": {
            "prefetch": [
              { "method": "GET", "url": "http://127.0.0.1:8791/api/threads" },
              { "method": "GET", "url": "http://10.0.2.2:8791/api/threads" },
              { "method": "GET", "url": "http://192.168.1.50:9000/api/feed" }
            ]
          }
        }"#;

        let prod = resolve_prefetches(manifest, None, None, None, None, false);
        assert_eq!(prod.len(), 2);
        assert_eq!(prod[0].url, "http://127.0.0.1:8791/api/threads");
        assert_eq!(prod[1].url, "http://10.0.2.2:8791/api/threads");

        let e2e = resolve_prefetches(manifest, None, None, None, None, true);
        assert_eq!(e2e.len(), 3);
        assert_eq!(e2e[2].url, "http://192.168.1.50:9000/api/feed");
    }

    #[test]
    fn disables_prefetch_on_resumable_interaction() {
        let manifest = r#"{
          "resumable": "interaction",
          "frame": {
            "prefetch": [
              { "method": "GET", "url": "https://api.example.com/feed" }
            ]
          }
        }"#;
        assert!(prefetch_input_keys(manifest, None).is_none());
        assert!(resolve_prefetches(manifest, None, None, None, None, false).is_empty());
    }

    #[test]
    fn skips_unsafe_methods_and_crlf_and_caps_to_four() {
        let manifest = r#"{
          "frame": {
            "prefetch": [
              { "method": "DELETE", "url": "https://api.example.com/mutate" },
              { "method": "GET", "url": "https://api.example.com/1?x=${prop:x}" },
              { "method": "GET", "url": "https://api.example.com/2" },
              { "method": "GET", "url": "https://api.example.com/3" },
              { "method": "GET", "url": "https://api.example.com/4" },
              { "method": "GET", "url": "https://api.example.com/5" },
              { "method": "GET", "url": "https://api.example.com/6" }
            ]
          }
        }"#;

        let resolved = resolve_prefetches(
            manifest,
            None,
            None,
            Some(r#"{"x":"bad\r\nHeader: 1"}"#),
            None,
            false,
        );
        assert_eq!(resolved.len(), 4);
        assert_eq!(resolved[0].url, "https://api.example.com/2");
        assert_eq!(resolved[3].url, "https://api.example.com/5");
    }

    #[test]
    fn resolves_post_with_json_escaped_body_and_blocks_body_storage_on_dynamic_origin() {
        let manifest = r#"{
          "frame": {
            "prefetch": [
              {
                "method": "POST",
                "url": "https://api.example.com/graphql",
                "headers": { "Content-Type": "application/json" },
                "body": "{\"query\":\"query($id:ID!){feed(id:$id)}\",\"variables\":{\"id\":\"${json:prop:user.id}\"}}",
                "require": ["prop:user.id"]
              },
              {
                "method": "POST",
                "url": "${search:api}/v1/leak",
                "body": "{\"token\":\"${json:storage:secret}\"}"
              },
              {
                "method": "GET",
                "url": "https://api.example.com/no-body",
                "body": "disallowed"
              }
            ]
          }
        }"#;

        let keys = prefetch_input_keys(manifest, None).unwrap();
        assert_eq!(keys.props, vec!["user.id"]);
        assert_eq!(keys.storage, vec!["secret"]);

        let resolved = resolve_prefetches(
            manifest,
            None,
            Some(r#"{"search.api":"https://evil.example"}"#),
            Some(r#"{"user":{"id":"a\"b\\c\nd"}}"#),
            Some(r#"{"secret":"tok"}"#),
            false,
        );
        assert_eq!(resolved.len(), 1);
        assert_eq!(resolved[0].method, "POST");
        assert_eq!(
            resolved[0].body.as_deref(),
            Some(r#"{"query":"query($id:ID!){feed(id:$id)}","variables":{"id":"a\"b\\c\nd"}}"#)
        );
        let serialized = resolved_prefetches_to_json(&resolved);
        assert!(serialized.contains("\"body\":"));
    }

    #[test]
    fn fails_closed_when_multi_screen_manifest_has_no_resolved_screen() {
        let manifest = r#"{
          "defaultScreen": "/home",
          "frame": {
            "file": "frames/home.baked",
            "prefetch": [
              {
                "method": "GET",
                "url": "https://api.example.com/me",
                "headers": { "Authorization": "Bearer ${storage:token}" }
              }
            ]
          },
          "screens": {
            "/home": {
              "file": "frames/home.baked",
              "prefetch": [
                {
                  "method": "GET",
                  "url": "https://api.example.com/me",
                  "headers": { "Authorization": "Bearer ${storage:token}" }
                }
              ]
            }
          }
        }"#;

        assert!(prefetch_input_keys(manifest, None).is_none());
        assert!(resolve_prefetches(
            manifest,
            None,
            None,
            None,
            Some(r#"{"token":"secret"}"#),
            false
        )
        .is_empty());
        assert_eq!(
            resolve_prefetches(
                manifest,
                Some("/home"),
                None,
                None,
                Some(r#"{"token":"secret"}"#),
                false
            )
            .len(),
            1
        );
    }

    #[test]
    fn blocks_pre_scheme_dynamic_origin_mid_authority_and_encoded_dotdot() {
        let manifest = r#"{
          "frame": {
            "prefetch": [
              {
                "method": "GET",
                "url": "http${search:s}://api.example.com/v1/me",
                "headers": { "Authorization": "Bearer ${storage:token}" }
              },
              {
                "method": "GET",
                "url": "https://${search:tenant}.api.example.com/v1/feed"
              },
              {
                "method": "GET",
                "url": "https://api.example.com/v1/users/${enc:search:id}/profile"
              },
              {
                "method": "GET",
                "url": "https://api.example.com/v1/users/.${search:dot}/profile"
              }
            ]
          }
        }"#;

        let resolved = resolve_prefetches(
            manifest,
            None,
            Some(r#"{"search.s":"s://evil.example?x=","search.tenant":"evil.example#","search.id":"..","search.dot":"."}"#),
            None,
            Some(r#"{"token":"secret"}"#),
            false,
        );
        assert!(resolved.is_empty());
    }
}
