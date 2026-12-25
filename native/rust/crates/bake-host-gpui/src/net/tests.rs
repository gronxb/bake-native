use super::*;
use rustls::RootCertStore;
use std::net::TcpListener;
use std::sync::atomic::AtomicUsize;

#[test]
fn uploads_follow_redirects_without_replaying_discarded_bodies() {
    let bytes = [0, 255, 128];
    for (status, from, to) in [
        (301, "POST", "GET"),
        (302, "POST", "GET"),
        (303, "PUT", "GET"),
        (303, "HEAD", "HEAD"),
        (307, "POST", "POST"),
        (308, "POST", "POST"),
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/upload", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for hop in 0..2 {
                let mut request = BufReader::new(listener.accept().unwrap().0);
                let mut lines = request.by_ref().lines().map(Result::unwrap);
                let first = lines.next().unwrap();
                let headers: HashMap<_, _> = lines
                    .take_while(|line| !line.is_empty())
                    .map(|line| {
                        let (key, value) = line.split_once(':').unwrap();
                        (key.to_lowercase(), value.trim().to_owned())
                    })
                    .collect();
                let keep = if hop == 0 {
                    from != "HEAD"
                } else {
                    to == "POST"
                };
                assert_eq!(headers.contains_key("content-length"), keep, "{status}");
                assert_eq!(headers.contains_key("content-type"), keep, "{status}");
                assert_eq!(headers["x-test"], "kept");
                if keep {
                    let mut body = [0; 3];
                    request.read_exact(&mut body).unwrap();
                    assert_eq!(body, bytes);
                }
                let socket = request.get_mut();
                if hop == 0 {
                    write!(socket, "HTTP/1.1 {status} Redirect\r\nLocation: /final\r\nContent-Length: 0\r\n\r\n").unwrap();
                } else {
                    assert_eq!(first, format!("{to} /final HTTP/1.1"), "{status}");
                    socket
                        .write_all(b"HTTP/1.1 204 No Content\r\n\r\n")
                        .unwrap();
                }
            }
        });
        let mut headers = vec![("X-Test".into(), "kept".into())];
        if from != "HEAD" {
            headers.push(("Content-Type".into(), "application/octet-stream".into()));
            headers.push(("Content-Length".into(), bytes.len().to_string()));
        }
        stream_request(
            &url,
            from,
            &headers,
            if from == "HEAD" { &[] } else { &bytes },
            &AtomicBool::new(false),
            Duration::from_secs(5),
            |status, _| assert_eq!(status, 204),
            |_| true,
        )
        .unwrap();
        server.join().unwrap();
    }
}

/// Sends a POST to an address that redirects to `second`. Returns the status and the final address.
fn post_through_redirect(status: u16, second: &str, follow: bool) -> (i32, String, bool) {
    let first = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/start", first.local_addr().unwrap());
    let location = second.to_owned();
    let server = std::thread::spawn(move || {
        let mut request = BufReader::new(first.accept().unwrap().0);
        let mut head = String::new();
        while !head.ends_with("\r\n\r\n") {
            assert_ne!(request.read_line(&mut head).unwrap(), 0);
        }
        request.read_exact(&mut [0; 4]).unwrap();
        write!(request.get_mut(), "HTTP/1.1 {status} Redirect\r\nLocation: {location}\r\nContent-Length: 0\r\n\r\n").unwrap();
    });
    let mut opened = None;
    stream_request_with_meta(
        &url,
        "POST",
        &[],
        b"NOTE",
        &AtomicBool::new(false),
        Duration::from_secs(5),
        follow,
        |status, _, address, redirected| opened = Some((status, address.to_owned(), redirected)),
        |_| true,
    )
    .unwrap();
    server.join().unwrap();
    let (status, address, redirected) = opened.unwrap();
    assert_eq!(address == url, !redirected);
    (status, address, redirected)
}

#[test]
fn a_request_that_may_not_follow_never_reaches_the_second_address() {
    for status in [301, 302, 303, 307, 308] {
        let second = TcpListener::bind("127.0.0.1:0").unwrap();
        let target = format!("http://{}/", second.local_addr().unwrap());
        let requests = Arc::new(AtomicUsize::new(0));
        let seen = Arc::clone(&requests);
        std::thread::spawn(move || {
            for stream in second.incoming() {
                let mut request = BufReader::new(stream.unwrap());
                let mut head = String::new();
                while !head.ends_with("\r\n\r\n") {
                    assert_ne!(request.read_line(&mut head).unwrap(), 0);
                }
                if head.starts_with("POST") {
                    request.read_exact(&mut [0; 4]).unwrap();
                }
                seen.fetch_add(1, Ordering::SeqCst);
                request.get_mut().write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n").unwrap();
            }
        });
        let (answer, _, redirected) = post_through_redirect(status, &target, false);
        assert_eq!((answer, redirected, requests.load(Ordering::SeqCst)), (i32::from(status), false, 0));

        // The same address does answer a request that may follow.
        assert_eq!(post_through_redirect(status, &target, true), (204, target.clone(), true));
        assert_eq!(requests.load(Ordering::SeqCst), 1);
    }
}

