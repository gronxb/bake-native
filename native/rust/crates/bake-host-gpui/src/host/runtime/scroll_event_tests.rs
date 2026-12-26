//! `scroll` tells the app of each offset that changed, whoever changed it, once per drawn frame.
//! The root is smaller than the window and does not start at its corner.
use super::*;
use bake_core::style_keys::{BAKE_LIST_FLAG_STICKY_BOTTOM, HANDLER_LAYOUT, HANDLER_SCROLL, StyleKey};
use bake_core::tags::Tag;

const KINDS: [Tag; 2] = [Tag::ScrollView, Tag::List];

/// 150 px that show ten rows of 50 px. An event of a list also has the height of its content, and whether it is at its end.
fn boot(kind: Tag, flags: u32) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(400., 600., 1.);
    load(&mut host, kind, flags);
    for _ in 0..3 {
        frame(&mut host);
    }
    assert!(!host.has_pending_rafs(), "SETUP: the page is still");
    host
}

fn load(host: &mut BakeDesktopHost, kind: Tag, flags: u32) {
    host.load_stylesheet("body { margin: 0 }");
    let js = format!(
        "var root = __bn.root(), page = __bn.create({view}), scroll = __bn.create({kind});
        __bn.attr(page, 'style', 'width: 200px; margin: 40px 0 0 30px');
        __bn.attr(scroll, 'style', 'flex-shrink: 0; width: 200px; height: 150px');
        function count(rows) {{ __bn.style(scroll, {count}, rows, 0); __bn.commit(); }}
        if ({list}) {{
            __bn.style(scroll, {height}, 50, 0);
            __bn.style(scroll, {list_flags}, {flags}, 0);
            __bn.style(scroll, {count}, 10, 0);
        }}
        for (var i = 0; i < 10; i++) {{
            var row = __bn.create({view});
            __bn.attr(row, 'style', 'width: 200px; height: 50px; flex-shrink: 0');
            __bn.insert(scroll, row, null);
        }}
        __bn.insert(page, scroll, null);
        __bn.insert(root, page, null);
        __bn.handlers(scroll, {HANDLER_SCROLL});
        var onScroll = function () {{}};
        __bnDispatch = function (key, type, n, extra) {{
            if (type !== 'scroll') return 0;
            console.log(extra.x + ' ' + extra.y + ({list} ? ' of ' + extra.contentHeight + ' end ' + extra.isAtEnd : ''));
            onScroll(extra.y);
            return 1;
        }};
        __bn.commit();",
        view = Tag::View as u32,
        kind = kind as u32,
        list = kind == Tag::List,
        count = StyleKey::ListItemCount as u32,
        height = StyleKey::ListItemHeight as u32,
        list_flags = StyleKey::ListFlags as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "scroll.js").unwrap();
}

/// What the window does for one frame. Gives the events in it.
fn frame(host: &mut BakeDesktopHost) -> Vec<String> {
    let before = host.logs().len();
    host.flush_rafs();
    host.build_scene(400., 600., 1.);
    host.logs()[before..].iter().map(|(_, line)| line.clone()).collect()
}

fn eval(host: &BakeDesktopHost, js: &str) {
    host.runtime.as_ref().unwrap().eval_bundle(js.as_bytes(), "change.js").unwrap();
}

/// `js` runs from a timer of a page that is still otherwise. The host asks for a frame, and that has the only event.
#[track_caller]
fn assert_event(host: &mut BakeDesktopHost, js: &str, expected: &str) {
    let before = host.logs().len();
    eval(host, js);
    assert_eq!(host.logs().len(), before, "{js}: not inside of the call");
    assert_eq!(frame(host), [expected], "{js}");
    assert_eq!(frame(host), [""; 0], "{js}: a frame later");
    assert!(!host.has_pending_rafs(), "{js}: the page is still again");
}

