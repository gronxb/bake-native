//! A `ScrollView` that a layout moves to its new end tells the app once, with the new offset (CSSOM View §4.5).
//! The numbers are those of `bake-core/tests/scroll_limit.rs` and of the Android and iOS tests.
//! The page is smaller than the window and does not start at its corner.
use super::*;
use bake_core::node::Node;
use bake_core::style_keys::HANDLER_SCROLL;
use bake_core::tags::Tag;

/// A scroll view of 150 px with six boxes of 50 px.
fn boot() -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(400., 600., 1.);
    host.load_stylesheet("body { margin: 0 }");
    let js = format!(
        "var root = __bn.root(), page = __bn.create({view}), scroll = __bn.create({scroll}), lines = [];
        __bn.attr(page, 'style', 'width: 200px; margin: 40px 0 0 30px');
        function box(height) {{ __bn.attr(scroll, 'style', 'flex-shrink: 0; height: ' + height + 'px'); }}
        box(150);
        for (var i = 0; i < 6; i++) {{
            lines.push(__bn.create({view}));
            __bn.attr(lines[i], 'style', 'height: 50px; flex-shrink: 0');
            __bn.insert(scroll, lines[i], null);
        }}
        __bn.insert(page, scroll, null);
        __bn.insert(root, page, null);
        __bn.handlers(scroll, {HANDLER_SCROLL});
        var onScroll = function () {{}};
        __bnDispatch = function (key, type, n, extra) {{
            if (type !== 'scroll') return 0;
            console.log('scroll ' + extra.x + ' ' + extra.y);
            onScroll();
            return 1;
        }};
        __bn.commit();",
        view = Tag::View as u32,
        scroll = Tag::ScrollView as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "scroll.js").unwrap();
    host
}

fn scroll_view(host: &BakeDesktopHost) -> *mut Node {
    unsafe { (&(*(&(*host.doc.root).children)[0]).children)[0] }
}

fn events(host: &BakeDesktopHost) -> Vec<String> {
    host.logs().iter().map(|(_, line)| line.clone()).collect()
}

/// What the window does for one frame.
fn frame(host: &mut BakeDesktopHost) {
    host.flush_rafs();
    host.build_scene(400., 600., 1.);
}

/// The wheel to the end, then `js` and the frame after it: the offset, and the events since the wheel.
fn after(host: &mut BakeDesktopHost, js: &str) -> (f32, Vec<String>) {
    assert!(host.handle_scroll(100., 100., 0., 1000.));
    frame(host);
    let before = events(host);
    assert_eq!(before.last().map(String::as_str), Some("scroll 0 150"));
    host.runtime.as_ref().unwrap().eval_bundle(format!("{js}; __bn.commit();").as_bytes(), "change.js").unwrap();
    frame(host);
    let offset = unsafe { (*scroll_view(host)).scroll_y };
    (offset, events(host)[before.len()..].to_vec())
}

#[test]
fn a_taller_box_and_shorter_content_send_one_event_with_the_new_end() {
    for (js, end) in [
        ("box(450)", 0.),
        ("box(250)", 50.),
        ("__bn.remove(scroll, lines[4]); __bn.remove(scroll, lines[5])", 50.),
    ] {
        let mut host = boot();
        assert_eq!(after(&mut host, js), (end, vec![format!("scroll 0 {end}")]), "{js}");
        // A steady frame.
        let sent = events(&host).len();
        frame(&mut host);
        assert_eq!(events(&host).len(), sent, "{js}");
    }
}

#[test]
fn an_offset_that_is_still_inside_sends_nothing() {
    let mut host = boot();
    assert_eq!(after(&mut host, "box(100)"), (150., vec![]));
}

/// What the app changes in its answer is on the screen in the same frame.
#[test]
fn the_answer_of_the_app_is_laid_out_in_the_same_frame() {
    let mut host = boot();
    let js = "box(250); onScroll = function () { onScroll = function () {}; box(200); }";
    assert_eq!(after(&mut host, js), (50., vec!["scroll 0 50".to_owned()]));
    assert_eq!(unsafe { host.doc.node_rect(scroll_view(&host)).h }, 200.);
}

