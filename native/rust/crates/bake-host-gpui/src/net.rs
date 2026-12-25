//! Cross-platform HTTP/1.1 + HTTPS (rustls, OS certificate verifier) transport for `bake-host-gpui`.
//!
//! Powers:
//! - Standard JS `fetch()` (`JsiEnvC::fetch_start` / `fetch_cancel` -> `settle_fetch`)
//! - Real-time chunked / SSE streaming (`native.HttpStream.open` -> `HttpStream.chunk` events)
//! - Background async remote image loading (`http://` & `https://` in `images.rs`)

use std::borrow::Cow;
use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use rustls::pki_types::ServerName;
use rustls::client::danger::ServerCertVerifier;
use rustls::{ClientConfig, ClientConnection, StreamOwned};

#[cfg(test)]
mod tests;

#[derive(Debug, Clone)]
pub struct HttpResponse {
    pub status: i32,
    pub headers: HashMap<String, String>,
    pub body: Vec<u8>,
}

#[derive(Debug, Clone)]
struct ParsedUrl {
    https: bool,
    host: String,
    port: u16,
    path_and_query: String,
}

fn parse_url(raw: &str) -> Result<ParsedUrl, String> {
    let trimmed = raw.trim();
    let sep = trimmed
        .find("://")
        .ok_or_else(|| format!("unsupported URL scheme: {trimmed}"))?;
    let scheme_lower = trimmed[..sep].to_ascii_lowercase();
    let (https, rest_with_frag) = match scheme_lower.as_str() {
        "https" => (true, &trimmed[sep + 3..]),
        "http" => (false, &trimmed[sep + 3..]),
        _ => return Err(format!("unsupported URL scheme: {trimmed}")),
    };
    let rest = match rest_with_frag.find('#') {
        Some(idx) => &rest_with_frag[..idx],
        None => rest_with_frag,
    };

    let (authority, path_and_query) = match rest.find('/') {
        Some(idx) => (&rest[..idx], rest[idx..].to_owned()),
        None => match rest.find('?') {
            Some(idx) => (&rest[..idx], format!("/{}", &rest[idx..])),
            None => (rest, "/".to_owned()),
        },
    };
    if authority.is_empty() {
        return Err(format!("missing host in URL: {trimmed}"));
    }

    let default_port = if https { 443 } else { 80 };
    let (host, port) = if authority.starts_with('[') {
        let close = authority
            .find(']')
            .ok_or_else(|| format!("invalid IPv6 host in URL: {trimmed}"))?;
        let h = authority[1..close].to_owned();
        let after = &authority[close + 1..];
        let p = if let Some(ps) = after.strip_prefix(':') {
            ps.parse::<u16>()
                .map_err(|_| format!("invalid port in URL: {trimmed}"))?
        } else {
            default_port
        };
        (h, p)
    } else if let Some((h, ps)) = authority.rsplit_once(':') {
        let p = ps
            .parse::<u16>()
            .map_err(|_| format!("invalid port in URL: {trimmed}"))?;
        (h.to_owned(), p)
    } else {
        (authority.to_owned(), default_port)
    };

    Ok(ParsedUrl {
        https,
        host,
        port,
        path_and_query,
    })
}

fn resolve_redirect(base: &ParsedUrl, location: &str) -> Result<String, String> {
    let loc = location.trim();
    if let Some(sep) = loc.find("://") {
        let s = loc[..sep].to_ascii_lowercase();
        if s == "http" || s == "https" {
            return Ok(loc.to_owned());
        }
    }
    let scheme = if base.https { "https" } else { "http" };
    if loc.starts_with("//") {
        return Ok(format!("{scheme}:{loc}"));
    }
    let host_port = if (base.https && base.port == 443) || (!base.https && base.port == 80) {
        if base.host.contains(':') {
            format!("[{}]", base.host)
        } else {
            base.host.clone()
        }
    } else if base.host.contains(':') {
        format!("[{}]:{}", base.host, base.port)
    } else {
        format!("{}:{}", base.host, base.port)
    };
    if loc.starts_with('/') {
        Ok(format!("{scheme}://{host_port}{loc}"))
    } else if loc.starts_with('?') {
        let base_path = base
            .path_and_query
            .split('?')
            .next()
            .unwrap_or("/");
        Ok(format!("{scheme}://{host_port}{base_path}{loc}"))
    } else {
        let base_path = base
            .path_and_query
            .split('?')
            .next()
            .unwrap_or("/");
        let dir = match base_path.rfind('/') {
            Some(idx) => &base_path[..=idx],
            None => "/",
        };
        Ok(format!("{scheme}://{host_port}{dir}{loc}"))
    }
}