#[test]
fn a_scroll_of_the_app_sends_one_event_in_the_next_frame() {
    for animated in [false, true] {
        let mut host = boot(Tag::ScrollView, 0);
        assert_event(&mut host, &format!("__bn.scrollTo(scroll, 0, 100, {animated})"), "0 100");
        let mut host = boot(Tag::List, 0);
        assert_event(&mut host, &format!("__bn.scrollTo(scroll, 0, 100, {animated})"), "0 100 of 500 end false");
        assert_event(&mut host, &format!("__bn.scrollTo(scroll, 0, 100000, {animated})"), "0 350 of 500 end true");
        let to_row = format!("__bn.attr(scroll, 'data-bake-scroll-index', '1:4:{}'); __bn.commit()", u8::from(animated));
        assert_event(&mut host, &to_row, "0 200 of 500 end false");
    }
}

/// Nothing else is dirty then, so no other work of the host brings the frame.
#[test]
fn a_scroll_of_the_app_asks_for_a_frame() {
    for kind in KINDS {
        let host = boot(kind, 0);
        eval(&host, "__bn.scrollTo(scroll, 0, 100, false)");
        assert!(host.has_pending_rafs(), "{kind:?}");
    }
}

#[test]
fn a_list_that_moves_by_itself_sends_one_event() {
    let mut host = boot(Tag::List, BAKE_LIST_FLAG_STICKY_BOTTOM);
    assert_event(&mut host, "count(12)", "0 450 of 600 end true");
    let mut host = boot(Tag::List, 0);
    assert_event(&mut host, "__bn.scrollTo(scroll, 0, 100000, false)", "0 350 of 500 end true");
    assert_event(&mut host, "count(5)", "0 100 of 250 end true");
}

#[test]
fn all_steps_of_a_wheel_in_one_frame_are_one_event() {
    for (kind, expected) in [(Tag::ScrollView, "0 30"), (Tag::List, "0 30 of 500 end false")] {
        let mut host = boot(kind, 0);
        let before = host.logs().len();
        for _ in 0..3 {
            assert!(host.handle_scroll(100., 100., 0., 10.));
        }
        assert_eq!(host.logs().len(), before, "{kind:?}: not inside of the wheel");
        assert_eq!(frame(&mut host), [expected]);
        assert_eq!(frame(&mut host), [""; 0], "{kind:?}: a frame later");
    }
}

#[test]
fn an_offset_that_does_not_change_sends_nothing() {
    for kind in KINDS {
        let mut host = boot(kind, 0);
        for (to, what) in [(0, "the place where it is"), (-50, "before its start")] {
            eval(&host, &format!("__bn.scrollTo(scroll, 0, {to}, false)"));
            assert_eq!(frame(&mut host), [""; 0], "{kind:?}: {what}");
        }
        eval(&host, "__bn.scrollTo(scroll, 0, 100000, false)");
        frame(&mut host);
        eval(&host, "__bn.scrollTo(scroll, 0, 100000, false)");
        assert_eq!(frame(&mut host), [""; 0], "{kind:?}: past its end");
    }
}

/// Measured in Chromium 159.0.8154.6: `scrollTop = 100; scrollTop = 0` from 0 sends one event, with 0. So does
/// `scrollTo` twice.
#[test]
fn an_offset_that_goes_away_and_comes_back_in_one_frame_sends_one_event() {
    for (kind, expected) in [(Tag::ScrollView, "0 0"), (Tag::List, "0 0 of 500 end false")] {
        let mut host = boot(kind, 0);
        assert_event(&mut host, "__bn.scrollTo(scroll, 0, 100, false); __bn.scrollTo(scroll, 0, 0, false)", expected);
    }
}

