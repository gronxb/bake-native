//! Value types, TTL clamping, and header matching rules for the Frame-0 HTTP prefetch store.

/// Maximum bytes buffered per unclaimed in-flight prefetch before discarding fail-closed.
pub const MAX_PREFETCH_BUFFER_BYTES: usize = 2 * 1024 * 1024;
/// Default completed-response time-to-live in milliseconds.
pub const DEFAULT_TTL_MS: u64 = 15_000;
/// Minimum allowed time-to-live in milliseconds.
pub const MIN_TTL_MS: u64 = 1_000;
/// Maximum allowed time-to-live in milliseconds.
pub const MAX_TTL_MS: u64 = 60_000;

/// Unique identifier for a prefetch request tracked by [`crate::prefetch::PrefetchStore`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct PrefetchId(pub u64);

/// Unique identifier for a JS `HttpStream` attached to a claimed prefetch.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct StreamId(pub u32);

/// Request metadata used to register and match a prefetch entry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrefetchRequestMeta {
    pub method: String,
    pub canonical_url: String,
    pub credentials: String,
    pub declared_headers: Vec<(String, String)>,
    pub host_injected_headers: Vec<(String, String)>,
    pub refreshed_headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub ttl_ms: u64,
}

/// HTTP response head received from the host transport.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResponseHead {
    pub status: i32,
    pub headers: Vec<(String, String)>,
    pub final_url: String,
    pub redirected: bool,
}

/// Event emitted to an attached JS stream either on claim replay or live pump.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PrefetchEvent {
    Head(ResponseHead),
    Chunk(Vec<u8>),
    End,
    Error(String),
}

/// Host actions required when a prefetch generation ends. Each list is sorted by ID.
#[must_use = "abort pending transports and deliver errors to attached streams"]
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct InvalidateResult {
    pub aborted_prefetches: Vec<PrefetchId>,
    pub stream_errors: Vec<(StreamId, PrefetchEvent)>,
}

/// Outcome of attempting to claim a matching prefetch for a JS stream.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ClaimResult {
    /// No live, matching unclaimed entry was found.
    Miss,
    /// Matched a completed entry; all buffered response events (including `End`) are returned.
    HitCompleted { events: Vec<PrefetchEvent> },
    /// Matched an in-flight entry; `buffered_events` should be replayed before future live events.
    HitInFlight {
        prefetch_id: PrefetchId,
        buffered_events: Vec<PrefetchEvent>,
    },
}

/// Telemetry counters and state snapshot for [`crate::prefetch::PrefetchStore`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct PrefetchStats {
    pub started: u32,
    pub claimed: u32,
    pub expired: u32,
    pub discarded: u32,
    pub active_unclaimed: usize,
    pub generation: u64,
}

/// Clamps a prefetch TTL into the supported `[MIN_TTL_MS, MAX_TTL_MS]` window (`1s..=60s`).
pub fn clamp_ttl_ms(ttl_ms: u64) -> u64 {
    ttl_ms.clamp(MIN_TTL_MS, MAX_TTL_MS)
}

/// Normalizes HTTP headers for prefetch matching: trims whitespace, lowercases names, strips
/// empty keys and transport/hop-by-hop headers, and sorts lexicographically.
pub fn normalize_headers(headers: &[(String, String)]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = headers
        .iter()
        .filter_map(|(k, v)| {
            let lk = k.trim().to_ascii_lowercase();
            if lk.is_empty()
                || matches!(
                    lk.as_str(),
                    "user-agent" | "host" | "accept-encoding" | "connection" | "content-length"
                )
            {
                return None;
            }
            Some((lk, v.trim().to_owned()))
        })
        .collect();
    out.sort();
    out
}

/// Checks whether `requested` headers match a prefetch's declared, host-injected, and optional
/// cold-start refreshed headers.
pub fn headers_match(
    declared_headers: &[(String, String)],
    host_injected_headers: &[(String, String)],
    refreshed_headers: &[(String, String)],
    requested: &[(String, String)],
) -> bool {
    let norm_declared = normalize_headers(declared_headers);
    let norm_injected = normalize_headers(host_injected_headers);
    let norm_refreshed = normalize_headers(refreshed_headers);
    headers_match_normalized(&norm_declared, &norm_injected, &norm_refreshed, requested)
}

