//! `scroll` tells the app of each offset that changed, whoever changed it, once per frame and before its callbacks.
//! The root does not start at the corner of the window, and the scroller not at the corner of the root.
use super::*;
use crate::host::scene_sync::LIST_WALKS;
use bake_core::style_keys::{
    BAKE_LIST_FLAG_INVERTED, BAKE_LIST_FLAG_STICKY_BOTTOM, HANDLER_LAYOUT, HANDLER_LIST_BIND_ONLY, HANDLER_SCROLL, StyleKey,
};
use bake_core::tags::Tag;

const KINDS: [Tag; 2] = [Tag::ScrollView, Tag::List];

/// 150 px that show ten rows of 50 px. An event of a list also has the height of its content, and whether it is at its end.
fn boot(kind: Tag, flags: u32) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(400., 600., 1.);
    host.set_root_window_origin(60., 90.);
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

/// As [`assert_event`], for a list that moves in the layout of the frame. Chromium 159.0.8154.6 tells of a scroll that the
/// layout makes in the next frame, before its callbacks.
#[track_caller]
fn assert_event_after_layout(host: &mut BakeDesktopHost, js: &str, expected: &str) {
    eval(host, js);
    assert_eq!(frame(host), [""; 0], "{js}: the frame that moves it");
    assert!(host.has_pending_rafs(), "{js}: it asks for the next one");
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
        assert_event_after_layout(&mut host, &to_row, "0 200 of 500 end false");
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
    assert_event_after_layout(&mut host, "count(12)", "0 450 of 600 end true");
    let mut host = boot(Tag::List, 0);
    assert_event(&mut host, "__bn.scrollTo(scroll, 0, 100000, false)", "0 350 of 500 end true");
    assert_event_after_layout(&mut host, "count(5)", "0 100 of 250 end true");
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

/// However small a step is, the offset is another one, so the app hears where the steps end.
#[test]
fn steps_that_are_smaller_than_a_pixel_are_told() {
    for (kind, first, last) in [
        (Tag::ScrollView, "0 0.0009765625", "0 1"),
        (Tag::List, "0 0.0009765625 of 500 end false", "0 1 of 500 end false"),
    ] {
        let mut host = boot(kind, 0);
        assert_event(&mut host, "__bn.scrollTo(scroll, 0, 1 / 1024, false)", first);
        let steps = "for (var i = 2; i <= 1024; i++) __bn.scrollTo(scroll, 0, i / 1024, false)";
        assert_event(&mut host, steps, last);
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
            let expected = if kind == Tag::List { format!("0 {y} of 500 end false") } else { format!("0 {y}") };
            assert_eq!(frame(&mut host), [expected], "{kind:?}");
        }
    }
}

/// A baked page can scroll before its app runs, and is drawn then. The node has no handler: `element.scrollTop` of a
/// `ScrollView` comes from this event, so JavaScript hears of it also then.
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

/// The app hears of a scroll before the window reads the page for a screen reader, so that has what the app changes.
#[test]
fn a_change_that_the_app_makes_when_it_hears_of_a_scroll_is_read_at_once() {
    for kind in KINDS {
        let mut host = boot_with_text(kind);
        eval(&host, "onScroll = function (y) { __bn.text(label, 'At ' + y); }; __bn.scrollTo(scroll, 0, 100, false)");
        let (read, again) = turn(&mut host, 400.);
        assert!(read.contains("At 100") && !again, "{kind:?}: again: {again}: {read}");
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
            assert!(!host.has_pending_rafs(), "{kind:?}: step {step}: no frame waits");
        }
        let before = host.logs().len();
        eval(&host, "console.log('heard ' + heard)");
        assert_eq!(host.logs()[before].1, "heard 5", "SETUP: {kind:?}");
    }
}