#[allow(deprecated)]
fn crypto_provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

/// The verifier every HTTPS `fetch`, stream, image and WebSocket connection checks certificates with:
/// the operating system's own (Windows CryptoAPI, macOS Security.framework; on Linux webpki over
/// the system roots), so the app trusts exactly what the OS trusts, and the OS still checks
/// names, expiry, revocation and its own policy. Reading a snapshot of the root store instead
/// missed roots Windows only installs when a chain build asks for them (SSL.com TLS ECC Root CA
/// 2022 behind example.com failed with UnknownIssuer).
pub(crate) fn server_cert_verifier() -> Result<Arc<dyn ServerCertVerifier>, String> {
    rustls_platform_verifier::Verifier::new(crypto_provider())
        .map(|v| Arc::new(v) as Arc<dyn ServerCertVerifier>)
        .map_err(|e| format!("TLS verifier init failed: {e}"))
}

pub(crate) fn tls_client_config() -> Result<Arc<ClientConfig>, String> {
    static CONFIG: OnceLock<Result<Arc<ClientConfig>, String>> = OnceLock::new();
    CONFIG
        .get_or_init(|| {
            let cfg = ClientConfig::builder_with_provider(crypto_provider())
                .with_safe_default_protocol_versions()
                .map_err(|e| format!("rustls protocol config failed: {e}"))?
                .dangerous()
                .with_custom_certificate_verifier(server_cert_verifier()?)
                .with_no_client_auth();
            Ok(Arc::new(cfg))
        })
        .clone()
}

enum Transport {
    Plain(TcpStream),
    Tls(Box<StreamOwned<ClientConnection, TcpStream>>),
}

impl Read for Transport {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            Transport::Plain(s) => s.read(buf),
            Transport::Tls(s) => s.read(buf),
        }
    }
}

impl Write for Transport {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        match self {
            Transport::Plain(s) => s.write(buf),
            Transport::Tls(s) => s.write(buf),
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        match self {
            Transport::Plain(s) => s.flush(),
            Transport::Tls(s) => s.flush(),
        }
    }
}

/// Where a connection gets its TLS client configuration (tests pass one that trusts their own root).
type TlsSource<'a> = &'a dyn Fn() -> Result<Arc<ClientConfig>, String>;

/// How long a blocking socket read waits before it returns to check for abort and the request's
/// deadline. Only a wake-up: like the web's fetch, a request has no per-read or handshake timeout;
/// an `AbortSignal` or the request's own deadline ends it (`poll_io`).
const POLL_INTERVAL: Duration = Duration::from_millis(250);

/// Runs a blocking socket operation until it completes, returning its result. Each time the
/// socket's `POLL_INTERVAL` expires it checks for abort and the deadline and tries again.
fn poll_io<T>(
    cancel: &AtomicBool,
    deadline: std::time::Instant,
    mut op: impl FnMut() -> io::Result<T>,
) -> Result<io::Result<T>, String> {
    loop {
        if cancel.load(Ordering::Acquire) {
            return Err("AbortError: The operation was aborted.".to_owned());
        }
        if std::time::Instant::now() >= deadline {
            return Err("TimeoutError: Request timed out.".to_owned());
        }
        match op() {
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut | io::ErrorKind::Interrupted
                ) => {}
            result => return Ok(result),
        }
    }
}

