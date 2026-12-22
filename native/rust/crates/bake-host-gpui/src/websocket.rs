use crate::JsiValue;
use futures_util::{SinkExt, StreamExt};
use std::{collections::HashMap, time::Duration};
use tokio::{sync::mpsc, task::JoinHandle, time::timeout};
use tokio_tungstenite::{
    Connector, connect_async_tls_with_config,
    tungstenite::{
        Message,
        client::IntoClientRequest,
        protocol::{CloseFrame, WebSocketConfig},
    },
};

const WRITE_TIMEOUT: Duration = Duration::from_secs(30);

pub(crate) struct Socket {
    tx: mpsc::Sender<Message>,
    task: JoinHandle<()>,
}

impl Drop for Socket {
    fn drop(&mut self) {
        self.task.abort();
    }
}

fn parse_outgoing_message(method: &str, args: &[JsiValue]) -> Result<Message, String> {
    match (method, args) {
        ("send", [_, JsiValue::String(s)]) => Ok(Message::text(s.clone())),
        ("send", [_, JsiValue::Bytes(bytes)]) => Ok(Message::binary(bytes.clone())),
        ("close", [_, JsiValue::Null | JsiValue::Undefined, ..]) | ("close", [_]) => {
            Ok(Message::Close(None))
        }
        ("close", [_, JsiValue::Number(code), JsiValue::String(reason)]) => {
            Ok(Message::Close(Some(CloseFrame {
                code: (*code as u16).into(),
                reason: reason.clone().into(),
            })))
        }
        _ => Err("Invalid WebSocket call".into()),
    }
}

pub(crate) fn invoke(
    sockets: &mut HashMap<u32, Socket>,
    method: &str,
    args: &[JsiValue],
    handle: crate::DesktopHostHandle,
) -> Result<JsiValue, String> {
    let id = args
        .first()
        .and_then(JsiValue::as_f64)
        .ok_or("Missing socket id")? as u32;
    let accepted = match (method, args) {
        ("open", [_, JsiValue::String(url), JsiValue::Array(protocols)]) => {
            let runtime = crate::async_runtime()?;
            let protocols = protocols
                .iter()
                .filter_map(JsiValue::as_str)
                .collect::<Vec<_>>()
                .join(", ");
            let url = url.clone();
            // Match the per-socket pending message limit enforced by web-socket.js.
            let (tx, rx) = mpsc::channel(16_384);
            let task = runtime.spawn(async move {
                let emit = |kind, data| handle.socket_event(id, kind, data);
                if exchange(&url, &protocols, rx, emit).await.is_err() {
                    emit("error", JsiValue::Null);
                }
            });
            sockets.insert(id, Socket { tx, task });
            true
        }
        ("cancel", _) => sockets.remove(&id).is_some(),
        _ => {
            let Some(socket) = sockets.get(&id) else {
                return Ok(JsiValue::Bool(false));
            };
            let msg = parse_outgoing_message(method, args)?;
            socket.tx.try_send(msg).is_ok()
        }
    };
    Ok(JsiValue::Bool(accepted))
}