/// Two scrollers, one below the other: `a` at (30, 40) and `b` at (30, 190), each 200 x 150.
fn boot_two(kind: Tag) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(400., 600., 1.);
    host.set_root_window_origin(60., 90.);
    host.load_stylesheet("body { margin: 0 }");
    let js = format!(
        "var root = __bn.root(), page = __bn.create({view}), names = {{}};
        var heard = {{ a: function () {{}}, b: function () {{}} }};
        __bn.attr(page, 'style', 'width: 200px; margin: 40px 0 0 30px');
        function scroller(name) {{
            var scroll = __bn.create({kind});
            __bn.attr(scroll, 'style', 'flex-shrink: 0; width: 200px; height: 150px');
            if ({list}) {{
                __bn.style(scroll, {height}, 50, 0);
                __bn.style(scroll, {count}, 10, 0);
            }}
            for (var i = 0; i < 10; i++) {{
                var row = __bn.create({view});
                __bn.attr(row, 'style', 'width: 200px; height: 50px; flex-shrink: 0');
                __bn.insert(scroll, row, null);
            }}
            __bn.insert(page, scroll, null);
            __bn.handlers(scroll, {HANDLER_SCROLL});
            names[__bn.key(scroll)] = name;
            return scroll;
        }}
        var a = scroller('a'), b = scroller('b');
        __bn.insert(root, page, null);
        __bnDispatch = function (key, type, n, extra) {{
            if (type !== 'scroll') return 0;
            console.log(names[key] + ' ' + extra.y + ({list} ? ' end ' + extra.isAtEnd : ''));
            heard[names[key]](extra.y);
            return 1;
        }};
        __bn.commit();",
        view = Tag::View as u32,
        kind = kind as u32,
        list = kind == Tag::List,
        count = StyleKey::ListItemCount as u32,
        height = StyleKey::ListItemHeight as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "two.js").unwrap();
    for _ in 0..3 {
        frame(&mut host);
    }
    assert!(!host.has_pending_rafs(), "SETUP: the page is still");
    host
}

/// The wheel moves `a` to 10 and `b` to 30 in one frame.
fn wheel_both(host: &mut BakeDesktopHost) {
    assert!(host.handle_scroll(100., 100., 0., 10.), "SETUP: a");
    assert!(host.handle_scroll(100., 250., 0., 30.), "SETUP: b");
}

/// Chromium 159.0.8154.6, where `b` waits at 30 and the handler of `a` scrolls it to 350: `a 10` and `b 350` in this frame,
/// `b 350` once more in the next one. An event has the values of now, and all of them from the same offset.
#[test]
fn a_handler_that_scrolls_a_waiting_scroller_changes_all_of_its_event() {
    for (kind, first, second) in [
        (Tag::ScrollView, ["a 10", "b 350"], "b 350"),
        (Tag::List, ["a 10 end false", "b 350 end true"], "b 350 end true"),
    ] {
        let mut host = boot_two(kind);
        eval(&host, "heard.a = function () { heard.a = function () {}; __bn.scrollTo(b, 0, 350, false); }");
        wheel_both(&mut host);
        assert_eq!(frame(&mut host), first, "{kind:?}");
        assert_eq!(frame(&mut host), [second], "{kind:?}: a frame later");
        assert_eq!(frame(&mut host), [""; 0], "{kind:?}: two frames later");
    }
}

/// Its id is no node of the page any more when its turn comes.
#[test]
fn a_handler_that_removes_a_waiting_scroller_takes_its_event_away() {
    for (kind, first) in [(Tag::ScrollView, "a 10"), (Tag::List, "a 10 end false")] {
        let mut host = boot_two(kind);
        eval(&host, "heard.a = function () { __bn.remove(page, b); __bn.commit(); }");
        wheel_both(&mut host);
        assert_eq!(frame(&mut host), [first], "{kind:?}");
        assert_eq!(frame(&mut host), [""; 0], "{kind:?}: a frame later");
    }
}

/// CSSOM View §13.2: a scroller waits for its event from its first scroll on. So `b`, which was first, is told first, and
/// can take `a` away.
#[test]
fn scrollers_are_told_in_the_order_in_which_the_app_scrolled_them() {
    for (kind, b, a) in [(Tag::ScrollView, "b 30", "a 10"), (Tag::List, "b 30 end false", "a 10 end false")] {
        let mut host = boot_two(kind);
        eval(&host, "__bn.scrollTo(b, 0, 30, false); __bn.scrollTo(a, 0, 10, false)");
        assert_eq!(frame(&mut host), [b, a], "{kind:?}");
        assert_eq!(frame(&mut host), [""; 0], "{kind:?}: a frame later");
        let mut host = boot_two(kind);
        eval(
            &host,
            "heard.b = function () { __bn.remove(page, a); __bn.commit(); };
            __bn.scrollTo(b, 0, 30, false); __bn.scrollTo(a, 0, 10, false)",
        );
        assert_eq!(frame(&mut host), [b], "{kind:?}: its handler removes the other one");
        assert_eq!(frame(&mut host), [""; 0], "{kind:?}: a frame after that");
    }
}