fn connect_transport(
    parsed: &ParsedUrl,
    timeout: Duration,
    tls: TlsSource,
    cancel: &AtomicBool,
    deadline: std::time::Instant,
) -> Result<Transport, String> {
    let addr_str = if parsed.host.contains(':') {
        format!("[{}]:{}", parsed.host, parsed.port)
    } else {
        format!("{}:{}", parsed.host, parsed.port)
    };
    let addrs: Vec<_> = addr_str
        .to_socket_addrs()
        .map_err(|e| format!("DNS resolution failed for {}: {e}", parsed.host))?
        .collect();
    if addrs.is_empty() {
        return Err(format!("no addresses resolved for {}", parsed.host));
    }

    let mut last_err = None;
    let mut tcp_opt = None;
    for addr in addrs {
        // A blocking connect cannot be polled: check abort between addresses and never wait past
        // the request deadline.
        if cancel.load(Ordering::Acquire) {
            return Err("AbortError: The operation was aborted.".to_owned());
        }
        let left = deadline.saturating_duration_since(std::time::Instant::now());
        if left.is_zero() {
            return Err("TimeoutError: Request timed out.".to_owned());
        }
        match TcpStream::connect_timeout(&addr, timeout.min(left)) {
            Ok(s) => {
                tcp_opt = Some(s);
                break;
            }
            Err(e) => last_err = Some(e),
        }
    }
    let tcp = tcp_opt.ok_or_else(|| {
        format!(
            "connect failed for {}:{}: {}",
            parsed.host,
            parsed.port,
            last_err.map(|e| e.to_string()).unwrap_or_default()
        )
    })?;
    let _ = tcp.set_read_timeout(Some(POLL_INTERVAL));
    let _ = tcp.set_write_timeout(Some(timeout));
    let _ = tcp.set_nodelay(true);

    if parsed.https {
        let cfg = tls()?;
        let server_name = ServerName::try_from(parsed.host.clone())
            .map_err(|_| format!("invalid TLS server name: {}", parsed.host))?;
        let mut conn = ClientConnection::new(cfg, server_name)
            .map_err(|e| format!("TLS init failed: {e}"))?;
        // Finish the handshake here, polling for abort and the deadline like every read, rather
        // than inside the request's first write, where the poll interval's timeout was an error.
        let mut tcp = tcp;
        while conn.is_handshaking() {
            poll_io(cancel, deadline, || conn.complete_io(&mut tcp))?
                .map_err(|e| format!("TLS handshake failed: {e}"))?;
        }
        Ok(Transport::Tls(Box::new(StreamOwned::new(conn, tcp))))
    } else {
        Ok(Transport::Plain(tcp))
    }
}

fn sanitize_request_headers(headers: &[(String, String)]) -> Vec<(String, String)> {
    headers
        .iter()
        .map(|(k, v)| (k.replace(['\r', '\n'], ""), v.replace(['\r', '\n'], "")))
        .collect()
}

fn read_line_with_cancel<R: BufRead>(
    reader: &mut R,
    buf: &mut String,
    cancel: &AtomicBool,
    deadline: std::time::Instant,
) -> Result<usize, String> {
    buf.clear();
    poll_io(cancel, deadline, || reader.read_line(buf))?.map_err(|e| format!("read failed: {e}"))
}

fn read_chunk_with_cancel<R: Read>(
    reader: &mut R,
    buf: &mut [u8],
    cancel: &AtomicBool,
    deadline: std::time::Instant,
) -> Result<usize, String> {
    poll_io(cancel, deadline, || reader.read(buf))?.map_err(|e| format!("read failed: {e}"))
}

fn read_exact_with_cancel<R: Read>(
    reader: &mut R,
    mut buf: &mut [u8],
    cancel: &AtomicBool,
    deadline: std::time::Instant,
) -> Result<(), String> {
    while !buf.is_empty() {
        let n = read_chunk_with_cancel(reader, buf, cancel, deadline)?;
        if n == 0 {
            return Err("unexpected EOF while reading response body".to_owned());
        }
        buf = &mut buf[n..];
    }
    Ok(())
}