pub(crate) fn headers_match_normalized(
    declared_headers: &[(String, String)],
    host_injected_headers: &[(String, String)],
    refreshed_headers: &[(String, String)],
    requested: &[(String, String)],
) -> bool {
    let norm_req = normalize_headers(requested);
    for (k, injected_val) in host_injected_headers {
        if norm_req
            .iter()
            .any(|(rk, js_val)| rk == k && js_val != injected_val)
        {
            return false;
        }
    }
    // Host values take precedence on both sides, including after token refresh.
    let matches_request = |candidate: &[(String, String)]| {
        let not_injected =
            |pair: &&(String, String)| !host_injected_headers.iter().any(|(key, _)| key == &pair.0);
        candidate
            .iter()
            .filter(not_injected)
            .eq(norm_req.iter().filter(not_injected))
    };
    if matches_request(declared_headers) {
        return true;
    }
    if !refreshed_headers.is_empty() {
        let mut with_refreshed = declared_headers.to_vec();
        for (rk, rv) in refreshed_headers {
            if let Some(existing) = with_refreshed.iter_mut().find(|(k, _)| k == rk) {
                existing.1 = rv.clone();
            } else {
                with_refreshed.push((rk.clone(), rv.clone()));
            }
        }
        with_refreshed.sort();
        return matches_request(&with_refreshed);
    }
    false
}

pub(crate) fn normalize_credentials(credentials: &str) -> &'static str {
    match credentials {
        "include" => "include",
        "omit" => "omit",
        _ => "same-origin",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ttl_clamping_bounds() {
        assert_eq!(clamp_ttl_ms(0), MIN_TTL_MS);
        assert_eq!(clamp_ttl_ms(500), MIN_TTL_MS);
        assert_eq!(clamp_ttl_ms(DEFAULT_TTL_MS), DEFAULT_TTL_MS);
        assert_eq!(clamp_ttl_ms(120_000), MAX_TTL_MS);
    }

    #[test]
    fn injected_headers_override_declared_and_refreshed_values() {
        let injected = [("X-Host".to_owned(), "v1".to_owned())];
        for declared_overlap in [false, true] {
            for refreshed_overlap in [false, true] {
                let mut declared = vec![("Accept".to_owned(), "old".to_owned())];
                let mut refreshed = vec![("Accept".to_owned(), "new".to_owned())];
                if declared_overlap {
                    declared.push(("x-host".to_owned(), "declared".to_owned()));
                }
                if refreshed_overlap {
                    refreshed.push((" X-HOST ".to_owned(), "refreshed".to_owned()));
                }
                for value in ["old", "new", "other"] {
                    for hosts in [&[][..], &["v1"], &["wrong"], &["v1", "wrong"]] {
                        let mut js = vec![("accept".to_owned(), value.to_owned())];
                        js.extend(hosts.iter().map(|v| ("x-host".to_owned(), v.to_string())));
                        assert_eq!(
                            headers_match(&declared, &injected, &refreshed, &js),
                            value != "other" && !hosts.contains(&"wrong")
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn header_normalization_and_matching() {
        let norm = normalize_headers(&[
            ("  X-Trace ".to_owned(), " 42 ".to_owned()),
            ("User-Agent".to_owned(), "Bake/1".to_owned()),
            ("Host".to_owned(), "example.com".to_owned()),
            ("Accept-Encoding".to_owned(), "gzip".to_owned()),
            ("Connection".to_owned(), "keep-alive".to_owned()),
            ("Content-Length".to_owned(), "12".to_owned()),
            ("Accept".to_owned(), "application/json".to_owned()),
        ]);
        assert_eq!(
            norm,
            vec![
                ("accept".to_owned(), "application/json".to_owned()),
                ("x-trace".to_owned(), "42".to_owned()),
            ]
        );

        let declared = vec![("authorization".to_owned(), "Bearer old".to_owned())];
        let injected = vec![("x-device".to_owned(), "ios".to_owned())];
        let refreshed = vec![("authorization".to_owned(), "Bearer fresh".to_owned())];
        assert!(headers_match(
            &declared,
            &injected,
            &refreshed,
            &[("Authorization".to_owned(), "Bearer old".to_owned())]
        ));
        assert!(headers_match(
            &declared,
            &injected,
            &refreshed,
            &[
                ("Authorization".to_owned(), "Bearer fresh".to_owned()),
                ("X-Device".to_owned(), "ios".to_owned()),
            ]
        ));
        assert!(!headers_match(
            &declared,
            &injected,
            &refreshed,
            &[
                ("Authorization".to_owned(), "Bearer fresh".to_owned()),
                ("X-Device".to_owned(), "android".to_owned()),
            ]
        ));
    }
}
