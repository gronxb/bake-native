//! Screen parameter filtering, collision-free Frame-0 merging, and JSON serialization.

use super::json::parse_flat_json_params;
use super::ResolvedScreen;

/// Filter launch parameters according to `ResolvedScreen.allow_params` and `allowed_params`.
pub fn filter_screen_params(
    params: &[(String, String)],
    allow_params: bool,
    allowed_params: Option<&[String]>,
) -> Vec<(String, String)> {
    if !allow_params || params.is_empty() {
        return Vec::new();
    }
    match allowed_params {
        Some(allowlist) => params
            .iter()
            .filter(|(k, _)| allowlist.iter().any(|a| a == k))
            .cloned()
            .collect(),
        None => params.to_vec(),
    }
}

/// Build the unified, collision-free Frame-0 parameter list from `ResolvedScreen` and raw query params:
/// - Extracted path `$param`s -> `("params.<k>", v)`
/// - Allowlisted query params (`allowed_search`, or legacy `allowed_params` when `allowed_search` is absent)
///   -> `("search.<k>", v)` AND legacy `("<k>", v)` for `bakedParam(k)` compatibility.
/// Never leaks params on cold launch or `notFound` (`allow_params == false`).
pub fn build_frame_params(
    resolved: &ResolvedScreen,
    raw_query_params: &[(String, String)],
) -> Vec<(String, String)> {
    if !resolved.allow_params {
        return Vec::new();
    }
    let mut out: Vec<(String, String)> = Vec::new();
    let mut upsert = |k: String, v: String| {
        if let Some(existing) = out.iter_mut().find(|(ek, _)| *ek == k) {
            existing.1 = v;
        } else {
            out.push((k, v));
        }
    };

    // 1. Path `$param` segments (`route.params.*`)
    for (k, v) in &resolved.path_params {
        upsert(format!("params.{k}"), v.clone());
    }

    // 2. Query parameters (`route.search.*` + legacy unprefixed key for `bakedParam`)
    if !raw_query_params.is_empty() {
        let query_allow = resolved.allowed_search.as_deref().or_else(|| {
            if resolved.path_params.is_empty() {
                resolved.allowed_params.as_deref()
            } else {
                Some(&[])
            }
        });
        for (k, v) in raw_query_params {
            let allowed = match query_allow {
                Some(list) => list.iter().any(|a| a == k),
                None => true,
            };
            if allowed {
                upsert(format!("search.{k}"), v.clone());
                upsert(k.clone(), v.clone());
            }
        }
    }

    out
}

/// Parse structured launch screen parameters from a flat JSON object (`{"title":"Kyoto","imageUrl":"..."}`).
/// Non-string scalars are stringified; invalid JSON fails closed to an empty list.
pub fn parse_screen_params_json(input: &str) -> Vec<(String, String)> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    parse_flat_json_params(trimmed).unwrap_or_default()
}

/// Serialize key-value screen parameters into a JSON object string for `globalThis.__bnScreenParams`.
pub fn params_to_json(params: &[(String, String)]) -> String {
    let mut out = String::from("{");
    for (idx, (k, v)) in params.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        push_json_string(&mut out, k);
        out.push(':');
        push_json_string(&mut out, v);
    }
    out.push('}');
    out
}

fn push_json_string(out: &mut String, s: &str) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{0008}' => out.push_str("\\b"),
            '\u{000C}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_resolved(allow_params: bool) -> ResolvedScreen {
        ResolvedScreen {
            screen: Some("/photo".into()),
            group: None,
            frame_rel_path: Some("frames/photo.baked".into()),
            allow_params,
            allowed_params: Some(vec!["title".into()]),
            allowed_search: None,
            path_params: Vec::new(),
            ..ResolvedScreen::default()
        }
    }

    #[test]
    fn filter_screen_params_respects_allow_flag_and_allowlist() {
        let params = vec![
            ("title".into(), "Kyoto".into()),
            ("secret".into(), "no".into()),
        ];
        assert!(filter_screen_params(&params, false, None).is_empty());
        assert_eq!(filter_screen_params(&params, true, None), params);
        assert_eq!(
            filter_screen_params(&params, true, Some(&["title".into()])),
            vec![("title".into(), "Kyoto".into())]
        );
    }

    #[test]
    fn build_frame_params_blocks_when_disallowed_and_falls_back_to_legacy_allowlist() {
        let query = vec![
            ("title".into(), "Kyoto".into()),
            ("blocked".into(), "x".into()),
        ];
        assert!(build_frame_params(&sample_resolved(false), &query).is_empty());

        let merged = build_frame_params(&sample_resolved(true), &query);
        assert_eq!(
            merged,
            vec![
                ("search.title".into(), "Kyoto".into()),
                ("title".into(), "Kyoto".into()),
            ]
        );
    }

    #[test]
    fn parses_and_serializes_json_params_with_escaping() {
        let parsed = parse_screen_params_json(
            r#"{"title":"Kyoto","count":42,"ok":true,"off":false,"nil":null,"nested":{"a":1},"title":"Osaka"}"#,
        );
        assert_eq!(
            parsed,
            vec![
                ("title".into(), "Osaka".into()),
                ("count".into(), "42".into()),
                ("ok".into(), "true".into()),
                ("off".into(), "false".into()),
            ]
        );
        assert!(parse_screen_params_json("   ").is_empty());
        assert!(parse_screen_params_json("{bad").is_empty());
        assert!(parse_screen_params_json(r#"{"a":1} trailing"#).is_empty());

        let encoded = params_to_json(&[
            ("quote".into(), "\"\\\n\t\x01".into()),
            ("city".into(), "Kyoto".into()),
        ]);
        assert_eq!(
            encoded,
            r#"{"quote":"\"\\\n\t\u0001","city":"Kyoto"}"#
        );
    }
}