fn send_and_read_headers(
    parsed: &ParsedUrl,
    method: &str,
    headers: &[(String, String)],
    body: &[u8],
    cancel: &AtomicBool,
    deadline: std::time::Instant,
    connect_timeout: Duration,
    tls: TlsSource,
) -> Result<(i32, HashMap<String, String>, BufReader<Transport>), String> {
    if cancel.load(Ordering::Acquire) {
        return Err("AbortError: The operation was aborted.".to_owned());
    }
    let mut stream = connect_transport(parsed, connect_timeout, tls, cancel, deadline)?;
    let verb = if method.trim().is_empty() {
        "GET"
    } else {
        method.trim()
    };
    let req_headers = sanitize_request_headers(headers);
    let mut has_host = false;
    let mut has_user_agent = false;
    let mut has_connection = false;
    let mut has_content_length = false;
    for (k, _) in &req_headers {
        if k.eq_ignore_ascii_case("host") {
            has_host = true;
        } else if k.eq_ignore_ascii_case("user-agent") {
            has_user_agent = true;
        } else if k.eq_ignore_ascii_case("connection") {
            has_connection = true;
        } else if k.eq_ignore_ascii_case("content-length") {
            has_content_length = true;
        }
    }

    let mut wire = Vec::with_capacity(256 + body.len());
    let _ = write!(wire, "{} {} HTTP/1.1\r\n", verb, parsed.path_and_query);
    if !has_host {
        let host_part = if parsed.host.contains(':') {
            format!("[{}]", parsed.host)
        } else {
            parsed.host.clone()
        };
        let host_hdr = if (parsed.https && parsed.port == 443) || (!parsed.https && parsed.port == 80)
        {
            host_part
        } else {
            format!("{host_part}:{}", parsed.port)
        };
        let _ = write!(wire, "Host: {host_hdr}\r\n");
    }
    if !has_user_agent {
        let _ = write!(wire, "User-Agent: BakeNative-GPUI/0.2\r\n");
    }
    if !has_connection {
        let _ = write!(wire, "Connection: close\r\n");
    }
    for (k, v) in &req_headers {
        let _ = write!(wire, "{k}: {v}\r\n");
    }
    if !has_content_length && (!body.is_empty() || matches!(verb, "POST" | "PUT" | "PATCH")) {
        let _ = write!(wire, "Content-Length: {}\r\n", body.len());
    }
    wire.extend_from_slice(b"\r\n");
    wire.extend_from_slice(body);

    stream
        .write_all(&wire)
        .map_err(|e| format!("write request failed: {e}"))?;
    let _ = stream.flush();

    let mut reader = BufReader::new(stream);
    let mut status_line = String::new();
    let n = read_line_with_cancel(&mut reader, &mut status_line, cancel, deadline)?;
    if n == 0 {
        return Err("empty HTTP response".to_owned());
    }
    let status = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<i32>().ok())
        .ok_or_else(|| format!("malformed HTTP status line: {}", status_line.trim()))?;

    let mut headers: HashMap<String, String> = HashMap::new();
    let mut line = String::new();
    loop {
        let read_n = read_line_with_cancel(&mut reader, &mut line, cancel, deadline)?;
        if read_n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().to_owned();
            headers
                .entry(key)
                .and_modify(|prev| {
                    prev.push_str(", ");
                    prev.push_str(&val);
                })
                .or_insert(val);
        }
    }

    Ok((status, headers, reader))
}

fn pump_response_body<R, F>(
    reader: &mut BufReader<R>,
    status: i32,
    method: &str,
    headers: &HashMap<String, String>,
    cancel: &AtomicBool,
    deadline: std::time::Instant,
    mut on_chunk: F,
) -> Result<(), String>
where
    R: Read,
    F: FnMut(&[u8]) -> bool,
{
    if method.eq_ignore_ascii_case("HEAD") || status == 204 || status == 304 {
        return Ok(());
    }
    let is_chunked = headers
        .get("transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"));

    if is_chunked {
        let mut size_line = String::new();
        loop {
            let n = read_line_with_cancel(reader, &mut size_line, cancel, deadline)?;
            if n == 0 {
                return Err("unexpected EOF before final HTTP chunk".to_owned());
            }
            let hex_part = size_line.split(';').next().unwrap_or("").trim();
            if hex_part.is_empty() {
                continue;
            }
            let chunk_len = usize::from_str_radix(hex_part, 16)
                .map_err(|_| format!("invalid chunk size: {hex_part}"))?;
            if chunk_len == 0 {
                // The empty line after the optional trailers terminates a chunked message.
                loop {
                    if read_line_with_cancel(reader, &mut size_line, cancel, deadline)? == 0 {
                        return Err("unexpected EOF in HTTP chunk trailers".to_owned());
                    }
                    if size_line == "\r\n" {
                        return Ok(());
                    }
                }
            }
            let mut remaining = chunk_len;
            let mut buf = [0u8; 8192];
            while remaining > 0 {
                let want = remaining.min(buf.len());
                read_exact_with_cancel(reader, &mut buf[..want], cancel, deadline)?;
                remaining -= want;
                if !on_chunk(&buf[..want]) {
                    return Ok(());
                }
            }
            // Consume trailing \r\n after chunk data
            let mut crlf = [0u8; 2];
            read_exact_with_cancel(reader, &mut crlf, cancel, deadline)?;
            if crlf != *b"\r\n" {
                return Err("invalid HTTP chunk terminator".to_owned());
            }
        }
    }

    if let Some(cl_str) = headers.get("content-length") {
        if let Ok(mut remaining) = cl_str.trim().parse::<usize>() {
            let mut buf = [0u8; 8192];
            while remaining > 0 {
                let want = remaining.min(buf.len());
                let n = read_chunk_with_cancel(reader, &mut buf[..want], cancel, deadline)?;
                if n == 0 {
                    return Err("unexpected EOF while reading response body".to_owned());
                }
                remaining -= n;
                if !on_chunk(&buf[..n]) {
                    return Ok(());
                }
            }
            return Ok(());
        }
    }

    let mut buf = [0u8; 8192];
    loop {
        let n = read_chunk_with_cancel(reader, &mut buf, cancel, deadline)?;
        if n == 0 {
            break;
        }
        if !on_chunk(&buf[..n]) {
            break;
        }
    }
    Ok(())
}

