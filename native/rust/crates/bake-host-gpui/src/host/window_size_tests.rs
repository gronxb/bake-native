//! The system can give a window another size at any time, also right after it opened. The accessibility tree is
//! built before a frame is painted, so the page needs the new size by then: a page that stays still gets no second
//! frame that would correct the tree.
use bake_core::style_keys::HANDLER_LAYOUT;
use bake_core::tags::Tag;

use super::BakeDesktopHost;
use crate::{TITLEBAR_HEIGHT, desktop_modal_insets};

const W: f32 = 402.;
/// The height that the page is laid out for first.
const ASKED: f32 = 874.;

fn bar(titlebar: bool) -> f32 {
    if titlebar { TITLEBAR_HEIGHT } else { 0. }
}

/// A page as high as the window with a footer at its end, and a modal with a button at its end. The log says `resize`
/// for each size that JS hears of.
fn page(titlebar: bool, modal_open: bool) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(W, ASKED, 1.);
    host.set_modal_insets(desktop_modal_insets(titlebar));
    host.load_stylesheet(
        "body { margin: 0 } .page { display: flex; flex-direction: column; height: 100vh } .middle { flex: 1 } .end { height: 64px } \
         bake-modal { position: fixed; inset: 0; margin: 0; padding: 0; border: 0; width: 100vw; height: 100vh; display: flex; flex-direction: column; justify-content: flex-end; box-sizing: border-box }",
    );
    let js = format!(
        "function box(parent, name) {{
            var node = __bn.create({view});
            __bn.attr(node, 'class', name);
            __bn.insert(parent, node, null);
            return node;
        }}
        function button(parent, id) {{
            var node = box(parent, 'end');
            __bn.attr(node, 'role', 'button');
            __bn.attr(node, 'aria-label', id);
            __bn.attr(node, 'data-testid', id);
        }}
        __bnHostEvent = function (name) {{ if (name === 'resize') console.log(name); }};
        var page = box(__bn.root(), 'page'), modal = __bn.create({modal});
        box(page, 'middle');
        button(page, 'footer');
        button(modal, 'confirm');
        __bn.insert(__bn.root(), modal, null);
        if ({modal_open}) __bn.showModal(modal);
        __bn.commit();",
        view = Tag::View as u32,
        modal = Tag::Modal as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "window_size.js").unwrap();
    frame(&mut host, ASKED + bar(titlebar), titlebar);
    host
}

/// What a frame does before its elements are laid out: the tree is read right after it.
/// Returns whether the frame gets an element for a modal.
fn before_paint(host: &mut BakeDesktopHost, window_height: f32, titlebar: bool) -> bool {
    host.sync_window_size(W, window_height, 1., titlebar)
}

/// What painting does with the size that the page's element got.
fn paint(host: &mut BakeDesktopHost, window_height: f32, titlebar: bool) {
    host.build_scene_split(W, window_height - bar(titlebar), 1., !host.separate_modal_layer());
}

fn frame(host: &mut BakeDesktopHost, window_height: f32, titlebar: bool) {
    before_paint(host, window_height, titlebar);
    paint(host, window_height, titlebar);
}

/// Where the button ends in the window, and whether the tree calls it off screen.
fn end_of(host: &BakeDesktopHost, id: &str, titlebar: bool) -> (f32, bool) {
    let tree = host.a11y_tree_in_window(bar(titlebar)).expect("a tree");
    let node = tree.find_by_test_id(id).unwrap_or_else(|| panic!("no {id}"));
    (node.frame.y + node.frame.h + bar(titlebar), node.offscreen)
}

fn resizes(host: &BakeDesktopHost) -> usize {
    host.logs().iter().filter(|(_, line)| line == "resize").count()
}

fn footer_ends_with_a_window_of(height: f32) {
    for titlebar in [true, false] {
        let mut host = page(titlebar, false);
        assert_eq!(end_of(&host, "footer", titlebar), (ASKED + bar(titlebar), false), "SETUP: title bar {titlebar}");
        before_paint(&mut host, height, titlebar);
        assert_eq!(end_of(&host, "footer", titlebar), (height, false), "title bar {titlebar}");
    }
}

#[test]
fn a_smaller_window_has_the_end_of_the_page_inside_in_the_tree_of_the_same_frame() {
    footer_ends_with_a_window_of(674.);
}

#[test]
fn a_larger_window_has_the_end_of_the_page_at_its_end_in_the_tree_of_the_same_frame() {
    footer_ends_with_a_window_of(1000.);
}

