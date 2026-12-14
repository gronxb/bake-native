//! Screen ID validation, `.baked` path safety checks, and route pattern matching.

/// Validates a URL/filename-safe launch screen ID matching `^[a-z0-9][a-z0-9_-]*$`.
pub fn is_valid_screen_id(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.is_empty() {
        return false;
    }
    if !matches!(bytes[0], b'a'..=b'z' | b'0'..=b'9') {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|&b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'_' | b'-'))
}

/// Validates that a relative `.baked` path stays inside the bundle directory.
pub fn is_safe_frame_rel_path(path: &str) -> bool {
    if path.is_empty()
        || path.starts_with('/')
        || path.contains('\\')
        || path.contains(':')
        || path.contains('\0')
        || !path.ends_with(".baked")
    {
        return false;
    }
    for seg in path.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return false;
        }
    }
    true
}

pub(super) fn normalize_opt(s: Option<&str>) -> Option<&str> {
    s.map(str::trim).filter(|v| !v.is_empty())
}

/// Split an incoming explicit screen/path string into safe segments (`"/thread/42"` -> `["thread", "42"]`).
/// Returns `None` on empty, control chars, backslashes, `.` / `..`, or empty middle segments.
pub(super) fn split_request_path(raw: &str) -> Option<Vec<&str>> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.contains('\\')
        || trimmed.contains('\0')
        || trimmed.bytes().any(|b| b < 0x20)
    {
        return None;
    }
    if trimmed == "/" {
        return Some(Vec::new());
    }
    let mut inner = trimmed;
    if let Some(rest) = inner.strip_prefix('/') {
        inner = rest;
    }
    if let Some(rest) = inner.strip_suffix('/') {
        inner = rest;
    }
    if inner.is_empty() {
        return Some(Vec::new());
    }
    let mut segs = Vec::new();
    for seg in inner.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return None;
        }
        segs.push(seg);
    }
    Some(segs)
}

fn split_pattern_key(key: &str) -> Vec<&str> {
    let inner = key.trim_matches('/');
    if inner.is_empty() {
        return Vec::new();
    }
    inner.split('/').collect()
}

pub(super) struct PatternMatch {
    pub(super) static_count: usize,
    pub(super) static_mask: Vec<u8>,
    pub(super) params: Vec<(String, String)>,
}

pub(super) fn match_pattern(pattern_key: &str, req_segs: &[&str]) -> Option<PatternMatch> {
    let pat_segs = split_pattern_key(pattern_key);
    if pat_segs.len() != req_segs.len() {
        return None;
    }
    let mut static_count = 0usize;
    let mut static_mask = Vec::with_capacity(pat_segs.len());
    let mut params = Vec::new();
    for (p, r) in pat_segs.iter().zip(req_segs.iter()) {
        if let Some(p_name) = p.strip_prefix('$') {
            if p_name.is_empty() {
                return None;
            }
            params.push((p_name.to_string(), (*r).to_string()));
            static_mask.push(0);
        } else if *p == *r {
            static_count += 1;
            static_mask.push(1);
        } else {
            return None;
        }
    }
    Some(PatternMatch {
        static_count,
        static_mask,
        params,
    })
}

pub(super) fn is_more_specific(a: &PatternMatch, b: &PatternMatch) -> bool {
    if a.static_count != b.static_count {
        return a.static_count > b.static_count;
    }
    for (x, y) in a.static_mask.iter().zip(b.static_mask.iter()) {
        if x != y {
            return x > y;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_screen_ids() {
        assert!(is_valid_screen_id("main"));
        assert!(is_valid_screen_id("screen_01-beta"));
        assert!(is_valid_screen_id("0"));
        assert!(!is_valid_screen_id(""));
        assert!(!is_valid_screen_id("-leading"));
        assert!(!is_valid_screen_id("_leading"));
        assert!(!is_valid_screen_id("Main"));
        assert!(!is_valid_screen_id("a/b"));
    }

    #[test]
    fn validates_safe_frame_rel_paths() {
        assert!(is_safe_frame_rel_path("frame.baked"));
        assert!(is_safe_frame_rel_path("frames/main.baked"));
        assert!(is_safe_frame_rel_path("frames/sub/thread__param_id.baked"));
        assert!(!is_safe_frame_rel_path(""));
        assert!(!is_safe_frame_rel_path("/abs/frame.baked"));
        assert!(!is_safe_frame_rel_path("../escape.baked"));
        assert!(!is_safe_frame_rel_path("frames/./main.baked"));
        assert!(!is_safe_frame_rel_path("frames//main.baked"));
        assert!(!is_safe_frame_rel_path("frames\\main.baked"));
        assert!(!is_safe_frame_rel_path("C:frame.baked"));
        assert!(!is_safe_frame_rel_path("frames/main.json"));
        assert!(!is_safe_frame_rel_path("frames/a\0b.baked"));
    }

    #[test]
    fn splits_request_paths_safely() {
        assert_eq!(split_request_path("/"), Some(vec![]));
        assert_eq!(split_request_path("/thread/42/"), Some(vec!["thread", "42"]));
        assert_eq!(split_request_path("  login  "), Some(vec!["login"]));
        assert_eq!(split_request_path(""), None);
        assert_eq!(split_request_path("   "), None);
        assert_eq!(split_request_path("/a//b"), None);
        assert_eq!(split_request_path("/a/../b"), None);
        assert_eq!(split_request_path("/a/./b"), None);
        assert_eq!(split_request_path("a\\b"), None);
        assert_eq!(split_request_path("/a\nb"), None);
    }

    #[test]
    fn matches_patterns_and_ranks_specificity() {
        let req = ["orgs", "acme", "settings"];
        let m_exact = match_pattern("/orgs/acme/settings", &req).unwrap();
        let m_mid_param = match_pattern("/orgs/$org/settings", &req).unwrap();
        let m_end_param = match_pattern("/orgs/acme/$tab", &req).unwrap();
        let m_first_param = match_pattern("/$kind/acme/settings", &req).unwrap();

        assert_eq!(m_mid_param.params, vec![("org".into(), "acme".into())]);
        assert!(is_more_specific(&m_exact, &m_mid_param));
        assert!(!is_more_specific(&m_mid_param, &m_exact));
        // Equal static count (2): earlier static segment wins (`static_mask` [1,1,0] > [1,0,1] > [0,1,1])
        assert!(is_more_specific(&m_end_param, &m_mid_param));
        assert!(is_more_specific(&m_mid_param, &m_first_param));
        assert!(!is_more_specific(&m_first_param, &m_mid_param));
        // Empty `$` parameter name is rejected
        assert!(match_pattern("/orgs/$/settings", &req).is_none());
    }
}