/// The same when both scrolls wait for a commit, because the app changed the page before them.
#[test]
fn scrolls_that_wait_for_one_commit_are_told_in_their_order() {
    for (kind, b, a) in [(Tag::ScrollView, "b 30", "a 10"), (Tag::List, "b 30 end false", "a 10 end false")] {
        let mut host = boot_two(kind);
        eval(
            &host,
            "__bn.attr(page, 'style', 'width: 210px; margin: 40px 0 0 30px');
            __bn.scrollTo(b, 0, 30, false); __bn.scrollTo(a, 0, 10, false); __bn.commit()",
        );
        assert_eq!(frame(&mut host), [b, a], "{kind:?}");
        assert_eq!(frame(&mut host), [""; 0], "{kind:?}: a frame later");
    }
}

/// The same when only one of the two is animated.
#[test]
fn a_plain_and_an_animated_scroll_that_wait_for_one_commit_are_told_in_their_order() {
    for (kind, b, a) in [(Tag::ScrollView, "b 30", "a 10"), (Tag::List, "b 30 end false", "a 10 end false")] {
        for first_is_animated in [false, true] {
            let mut host = boot_two(kind);
            eval(
                &host,
                &format!(
                    "__bn.attr(page, 'style', 'width: 210px; margin: 40px 0 0 30px');
                    __bn.scrollTo(b, 0, 30, {first_is_animated}); __bn.scrollTo(a, 0, 10, {}); __bn.commit()",
                    !first_is_animated
                ),
            );
            assert_eq!(frame(&mut host), [b, a], "{kind:?}, the first is animated: {first_is_animated}");
            assert_eq!(frame(&mut host), [""; 0], "{kind:?}: a frame later");
        }
    }
}

/// So the handler of the plain one, which was first, can take the animated one away.
#[test]
fn the_handler_of_a_plain_scroll_removes_the_scroller_of_an_animated_one_after_it() {
    for (kind, b) in [(Tag::ScrollView, "b 30"), (Tag::List, "b 30 end false")] {
        let mut host = boot_two(kind);
        eval(
            &host,
            "heard.b = function () { __bn.remove(page, a); __bn.commit(); };
            __bn.attr(page, 'style', 'width: 210px; margin: 40px 0 0 30px');
            __bn.scrollTo(b, 0, 30, false); __bn.scrollTo(a, 0, 10, true); __bn.commit()",
        );
        assert_eq!(frame(&mut host), [b], "{kind:?}");
        assert_eq!(frame(&mut host), [""; 0], "{kind:?}: a frame later");
    }
}

/// Chromium 159.0.8154.6 sends one event, with 0, for a box that was scrolled and has no scroll box when the frame comes:
/// `display: none` on it or on its parent, `overflow: visible` and `overflow: clip`. With `overflow: hidden` it has one.
/// The box stands where it was when it is back.
#[test]
fn a_box_that_goes_after_a_scroll_tells_that_it_has_no_offset() {
    const PAGE: &str = "width: 200px; margin: 40px 0 0 30px";
    let page = |css: &str| format!("__bn.attr(page, 'style', '{css}'); __bn.commit()");
    let own = |css: &str| {
        format!("__bn.attr(scroll, 'style', 'flex-shrink: 0; width: 200px; height: 150px; {css}'); __bn.commit()")
    };
    let hidden = "display: none";
    let list = ["0 0 of 0 end true", "0 15 of 500 end false"];
    for (kind, shown, away, back, [told, after]) in [
        (Tag::ScrollView, own(""), own(hidden), own(""), ["0 0", "0 15"]),
        (Tag::ScrollView, own(""), page(hidden), page(PAGE), ["0 0", "0 15"]),
        (Tag::List, own(""), own(hidden), own(""), list),
        (Tag::List, own(""), page(hidden), page(PAGE), list),
        (Tag::View, own("overflow: auto"), own("overflow: visible"), own("overflow: auto"), ["0 0", "0 15"]),
        (Tag::View, own("overflow: auto"), own("overflow: clip"), own("overflow: auto"), ["0 0", "0 15"]),
        (Tag::View, own("overflow: auto"), own("overflow: hidden"), own("overflow: auto"), ["0 10", "0 15"]),
        (Tag::ScrollView, own(""), own("visibility: hidden"), own(""), ["0 10", "0 15"]),
    ] {
        for wheel in [true, false] {
            let mut host = boot(kind, 0);
            eval(&host, &shown);
            assert_eq!(frame(&mut host), [""; 0], "SETUP: {kind:?}");
            if wheel {
                assert!(host.handle_scroll(100., 100., 0., 10.), "SETUP: {kind:?}");
                eval(&host, &away);
            } else {
                // In one turn: the host sees the box only without its scroll view.
                eval(&host, &format!("__bn.scrollTo(scroll, 0, 10, false); {away}"));
            }
            assert_eq!(frame(&mut host), [told], "{kind:?}, wheel: {wheel}: {away}");
            assert_eq!(frame(&mut host), [""; 0], "{kind:?}, wheel: {wheel}: {away}: a frame later");
            eval(&host, &back);
            for _ in 0..2 {
                assert_eq!(frame(&mut host), [""; 0], "{kind:?}, wheel: {wheel}: {back}");
            }
            assert!(host.handle_scroll(100., 100., 0., 5.), "{kind:?}, wheel: {wheel}: it scrolls again");
            assert_eq!(frame(&mut host), [after], "{kind:?}, wheel: {wheel}: {back}: it stood where it was");
        }
    }
}

