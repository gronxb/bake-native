//! Comprehensive desktop parity E2E suite for `bake-host-gpui`:
//! - IME composition (Korean Hangul preedit + commit), caret navigation, selection, clipboard, undo, TextArea multiline
//! - Native HTTP `fetch()` (GET/POST/headers/404/network error/cancel) & real-time chunked `HttpStream` SSE
//! - Non-blocking background async image decoding over real loopback HTTP + error handling
//! - Desktop accessibility tree, `aria-live` announcements, keyboard focus traversal, programmatic a11y actions
//! - CSS `transform` rotate / scale scene matrices, transformed SVG/raster rendering, & inverse-transformed hit-testing

use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use bake_core::style::Transform2D;
use bake_core::style_keys::{HANDLER_LOAD, HANDLER_PRESS};
use bake_core::tags::Tag;
use bake_host_gpui::images::DecodedMedia;
use bake_host_gpui::{BakeDesktopHost, PaintContent};

static E2E_CLIPBOARD_LOCK: Mutex<()> = Mutex::new(());

/// Encode a valid 4x3 RGBA PNG in memory using the `image` crate (for real HTTP image decode tests).
fn make_test_png_bytes(w: u32, h: u32) -> Vec<u8> {
    let mut img = image::RgbaImage::new(w, h);
    for (x, y, px) in img.enumerate_pixels_mut() {
        *px = image::Rgba([(x * 40) as u8, (y * 60) as u8, 220, 255]);
    }
    let mut buf = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(img)
        .write_to(&mut buf, image::ImageFormat::Png)
        .expect("encode test png");
    buf.into_inner()
}