/// `overflow: visible` takes the scroll view away, and `auto` makes a new one, which gets the offset of before. Chromium
/// 159.0.8154.6 sends nothing for `display: none`, `overflow: visible` or `clip`, neither when the box goes nor when it
/// is back.
#[test]
fn a_box_that_is_back_where_it_was_sends_nothing() {
    for (kind, shown, away, moved) in [
        (Tag::View, "overflow: auto", "overflow: visible", ["0 100", "0 60"]),
        (Tag::View, "overflow: auto", "overflow: clip", ["0 100", "0 60"]),
        (Tag::ScrollView, "", "display: none", ["0 100", "0 60"]),
        (Tag::List, "", "display: none", ["0 100 of 500 end false", "0 60 of 500 end false"]),
    ] {
        let mut host = boot(kind, 0);
        eval(
            &host,
            "function css(more) {
                __bn.attr(scroll, 'style', 'flex-shrink: 0; width: 200px; height: 150px; ' + more); __bn.commit();
            }",
        );
        eval(&host, &format!("css('{shown}')"));
        assert_eq!(frame(&mut host), [""; 0], "SETUP: {kind:?}");
        assert_event(&mut host, "__bn.scrollTo(scroll, 0, 100, false)", moved[0]);
        for css in [away, shown] {
            eval(&host, &format!("css('{css}')"));
            for _ in 0..2 {
                assert_eq!(frame(&mut host), [""; 0], "{kind:?}: {away}, now '{css}'");
            }
        }
        // Back, and the app scrolls it at once: one event, with the new offset.
        eval(&host, &format!("css('{away}')"));
        frame(&mut host);
        assert_event(&mut host, &format!("css('{shown}'); __bn.scrollTo(scroll, 0, 60, false)"), moved[1]);
    }
}

#[test]
fn a_node_that_is_removed_before_the_frame_gets_no_event() {
    for kind in KINDS {
        let mut host = boot(kind, 0);
        eval(&host, "__bn.scrollTo(scroll, 0, 100, false); __bn.remove(page, scroll); __bn.commit()");
        for _ in 0..2 {
            assert_eq!(frame(&mut host), [""; 0], "{kind:?}");
        }
        assert!(!host.has_pending_rafs(), "{kind:?}: nothing waits");
    }
}

/// The scroller of the next document has the same id.
#[test]
fn a_scroll_before_a_reload_is_not_told_in_the_next_document() {
    let id = |host: &BakeDesktopHost| unsafe {
        let page = (&(*host.doc.root).children)[0];
        (*(&(*page).children)[0]).layout_id
    };
    for kind in KINDS {
        let mut host = boot(kind, 0);
        let before = id(&host);
        eval(&host, "__bn.scrollTo(scroll, 0, 100, false)");
        host.commit_current();
        host.reset_document();
        load(&mut host, kind, 0);
        assert_eq!(id(&host), before, "SETUP: {kind:?}");
        for _ in 0..2 {
            assert_eq!(frame(&mut host), [""; 0], "{kind:?}");
        }
    }
}

/// As in Chromium it goes on for as long as the handler scrolls, but never inside of one frame.
#[test]
fn a_handler_that_scrolls_gets_one_event_per_frame() {
    for kind in KINDS {
        let mut host = boot(kind, 0);
        eval(&host, "onScroll = function (y) { __bn.scrollTo(scroll, 0, y + 10, false); }; onScroll(0)");
        for y in [10, 20, 30, 40] {
            assert!(host.has_pending_rafs(), "{kind:?}: {y}");
            let events = frame(&mut host);
            assert_eq!(events.len(), 1, "{kind:?}: {events:?}");
            assert!(events[0].starts_with(&format!("0 {y}")), "{kind:?}: {events:?}");
        }
    }
}

/// A baked page can scroll before its app runs, and is drawn then.
#[test]
fn a_scroll_before_the_runtime_is_told_when_it_is_there() {
    let mut host = BakeDesktopHost::new(400., 600., 1.);
    unsafe {
        let scroll = host.doc.create_node(Tag::ScrollView);
        let row = host.doc.create_node(Tag::View);
        host.doc.set_attr(scroll, "style", Some("height: 150px"));
        host.doc.set_attr(row, "style", Some("height: 500px; flex-shrink: 0"));
        host.doc.insert_node(scroll, row, std::ptr::null_mut());
        host.doc.insert_node(host.doc.root, scroll, std::ptr::null_mut());
        frame(&mut host);
        host.doc.scroll_to(scroll, 0., 100., false);
    }
    frame(&mut host);
    assert!(!host.has_pending_rafs(), "SETUP: the page is still");
    let js = "__bnDispatch = function (key, type, n, extra) { if (type === 'scroll') console.log('told ' + extra.y); return 1; }";
    host.boot_hermes_and_eval(js.as_bytes(), "boot.js").unwrap();
    assert!(host.has_pending_rafs());
    assert_eq!(frame(&mut host), ["told 100"]);
    assert_eq!(frame(&mut host), [""; 0]);
}