#[test]
fn rejects_truncated_binary_responses_including_incomplete_chunk_framing() {
    for (key, value, wire, valid) in [
        ("content-length", "4", &b"\x00\xff"[..], false),
        ("content-length", "2", b"\x00\xff", true),
        ("transfer-encoding", "chunked", b"2\r\n\x00\xff", false),
        ("transfer-encoding", "chunked", b"2\r\n\x00\xff\r\n", false),
        (
            "transfer-encoding",
            "chunked",
            b"2\r\n\x00\xff\r\n0\r\n",
            false,
        ),
        (
            "transfer-encoding",
            "chunked",
            b"2\r\n\x00\xff\r\n0\r\nX-Foo: bar\r\n\r\n",
            true,
        ),
    ] {
        let mut out = Vec::new();
        let result = pump_response_body(
            &mut BufReader::new(wire),
            200,
            "GET",
            &HashMap::from([(key.to_owned(), value.to_owned())]),
            &AtomicBool::new(false),
            std::time::Instant::now() + Duration::from_secs(1),
            |chunk| {
                out.extend_from_slice(chunk);
                true
            },
        );
        assert_eq!(result.is_ok(), valid, "{key}={value}, bytes {wire:?}");
        if valid {
            assert_eq!(out, [0, 255]);
        }
    }
}

/// example.com's chain as its server sent it on 2026-12-15: leaf, Cloudflare TLS Issuing ECC CA 3,
/// SSL.com TLS Transit ECC CA R2, and SSL.com TLS ECC Root CA 2022 cross-signed by AAA Certificate
/// Services. Windows adds roots like these to its store only when a chain build asks for them, so a
/// verifier that reads a snapshot of the store rejected it with UnknownIssuer (Node and curl did not).
fn example_com_chain() -> Vec<rustls::pki_types::CertificateDer<'static>> {
    use rustls::pki_types::pem::PemObject;
    rustls::pki_types::CertificateDer::pem_slice_iter(include_bytes!("fixtures/example.com.chain.pem"))
        .collect::<Result<_, _>>()
        .unwrap()
}

fn verify_example_com(name: &str, unix_secs: u64) -> Result<(), rustls::Error> {
    let chain = example_com_chain();
    server_cert_verifier()
        .unwrap()
        .verify_server_cert(
            &chain[0],
            &chain[1..],
            &ServerName::try_from(name.to_owned()).unwrap(),
            &[],
            rustls::pki_types::UnixTime::since_unix_epoch(Duration::from_secs(unix_secs)),
        )
        .map(drop)
}

// 2026-12-15T00:00:00Z, inside the leaf's validity (2026-11-24 .. 2027-02-22).
const CAPTURED: u64 = 1_797_292_800;

#[test]
fn https_trusts_the_chains_the_operating_system_trusts() {
    verify_example_com("example.com", CAPTURED).unwrap();
}

#[test]
fn https_still_rejects_a_wrong_host_or_an_expired_certificate() {
    use rustls::{CertificateError, Error};
    let wrong_host = verify_example_com("example.org", CAPTURED);
    assert!(
        matches!(
            wrong_host,
            Err(Error::InvalidCertificate(CertificateError::NotValidForName | CertificateError::NotValidForNameContext { .. }))
        ),
        "{wrong_host:?}"
    );
    // 2027-06-01, after the leaf expired.
    let expired = verify_example_com("example.com", 1_811_808_000);
    assert!(
        matches!(
            expired,
            Err(Error::InvalidCertificate(CertificateError::Expired | CertificateError::ExpiredContext { .. }))
        ) || matches!(
            // The macOS Security framework reports expiry as an untyped error.
            &expired,
            Err(Error::InvalidCertificate(CertificateError::Other(e))) if e.to_string().contains("expired")
        ),
        "{expired:?}"
    );
}