fn wait_until<F: FnMut(&mut BakeDesktopHost) -> bool>(
    host: &mut BakeDesktopHost,
    timeout: Duration,
    mut pred: F,
) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        let _ = host.drain_host_commands();
        let _ = host.flush_due_timers();
        let _ = host.flush_rafs();
        if pred(host) {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn desktop_e2e_ime_korean_composition_cursor_selection_and_clipboard() {
    let _guard = E2E_CLIPBOARD_LOCK.lock().unwrap();
    let mut host = BakeDesktopHost::new(480.0, 320.0, 2.0);
    host.load_stylesheet(
        r#"
        .wrap { width: 480px; height: 320px; padding: 12px; flex-direction: column; gap: 12px; }
        .single { width: 320px; height: 40px; font-size: 16px; }
        .multi { width: 320px; height: 120px; font-size: 14px; }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var wrap = __bn.create({div});
        __bn.className(wrap, "wrap");

        var inp = __bn.create({input});
        __bn.className(inp, "single");
        __bn.attr(inp, "data-testid", "single-input");
        __bn.attr(inp, "placeholder", "Type message");
        __bn.insert(wrap, inp, null);

        var ta = __bn.create({textarea});

        __bn.attr(ta, "multiline", "true");
        __bn.className(ta, "multi");
        __bn.attr(ta, "data-testid", "composer");
        __bn.insert(wrap, ta, null);

        __bn.insert(root, wrap, null);

        var evs = [];
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (type === "input" || type === "change" || type === "compositionstart" || type === "compositionupdate" || type === "compositionend" || type === "focus" || type === "blur") {{
                evs.push(type + ":" + (extra || ""));
                console.log("ev:" + type + ":" + (extra || ""));
            }}
            return false;
        }};
        __bn.commit();
        "#,
        div = Tag::View as u32,
        input = Tag::TextInput as u32,
        textarea = Tag::TextInput as u32,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "ime_e2e.js")
        .expect("eval ime test");
    let _ = host.build_scene(480.0, 320.0, 2.0);

    // 1. Focus single-line input via click
    let tree = host.a11y_tree().expect("a11y tree");
    let single = tree.find_by_test_id("single-input").expect("single-input");
    host.handle_click(single.frame.x + 10.0, single.frame.y + 10.0);
    assert!(host.focused_is_text_input());

    // 2. Korean IME preedit composition: "ㅎ" -> "하" -> "한" -> commit "한글 "
    assert!(host.ime_replace_and_mark_text_in_range(None, "ㅎ", None));
    assert_eq!(host.ime_marked_text_range(), Some(0..1));
    assert!(host.ime_replace_and_mark_text_in_range(None, "하", None));
    assert_eq!(host.ime_marked_text_range(), Some(0..1));
    assert!(host.ime_replace_and_mark_text_in_range(None, "한", None));
    // Verify IME candidate popup bounds are computed cleanly inside the input
    let ime_box = host
        .ime_bounds_for_utf16_range(0..1)
        .expect("ime bounds for marked range");
    assert!(ime_box.x >= single.frame.x && ime_box.h >= 16.0);
    // Commit "한글 " replacing the marked range
    assert!(host.ime_replace_text_in_range(None, "한글 "));
    assert_eq!(host.ime_marked_text_range(), None);
    let (val, ed) = host.focused_text_edit_state().expect("edit state");
    assert_eq!(val, "한글 ");
    assert_eq!(ed.cursor, "한글 ".len());

    // 3. Insert ASCII + mid-string caret navigation & Shift+Arrow selection
    assert!(host.insert_text_at_cursor("chat"));
    assert_eq!(host.focused_text_edit_state().unwrap().0, "한글 chat");
    // Move left 4 chars (before "chat"), insert "AI "
    for _ in 0..4 {
        assert!(host.handle_key_down_with_modifiers("ArrowLeft", false, false, false, false));
    }
    assert!(host.insert_text_at_cursor("AI "));
    assert_eq!(host.focused_text_edit_state().unwrap().0, "한글 AI chat");

    // Select "chat" with Shift+End, copy with Ctrl/Cmd+C, delete with Backspace, paste twice with Ctrl/Cmd+V
    assert!(host.handle_key_down_with_modifiers("End", true, false, false, false));
    let (v_sel, ed_sel) = host.focused_text_edit_state().unwrap();
    assert_eq!(ed_sel.selected_text(&v_sel), "chat");

    let (ctrl, meta) = if cfg!(target_os = "macos") {
        (false, true)
    } else {
        (true, false)
    };
    assert!(host.handle_key_down_with_modifiers("c", false, ctrl, false, meta));
    assert!(host.handle_key_down_with_modifiers("Backspace", false, false, false, false));
    assert_eq!(host.focused_text_edit_state().unwrap().0, "한글 AI ");
    assert!(host.handle_key_down_with_modifiers("v", false, ctrl, false, meta));
    assert_eq!(host.focused_text_edit_state().unwrap().0, "한글 AI chat");

    // Undo restores "한글 AI "
    assert!(host.handle_key_down_with_modifiers("z", false, ctrl, false, meta));
    assert_eq!(host.focused_text_edit_state().unwrap().0, "한글 AI ");

    // Select All + replace
    assert!(host.handle_key_down_with_modifiers("a", false, ctrl, false, meta));
    assert!(host.insert_text_at_cursor("안녕"));
    assert_eq!(host.focused_text_edit_state().unwrap().0, "안녕");

    // Scene PaintContent::Control carries accurate cursor & selection offsets
    let scene = host.build_scene(480.0, 320.0, 2.0);
    let ctrl_rec = scene
        .records
        .iter()
        .find_map(|r| match &r.content {
            PaintContent::Control {
                value,
                focused,
                cursor_utf8,
                ..
            } if *focused => Some((value.clone(), *cursor_utf8)),
            _ => None,
        })
        .expect("focused control paint record");
    assert_eq!(ctrl_rec.0, "안녕");
    assert_eq!(ctrl_rec.1, "안녕".len());

    // 4. Tab moves focus to multiline TextArea -> fires blur + change on first input!
    assert!(host.handle_key_down("tab", false));
    assert!(
        host.logs().iter().any(|(_, m)| m == "ev:change:안녕"),
        "blurring modified input must fire change event, logs={:?}",
        host.logs()
    );
    assert!(
        host.logs()
            .iter()
            .any(|(_, m)| m.starts_with("ev:compositionstart:")),
        "IME must emit compositionstart"
    );
    assert!(
        host.logs()
            .iter()
            .any(|(_, m)| m.starts_with("ev:compositionend:")),
        "IME commit must emit compositionend"
    );

    // 5. Multiline TextArea: Shift+Enter inserts newline, ArrowUp moves to line 1
    assert!(host.insert_text_at_cursor("line1"));
    assert!(host.handle_key_down_with_modifiers("Enter", true, false, false, false));
    assert!(host.insert_text_at_cursor("line2"));
    assert_eq!(host.focused_text_edit_state().unwrap().0, "line1\nline2");
    assert!(host.handle_key_down_with_modifiers("ArrowUp", false, false, false, false));
    assert!(host.insert_text_at_cursor("!"));
    assert_eq!(host.focused_text_edit_state().unwrap().0, "line1!\nline2");
}