/// The page is a scroll view too. Its app hears of it as after the wheel.
#[test]
fn a_shorter_page_sends_one_event_with_its_new_end() {
    let mut host = BakeDesktopHost::new(400., 600., 1.);
    host.load_stylesheet("body { margin: 0 }");
    let js = format!(
        "var root = __bn.root(), lines = [];
        for (var i = 0; i < 6; i++) {{
            lines.push(__bn.create({view}));
            __bn.attr(lines[i], 'style', 'height: 200px; flex-shrink: 0');
            __bn.insert(root, lines[i], null);
        }}
        __bnHostEvent = function (name, value) {{ if (name === 'scroll') console.log('page ' + value.y); }};
        __bn.commit();",
        view = Tag::View as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "page.js").unwrap();
    assert!(host.scroll_page_by(5000.));
    frame(&mut host);
    assert_eq!(events(&host), ["page 600"]);
    let js = "__bn.remove(root, lines[4]); __bn.remove(root, lines[5]); __bn.commit();";
    host.runtime.as_ref().unwrap().eval_bundle(js.as_bytes(), "change.js").unwrap();
    for _ in 0..2 {
        frame(&mut host);
        assert_eq!(unsafe { (*host.doc.root).scroll_y }, 200.);
        assert_eq!(events(&host), ["page 600", "page 200"]);
    }
}

/// Content that starts at its right end moves the host with each change of its width. The app reads the way from the
/// start, so only a change of that way is a scroll (CSSOM View §4.5 and §6).
#[test]
fn a_right_to_left_box_sends_an_event_only_when_scroll_left_changes() {
    let mut host = BakeDesktopHost::new(400., 600., 1.);
    host.load_stylesheet("body { margin: 0 }");
    let js = format!(
        "var root = __bn.root(), scroll = __bn.create({scroll}), row = __bn.create({view});
        function width(px) {{ __bn.attr(row, 'style', 'height: 50px; flex-shrink: 0; width: ' + px + 'px'); }}
        function turn(to) {{
            __bn.attr(scroll, 'style', 'margin: 40px 0 0 30px; width: 200px; height: 50px; flex: none; flex-direction: row; direction: ' + to);
        }}
        turn('rtl');
        width(600);
        __bn.insert(scroll, row, null);
        __bn.insert(root, scroll, null);
        __bn.handlers(scroll, {HANDLER_SCROLL});
        __bnDispatch = function (key, type, n, extra) {{
            if (type === 'scroll') console.log('scroll ' + extra.x + ' ' + extra.y);
            return 1;
        }};
        __bn.commit();",
        view = Tag::View as u32,
        scroll = Tag::ScrollView as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "right-to-left.js").unwrap();
    let place = |host: &BakeDesktopHost| unsafe { (*(&(*host.doc.root).children)[0]).scroll_x };
    let mut wrong = Vec::new();
    let mut sent = 0;
    let mut check = |host: &mut BakeDesktopHost, what: &str, at: f32, want: &[&str]| {
        // One event, and not another one a frame later.
        for _ in 0..2 {
            frame(host);
        }
        let all = events(host);
        if place(host) != at || all[sent..] != *want {
            wrong.push(format!("{what}: at {}, told {:?}, not {at}, {want:?}", place(host), &all[sent..]));
        }
        sent = all.len();
    };
    let eval = |host: &BakeDesktopHost, js: &str| {
        host.runtime.as_ref().unwrap().eval_bundle(format!("{js}; __bn.commit();").as_bytes(), "change.js").unwrap();
    };
    check(&mut host, "the first layout", 400., &[]);
    eval(&host, "width(700)");
    check(&mut host, "more content at the start", 500., &[]);
    assert!(host.handle_scroll(100., 60., -1000., 0.));
    check(&mut host, "the wheel to the far end", 0., &["scroll -500 0"]);
    eval(&host, "width(500)");
    check(&mut host, "less content at the far end", 0., &["scroll -300 0"]);
    eval(&host, "width(600)");
    check(&mut host, "more content away from the start", 100., &[]);
    eval(&host, "turn('ltr')");
    check(&mut host, "a turn", 0., &["scroll 0 0"]);
    eval(&host, "turn('rtl')");
    check(&mut host, "a turn back, from start to start", 400., &[]);
    assert!(host.handle_scroll(100., 60., -100., 0.));
    eval(&host, "turn('rtl; display: none')");
    check(&mut host, "the wheel, and then no box", 300., &["scroll 0 0"]);
    eval(&host, "turn('rtl')");
    check(&mut host, "the box is back", 300., &[]);
    assert!(wrong.is_empty(), "{} of 9:\n{}", wrong.len(), wrong.join("\n"));
}