/// A local HTTPS server for one connection: it waits `delay` before its first TLS byte, then
/// answers any request with `200 ok`. Returns its URL and a TLS source that trusts its certificate.
fn slow_tls_server(delay: Duration) -> (String, impl Fn() -> Result<Arc<ClientConfig>, String>) {
    let cert = rcgen::generate_simple_self_signed(vec!["127.0.0.1".to_owned()]).unwrap();
    let cert_der = rustls::pki_types::CertificateDer::from(cert.cert.der().to_vec());
    let key = rustls::pki_types::PrivateKeyDer::try_from(cert.key_pair.serialize_der()).unwrap();
    let provider = super::crypto_provider();
    let server = rustls::ServerConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![cert_der.clone()], key)
        .unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("https://{}/", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let (tcp, _) = listener.accept().unwrap();
        std::thread::sleep(delay);
        let conn = rustls::ServerConnection::new(Arc::new(server)).unwrap();
        let mut tls = rustls::StreamOwned::new(conn, tcp);
        let mut reader = BufReader::new(&mut tls);
        let mut line = String::new();
        while reader.read_line(&mut line).is_ok_and(|n| n > 0) && line != "\r\n" {
            line.clear();
        }
        let _ = tls.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
        let _ = tls.flush();
        tls.conn.send_close_notify();
        let _ = tls.flush();
    });
    let mut roots = RootCertStore::empty();
    roots.add(cert_der).unwrap();
    let client = Arc::new(
        ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_root_certificates(roots)
            .with_no_client_auth(),
    );
    (url, move || Ok(client.clone()))
}

fn get(tls: TlsSource, url: &str, cancel: &AtomicBool, timeout: Duration) -> Result<(i32, Vec<u8>), String> {
    let mut status = 0;
    let mut body = Vec::new();
    stream_request_with(tls, url, "GET", &[], &[], cancel, timeout, |s, _, _, _| status = s, |c| {
        body.extend_from_slice(c);
        true
    })?;
    Ok((status, body))
}

// `https://badssl.com/` from Korea: the handshake took longer than the 250ms poll interval and
// fetch failed with "write request failed: ... (os error 10060)". Like the web's fetch, a slow
// handshake is not an error: only AbortSignal or the request's own deadline end it.
#[test]
fn https_handshake_may_take_longer_than_the_abort_poll_interval() {
    let (url, tls) = slow_tls_server(Duration::from_millis(700));
    let (status, body) = get(&tls, &url, &AtomicBool::new(false), Duration::from_secs(10)).unwrap();
    assert_eq!((status, body.as_slice()), (200, &b"ok"[..]));
}

/// A server that accepts and never answers, so the handshake stalls.
fn silent_server() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("https://{}/", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let (_tcp, _) = listener.accept().unwrap();
        std::thread::sleep(Duration::from_secs(20));
    });
    url
}

#[test]
fn abort_ends_a_stalled_handshake_promptly() {
    let url = silent_server();
    let cancel = Arc::new(AtomicBool::new(false));
    let flag = cancel.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(400));
        flag.store(true, Ordering::Release);
    });
    let started = std::time::Instant::now();
    let err = get(&tls_client_config, &url, &cancel, Duration::from_secs(30)).unwrap_err();
    let elapsed = started.elapsed();
    assert!(err.starts_with("AbortError"), "{err}");
    assert!(elapsed < Duration::from_millis(1000), "abort took {elapsed:?}");
}

#[test]
fn the_request_deadline_ends_a_stalled_handshake() {
    let url = silent_server();
    let started = std::time::Instant::now();
    let err = get(&tls_client_config, &url, &AtomicBool::new(false), Duration::from_millis(900)).unwrap_err();
    let elapsed = started.elapsed();
    assert!(err.starts_with("TimeoutError"), "{err}");
    assert!(elapsed >= Duration::from_millis(900) && elapsed < Duration::from_millis(1600), "{elapsed:?}");
}

// Calibration: a response whose body arrives after a pause longer than the poll interval already
// succeeds; reads have no per-read timeout.
#[test]
fn a_pause_between_response_bytes_is_not_an_error() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let (mut tcp, _) = listener.accept().unwrap();
        let mut line = String::new();
        let mut reader = BufReader::new(tcp.try_clone().unwrap());
        while reader.read_line(&mut line).is_ok_and(|n| n > 0) && line != "\r\n" {
            line.clear();
        }
        tcp.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\no").unwrap();
        std::thread::sleep(Duration::from_millis(700));
        tcp.write_all(b"k").unwrap();
    });
    let (status, body) = get(&tls_client_config, &url, &AtomicBool::new(false), Duration::from_secs(10)).unwrap();
    assert_eq!((status, body.as_slice()), (200, &b"ok"[..]));
}