/// Chromium 159.0.8154.6, for a wheel and for the app: `scroll` with 10, the callback, which reads 10 and scrolls to 20, and
/// `scroll` with 20 in the next frame.
#[test]
fn an_app_hears_of_a_scroll_before_its_animation_frame() {
    for (kind, ten, twenty) in [
        (Tag::ScrollView, "0 10", "0 20"),
        (Tag::List, "0 10 of 500 end false", "0 20 of 500 end false"),
    ] {
        for wheel in [true, false] {
            let mut host = boot(kind, 0);
            eval(
                &host,
                "requestAnimationFrame(function () { console.log('callback'); __bn.scrollTo(scroll, 0, 20, false); })",
            );
            if wheel {
                assert!(host.handle_scroll(100., 100., 0., 10.));
            } else {
                eval(&host, "__bn.scrollTo(scroll, 0, 10, false)");
            }
            assert_eq!(frame(&mut host), [ten, "callback"], "{kind:?}, wheel: {wheel}");
            assert_eq!(frame(&mut host), [twenty], "{kind:?}, wheel: {wheel}: a frame later");
            assert_eq!(frame(&mut host), [""; 0], "{kind:?}, wheel: {wheel}: two frames later");
        }
    }
}

/// The host commits and looks at every list again after it told the app. A list whose rows alone are heard of, or
/// nothing, needs no second commit. A list that the app scrolls goes there in a commit: one before its event when it is
/// told, and else that of the frame.
#[test]
fn a_list_without_a_scroll_handler_costs_no_second_commit() {
    let walks = |host: &mut BakeDesktopHost| {
        let before = LIST_WALKS.get();
        let events = frame(host).len();
        (events, LIST_WALKS.get() - before)
    };
    for (mask, tells) in [(HANDLER_SCROLL, true), (HANDLER_SCROLL | HANDLER_LIST_BIND_ONLY, false), (0, false)] {
        let mut host = boot(Tag::List, 0);
        eval(&host, &format!("__bn.handlers(scroll, {mask}); __bn.commit()"));
        frame(&mut host);
        assert_eq!(walks(&mut host), (0, 1), "SETUP: {mask}: a still page");
        assert!(host.handle_scroll(100., 100., 0., 10.), "SETUP: {mask}");
        assert_eq!(walks(&mut host), if tells { (1, 2) } else { (0, 1) }, "{mask}");
        eval(&host, "__bn.scrollTo(scroll, 0, 60, false)");
        assert_eq!(walks(&mut host), if tells { (1, 3) } else { (0, 1) }, "{mask}: the app");
        assert!(!host.has_pending_rafs(), "{mask}: the app: no other frame");
    }
}