/// The same for `scrollTop` of content that starts at its lower end.
#[test]
fn a_reversed_box_sends_an_event_only_when_scroll_top_changes() {
    let mut host = BakeDesktopHost::new(400., 600., 1.);
    host.load_stylesheet("body { margin: 0 }");
    let js = format!(
        "var root = __bn.root(), scroll = __bn.create({scroll}), line = __bn.create({view});
        function height(px) {{ __bn.attr(line, 'style', 'width: 50px; flex-shrink: 0; height: ' + px + 'px'); }}
        function flow(to) {{
            __bn.attr(scroll, 'style', 'margin: 40px 0 0 30px; width: 200px; height: 200px; flex: none; flex-direction: ' + to);
        }}
        flow('column-reverse');
        height(600);
        __bn.insert(scroll, line, null);
        __bn.insert(root, scroll, null);
        __bn.handlers(scroll, {HANDLER_SCROLL});
        __bnDispatch = function (key, type, n, extra) {{
            if (type === 'scroll') console.log('scroll ' + n + ' ' + extra.x + ' ' + extra.y);
            return 1;
        }};
        __bn.commit();",
        view = Tag::View as u32,
        scroll = Tag::ScrollView as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "reversed.js").unwrap();
    let place = |host: &BakeDesktopHost| unsafe { (*(&(*host.doc.root).children)[0]).scroll_y };
    let mut wrong = Vec::new();
    let mut sent = 0;
    let mut check = |host: &mut BakeDesktopHost, what: &str, at: f32, want: &[&str]| {
        // One event, and not another one a frame later.
        for _ in 0..2 {
            frame(host);
        }
        let all = events(host);
        if place(host) != at || all[sent..] != *want {
            wrong.push(format!("{what}: at {}, told {:?}, not {at}, {want:?}", place(host), &all[sent..]));
        }
        sent = all.len();
    };
    let eval = |host: &BakeDesktopHost, js: &str| {
        host.runtime.as_ref().unwrap().eval_bundle(format!("{js}; __bn.commit();").as_bytes(), "change.js").unwrap();
    };
    check(&mut host, "the first layout", 400., &[]);
    eval(&host, "height(700)");
    check(&mut host, "more content at the start", 500., &[]);
    assert!(host.handle_scroll(100., 100., 0., -1000.));
    check(&mut host, "the wheel to the far end", 0., &["scroll -500 0 -500"]);
    eval(&host, "height(500)");
    check(&mut host, "less content at the far end", 0., &["scroll -300 0 -300"]);
    eval(&host, "height(600)");
    check(&mut host, "more content away from the start", 100., &[]);
    eval(&host, "flow('column')");
    check(&mut host, "a turn", 0., &["scroll 0 0 0"]);
    eval(&host, "flow('column-reverse')");
    check(&mut host, "a turn back, from start to start", 400., &[]);
    assert!(host.handle_scroll(100., 100., 0., -100.));
    eval(&host, "flow('column-reverse; display: none')");
    check(&mut host, "the wheel, and then no box", 300., &["scroll 0 0 0"]);
    eval(&host, "flow('column-reverse')");
    check(&mut host, "the box is back", 300., &[]);
    assert!(wrong.is_empty(), "{} of 9:\n{}", wrong.len(), wrong.join("\n"));
}

