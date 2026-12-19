use super::*;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::AtomicU32;

fn spawn_test_server(
    status: &str,
    body: &'static [u8],
    delay: Duration,
) -> (String, Arc<AtomicU32>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let hits = Arc::new(AtomicU32::new(0));
    let hits_bg = hits.clone();
    let status_owned = status.to_owned();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            hits_bg.fetch_add(1, Ordering::SeqCst);
            let mut s = stream;
            let mut buf = [0u8; 1024];
            let _ = s.read(&mut buf);
            if !delay.is_zero() {
                std::thread::sleep(delay);
            }
            let resp = format!(
                "HTTP/1.1 {status_owned}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = s.write_all(resp.as_bytes());
            let _ = s.write_all(body);
            let _ = s.flush();
        }
    });
    (format!("http://127.0.0.1:{}/api/feed", addr.port()), hits)
}

#[test]
fn claims_completed_prefetch_once_and_discards_non_2xx() {
    let (ok_url, ok_hits) = spawn_test_server("200 OK", br#"{"ok":true}"#, Duration::ZERO);
    let (err_url, _err_hits) = spawn_test_server("401 Unauthorized", b"nope", Duration::ZERO);

    let store = Arc::new(GpuiPrefetchStore::new());
    store.start(
        vec![
            ResolvedPrefetch {
                method: "GET".into(),
                url: ok_url.clone(),
                headers: vec![("accept".into(), "application/json".into())],
                body: None,
                credentials: "same-origin".into(),
                ttl_ms: 15_000,
                sensitive_headers: vec![],
                token_refresh: None,
            },
            ResolvedPrefetch {
                method: "GET".into(),
                url: err_url.clone(),
                headers: vec![],
                body: None,
                credentials: "same-origin".into(),
                ttl_ms: 15_000,
                sensitive_headers: vec![],
                token_refresh: None,
            },
        ],
        true,
    );

    std::thread::sleep(Duration::from_millis(120));
    assert_eq!(store.started_count(), 2);
    assert_eq!(ok_hits.load(Ordering::SeqCst), 1);

    let (handle, rx) = DesktopHostHandle::new_for_test();
    // Non-2xx is discarded (never replayed to JS).
    assert!(!store.claim(1, "GET", &err_url, &[], None, "same-origin", &handle));
    // 200 OK is claimed once.
    assert!(store.claim(
        2,
        "GET",
        &ok_url,
        &[("Accept".into(), "application/json".into())],
        None,
        "same-origin",
        &handle
    ));
    assert_eq!(store.claimed_count(), 1);
    // Second claim misses (single-use -> refetch hits network).
    assert!(!store.claim(
        3,
        "GET",
        &ok_url,
        &[("Accept".into(), "application/json".into())],
        None,
        "same-origin",
        &handle
    ));
    // Verify FIFO open -> chunk -> done queued.
    let mut count = 0;
    while rx.try_recv().is_ok() {
        count += 1;
    }
    assert_eq!(count, 3);
}

#[test]
fn claims_post_matching_body_and_misses_on_mismatched_body() {
    let (post_url, hits) = spawn_test_server("200 OK", br#"{"posted":true}"#, Duration::ZERO);
    let store = Arc::new(GpuiPrefetchStore::new());
    store.start(
        vec![ResolvedPrefetch {
            method: "POST".into(),
            url: post_url.clone(),
            headers: vec![("content-type".into(), "application/json".into())],
            body: Some(r#"{"id":"42"}"#.into()),
            credentials: "same-origin".into(),
            ttl_ms: 15_000,
            sensitive_headers: vec![],
            token_refresh: None,
        }],
        true,
    );
    std::thread::sleep(Duration::from_millis(120));
    assert_eq!(hits.load(Ordering::SeqCst), 1);

    let (handle, _rx) = DesktopHostHandle::new_for_test();
    // Mismatched body misses without consuming the entry.
    assert!(!store.claim(
        1,
        "POST",
        &post_url,
        &[("Content-Type".into(), "application/json".into())],
        Some(r#"{"id":"99"}"#),
        "same-origin",
        &handle
    ));
    // Exact body claims once.
    assert!(store.claim(
        2,
        "POST",
        &post_url,
        &[("Content-Type".into(), "application/json".into())],
        Some(r#"{"id":"42"}"#),
        "same-origin",
        &handle
    ));
    assert_eq!(store.claimed_count(), 1);
}

#[test]
fn grace_cleanup_from_old_generation_does_not_wipe_reloaded_prefetches() {
    let (url, _hits) = spawn_test_server("200 OK", br#"{"ok":true}"#, Duration::ZERO);
    let store = Arc::new(GpuiPrefetchStore::new());
    store.schedule_grace_cleanup(Duration::from_millis(80));
    // Simulate reload before old grace timer fires.
    store.cancel_all();
    store.start(
        vec![ResolvedPrefetch {
            method: "GET".into(),
            url: url.clone(),
            headers: vec![],
            body: None,
            credentials: "same-origin".into(),
            ttl_ms: 15_000,
            sensitive_headers: vec![],
            token_refresh: None,
        }],
        true,
    );
    std::thread::sleep(Duration::from_millis(160));
    let (handle, _rx) = DesktopHostHandle::new_for_test();
    assert!(store.claim(1, "GET", &url, &[], None, "same-origin", &handle));
}

#[test]
fn prepare_request_injects_auth_header_and_allows_plain_js_claim() {
    let seen_auth = Arc::new(Mutex::new(String::new()));
    let seen_auth_srv = Arc::clone(&seen_auth);
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let port = listener.local_addr().expect("addr").port();
    std::thread::spawn(move || {
        if let Ok((mut stream, _)) = listener.accept() {
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            for line in req.lines() {
                if let Some((k, v)) = line.split_once(':')
                    && k.eq_ignore_ascii_case("authorization")
                {
                    *seen_auth_srv.lock().unwrap() = v.trim().to_string();
                }
            }
            let body = br#"{"user":"alice"}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(resp.as_bytes());
            let _ = stream.write_all(body);
        }
    });
    let url = format!("http://127.0.0.1:{port}/me");
    let store = Arc::new(GpuiPrefetchStore::new());
    let hook: PrepareRequestHook = Arc::new(|_method, _url, headers| {
        headers.push(("Authorization".into(), "Bearer host-secret".into()));
        true
    });
    store.start_with_hooks(
        vec![ResolvedPrefetch {
            method: "GET".into(),
            url: url.clone(),
            headers: vec![("accept".into(), "application/json".into())],
            body: None,
            credentials: "same-origin".into(),
            ttl_ms: 15_000,
            sensitive_headers: vec![],
            token_refresh: None,
        }],
        true,
        Some(hook),
        None,
    );
    std::thread::sleep(Duration::from_millis(120));
    assert_eq!(*seen_auth.lock().unwrap(), "Bearer host-secret");
    let (handle, _rx) = DesktopHostHandle::new_for_test();
    // Plain JS fetch() without Authorization header claims the host-authenticated prefetch!
    assert!(store.claim(
        1,
        "GET",
        &url,
        &[("Accept".into(), "application/json".into())],
        None,
        "same-origin",
        &handle
    ));
}

#[test]
fn token_refresh_on401_retries_persists_and_claims() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let port = listener.local_addr().expect("addr").port();
    let data_hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let refresh_hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let data_hits_srv = Arc::clone(&data_hits);
    let refresh_hits_srv = Arc::clone(&refresh_hits);
    std::thread::spawn(move || {
        for _ in 0..4 {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let first_line = req.lines().next().unwrap_or("");
                if first_line.starts_with("POST /refresh ") {
                    refresh_hits_srv.fetch_add(1, Ordering::SeqCst);
                    let body = br#"{"data":{"access_token":"fresh-tok-2"}}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = stream.write_all(resp.as_bytes());
                    let _ = stream.write_all(body);
                } else {
                    data_hits_srv.fetch_add(1, Ordering::SeqCst);
                    let has_fresh = req.lines().any(|l| {
                        l.to_ascii_lowercase().starts_with("authorization:")
                            && l.contains("Bearer fresh-tok-2")
                    });
                    if has_fresh {
                        let body = br#"{"secret":"ok"}"#;
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            body.len()
                        );
                        let _ = stream.write_all(resp.as_bytes());
                        let _ = stream.write_all(body);
                    } else {
                        let resp = "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                        let _ = stream.write_all(resp.as_bytes());
                    }
                }
            }
        }
    });
    let url = format!("http://127.0.0.1:{port}/me");
    let refresh_url = format!("http://127.0.0.1:{port}/refresh");
    let persisted = Arc::new(Mutex::new(Vec::<(String, String)>::new()));
    let persisted_cb = Arc::clone(&persisted);
    let persist_hook: PersistStorageHook = Arc::new(move |k, v| {
        persisted_cb
            .lock()
            .unwrap()
            .push((k.to_owned(), v.to_owned()));
    });
    let store = Arc::new(GpuiPrefetchStore::new());
    store.start_with_hooks(
        vec![ResolvedPrefetch {
            method: "GET".into(),
            url: url.clone(),
            headers: vec![("authorization".into(), "Bearer expired-tok-1".into())],
            body: None,
            credentials: "same-origin".into(),
            ttl_ms: 15_000,
            sensitive_headers: vec!["authorization".into()],
            token_refresh: Some(bake_core::prefetch::ResolvedTokenRefresh {
                method: "POST".into(),
                url: refresh_url,
                headers: vec![("content-type".into(), "application/json".into())],
                body: Some(r#"{"refresh_token":"rt-1"}"#.into()),
                when: "on401".into(),
                on_failure: "useStoredHeaders".into(),
                mappings: vec![bake_core::prefetch::TokenRefreshMapping {
                    header: "authorization".into(),
                    json_path: "data.access_token".into(),
                    value_template: "Bearer {{value}}".into(),
                    storage_key: Some("kv:auth/access".into()),
                }],
            }),
        }],
        true,
        None,
        Some(persist_hook),
    );
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(refresh_hits.load(Ordering::SeqCst), 1);
    assert_eq!(data_hits.load(Ordering::SeqCst), 2);
    assert_eq!(
        *persisted.lock().unwrap(),
        vec![("kv:auth/access".into(), "fresh-tok-2".into())]
    );
    let (handle, _rx) = DesktopHostHandle::new_for_test();
    // JS still passing expired token claims the refreshed 200 OK seamlessly.
    assert!(store.claim(
        1,
        "GET",
        &url,
        &[("Authorization".into(), "Bearer expired-tok-1".into())],
        None,
        "same-origin",
        &handle
    ));
}

#[test]
fn sensitive_headers_stripped_on_cross_origin_redirect() {
    let target_listener = TcpListener::bind("127.0.0.1:0").expect("bind target");
    let target_port = target_listener.local_addr().expect("addr").port();
    let target_headers = Arc::new(Mutex::new(String::new()));
    let target_headers_srv = Arc::clone(&target_headers);
    std::thread::spawn(move || {
        if let Ok((mut stream, _)) = target_listener.accept() {
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap_or(0);
            *target_headers_srv.lock().unwrap() = String::from_utf8_lossy(&buf[..n]).to_lowercase();
            let resp = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";
            let _ = stream.write_all(resp.as_bytes());
        }
    });

    let src_listener = TcpListener::bind("127.0.0.1:0").expect("bind src");
    let src_port = src_listener.local_addr().expect("addr").port();
    let target_url = format!("http://127.0.0.1:{target_port}/dest");
    let loc_hdr = target_url.clone();
    std::thread::spawn(move || {
        if let Ok((mut stream, _)) = src_listener.accept() {
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            let resp = format!(
                "HTTP/1.1 302 Found\r\nLocation: {loc_hdr}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            let _ = stream.write_all(resp.as_bytes());
        }
    });

    let src_url = format!("http://127.0.0.1:{src_port}/start");
    let store = Arc::new(GpuiPrefetchStore::new());
    store.start_with_hooks(
        vec![ResolvedPrefetch {
            method: "GET".into(),
            url: src_url.clone(),
            headers: vec![
                ("auth".into(), "secret-custom".into()),
                ("x-api-key".into(), "key-123".into()),
                ("x-public".into(), "keep-me".into()),
            ],
            body: None,
            credentials: "same-origin".into(),
            ttl_ms: 15_000,
            sensitive_headers: vec!["auth".into(), "x-api-key".into()],
            token_refresh: None,
        }],
        true,
        None,
        None,
    );
    std::thread::sleep(Duration::from_millis(160));
    let received = target_headers.lock().unwrap().clone();
    assert!(
        !received.contains("secret-custom"),
        "custom auth header leaked: {received}"
    );
    assert!(
        !received.contains("key-123"),
        "x-api-key leaked: {received}"
    );
    assert!(
        received.contains("x-public: keep-me"),
        "non-sensitive header missing: {received}"
    );
}