/// The tick of the window runs more often than it draws. It leaves a scroll to the frame, or an app hears of each step.
#[test]
fn a_scroll_waits_for_the_window_to_draw() {
    for kind in KINDS {
        let mut host = boot(kind, 0);
        assert!(!host.scroll_waits_for_drawing(), "SETUP: {kind:?}");
        assert!(host.handle_scroll(100., 100., 0., 10.));
        assert!(host.scroll_waits_for_drawing(), "{kind:?}: a wheel");
        frame(&mut host);
        assert!(!host.scroll_waits_for_drawing(), "{kind:?}: told");
        eval(&host, "__bn.scrollTo(scroll, 0, 100, false)");
        assert!(host.scroll_waits_for_drawing(), "{kind:?}: the app");
    }
}

/// Else an app that scrolls from a timer hears of a scroll in each tick, and its animation callbacks run there too.
#[test]
fn a_scroll_from_a_timer_waits_for_the_window_to_draw() {
    for (kind, expected) in [(Tag::ScrollView, "0 30"), (Tag::List, "0 30 of 500 end false")] {
        let mut host = boot(kind, 0);
        eval(&host, "requestAnimationFrame(function () { console.log('callback'); })");
        let before = host.logs().len();
        for y in [10, 20, 30] {
            eval(&host, &format!("setTimeout(function () {{ __bn.scrollTo(scroll, 0, {y}, false); }}, 0)"));
            assert_eq!(host.tick_timers_and_frame(), (1, true), "{kind:?}: {y}");
            host.commit_current();
            assert_eq!(host.logs().len(), before, "{kind:?}: {y}: not in the tick");
        }
        assert_eq!(frame(&mut host), [expected, "callback"], "{kind:?}");
        assert_eq!(host.tick_timers_and_frame(), (0, false), "{kind:?}: a still page");
    }
}

/// The wheel and the app move the same scroller before one frame. The app was last.
#[test]
fn a_wheel_and_then_the_app_in_one_frame_are_one_event() {
    for (kind, expected) in [(Tag::ScrollView, "0 100"), (Tag::List, "0 100 of 500 end false")] {
        let mut host = boot(kind, 0);
        assert!(host.handle_scroll(100., 100., 0., 10.));
        assert_event(&mut host, "__bn.scrollTo(scroll, 0, 100, false)", expected);
    }
}

/// An inverted list starts at its end, and its offset counts from the top like that of the others.
#[test]
fn an_inverted_list_tells_the_offset_from_its_top() {
    let mut host = boot(Tag::List, BAKE_LIST_FLAG_INVERTED);
    assert!(host.handle_scroll(100., 100., 0., -100.));
    assert_eq!(frame(&mut host), ["0 250 of 500 end false"]);
    assert_event(&mut host, "__bn.scrollTo(scroll, 0, 350, false)", "0 350 of 500 end true");
}