/// Perform a blocking HTTP/HTTPS request (run on a worker thread) with redirect, chunked decoding,
/// and cooperative cancellation support.
pub fn fetch_request(
    url: &str,
    method: &str,
    headers: &[(String, String)],
    body: &[u8],
    cancel: &AtomicBool,
    timeout: Duration,
) -> Result<HttpResponse, String> {
    let mut status = 0;
    let mut response_headers = HashMap::new();
    let mut bytes = Vec::new();
    stream_request(
        url,
        method,
        headers,
        body,
        cancel,
        timeout,
        |code, fields| {
            status = code;
            response_headers.clone_from(fields);
        },
        |chunk| {
            bytes.extend_from_slice(chunk);
            true
        },
    )?;
    Ok(HttpResponse {
        status,
        headers: response_headers,
        body: bytes,
    })
}

/// Perform a streaming HTTP/HTTPS request, invoking `on_open(status, headers)` once headers
/// arrive and `on_chunk(bytes)` immediately for each decoded chunk (ideal for SSE / NDJSON chat).
pub fn stream_request<FOpen, FChunk>(
    url: &str,
    method: &str,
    headers: &[(String, String)],
    body: &[u8],
    cancel: &AtomicBool,
    timeout: Duration,
    mut on_open: FOpen,
    on_chunk: FChunk,
) -> Result<(), String>
where
    FOpen: FnMut(i32, &HashMap<String, String>),
    FChunk: FnMut(&[u8]) -> bool,
{
    stream_request_with(&tls_client_config, url, method, headers, body, cancel, timeout, |s, h, _, _| on_open(s, h), on_chunk)
}