#[test]
fn desktop_e2e_fetch_and_http_stream_over_real_loopback_server() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let addr = listener.local_addr().unwrap();

    // Minimal multi-request loopback HTTP server supporting JSON GET, POST echo, 404, and chunked SSE stream
    std::thread::spawn(move || {
        for _ in 0..4 {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            std::thread::spawn(move || {
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let first_line = req.lines().next().unwrap_or("");
                let parts: Vec<&str> = first_line.split_whitespace().collect();
                let method = parts.first().copied().unwrap_or("GET");
                let path = parts.get(1).copied().unwrap_or("/");

                if path == "/threads" {
                    let body = r#"{"threads":[{"id":"t1","title":"Desktop Parity"}]}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = stream.write_all(resp.as_bytes());
                } else if path == "/echo" && method == "POST" {
                    let body_part = req.split("\r\n\r\n").nth(1).unwrap_or("");
                    let out = format!(r#"{{"echo":{}}}"#, serde_json::json!(body_part));
                    let resp = format!(
                        "HTTP/1.1 201 Created\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        out.len(),
                        out
                    );
                    let _ = stream.write_all(resp.as_bytes());
                } else if path == "/missing" {
                    let body = r#"{"error":"not found"}"#;
                    let resp = format!(
                        "HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = stream.write_all(resp.as_bytes());
                } else if path == "/stream" {
                    let hdr = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(hdr.as_bytes());
                    for tok in ["data: Hello\n\n", "data:  from\n\n", "data:  GPUI\n\n"] {
                        let chunk = format!("{:x}\r\n{}\r\n", tok.len(), tok);
                        let _ = stream.write_all(chunk.as_bytes());
                        let _ = stream.flush();
                        std::thread::sleep(Duration::from_millis(15));
                    }
                    let _ = stream.write_all(b"0\r\n\r\n");
                    let _ = stream.flush();
                }
            });
        }
    });

    let js = format!(
        r#"
        var base = "http://127.0.0.1:{port}";
        fetch(base + "/threads").then(function(r) {{
            return r.json().then(function(d) {{
                console.log("get:" + r.status + ":" + r.ok + ":" + d.threads[0].title);
            }});
        }});
        fetch(base + "/echo", {{
            method: "POST",
            headers: {{ "content-type": "application/json" }},
            body: "ping-chat"
        }}).then(function(r) {{
            return r.json().then(function(d) {{
                console.log("post:" + r.status + ":" + d.echo);
            }});
        }});
        fetch(base + "/missing").then(function(r) {{
            console.log("missing:" + r.status + ":" + r.ok);
        }});

        var streamed = "";
        globalThis.__bnHostListeners["HttpStream.chunk"] = [function(ev) {{
            streamed += ev.chunk;
        }}];
        globalThis.__bnHostListeners["HttpStream.done"] = [function(ev) {{
            console.log("stream_done:" + ev.status + ":" + streamed.replace(/\n/g, "|"));
        }}];
        __bn.invokeModule("HttpStream", "open", [base + "/stream", {{ method: "GET" }}]);
        "#,
        port = addr.port(),
    );

    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host.boot_hermes_and_eval(js.as_bytes(), "fetch_e2e.js")
        .expect("eval fetch");

    let all_done = wait_until(&mut host, Duration::from_secs(5), |h| {
        let logs = h.logs();
        logs.iter().any(|(_, m)| m.starts_with("get:"))
            && logs.iter().any(|(_, m)| m.starts_with("post:"))
            && logs.iter().any(|(_, m)| m.starts_with("missing:"))
            && logs.iter().any(|(_, m)| m.starts_with("stream_done:"))
    });
    assert!(all_done, "fetch & HttpStream timed out, logs={:?}", host.logs());

    assert!(host
        .logs()
        .iter()
        .any(|(_, m)| m == "get:200:true:Desktop Parity"));
    assert!(host
        .logs()
        .iter()
        .any(|(_, m)| m == "post:201:ping-chat"));
    assert!(host
        .logs()
        .iter()
        .any(|(_, m)| m == "missing:404:false"));
    assert!(host
        .logs()
        .iter()
        .any(|(_, m)| m == "stream_done:200:data: Hello||data:  from||data:  GPUI||"));
}

#[test]
fn desktop_e2e_async_image_decoding_http_png_and_error_non_blocking() {
    let png_bytes = Arc::new(make_test_png_bytes(64, 48));
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind img server");
    let addr = listener.local_addr().unwrap();
    let png_srv = png_bytes.clone();

    std::thread::spawn(move || {
        for _ in 0..2 {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            let png = png_srv.clone();
            std::thread::spawn(move || {
                let mut buf = [0u8; 2048];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req
                    .lines()
                    .next()
                    .and_then(|l| l.split_whitespace().nth(1))
                    .unwrap_or("/");
                if path == "/avatar.png" {
                    // Small deliberate delay to prove commit_current() does NOT block the UI thread
                    std::thread::sleep(Duration::from_millis(40));
                    let hdr = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        png.len()
                    );
                    let _ = stream.write_all(hdr.as_bytes());
                    let _ = stream.write_all(&png);
                } else {
                    let _ = stream.write_all(
                        b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                }
            });
        }
    });

    let js = format!(
        r#"
        var root = __bn.root();
        var box = __bn.create({div});
        __bn.className(box, "img-stage");
        var okImg = __bn.create({img});
        __bn.attr(okImg, "data-testid", "remote-avatar");
        __bn.handlers(okImg, {hload});
        __bn.image(okImg, "http://127.0.0.1:{port}/avatar.png");
        __bn.insert(box, okImg, null);

        var badImg = __bn.create({img});
        __bn.attr(badImg, "data-testid", "bad-avatar");
        __bn.handlers(badImg, {hload});
        __bn.image(badImg, "http://127.0.0.1:{port}/missing.png");
        __bn.insert(box, badImg, null);
        __bn.insert(root, box, null);

        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (type === "load" || type === "error") {{
                var desc = extra && typeof extra === "object"
                    ? (type === "load" ? ("nw=" + extra.naturalWidth + ",nh=" + extra.naturalHeight) : ("err=" + extra.error))
                    : (extra || "");
                console.log("img:" + type + ":" + desc);
                return true;
            }}
            return false;
        }};
        __bn.commit();
        "#,
        div = Tag::View as u32,
        img = Tag::Image as u32,
        hload = HANDLER_LOAD,
        port = addr.port(),
    );

    let mut host = BakeDesktopHost::new(320.0, 240.0, 2.0);
    host.load_stylesheet(".img-stage { display: flex; flex-direction: column; align-items: flex-start; width: 320px; }");
    let t0 = Instant::now();
    host.boot_hermes_and_eval(js.as_bytes(), "async_img.js")
        .expect("eval async img");
    // Must return without blocking for the 40ms network latency, leaving decodes pending in background
    assert!(
        host.pending_image_decodes() > 0 || t0.elapsed() < Duration::from_millis(200),
        "remote images should decode asynchronously"
    );

    assert!(host.wait_for_pending_images(Duration::from_secs(5)));
    let scene = host.build_scene(320.0, 240.0, 2.0);
    let avatar_rec = scene
        .records
        .iter()
        .find(|r| {
            matches!(&r.content, PaintContent::Image { src, .. } if src.ends_with("/avatar.png"))
        })
        .expect("remote avatar paint record");
    assert_eq!(avatar_rec.bounds.w, 64.0);
    assert_eq!(avatar_rec.bounds.h, 48.0);

    // Verify decoded RenderImage is already in SharedMediaCache for zero-stall paint()
    let mut paint_cache =
        bake_host_gpui::element::SvgImageCache::with_shared(None, host.shared_media_cache());
    let cached = paint_cache
        .decode_media(&format!("http://127.0.0.1:{}/avatar.png", addr.port()))
        .expect("decoded image cached");
    assert!(matches!(
        cached,
        DecodedMedia::Raster {
            width: 64,
            height: 48,
            ..
        }
    ));
    assert!(host
        .logs()
        .iter()
        .any(|(_, m)| m.starts_with("img:load:") && m.contains("nw=64,nh=48")));
    assert!(host
        .logs()
        .iter()
        .any(|(_, m)| m.starts_with("img:error:")));
}