#[test]
fn wheel_snap_uses_interval_before_page_and_reports_final_offset_once() {
    let mut host = boot(Tag::ScrollView, 0);
    eval(&host, "
        __bn.attr(scroll, 'data-bake-paging', 'true');
        __bn.attr(scroll, 'data-bake-snap-interval', '100');
        __bn.attr(scroll, 'data-bake-scroll-drag', 'true');
        __bnDispatch = function(key, type, n, extra) {
            if (type.indexOf('scroll') >= 0) console.log(type + ' ' + extra.x + ' ' + extra.y);
            return 1;
        };
        __bn.commit()");
    let before = host.logs().len();
    assert!(host.handle_scroll(100., 100., 0., 55.));
    assert!(host.handle_scroll(100., 100., 0., 25.));
    frame(&mut host);
    assert_eq!(host.logs()[before..].iter().map(|(_, line)| line.as_str()).collect::<Vec<_>>(),
        ["scrollbegindrag 0 0", "scroll 0 80"]);
    host.wheels.last_mut().unwrap().due = 0.;
    assert_eq!(frame(&mut host), ["scrollenddrag 0 80", "scroll 0 100", "momentumscrollend 0 100"]);
    assert!(frame(&mut host).is_empty());
}

#[test]
fn wheel_snap_momentum_extends_the_drag_and_removal_cancels_settle() {
    let mut host = boot(Tag::ScrollView, 0);
    eval(&host, "
        __bn.attr(scroll, 'data-bake-paging', 'true');
        __bn.attr(scroll, 'data-bake-scroll-drag', 'true');
        __bnDispatch = function(key, type, n, extra) {
            if (type.indexOf('scroll') >= 0) console.log(type + ' ' + extra.y);
            return 1;
        };
        __bn.commit()");
    let before = host.logs().len();
    assert!(host.handle_scroll(100., 100., 0., 65.));
    frame(&mut host);
    host.end_wheel_drag();
    assert!(host.handle_scroll(100., 100., 0., 30.));
    frame(&mut host);
    host.wheels.last_mut().unwrap().due = 0.;
    frame(&mut host);
    assert_eq!(host.logs()[before..].iter().map(|(_, line)| line.as_str()).collect::<Vec<_>>(),
        ["scrollbegindrag 0", "scroll 65", "scrollenddrag 65", "scroll 95", "scroll 150", "momentumscrollend 150"]);

    assert!(host.handle_scroll(100., 100., 0., 40.));
    eval(&host, "__bn.remove(page, scroll); __bn.commit()");
    host.wheels.last_mut().unwrap().due = 0.;
    assert!(frame(&mut host).is_empty());
    assert!(host.wheels.is_empty());
}

#[test]
fn wheel_snap_does_not_override_a_programmatic_scroll() {
    let mut host = boot(Tag::ScrollView, 0);
    wheel_pending::observe_paging(&host);
    assert!(host.handle_scroll(100., 100., 0., 80.));
    assert_eq!(frame(&mut host), ["scroll 0 80"]);
    host.end_wheel_drag();
    eval(&host, "__bn.scrollTo(scroll, 0, 235, false); __bn.commit()");
    host.wheels.last_mut().unwrap().due = 0.;
    assert_eq!(frame(&mut host), ["scroll 0 235"]);
    assert!(frame(&mut host).is_empty());
}

#[test]
fn wheel_snap_pages_horizontally_without_drag_handlers() {
    let mut host = boot(Tag::ScrollView, 0);
    eval(&host, "
        __bn.attr(scroll, 'style', 'width: 200px; height: 150px; flex-direction: row; flex-shrink: 0');
        __bn.attr(scroll, 'data-bake-scroll-horizontal', 'true');
        __bn.attr(scroll, 'data-bake-paging', 'true');
        __bn.commit()");
    frame(&mut host);
    assert!(host.handle_scroll(100., 100., 130., 0.));
    host.wheels.last_mut().unwrap().due = 0.;
    assert_eq!(frame(&mut host), ["200 0"]);
}

#[test]
fn wheel_snap_begin_can_remove_the_target() {
    let mut host = boot(Tag::ScrollView, 0);
    eval(&host, "
        __bn.attr(scroll, 'data-bake-scroll-drag', 'true');
        __bnDispatch = function(key, type) {
            if (type === 'scrollbegindrag') {
                __bn.remove(page, scroll);
                __bn.commit();
                console.log('removed');
            }
            return 1;
        };
        __bn.commit()");
    assert!(host.handle_scroll(100., 100., 0., 70.));
    assert_eq!(host.logs().last().unwrap().1, "removed");
    assert!(frame(&mut host).is_empty());
}

#[test]
fn wheel_snap_reversal_cancels_the_first_settlement() {
    use gpui::TouchPhase::{Ended, Moved, Started};
    let mut host = boot(Tag::ScrollView, 0);
    eval(&host, "
        __bn.attr(scroll, 'data-bake-snap-interval', '100');
        __bn.attr(scroll, 'data-bake-scroll-drag', 'true');
        __bnDispatch = function(key, type, n, extra) {
            if (type.indexOf('scroll') >= 0) console.log(type + ' ' + extra.y);
            return 1;
        };
        __bn.commit()");
    let before = host.logs().len();
    for (phase, dy) in [(Started, 130.), (Ended, 0.), (Moved, 40.), (Started, -55.), (Ended, 0.)] {
        host.handle_wheel(phase, 100., 100., 0., dy);
        host.wheels.last_mut().unwrap().due = f64::INFINITY;
        frame(&mut host);
    }
    host.wheels.last_mut().unwrap().due = 0.;
    frame(&mut host);
    assert_eq!(host.logs()[before..].iter().map(|(_, line)| line.as_str()).collect::<Vec<_>>(), [
        "scrollbegindrag 0", "scroll 130", "scrollenddrag 130", "scroll 170",
        "scrollbegindrag 170", "scroll 115", "scrollenddrag 115",
        "scroll 100", "momentumscrollend 100",
    ]);
    assert!(frame(&mut host).is_empty());
}

mod wheel_pending;