#[test]
fn a_new_window_size_is_one_commit_and_one_event_and_painting_adds_no_layout() {
    for titlebar in [true, false] {
        let mut host = page(titlebar, false);
        let (commits, events) = (host.doc.host.commit_count(), resizes(&host));
        before_paint(&mut host, 674., titlebar);
        assert_eq!(host.doc.host.commit_count(), commits + 1, "title bar {titlebar}");
        let layouts = host.doc.layout_runs;
        paint(&mut host, 674., titlebar);
        assert_eq!(host.doc.layout_runs, layouts, "title bar {titlebar}");
        assert_eq!(resizes(&host), events + 1, "title bar {titlebar}");
    }
}

#[test]
fn two_sizes_before_one_paint_leave_the_last_one() {
    for titlebar in [true, false] {
        let mut host = page(titlebar, false);
        let events = resizes(&host);
        before_paint(&mut host, 800., titlebar);
        before_paint(&mut host, 674., titlebar);
        assert_eq!(end_of(&host, "footer", titlebar), (674., false), "title bar {titlebar}");
        let layouts = host.doc.layout_runs;
        paint(&mut host, 674., titlebar);
        assert_eq!(host.doc.layout_runs, layouts, "title bar {titlebar}");
        assert_eq!(resizes(&host), events + 2, "title bar {titlebar}");
    }
}

/// A screen reader that points at a place from the tree finds the same element there.
#[test]
fn the_hit_test_finds_the_button_where_the_tree_of_the_frame_says() {
    for titlebar in [true, false] {
        let mut host = page(titlebar, false);
        before_paint(&mut host, 674., titlebar);
        let tree = host.a11y_tree_in_window(bar(titlebar)).expect("a tree");
        paint(&mut host, 674., titlebar);
        let footer = tree.find_by_test_id("footer").expect("the footer");
        let middle = footer.frame.y + footer.frame.h / 2. + bar(titlebar);
        let hit = host.hit_test_a11y_keys_in_window(W / 2., middle, bar(titlebar));
        assert!(hit.contains(&footer.node_key), "title bar {titlebar}: nothing at {middle}");
    }
}

/// GPUI ends the title bar and the window at whole device pixels: 34 px are 42.5 of them at 125 %.
/// The sizes are calculated by hand from the rounding in GPUI 0.2.2 (`TaffyLayoutEngine`, `round_layout`). They are
/// not read from GPUI: its test window has the fixed scale 2, a real one the scale of the screen.
#[test]
fn the_page_gets_the_size_of_its_element_and_the_scale_of_the_window() {
    for (window, scale, titlebar, element) in [
        ((401.6, 674.4), 1.25, true, (401.6, 640.)),
        ((401.6, 674.4), 1.25, false, (401.6, 674.4)),
        ((402., 674.), 1.5, true, (402., 640.)),
        // The same size on a screen with another scale.
        ((W, ASKED + TITLEBAR_HEIGHT), 2., true, (W, ASKED)),
    ] {
        let mut host = page(titlebar, false);
        host.sync_window_size(window.0, window.1, scale, titlebar);
        let got = (host.doc.viewport_w, host.doc.viewport_h);
        assert!(
            (got.0 - element.0).abs() < 0.001 && (got.1 - element.1).abs() < 0.001,
            "{window:?} at {scale}, title bar {titlebar}: {got:?}, not {element:?}"
        );
        assert_eq!(host.doc.dpr, scale, "{window:?}, title bar {titlebar}");
        let layouts = host.doc.layout_runs;
        host.build_scene_split(element.0, element.1, scale, true);
        assert_eq!(host.doc.layout_runs, layouts, "{window:?} at {scale}, title bar {titlebar}");
    }
}

/// The page may be a little higher than its element, by less than what counts as another size.
#[test]
fn painting_with_less_than_half_a_pixel_of_difference_is_no_new_size() {
    let mut host = page(true, false);
    before_paint(&mut host, 674., true);
    let (layouts, events) = (host.doc.layout_runs, resizes(&host));
    host.build_scene_split(W, 674. - TITLEBAR_HEIGHT - 0.4, 1., true);
    assert_eq!(host.doc.viewport_h, 674. - TITLEBAR_HEIGHT);
    assert_eq!((host.doc.layout_runs, resizes(&host)), (layouts, events));
}