#[test]
fn desktop_e2e_accessibility_tree_live_regions_and_programmatic_actions() {
    let mut host = BakeDesktopHost::new(420.0, 360.0, 2.0);
    host.load_stylesheet(
        r#"
        .shell { width: 420px; height: 360px; flex-direction: column; gap: 8px; }
        .row { width: 380px; height: 36px; }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var main = __bn.create({main});
        __bn.attr(main, "role", "main");
        __bn.className(main, "shell");

        var h2 = __bn.create({h2});

        __bn.attr(h2, "role", "heading");

        __bn.attr(h2, "aria-level", "2");
        __bn.text(h2, "Streaming Chat");
        __bn.insert(main, h2, null);

        var status = __bn.create({div});
        __bn.attr(status, "role", "status");
        __bn.attr(status, "aria-live", "polite");
        __bn.attr(status, "data-testid", "stream-status");
        __bn.text(status, "Ready");
        __bn.insert(main, status, null);

        var composer = __bn.create({textarea});

        __bn.attr(composer, "multiline", "true");
        __bn.className(composer, "row");
        __bn.attr(composer, "data-testid", "chat-composer");
        __bn.attr(composer, "placeholder", "Ask anything...");
        __bn.insert(main, composer, null);

        var sendBtn = __bn.create({btn});

        __bn.attr(sendBtn, "role", "button");
        __bn.className(sendBtn, "row");
        __bn.attr(sendBtn, "data-testid", "send-btn");
        __bn.attr(sendBtn, "aria-description", "Submits the current prompt");
        __bn.handlers(sendBtn, {hpress});
        var btnTxt = __bn.create({text});
        __bn.text(btnTxt, "Send");
        __bn.insert(sendBtn, btnTxt, null);
        __bn.insert(main, sendBtn, null);

        __bn.insert(root, main, null);

        var sendKey = __bn.key(sendBtn);
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (key === sendKey && type === "press") {{
                __bn.text(status, "Streaming reply...");
                __bn.commit();
                return true;
            }}
            return false;
        }};
        __bn.commit();
        "#,
        main = Tag::View as u32,
        h2 = Tag::Text as u32,
        div = Tag::View as u32,
        textarea = Tag::TextInput as u32,
        btn = Tag::View as u32,
        text = Tag::Text as u32,
        hpress = HANDLER_PRESS,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "a11y_e2e.js")
        .expect("eval a11y");

    let tree = host.a11y_tree().expect("a11y tree");
    let headings = tree.find_by_role("heading", Some("Streaming Chat"));
    assert_eq!(headings.len(), 1);
    assert_eq!(headings[0].heading_level, 2);

    let comp = tree
        .find_by_test_id("chat-composer")
        .expect("chat-composer in a11y tree");
    assert_eq!(comp.role, "textbox");
    assert_eq!(comp.label, "Ask anything...");

    let send = tree.find_by_test_id("send-btn").expect("send-btn");
    assert_eq!(send.role, "button");
    assert_eq!(send.label, "Send");
    assert_eq!(send.hint, "Submits the current prompt");
    assert!(send.actions.contains(&"invoke"));

    let status = tree.find_by_test_id("stream-status").expect("stream-status");
    assert_eq!(status.live_region, Some("polite"));

    // Programmatic a11y setValue + invoke triggers live-region announcement!
    assert!(host.a11y_perform_action(comp.node_key, "setValue", Some("Hello T3")));
    assert!(host.a11y_perform_action(send.node_key, "invoke", None));

    let tree2 = host.a11y_tree().expect("updated a11y tree");
    assert_eq!(
        tree2.find_by_test_id("chat-composer").unwrap().value,
        "Hello T3"
    );
    assert!(
        host.a11y_announcements()
            .iter()
            .any(|a| a.politeness == "polite" && a.text.contains("Streaming reply")),
        "live region update must emit announcement, got {:?}",
        host.a11y_announcements()
    );
    let json = host.a11y_tree_json();
    assert!(json.contains("\"testId\":\"send-btn\""));
}