async fn exchange(
    url: &str,
    protocols: &str,
    mut rx: mpsc::Receiver<Message>,
    emit: impl Fn(&'static str, JsiValue),
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let mut request = url.into_client_request()?;
    if !protocols.is_empty() {
        request
            .headers_mut()
            .insert("Sec-WebSocket-Protocol", protocols.parse()?);
    }
    let tls = if url.starts_with("wss:") {
        Some(Connector::Rustls(crate::net::tls_client_config()?))
    } else {
        None
    };
    let config = WebSocketConfig::default().max_message_size(Some(16 * 1024 * 1024));
    let (mut ws, response) = timeout(
        Duration::from_secs(30),
        connect_async_tls_with_config(request, Some(config), false, tls),
    )
    .await??;
    // Tungstenite checks the first accept/protocol value. We offered no extensions.
    let headers = response.headers();
    if headers.contains_key("Sec-WebSocket-Extensions")
        || headers.get_all("Sec-WebSocket-Protocol").iter().count() > 1
        || headers.get_all("Sec-WebSocket-Accept").iter().count() > 1
    {
        return Err("Invalid WebSocket response headers".into());
    }
    let selected = headers
        .get("Sec-WebSocket-Protocol")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("");
    emit("open", JsiValue::String(selected.into()));
    let mut closing = None;
    loop {
        tokio::select! {
            outgoing = rx.recv(), if closing.is_none() => {
                let Some(msg) = outgoing else { return Ok(()) };
                let size = msg.len();
                let close = msg.is_close();
                timeout(WRITE_TIMEOUT, ws.send(msg)).await??;
                if close {
                    closing = Some(tokio::time::Instant::now() + Duration::from_secs(10));
                } else {
                    emit("sent", JsiValue::Number(size as f64));
                }
            }
            incoming = ws.next() => match incoming.ok_or("connection lost")?? {
                Message::Text(text) => emit("message", JsiValue::String(text.to_string())),
                Message::Binary(bytes) => emit("message", JsiValue::Bytes(bytes.to_vec())),
                Message::Ping(_) => timeout(WRITE_TIMEOUT, ws.flush()).await??,
                Message::Close(frame) => {
                    if closing.is_none() { timeout(WRITE_TIMEOUT, ws.flush()).await??; }
                    let (code, reason) = frame.map(|f| (u16::from(f.code), f.reason.to_string())).unwrap_or_default();
                    emit("close", JsiValue::Object(vec![
                        ("code".into(), JsiValue::Number(if code == 0 {1005.} else {code as f64})),
                        ("reason".into(), JsiValue::String(reason)),
                    ]));
                    return Ok(());
                }
                _ => {}
            },
            _ = async { if let Some(deadline) = closing { tokio::time::sleep_until(deadline).await } }, if closing.is_some() => return Err("close timeout".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use tokio::net::TcpListener;
    use tokio_tungstenite::{
        accept_hdr_async,
        tungstenite::handshake::server::{Request, Response},
    };

    async fn handshake(extra: Option<(&'static str, &'static str)>) -> Vec<&'static str> {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/", listener.local_addr().unwrap());
        let server = async {
            let (stream, _) = listener.accept().await.unwrap();
            let mut peer = accept_hdr_async(stream, |_: &Request, mut response: Response| {
                let headers = response.headers_mut();
                headers.insert("Sec-WebSocket-Protocol", "echo".parse().unwrap());
                if let Some((name, value)) = extra {
                    headers.append(name, value.parse().unwrap());
                }
                Ok(response)
            })
            .await
            .unwrap();
            let _ = peer.close(None).await;
            peer
        };
        let (_tx, rx) = mpsc::channel(1);
        let events = RefCell::new(Vec::new());
        let client = exchange(&url, "echo", rx, |kind, _| events.borrow_mut().push(kind));
        let (result, _peer) = tokio::join!(client, server);
        assert_eq!(result.is_err(), extra.is_some(), "{extra:?}: {result:?}");
        events.into_inner()
    }

    #[tokio::test]
    async fn opens_only_after_valid_negotiation() {
        assert_eq!(handshake(None).await, ["open", "close"]);
        for header in [
            ("Sec-WebSocket-Extensions", "permessage-deflate"),
            ("Sec-WebSocket-Protocol", "other"),
            ("Sec-WebSocket-Accept", "other"),
        ] {
            assert!(handshake(Some(header)).await.is_empty());
        }
    }

    #[test]
    fn parse_close_messages_supports_empty_and_explicit_codes() {
        for empty_args in [
            vec![JsiValue::Number(1.0), JsiValue::Null, JsiValue::String(String::new())],
            vec![JsiValue::Number(1.0), JsiValue::Undefined, JsiValue::String(String::new())],
            vec![JsiValue::Number(1.0)],
        ] {
            assert!(matches!(
                parse_outgoing_message("close", &empty_args),
                Ok(Message::Close(None))
            ));
        }

        match parse_outgoing_message(
            "close",
            &[
                JsiValue::Number(1.0),
                JsiValue::Number(1000.0),
                JsiValue::String(String::new()),
            ],
        ) {
            Ok(Message::Close(Some(frame))) => {
                assert_eq!(u16::from(frame.code), 1000);
                assert_eq!(frame.reason.to_string(), "");
            }
            other => panic!("expected close(1000), got {other:?}"),
        }

        match parse_outgoing_message(
            "close",
            &[
                JsiValue::Number(1.0),
                JsiValue::Number(3000.0),
                JsiValue::String("x".into()),
            ],
        ) {
            Ok(Message::Close(Some(frame))) => {
                assert_eq!(u16::from(frame.code), 3000);
                assert_eq!(frame.reason.to_string(), "x");
            }
            other => panic!("expected close(3000, \"x\"), got {other:?}"),
        }

        assert!(parse_outgoing_message(
            "close",
            &[JsiValue::Number(1.0), JsiValue::Bool(true), JsiValue::String(String::new())],
        )
        .is_err());
    }

    async fn run_client_close(args: &[JsiValue]) -> (Option<(u16, String)>, Vec<(&'static str, JsiValue)>) {
        let outgoing = parse_outgoing_message("close", args).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/", listener.local_addr().unwrap());
        let server = async {
            let (stream, _) = listener.accept().await.unwrap();
            let mut peer = accept_hdr_async(stream, |_: &Request, response: Response| Ok(response))
                .await
                .unwrap();
            let received = loop {
                match peer.next().await {
                    Some(Ok(Message::Close(frame))) => {
                        let _ = peer.flush().await;
                        break frame.map(|f| (u16::from(f.code), f.reason.to_string()));
                    }
                    Some(Ok(_)) => continue,
                    other => panic!("expected peer Close frame, got {other:?}"),
                }
            };
            (received, peer)
        };
        let (tx, rx) = mpsc::channel(4);
        let pending_close = RefCell::new(Some(outgoing));
        let events = RefCell::new(Vec::new());
        let client = exchange(&url, "", rx, |kind, data| {
            if kind == "open" {
                if let Some(msg) = pending_close.borrow_mut().take() {
                    tx.try_send(msg).unwrap();
                }
            }
            events.borrow_mut().push((kind, data));
        });
        let (result, (received, _peer)) = tokio::join!(client, server);
        assert!(result.is_ok(), "expected clean close handshake, got {result:?}");
        (received, events.into_inner())
    }

    #[tokio::test]
    async fn client_close_frames_roundtrip_without_error() {
        let cases: Vec<(Vec<JsiValue>, Option<(u16, String)>, f64, &str)> = vec![
            (
                vec![JsiValue::Number(1.0), JsiValue::Null, JsiValue::String(String::new())],
                None,
                1005.0,
                "",
            ),
            (
                vec![JsiValue::Number(1.0), JsiValue::Number(1000.0), JsiValue::String(String::new())],
                Some((1000, String::new())),
                1000.0,
                "",
            ),
            (
                vec![JsiValue::Number(1.0), JsiValue::Number(3000.0), JsiValue::String("x".into())],
                Some((3000, "x".into())),
                3000.0,
                "x",
            ),
        ];

        for (args, expected_wire, expected_code, expected_reason) in cases {
            let (wire, events) = run_client_close(&args).await;
            assert_eq!(wire, expected_wire);
            let kinds: Vec<&str> = events.iter().map(|(k, _)| *k).collect();
            assert_eq!(kinds, ["open", "close"]);
            assert_eq!(
                events[1].1,
                JsiValue::Object(vec![
                    ("code".into(), JsiValue::Number(expected_code)),
                    ("reason".into(), JsiValue::String(expected_reason.into())),
                ])
            );
        }
    }

    #[tokio::test]
    async fn client_close_errors_when_server_drops_tcp_without_reply() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("ws://{}/", listener.local_addr().unwrap());
        let server = async {
            let (stream, _) = listener.accept().await.unwrap();
            let mut peer = accept_hdr_async(stream, |_: &Request, response: Response| Ok(response))
                .await
                .unwrap();
            // Wait for client's empty Close frame, then drop TCP without flushing a Close reply.
            let _ = peer.next().await;
            drop(peer);
        };
        let (tx, rx) = mpsc::channel(4);
        let pending_close = RefCell::new(Some(Message::Close(None)));
        let events = RefCell::new(Vec::new());
        let client = exchange(&url, "", rx, |kind, _| {
            if kind == "open" {
                if let Some(msg) = pending_close.borrow_mut().take() {
                    tx.try_send(msg).unwrap();
                }
            }
            events.borrow_mut().push(kind);
        });
        let (result, ()) = tokio::join!(client, server);
        assert!(result.is_err(), "expected transport error when server drops TCP without Close reply");
        // `invoke` emits "error" when `exchange` returns Err; `exchange` itself must not emit "close".
        assert_eq!(events.into_inner(), ["open"]);
    }
}