#[allow(clippy::too_many_arguments)]
pub fn stream_request_with_meta<FOpen, FChunk>(
    url: &str,
    method: &str,
    headers: &[(String, String)],
    body: &[u8],
    cancel: &AtomicBool,
    timeout: Duration,
    follow_redirects: bool,
    on_open: FOpen,
    on_chunk: FChunk,
) -> Result<(), String>
where
    FOpen: FnMut(i32, &HashMap<String, String>, &str, bool),
    FChunk: FnMut(&[u8]) -> bool,
{
    stream_request_inner(
        &tls_client_config,
        url,
        method,
        headers,
        body,
        cancel,
        timeout,
        true,
        &[],
        follow_redirects,
        on_open,
        on_chunk,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn stream_request_prefetch<FOpen, FChunk>(
    url: &str,
    method: &str,
    headers: &[(String, String)],
    body: &[u8],
    cancel: &AtomicBool,
    timeout: Duration,
    allow_non_loopback_http: bool,
    sensitive_headers: &[String],
    on_open: FOpen,
    on_chunk: FChunk,
) -> Result<(), String>
where
    FOpen: FnMut(i32, &HashMap<String, String>, &str, bool),
    FChunk: FnMut(&[u8]) -> bool,
{
    stream_request_inner(
        &tls_client_config,
        url,
        method,
        headers,
        body,
        cancel,
        timeout,
        allow_non_loopback_http,
        sensitive_headers,
        true,
        on_open,
        on_chunk,
    )
}

#[allow(clippy::too_many_arguments)]
fn stream_request_with<FOpen, FChunk>(
    tls: TlsSource,
    url: &str,
    method: &str,
    headers: &[(String, String)],
    body: &[u8],
    cancel: &AtomicBool,
    timeout: Duration,
    on_open: FOpen,
    on_chunk: FChunk,
) -> Result<(), String>
where
    FOpen: FnMut(i32, &HashMap<String, String>, &str, bool),
    FChunk: FnMut(&[u8]) -> bool,
{
    stream_request_inner(
        tls, url, method, headers, body, cancel, timeout, true, &[], true, on_open, on_chunk,
    )
}

#[allow(clippy::too_many_arguments)]
fn stream_request_inner<FOpen, FChunk>(
    tls: TlsSource,
    url: &str,
    method: &str,
    headers: &[(String, String)],
    body: &[u8],
    cancel: &AtomicBool,
    timeout: Duration,
    allow_non_loopback_http: bool,
    sensitive_headers: &[String],
    follow_redirects: bool,
    mut on_open: FOpen,
    mut on_chunk: FChunk,
) -> Result<(), String>
where
    FOpen: FnMut(i32, &HashMap<String, String>, &str, bool),
    FChunk: FnMut(&[u8]) -> bool,
{
    let deadline = std::time::Instant::now() + timeout;
    let mut cur_url = url.to_owned();
    let mut cur_method = method;
    let mut cur_body = body;
    let mut cur_headers = Cow::Borrowed(headers);
    let mut redirected = false;

    for _hop in 0..=5 {
        let parsed = parse_url(&cur_url)?;
        if !allow_non_loopback_http
            && !parsed.https
            && !bake_core::prefetch::is_loopback_host(&parsed.host)
        {
            return Err(format!("cleartext http prefetch blocked for host {}", parsed.host));
        }
        let (status, resp_headers, mut reader) = send_and_read_headers(
            &parsed,
            cur_method,
            &cur_headers,
            cur_body,
            cancel,
            deadline,
            timeout.min(Duration::from_secs(15)),
            tls,
        )?;
        let _ = follow_redirects;
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            if let Some(loc) = resp_headers.get("location") {
                let next_url = resolve_redirect(&parsed, loc)?;
                let next_parsed = parse_url(&next_url)?;
                if !allow_non_loopback_http
                    && !next_parsed.https
                    && !bake_core::prefetch::is_loopback_host(&next_parsed.host)
                {
                    return Err(format!(
                        "cleartext http redirect blocked for host {}",
                        next_parsed.host
                    ));
                }
                let cross_origin = next_parsed.https != parsed.https
                    || !next_parsed.host.eq_ignore_ascii_case(&parsed.host)
                    || next_parsed.port != parsed.port;
                if cross_origin {
                    cur_headers.to_mut().retain(|(name, _)| {
                        let lower = name.to_ascii_lowercase();
                        !matches!(
                            lower.as_str(),
                            "authorization" | "cookie" | "proxy-authorization" | "host"
                        ) && !sensitive_headers.iter().any(|sh| sh == &lower)
                    });
                }
                cur_url = next_url;
                redirected = true;
                if (matches!(status, 301 | 302) && cur_method.eq_ignore_ascii_case("POST"))
                    || (status == 303
                        && !cur_method.eq_ignore_ascii_case("GET")
                        && !cur_method.eq_ignore_ascii_case("HEAD"))
                {
                    cur_method = "GET";
                    cur_body = &[];
                    cur_headers.to_mut().retain(|(name, _)| {
                        !matches!(
                            name.to_ascii_lowercase().as_str(),
                            "content-encoding" | "content-language" | "content-location"
                                | "content-type" | "content-length" | "transfer-encoding"
                        )
                    });
                }
                continue;
            }
        }
        on_open(status, &resp_headers, &cur_url, redirected);
        return pump_response_body(
            &mut reader,
            status,
            cur_method,
            &resp_headers,
            cancel,
            deadline,
            &mut on_chunk,
        );
    }
    Err("too many redirects".to_owned())
}