#[test]
fn desktop_e2e_transform_rotate_scale_scene_raster_and_hit_test() {
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    host.load_stylesheet(
        r#"
        body { margin: 0 }
        .stage { width: 400px; height: 300px; position: relative; }
        .scaled {
            position: absolute;
            left: 20px;
            top: 20px;
            width: 100px;
            height: 40px;
            background-color: #2563eb;
            transform: scale(1.5);
        }
        .rotated-btn {
            position: absolute;
            left: 160px;
            top: 120px;
            width: 100px;
            height: 40px;
            background-color: #10b981;
            transform: rotate(90deg);
        }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var stage = __bn.create({div});
        __bn.className(stage, "stage");

        var scaled = __bn.create({div});
        __bn.className(scaled, "scaled");
        __bn.insert(stage, scaled, null);

        var rotBtn = __bn.create({btn});

        __bn.attr(rotBtn, "role", "button");
        __bn.className(rotBtn, "rotated-btn");
        __bn.handlers(rotBtn, {hpress});
        __bn.insert(stage, rotBtn, null);

        __bn.insert(root, stage, null);

        var rotKey = __bn.key(rotBtn);
        globalThis.__bnDispatch = function(key, type) {{
            if (key === rotKey && type === "press") {{
                console.log("rotated_clicked");
                return true;
            }}
            return false;
        }};
        __bn.commit();
        "#,
        div = Tag::View as u32,
        btn = Tag::View as u32,
        hpress = HANDLER_PRESS,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "transform_e2e.js")
        .expect("eval transform");
    let scene = host.build_scene(400.0, 300.0, 2.0);

    // 1. Scale(1.5) around center (50%, 50%) expands 100x40 -> 150x60 centered at (70, 40)
    let scaled_rec = scene
        .records
        .iter()
        .find(|r| r.bg_argb == 0xFF2563EB)
        .expect("scaled record");
    assert!(scaled_rec.has_axis_scale());
    assert!((scaled_rec.bounds.w - 150.0).abs() < 0.5);
    assert!((scaled_rec.bounds.h - 60.0).abs() < 0.5);
    assert!((scaled_rec.bounds.x - -5.0).abs() < 0.5);
    assert!((scaled_rec.bounds.y - 10.0).abs() < 0.5);

    // 2. Rotate(90deg) around center (210, 140) turns 100x40 horizontal box into 40x100 vertical AABB
    let rot_rec = scene
        .records
        .iter()
        .find(|r| r.bg_argb == 0xFF10B981)
        .expect("rotated record");
    assert!(rot_rec.has_general_transform());
    let aabb = rot_rec.world_aabb();
    assert!((aabb.w - 40.0).abs() < 0.5, "rotated 90deg AABB width should be 40, got {}", aabb.w);
    assert!((aabb.h - 100.0).abs() < 0.5, "rotated 90deg AABB height should be 100, got {}", aabb.h);

    // 3. Inverse-transformed hit-testing: point (210, 180) is OUTSIDE the unrotated 100x40 box
    // (which spanned y=120..160), but INSIDE the 90deg-rotated box (which spans y=90..190)!
    assert!(
        host.handle_click(210.0, 180.0),
        "click inside rotated arm at (210, 180) must hit rotated button"
    );
    assert!(host.logs().iter().any(|(_, m)| m == "rotated_clicked"));

    // 4. Verify rotated SVG rasterization & rotated raster resampling succeed cleanly
    let mut cache = bake_host_gpui::element::SvgImageCache::default();
    let rot_tr = Transform2D::compose(0.0, 0.0, 1.0, 1.0, std::f32::consts::FRAC_PI_4, 0.0, 0.0);
    let svg_img = cache.get_or_rasterize_transformed(
        r##"<svg width="24" height="24"><path d="M4 12 L20 12" stroke="#ffffff" stroke-width="2"/></svg>"##,
        24.0,
        24.0,
        34,
        34,
        Some(rot_tr),
        0xFFFFFFFF,
        1.0,
    );
    assert!(svg_img.is_some(), "rotated SVG rasterization must succeed");

    let px = vec![255u8; 16 * 16 * 4];
    let ras_img = cache.get_or_transform_raster("test-rot", &px, 16, 16, 24, 24, rot_tr);
    assert!(ras_img.is_some(), "rotated raster resampling must succeed");
}