/// The app's code runs during the change of the size and can open or close a modal there.
#[test]
fn a_modal_that_the_new_size_opens_or_closes_is_right_in_the_same_frame() {
    let on_resize = "__bnHostEvent = function (name) { if (name === 'resize') { console.log(name); change(); __bn.commit(); } };";
    let on_layout = format!(
        "__bn.handlers(page, {HANDLER_LAYOUT}); __bn.commit();
        var armed = false;
        __bnDispatch = function (key, type) {{
            if (type !== 'layout' || key !== 0 || !armed) return 0;
            armed = false;
            change();
            __bn.commit();
            return 1;
        }};"
    );
    for opens in [true, false] {
        for (from, listener) in [("resize", on_resize), ("onLayout", on_layout.as_str())] {
            let case = format!("{from}, opens: {opens}");
            let mut host = page(true, !opens);
            let change = if opens { "__bn.showModal(modal)" } else { "__bn.hideOverlay(modal)" };
            let js = format!("function change() {{ {change}; }} {listener}");
            host.runtime.as_ref().unwrap().eval_bundle(js.as_bytes(), "listener.js").unwrap();
            frame(&mut host, ASKED + TITLEBAR_HEIGHT, true);
            assert_eq!(host.doc.has_modal(), !opens, "SETUP: {case}");
            host.runtime.as_ref().unwrap().eval_bundle(b"var armed = true;", "arm.js").unwrap();
            let events = resizes(&host);

            assert_eq!(before_paint(&mut host, 674., true), opens, "{case}");
            assert_eq!(host.doc.has_modal(), opens, "{case}");
            assert_eq!(host.separate_modal_layer(), opens, "{case}");
            assert_eq!(host.doc.modal_viewport().is_some(), opens, "{case}");
            let button = if opens { "confirm" } else { "footer" };
            assert_eq!(end_of(&host, button, true), (674., false), "{case}");
            let layouts = host.doc.layout_runs;
            paint(&mut host, 674., true);
            assert_eq!(host.doc.layout_runs, layouts, "{case}");
            assert_eq!(resizes(&host), events + 1, "{case}");
        }
    }
}

/// The listener measures the open modal and commits at once: it finds the new size already.
#[test]
fn a_resize_listener_that_commits_finds_an_open_modal_with_its_new_size() {
    let mut host = page(true, true);
    let js = b"__bnHostEvent = function (name) { if (name === 'resize') { __bn.commit(); console.log('modal ' + __bn.localRect(modal).height); } };";
    host.runtime.as_ref().unwrap().eval_bundle(js, "listener.js").unwrap();
    let before = host.logs().len();
    assert!(before_paint(&mut host, 674., true));
    let told: Vec<&str> = host.logs()[before..].iter().map(|(_, line)| line.as_str()).collect();
    assert_eq!(told, ["modal 674"]);
    assert_eq!(end_of(&host, "confirm", true), (674., false));
    assert_eq!(host.doc.viewport_h, 674. - TITLEBAR_HEIGHT);
    let layouts = host.doc.layout_runs;
    paint(&mut host, 674., true);
    assert_eq!(host.doc.layout_runs, layouts);
}

/// A panel that gets narrower for the new size and opens a modal when it is told its new width.
#[test]
fn a_modal_that_the_second_onlayout_opens_is_drawn_in_the_same_frame() {
    let mut host = page(true, false);
    let js = format!(
        "var calls = 0, armed = false;
        __bn.handlers(page, {HANDLER_LAYOUT});
        __bn.commit();
        __bnDispatch = function (key, type) {{
            if (type !== 'layout' || key !== 0 || !armed) return 0;
            console.log('call');
            calls++;
            if (calls === 1) __bn.attr(page, 'style', 'width: 300px');
            if (calls === 2) __bn.showModal(modal);
            return 1;
        }};"
    );
    host.runtime.as_ref().unwrap().eval_bundle(js.as_bytes(), "listener.js").unwrap();
    frame(&mut host, ASKED + TITLEBAR_HEIGHT, true);
    host.runtime.as_ref().unwrap().eval_bundle(b"armed = true;", "arm.js").unwrap();
    let events = resizes(&host);
    assert!(before_paint(&mut host, 674., true));
    assert_eq!(host.logs().iter().filter(|(_, line)| line == "call").count(), 2);
    assert!(host.separate_modal_layer());
    assert_eq!(host.doc.modal_viewport(), Some((W, 674.)));
    host.build_modal_scene(W, 674.);
    paint(&mut host, 674., true);
    // The next frame has it in the tree at its place, and changes nothing else.
    assert!(before_paint(&mut host, 674., true));
    assert_eq!(end_of(&host, "confirm", true), (674., false));
    assert_eq!(resizes(&host), events + 1);
}