/// One turn of the window: its tick, what it reads for a screen reader, and its frame after that. Gives what it read, and
/// whether it takes another turn by itself.
fn turn(host: &mut BakeDesktopHost, width: f32) -> (String, bool) {
    if host.flush_rafs() > 0 {
        host.commit_current();
    }
    host.take_visual_dirty();
    let read = host.a11y_tree_json();
    host.build_scene(width, 600., 1.);
    (read, host.take_visual_dirty())
}

/// A page whose text says what the app heard. `onLayout` runs when the page has another width.
fn boot_with_text(kind: Tag) -> BakeDesktopHost {
    let mut host = boot(kind, 0);
    eval(
        &host,
        &format!(
            "var label = __bn.create({}), others = __bnDispatch, onLayout = function () {{}};
            __bn.text(label, 'Start'); __bn.insert(page, label, null);
            __bn.attr(page, 'style', 'width: 50%'); __bn.handlers(page, {HANDLER_LAYOUT});
            __bnDispatch = function (key, type, n, extra) {{
                if (type !== 'layout' || key !== 0) return others(key, type, n, extra);
                onLayout(__bn.localRect(page).width);
                return 1;
            }};
            __bn.commit();",
            Tag::Text as u32
        ),
    );
    frame(&mut host);
    assert!(!turn(&mut host, 400.).1, "SETUP: {kind:?}: the page is still");
    host
}

/// The app hears of a scroll while the window draws. What it changes then needs another look, or a screen reader has the
/// page of before until something else changes.
#[test]
fn a_change_that_the_app_makes_when_it_hears_of_a_scroll_is_read_again() {
    for kind in KINDS {
        let mut host = boot_with_text(kind);
        eval(&host, "onScroll = function (y) { __bn.text(label, 'At ' + y); }; __bn.scrollTo(scroll, 0, 100, false)");
        let (read, again) = turn(&mut host, 400.);
        assert!(read.contains("Start") && again, "{kind:?}: the frame that tells the app, again: {again}");
        let (read, again) = turn(&mut host, 400.);
        assert!(read.contains("At 100") && !again, "{kind:?}: the one after it, again: {again}: {read}");
    }
}

/// The frame has the new size of the window, so its layout is the first one with that.
#[test]
fn a_change_that_the_app_makes_when_it_hears_of_a_new_size_is_read_again() {
    let mut host = boot_with_text(Tag::ScrollView);
    eval(&host, "onLayout = function (width) { __bn.text(label, 'Width ' + width); }");
    let (read, again) = turn(&mut host, 300.);
    assert!(read.contains("Start") && again, "the frame with the new size, again: {again}");
    let (read, again) = turn(&mut host, 300.);
    assert!(read.contains("Width 150") && !again, "the one after it, again: {again}: {read}");
}

/// Else a page with `onScroll` draws two frames for each step of a scroll.
#[test]
fn an_app_that_hears_of_a_scroll_and_changes_nothing_costs_no_other_frame() {
    for kind in KINDS {
        let mut host = boot_with_text(kind);
        eval(&host, "var heard = 0; onScroll = function () { heard++; __bn.text(label, 'Start'); __bn.commit(); }");
        for step in 1..=5 {
            eval(&host, &format!("__bn.scrollTo(scroll, 0, {}, false)", step * 10));
            assert!(!turn(&mut host, 400.).1, "{kind:?}: step {step}");
        }
        let before = host.logs().len();
        eval(&host, "console.log('heard ' + heard)");
        assert_eq!(host.logs()[before].1, "heard 5", "SETUP: {kind:?}");
    }
}