/// The app hears of two boxes in the order in which they were scrolled (CSSOM View §13.2). Content that grows at the start
/// of the right-to-left box `a` moves its host, and is no scroll. The steps are those of `bake-core/tests/rtl_scroll_box.rs`.
#[test]
fn a_moved_start_takes_no_place_in_the_order_of_the_events() {
    let mut wrong = Vec::new();
    for (what, before, js, want) in [
        ("the start moves, then b and a", "", "width(700); to_b(); to_a()", ["b 0 10", "a -20 0"]),
        ("the start moves, then a and b", "", "width(700); to_a(); to_b()", ["a -20 0", "b 0 10"]),
        ("the layout scrolls a, then b and a", "__bn.scrollTo(a, -400, 0, false)", "width(500); to_b(); to_a()", ["a -20 0", "b 0 10"]),
    ] {
        let mut host = BakeDesktopHost::new(400., 600., 1.);
        host.load_stylesheet("body { margin: 0 }");
        let js_of_the_page = format!(
            "var names = {{}};
            function box(name, css, content) {{
                var scroll = __bn.create({scroll}), row = __bn.create({view});
                __bn.attr(scroll, 'style', 'margin: 20px 0 0 30px; width: 200px; height: 100px; flex: none; ' + css);
                __bn.attr(row, 'style', 'flex-shrink: 0; ' + content);
                __bn.insert(scroll, row, null);
                __bn.insert(__bn.root(), scroll, null);
                __bn.handlers(scroll, {HANDLER_SCROLL});
                names[__bn.key(scroll)] = name;
                return [scroll, row];
            }}
            var [a, row] = box('a', 'flex-direction: row; direction: rtl', 'width: 600px; height: 50px');
            var [b] = box('b', '', 'width: 200px; height: 400px');
            function width(px) {{ __bn.attr(row, 'style', 'flex-shrink: 0; height: 50px; width: ' + px + 'px'); }}
            function to_a() {{ __bn.scrollTo(a, -20, 0, false); }}
            function to_b() {{ __bn.scrollTo(b, 0, 10, false); }}
            __bnDispatch = function (key, type, n, extra) {{
                if (type === 'scroll') console.log(names[key] + ' ' + extra.x + ' ' + extra.y);
                return 1;
            }};
            __bn.commit();",
            view = Tag::View as u32,
            scroll = Tag::ScrollView as u32,
        );
        host.boot_hermes_and_eval(js_of_the_page.as_bytes(), "order.js").unwrap();
        let eval = |host: &BakeDesktopHost, js: &str| {
            host.runtime.as_ref().unwrap().eval_bundle(format!("{js}; __bn.commit();").as_bytes(), "change.js").unwrap();
        };
        eval(&host, before);
        for _ in 0..3 {
            frame(&mut host);
        }
        let sent = events(&host).len();
        eval(&host, js);
        for _ in 0..2 {
            frame(&mut host);
        }
        let told = events(&host)[sent..].to_vec();
        if told != want {
            wrong.push(format!("{what}: {told:?}, not {want:?}"));
        }
    }
    assert!(wrong.is_empty(), "{} of 3:\n{}", wrong.len(), wrong.join("\n"));
}

/// However small the way is, `scrollLeft` is another number after it. Only a start that moves is subtracted anew, and the
/// last bits of that are no scroll.
#[test]
fn a_layout_that_moves_a_box_by_less_than_a_pixel_sends_an_event() {
    let mut wrong = Vec::new();
    for (what, direction, from, width, at, want) in [
        ("left-to-right, and everything fits", "ltr", "1 / 2048", 150., 0., &["scroll 0 0"][..]),
        ("right-to-left, and the start moves", "rtl", "-20.1", 733.7, 513.6, &[][..]),
    ] {
        let mut host = BakeDesktopHost::new(400., 600., 1.);
        host.load_stylesheet("body { margin: 0 }");
        let js = format!(
            "var scroll = __bn.create({scroll}), row = __bn.create({view});
            function width(px) {{ __bn.attr(row, 'style', 'height: 50px; flex-shrink: 0; width: ' + px + 'px'); }}
            __bn.attr(scroll, 'style', 'margin: 40px 0 0 30px; width: 200px; height: 50px; flex: none; flex-direction: row; direction: {direction}');
            width(600);
            __bn.insert(scroll, row, null);
            __bn.insert(__bn.root(), scroll, null);
            __bn.handlers(scroll, {HANDLER_SCROLL});
            __bnDispatch = function (key, type, n, extra) {{
                if (type === 'scroll') console.log('scroll ' + extra.x + ' ' + extra.y);
                return 1;
            }};
            __bn.commit();",
            view = Tag::View as u32,
            scroll = Tag::ScrollView as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "small.js").unwrap();
        let eval = |host: &BakeDesktopHost, js: &str| {
            host.runtime.as_ref().unwrap().eval_bundle(js.as_bytes(), "change.js").unwrap();
        };
        eval(&host, &format!("__bn.scrollTo(scroll, {from}, 0, false)"));
        for _ in 0..2 {
            frame(&mut host);
        }
        let sent = events(&host).len();
        assert_eq!(sent, 1, "SETUP: {what}: {:?}", events(&host));
        let scroll = unsafe { (&(*host.doc.root).children)[0] };
        let left = |host: &BakeDesktopHost| unsafe { host.doc.scroll_from_start(scroll, ((*scroll).scroll_x, 0.)).0 };
        let before = left(&host);
        eval(&host, &format!("width({width}); __bn.commit()"));
        for _ in 0..2 {
            frame(&mut host);
        }
        assert_ne!(left(&host), before, "SETUP: {what}: another number, if only in its last bits");
        let (told, place) = (events(&host)[sent..].to_vec(), unsafe { (*scroll).scroll_x });
        if told != *want || (place - at).abs() > 0.5 {
            wrong.push(format!("{what}: at {place}, told {told:?}, not {at}, {want:?}"));
        }
    }
    assert!(wrong.is_empty(), "{} of 2:\n{}", wrong.len(), wrong.join("\n"));
}