/// It opens or closes the modal and changes its own box each time it is told.
#[test]
fn a_listener_that_never_settles_ends_with_the_layer_of_the_modals_that_are_open() {
    let mut host = page(true, false);
    let js = format!(
        "var calls = 0, open = false, armed = false;
        __bn.handlers(page, {HANDLER_LAYOUT});
        __bn.commit();
        __bnDispatch = function (key, type) {{
            if (type !== 'layout' || key !== 0 || !armed) return 0;
            console.log('call');
            calls++;
            open = !open;
            if (open) __bn.showModal(modal); else __bn.hideOverlay(modal);
            __bn.attr(page, 'style', 'width: ' + (300 + calls) + 'px');
            return 1;
        }};"
    );
    host.runtime.as_ref().unwrap().eval_bundle(js.as_bytes(), "listener.js").unwrap();
    frame(&mut host, ASKED + TITLEBAR_HEIGHT, true);
    host.runtime.as_ref().unwrap().eval_bundle(b"armed = true;", "arm.js").unwrap();
    let events = resizes(&host);
    let shown = before_paint(&mut host, 674., true);
    let calls = host.logs().iter().filter(|(_, line)| line == "call").count();
    assert!((1..=2).contains(&calls), "{calls} calls");
    assert_eq!(shown, host.doc.has_modal());
    assert_eq!(host.separate_modal_layer(), shown);
    assert_eq!(host.doc.modal_viewport().is_some(), shown);
    assert_eq!(resizes(&host), events + 1);
}

/// The same order as before the size moved to the start of the frame.
#[test]
fn a_new_size_tells_resize_then_the_layout_with_its_media_queries_then_the_limited_scroll() {
    let mut host = BakeDesktopHost::new(W, ASKED, 1.);
    host.load_stylesheet(
        "body { margin: 0 } .top { height: 50vh; flex-shrink: 0 } .rest { height: 1500px; flex-shrink: 0 } @media (min-height: 900px) { .top { height: 40vh } }",
    );
    let js = format!(
        "var top_ = __bn.create({view}), rest = __bn.create({view});
        __bn.attr(top_, 'class', 'top');
        __bn.attr(rest, 'class', 'rest');
        __bn.insert(__bn.root(), top_, null);
        __bn.insert(__bn.root(), rest, null);
        __bn.handlers(top_, {HANDLER_LAYOUT});
        __bnHostEvent = function (name, value) {{
            if (name === 'resize') console.log(name);
            if (name === 'scroll') console.log('scroll ' + value.y);
        }};
        __bnDispatch = function (key, type) {{
            if (type !== 'layout' || key !== 0) return 0;
            console.log('layout ' + __bn.localRect(top_).height);
            return 1;
        }};
        __bn.commit();",
        view = Tag::View as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "order.js").unwrap();
    frame(&mut host, ASKED, false);
    assert!(host.scroll_page_by(5000.));
    let before = host.logs().len();
    assert_eq!(host.logs().last().map(|(_, line)| line.as_str()), Some("scroll 1063"), "SETUP");
    frame(&mut host, 1000., false);
    let told: Vec<&str> = host.logs()[before..].iter().map(|(_, line)| line.as_str()).collect();
    assert_eq!(told, ["resize", "layout 400", "scroll 900"]);
}

#[test]
fn a_frame_of_the_same_size_has_no_commit_before_paint_and_no_layout() {
    for (titlebar, modal_open) in [(true, false), (false, false), (true, true)] {
        let mut host = page(titlebar, modal_open);
        let (commits, layouts, events) = (host.doc.host.commit_count(), host.doc.layout_runs, resizes(&host));
        before_paint(&mut host, ASKED + bar(titlebar), titlebar);
        assert_eq!(host.doc.host.commit_count(), commits, "title bar {titlebar}, modal {modal_open}");
        paint(&mut host, ASKED + bar(titlebar), titlebar);
        assert_eq!(host.doc.layout_runs, layouts, "title bar {titlebar}, modal {modal_open}");
        assert_eq!(resizes(&host), events, "title bar {titlebar}, modal {modal_open}");
    }
}

#[test]
fn an_open_modal_and_the_page_behind_it_get_the_new_size_in_one_commit() {
    let mut host = page(true, true);
    assert_eq!(end_of(&host, "confirm", true), (ASKED + TITLEBAR_HEIGHT, false), "SETUP");
    let commits = host.doc.host.commit_count();
    before_paint(&mut host, 674., true);
    assert_eq!(end_of(&host, "confirm", true), (674., false));
    assert_eq!(host.doc.viewport_h, 674. - TITLEBAR_HEIGHT);
    assert_eq!(host.doc.host.commit_count(), commits + 1);
    let layouts = host.doc.layout_runs;
    paint(&mut host, 674., true);
    assert_eq!(host.doc.layout_runs, layouts);
}
