//! The box of the page: what `height`, `min-height`, `display: flex`, margins and padding on `html`, `body` and
//! `#root` do to the children of the root, beside Chromium (`fixtures/page-root-chromium.txt`, which names its
//! measurement).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::KeyboardFrame;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const WINDOW: (f32, f32) = (280., 160.);
const FLEX_PAGE: &str = "html, body, #root { height: 100%; margin: 0 } #root { display: flex; flex-direction: column }";

struct Case {
    css: &'static str,
    kids: Vec<&'static str>,
    rects: Vec<[f32; 4]>,
    height: f32,
}

fn cases() -> Vec<Case> {
    let rect = |text: &str| -> [f32; 4] {
        let numbers: Vec<f32> = text.split(' ').map(|n| n.parse().unwrap()).collect();
        numbers.try_into().unwrap()
    };
    include_str!("fixtures/page-root-chromium.txt")
        .lines()
        .filter(|line| !line.is_empty() && !line.starts_with("//"))
        .map(|line| {
            let [css, kids, rects, height] = line.split(" | ").collect::<Vec<_>>()[..] else { panic!("{line}") };
            Case {
                css,
                kids: kids.split(" / ").collect(),
                rects: rects.split(" / ").map(rect).collect(),
                height: height.parse().unwrap(),
            }
        })
        .collect()
}

unsafe fn view(doc: &mut MockDoc, parent: *mut Node, style: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn page(css: &str, kids: &[&str]) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    let root = doc.root;
    for kid in kids {
        let mut parent = root;
        for style in kid.split(" > ") {
            parent = view(&mut doc, parent, style);
        }
    }
    doc
}

unsafe fn rects(doc: &MockDoc) -> Vec<[f32; 4]> {
    let rect = |&node: &*mut Node| {
        let r = doc.node_rect(node);
        [r.x, r.y, r.w, r.h]
    };
    // Not what the page paints itself (`page_draw.rs`).
    (*doc.root).children.iter().filter(|&&node| !(*node).is_generated()).map(rect).collect()
}

fn same(a: &[[f32; 4]], b: &[[f32; 4]]) -> bool {
    a.len() == b.len() && a.iter().flatten().zip(b.iter().flatten()).all(|(a, b)| (a - b).abs() < 0.02)
}

/// The height the page scrolls over, as `scrollHeight` tells it: never less than the window.
unsafe fn scroll_height(doc: &MockDoc) -> f32 {
    doc.content_height().max(doc.viewport_h)
}

#[test]
fn the_children_of_the_page_have_the_boxes_of_chromium() {
    let cases = cases();
    let mut wrong = vec![];
    for case in &cases {
        let got = unsafe {
            let mut doc = page(case.css, &case.kids);
            doc.commit(WINDOW.0, WINDOW.1);
            rects(&doc)
        };
        if !same(&got, &case.rects) {
            wrong.push(format!("{} | {}\n    Chromium {:?}\n    core     {got:?}", case.css, case.kids.join(" / "), case.rects));
        }
    }
    assert!(wrong.is_empty(), "{} of {} pages differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}

#[test]
fn the_page_scrolls_as_far_as_in_chromium() {
    let cases = cases();
    let mut wrong = vec![];
    for case in &cases {
        let got = unsafe {
            let mut doc = page(case.css, &case.kids);
            doc.commit(WINDOW.0, WINDOW.1);
            scroll_height(&doc)
        };
        if (got - case.height).abs() >= 0.5 {
            wrong.push(format!("{} | {}: Chromium {}, core {got}", case.css, case.kids.join(" / "), case.height));
        }
    }
    assert!(wrong.is_empty(), "{} of {} pages differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}

/// Seed 47 of `random_screens.rs`: a fixed box keeps its size, and what runs out of it can move the end of the page.
/// In the flow the core asks the boxes around the text, a placed text has its containing block elsewhere.
#[test]
fn a_longer_text_in_a_fixed_box_moves_the_end_of_the_page() {
    // The last value: whether the end moves. It stays where the page has a height of its own that holds the text.
    for (css, wraps, window, moves) in [
        ("body { margin: 0 }", false, 60., true),
        ("body { margin: 0 }", true, 800., true),
        (FLEX_PAGE, false, 60., true),
        (FLEX_PAGE, true, 800., true),
        (FLEX_PAGE, false, 800., false),
        ("html { min-height: 100% } body { margin: 0 }", false, 800., false),
    ] {
        for style in ["position: absolute; right: 4px; bottom: 5px; width: 25%; height: 20px", "width: 25%; height: 20px"] {
            unsafe {
                let page_with = |words: &str| {
                    let mut doc = page(css, &["transform: translateX(5px) rotate(10deg) > "]);
                    doc.set_wraps_content(wraps);
                    let turned = (&(*doc.root).children)[0];
                    let inside = (&(*turned).children)[0];
                    let text = doc.create_node(Tag::Text);
                    doc.set_attr(text, "style", Some(style));
                    doc.set_text(text, words);
                    doc.insert_node(inside, text, null_mut());
                    doc.commit(400., window);
                    (doc, text)
                };
                let case = format!("{css}, wraps its content: {wraps}, window {window}, {style}");
                let long = "a longer text that has to wrap on a small screen";
                let (mut doc, text) = page_with("a");
                let (before, new) = (doc.content_height(), page_with(long).0.content_height());
                assert_eq!(before != new, moves, "SETUP: {before}, then {new}: {case}");
                doc.set_text(text, long);
                doc.commit(400., window);
                assert_eq!(doc.content_height(), new, "{case}");
            }
        }
    }
}

/// The same with a flat box around the text. A hidden box draws nothing itself, but the text in it can be visible and
/// still run out of the page.
#[test]
fn a_visible_text_in_a_hidden_box_moves_the_end_of_the_page() {
    let long = "a longer text that has to wrap on a small screen";
    for visibility in ["hidden", "visible"] {
        for (wraps, window) in [(false, 60.), (true, 800.)] {
            unsafe {
                let page_with = |words: &str| {
                    let mut doc = page("body { margin: 0 }", &[&format!("height: 20px; visibility: {visibility}; flex-shrink: 0")]);
                    doc.set_wraps_content(wraps);
                    let wrapper = (&(*doc.root).children)[0];
                    let text = doc.create_node(Tag::Text);
                    doc.set_attr(text, "style", Some("visibility: visible; width: 100px; height: 20px"));
                    doc.set_text(text, words);
                    doc.insert_node(wrapper, text, null_mut());
                    doc.commit(400., window);
                    (doc, text)
                };
                let case = format!("wrapper {visibility}, wraps its content: {wraps}");
                let (mut doc, text) = page_with("a");
                let (before, new) = (doc.content_height(), page_with(long).0.content_height());
                assert_ne!(before, new, "SETUP: {case}");
                doc.set_text(text, long);
                doc.commit(400., window);
                assert_eq!(doc.content_height(), new, "{case}");
            }
        }
    }
}

/// A box deep in the page that hangs on the window is no part of the height of the page. It ends below the text, and
/// the longer text still moves the end of the page.
#[test]
fn a_box_that_hangs_on_the_window_holds_no_text_of_the_page() {
    let long = "a longer text that has to wrap on a small screen";
    for position in ["absolute", "fixed"] {
        for (wraps, window) in [(false, 30.), (true, 800.)] {
            unsafe {
                let page_with = |words: &str| {
                    let placed = format!("height: 5px; flex-shrink: 0 > position: {position}; top: 700px; width: 10px; height: 20px");
                    let mut doc = page("body { margin: 0 }", &[&placed]);
                    doc.set_wraps_content(wraps);
                    let root = doc.root;
                    let text = doc.create_node(Tag::Text);
                    doc.set_attr(text, "style", Some("width: 100px; height: 20px; flex-shrink: 0"));
                    doc.set_text(text, words);
                    doc.insert_node(root, text, null_mut());
                    doc.commit(400., window);
                    (doc, text)
                };
                let case = format!("{position}, wraps its content: {wraps}");
                let (mut doc, text) = page_with("a");
                let (before, new) = (doc.content_height(), page_with(long).0.content_height());
                assert_ne!(before, new, "SETUP: {case}");
                doc.set_text(text, long);
                doc.commit(400., window);
                assert_eq!(doc.content_height(), new, "{case}");
            }
        }
    }
}

/// A root inside a native screen: its own size counts, not the window's, and its place changes no box in it.
#[test]
fn a_small_root_away_from_the_corner_fills_itself() {
    unsafe {
        let mut doc = page(FLEX_PAGE, &["height: 30px", "flex: 1"]);
        doc.commit(200., 120.);
        let own = [[0., 0., 200., 30.], [0., 30., 200., 90.]];
        assert_eq!(rects(&doc), own);
        let in_window = doc.measure_in_window((&(*doc.root).children)[1], 40., 90.);
        assert_eq!([in_window.x, in_window.y, in_window.w, in_window.h], [40., 120., 200., 90.]);
    }
}

#[test]
fn the_page_follows_a_window_that_changes_its_size() {
    unsafe {
        let mut doc = page(FLEX_PAGE, &["height: 25%; flex-shrink: 0", "flex: 1"]);
        for (w, h) in [WINDOW, (160., 280.), (320., 100.), WINDOW] {
            doc.commit(w, h);
            assert_eq!(rects(&doc), [[0., 0., w, h / 4.], [0., h / 4., w, h * 0.75]], "{w} x {h}");
        }
    }
}

/// The keyboard takes 60px from a box that fills the page, and gives them back.
#[test]
fn a_box_that_fills_the_page_makes_room_for_the_keyboard() {
    unsafe {
        let mut doc = page(FLEX_PAGE, &["flex: 1"]);
        let around = (&(*doc.root).children)[0];
        let inner = view(&mut doc, around, "flex: 1");
        doc.bind_keyboard(around, 1, 0., 0.);
        doc.commit(WINDOW.0, WINDOW.1);
        for (phase, height) in [(0, 0.), (1, 60.), (0, 0.)] {
            let shown = phase != 0;
            doc.keyboard_frame(KeyboardFrame { height, target: height, phase, visible: shown, ..Default::default() });
            doc.commit(WINDOW.0, WINDOW.1);
            assert_eq!(rects(&doc), [[0., 0., 280., 160.]], "keyboard {height}");
            assert_eq!(doc.node_rect(inner).h, 160. - height as f32, "keyboard {height}");
        }
    }
}

/// `#root` starts at (20, 30): 12 + 8 from the left, 10 + 20 from the top.
const MOVED_PAGE: &str = "html { height: 100% } body { margin: 10px 12px; height: 100% }
    #root { margin: 0; padding: 20px 8px; height: 50% }";

/// What is pressed, measured, held by a sticky inset and scrolled to lies where the page puts it.
#[test]
fn all_that_asks_for_a_place_counts_the_place_of_the_page() {
    unsafe {
        let mut doc = page(MOVED_PAGE, &["height: 30px", "height: 400px; position: sticky; top: 5px", "position: absolute; left: 4px; top: 6px; width: 10px; height: 10px"]);
        doc.commit(WINDOW.0, WINDOW.1);
        let kids = (*doc.root).children.clone();
        assert_eq!(rects(&doc), [[20., 30., 240., 30.], [20., 60., 240., 400.], [4., 6., 10., 10.]]);
        assert_eq!(doc.hit_test(21., 31.), kids[0]);
        assert_ne!(doc.hit_test(19., 31.), kids[0]);
        assert_ne!(doc.hit_test(21., 29.), kids[0]);
        assert_eq!(doc.hit_test(5., 7.), kids[2]);
        let window = doc.measure_in_window(kids[0], 40., 90.);
        assert_eq!([window.x, window.y], [60., 120.]);
        // It holds inside the box of `#root`, as it would inside the box of any other parent.
        let sticky = (*kids[1]).applied.sticky.unwrap();
        assert_eq!([sticky.flow_x, sticky.flow_y, sticky.flow_w, sticky.flow_h], [20., 60., 240., 400.]);
        assert_eq!([sticky.limit_x, sticky.limit_y, sticky.limit_w, sticky.limit_h], [12., 10., 256., 120.]);
    }
}

/// A new stylesheet and other safe areas change the page that is on the screen, without a new box in the document.
#[test]
fn the_page_follows_its_styles_and_the_safe_area() {
    unsafe {
        let mut doc = page(FLEX_PAGE, &["height: 30px", "flex: 1"]);
        doc.commit(WINDOW.0, WINDOW.1);
        assert_eq!(rects(&doc), [[0., 0., 280., 30.], [0., 30., 280., 130.]]);
        doc.replace_stylesheet(
            "html, body, #root { height: 100%; margin: 0; box-sizing: border-box }
             #root { display: flex; flex-direction: column; padding-top: env(safe-area-inset-top) }",
        );
        doc.commit(WINDOW.0, WINDOW.1);
        assert_eq!(rects(&doc), [[0., 0., 280., 30.], [0., 30., 280., 130.]]);
        for top in [40., 10., 0.] {
            doc.set_root_insets(top, 0., 0., 0.);
            doc.commit(WINDOW.0, WINDOW.1);
            assert_eq!(rects(&doc), [[0., top, 280., 30.], [0., top + 30., 280., 130. - top]], "safe area {top}");
        }
        doc.replace_stylesheet("body { margin: 0 } #root { display: contents }");
        doc.commit(WINDOW.0, WINDOW.1);
        assert_eq!(rects(&doc), [[0., 0., 280., 30.], [0., 30., 280., 0.]]);
        doc.replace_stylesheet(FLEX_PAGE);
        doc.commit(WINDOW.0, WINDOW.1);
        assert_eq!(rects(&doc), [[0., 0., 280., 30.], [0., 30., 280., 130.]]);
    }
}

/// `display: none` on the page takes every view away, and another style brings them back.
#[test]
fn a_page_that_is_not_displayed_shows_nothing() {
    for hidden in ["html", "body", "#root"] {
        unsafe {
            let mut doc = page(FLEX_PAGE, &["height: 30px", "flex: 1"]);
            let shown = |doc: &MockDoc| {
                let root = doc.host.views.values().find(|view| view.kind == bake_host::HostNodeKind::Root).unwrap();
                root.children.len()
            };
            doc.commit(WINDOW.0, WINDOW.1);
            assert_eq!(shown(&doc), 2);
            doc.replace_stylesheet(&format!("{FLEX_PAGE} {hidden} {{ display: none }}"));
            doc.commit(WINDOW.0, WINDOW.1);
            assert_eq!(shown(&doc), 0, "{hidden}");
            assert_eq!(doc.content_height(), 0., "{hidden}");
            doc.replace_stylesheet(FLEX_PAGE);
            doc.commit(WINDOW.0, WINDOW.1);
            assert_eq!(shown(&doc), 2, "{hidden}");
            assert_eq!(rects(&doc), [[0., 0., 280., 30.], [0., 30., 280., 130.]], "{hidden}");
        }
    }
}

/// Ten commits of a root that its host makes as high as the page says it is: the height after each.
unsafe fn wrapped_heights(doc: &mut MockDoc, kid: *mut Node, content: [&str; 2], mut h: f32) -> Vec<f32> {
    (0..10)
        .map(|step| {
            doc.set_attr(kid, "style", Some(content[step / 5]));
            doc.commit(WINDOW.0, h);
            h = doc.content_height();
            h
        })
        .collect()
}

/// The rules follow the window, and the window follows the page. The height still settles in one round, and gets
/// shorter with the content. The first window of such a root is 1px high.
#[test]
fn a_root_that_wraps_its_content_is_as_high_as_its_content() {
    for (css, high, low) in [
        ("body { margin: 0 }", 50., 20.),
        ("html, body, #root { height: 100%; margin: 0 }", 50., 20.),
        ("html, body, #root { height: 100% }", 66., 36.),
        ("html, body, #root { height: 100% } #root { display: flex; flex-direction: column }", 66., 36.),
        ("#root { min-height: 100vh }", 66., 36.),
        ("body { min-height: 100vh; margin: 0 }", 50., 20.),
        ("html { min-height: 100% } body { margin: 0 }", 50., 20.),
        ("body { height: calc(100vh - 10px); padding: 5px }", 76., 46.),
        // A row that can shrink stayed in the first window, 1px high.
        ("body { margin: 0 } #root { max-height: 100vh; display: flex; flex-direction: column }", 50., 20.),
        ("html, body, #root { max-height: 30px } body { margin: 0 } #root { display: flex; flex-direction: column }", 50., 20.),
        // All but the three heights counts.
        ("html { margin: 3px 0 4px } body { margin: 0 }", 57., 27.),
        ("body { margin: 0; border: 2px solid } #root { padding: 5px 0 }", 64., 34.),
    ] {
        unsafe {
            let mut doc = page(css, &["height: 50px"]);
            let kid = (&(*doc.root).children)[0];
            doc.set_wraps_content(true);
            let heights = wrapped_heights(&mut doc, kid, ["height: 50px", "height: 20px"], 1.);
            assert_eq!(heights, [[high; 5], [low; 5]].concat(), "{css}");
        }
    }
}

/// The boxes agree with the height that the page said, whether the host lays such a root out in that height (Android)
/// or in a window as high as the screen (iOS): the footer ends where the root ends, less the margin.
#[test]
fn a_root_that_wraps_its_content_shows_all_of_it() {
    unsafe {
        let css = "html, body, #root { height: 100% } #root { display: flex; flex-direction: column }";
        let mut doc = page(css, &["height: 30px; flex-shrink: 0", "flex: 1; min-height: 40px", "height: 20px; flex-shrink: 0"]);
        doc.set_wraps_content(true);
        for h in [1., 106., 844., 106.] {
            doc.commit(WINDOW.0, h);
            assert_eq!(rects(&doc), [[8., 8., 264., 30.], [8., 38., 264., 40.], [8., 78., 264., 20.]], "window {h}");
            assert_eq!(doc.content_height(), 106., "window {h}");
        }
    }
}

/// Plain JavaScript in a card has no stylesheet. Its page fills a window, and is as high as its content in a root that
/// wraps it: in a window that stays, in one that follows the page from the 1px of Android or from the height of the
/// screen, and beside a box that grows.
#[test]
fn a_page_without_a_stylesheet_fills_the_window_or_wraps_its_content() {
    unsafe {
        for (first, follows, second, more) in [
            (600., false, "height: 0", 0.),
            (1., true, "height: 0", 0.),
            (600., true, "height: 0", 0.),
            (600., true, "flex: 1; min-height: 10px", 10.),
        ] {
            let mut doc = mock_doc();
            let root = doc.root;
            let kid = view(&mut doc, root, "height: 40px");
            let other = view(&mut doc, root, second);
            doc.commit(WINDOW.0, 60.);
            let rest = if more == 0. { 0. } else { 20. };
            assert_eq!([doc.node_rect(kid).h, doc.node_rect(other).h], [40., rest], "plain, {second}");
            doc.set_wraps_content(true);
            let mut window = first;
            for high in [40., 90., 20.] {
                doc.set_attr(kid, "style", Some(&format!("height: {high}px")));
                for _ in 0..3 {
                    doc.commit(WINDOW.0, window);
                    let case = format!("{high}px in a window from {first}, follows: {follows}, {second}");
                    assert_eq!((doc.content_height(), doc.node_rect(kid).h), (high + more, high), "{case}");
                    if follows {
                        window = doc.content_height();
                    }
                }
            }
        }
    }
}

/// The host can change its mind while the page is on the screen.
#[test]
fn wrapping_the_content_can_start_and_end() {
    unsafe {
        let mut doc = page("html, body, #root { height: 100%; margin: 0 }", &["height: 25%", "height: 20px"]);
        doc.commit(WINDOW.0, WINDOW.1);
        let full = [[0., 0., 280., 40.], [0., 40., 280., 20.]];
        assert_eq!(rects(&doc), full);
        for _ in 0..2 {
            doc.set_wraps_content(true);
            doc.commit(WINDOW.0, WINDOW.1);
            // 25% of a height that nobody knows is no height.
            assert_eq!(doc.content_height(), 20.);
            doc.commit(WINDOW.0, 20.);
            assert_eq!((rects(&doc)[1], doc.content_height()), ([0., 0., 280., 20.], 20.));
            doc.set_wraps_content(false);
            doc.commit(WINDOW.0, WINDOW.1);
            assert_eq!((rects(&doc), doc.content_height()), (full.to_vec(), 60.));
        }
    }
}

/// A new stylesheet brings the page a height of its own while the root wraps its content.
#[test]
fn a_root_that_wraps_its_content_takes_a_new_stylesheet() {
    unsafe {
        let mut doc = page("body { margin: 0 }", &["height: 50px"]);
        doc.set_wraps_content(true);
        for css in ["body { margin: 0 }", "html, body { height: 100%; margin: 0 }", "body { margin: 0; min-height: 100vh }", "body { margin: 0 }"] {
            doc.replace_stylesheet(css);
            for _ in 0..3 {
                doc.commit(WINDOW.0, 50.);
                assert_eq!((rects(&doc), doc.content_height()), (vec![[0., 0., 280., 50.]], 50.), "{css}");
            }
        }
    }
}

/// The first screen comes from a `.baked` file, before any JavaScript. It has the boxes of the page that follows.
#[test]
fn the_first_screen_has_the_boxes_of_the_page() {
    let mut wrong = vec![];
    for case in cases() {
        unsafe {
            let source = page(case.css, &case.kids);
            let bytes = encode_baked_from_doc(&source, case.css, 0, 1, WINDOW.0, WINDOW.1);
            let mut doc = mock_doc();
            load_baked(&mut doc, &bytes, Some(1)).unwrap();
            doc.commit(WINDOW.0, WINDOW.1);
            if !same(&rects(&doc), &case.rects) || (scroll_height(&doc) - case.height).abs() >= 0.5 {
                wrong.push(format!("{} | {}", case.css, case.kids.join(" / ")));
            }
        }
    }
    assert!(wrong.is_empty(), "{} first screens differ:\n{}", wrong.len(), wrong.join("\n"));
}

/// Chromium 159.0.8154.6, window 280 x 160, content 500px high, a turn of the wheel over it. Rows: `overflow` of
/// html. Columns: that of body. `P` the page moves, `b` body moves inside itself, `-` nothing moves.
const OVERFLOWS: [&str; 5] = ["visible", "auto", "scroll", "hidden", "clip"];
/// html and body as high as their content.
const GROWING_PAGE: [&str; 5] = ["PPP--", "PPPPP", "PPPPP", "-----", "-----"];
/// `html, body, #root { height: 100% }`: body ends with the window, so one that clips leaves nothing to scroll to.
/// The same table holds for the other axis in Chromium, there also for a growing page: body is as wide as the window.
/// No page moves sideways on native.
const FULL_PAGE: [&str; 5] = ["PPP--", "Pbb--", "Pbb--", "-bb--", "-bb--"];

/// Whether a finger moves the page, asked as the hosts do.
unsafe fn page_moves(doc: &MockDoc) -> bool {
    !doc.root_scroll_locked() && doc.content_height() - doc.viewport_h > 0.5
}

/// The window takes the `overflow` of html, or of body when html has none. Known difference, the eight `b`: a body that
/// scrolls by itself has no scroller on native. The page moves in its place, or nothing does when html locks it.
#[test]
fn the_page_scrolls_for_each_overflow_of_html_and_body_as_in_chromium() {
    let mut wrong = vec![];
    for (name, page_css, table) in
        [("growing", "", GROWING_PAGE), ("full", "html, body, #root { height: 100% }", FULL_PAGE)]
    {
        for (html, row) in OVERFLOWS.iter().zip(table) {
            for (body, cell) in OVERFLOWS.iter().zip(row.chars()) {
                let want = cell == 'P' || cell == 'b' && !["hidden", "clip"].contains(html);
                let css = format!("body {{ margin: 0 }} {page_css} html {{ overflow: {html} }} body {{ overflow: {body} }}");
                let (moves, locked, height) = unsafe {
                    let mut doc = page(&css, &["height: 500px; flex-shrink: 0"]);
                    doc.commit(WINDOW.0, WINDOW.1);
                    (page_moves(&doc), doc.root_scroll_locked(), doc.content_height())
                };
                if moves != want {
                    wrong.push(format!("{name}: html {html}, body {body}: Chromium {cell}, core moves {moves} (locked {locked}, {height}px)"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} of 50 pages differ:\n{}", wrong.len(), wrong.join("\n"));
}

/// Pages with one axis, one that body cuts, and a body without a box: whether the page moves in Chromium
/// 159.0.8154.6, and the height it scrolls over.
#[test]
fn a_page_scrolls_as_far_as_body_lets_its_content_reach() {
    const FULL: &str = "html, body, #root { height: 100% }";
    const TALL: &str = "height: 500px; flex-shrink: 0";
    const PLACED: &str = "position: absolute; top: 0; left: 0; width: 9px; height: 500px";
    let cases = [
        ("", "html { overflow-x: hidden } body { overflow-y: hidden }", TALL, true, 500.),
        ("", "html { overflow-x: clip } body { overflow-y: hidden }", TALL, true, 500.),
        ("", "html { overflow-y: auto } body { overflow-y: hidden }", TALL, true, 500.),
        ("", "html { overflow-y: clip } body { overflow: auto }", TALL, false, 500.),
        ("", "body { overflow-x: hidden }", TALL, true, 500.),
        ("", "body { overflow-x: clip }", TALL, true, 500.),
        ("", "body { overflow-y: clip }", TALL, false, 500.),
        ("", "html { display: contents; overflow: hidden }", TALL, false, 500.),
        ("", "body { display: contents; overflow: hidden }", TALL, true, 500.),
        (FULL, "html { overflow: auto } body { display: contents; overflow: hidden }", TALL, true, 500.),
        (FULL, "html { overflow: auto } body { overflow: hidden }", TALL, false, 160.),
        (FULL, "html { overflow: auto } body { overflow: hidden }", PLACED, true, 500.),
        (FULL, "html { overflow: auto } body { overflow: clip }", PLACED, true, 500.),
        (FULL, "html { overflow: auto } body { overflow: hidden; position: relative }", PLACED, false, 160.),
        (FULL, "html { overflow: auto } body { overflow: hidden; height: 150% }", TALL, true, 240.),
        (FULL, "html { overflow: auto } body { overflow: hidden; margin: 20px 0 }", TALL, true, 180.),
        ("", "html { overflow: auto } body { overflow: hidden; height: 400px }", TALL, true, 400.),
        ("", "html { overflow: auto } body { overflow: hidden; height: 100px }", TALL, false, 160.),
        ("", "html { overflow: auto } body { overflow: hidden; max-height: 300px }", TALL, true, 300.),
        ("", "html { overflow: auto } body { overflow: hidden; min-height: 100vh }", TALL, true, 500.),
        ("", "html { overflow: auto } body { overflow-x: clip; overflow-y: visible; height: 100px }", TALL, true, 500.),
    ];
    let mut wrong = vec![];
    for (page_css, css, kid, moves, height) in cases {
        let (core_moves, core_height) = unsafe {
            let mut doc = page(&format!("body {{ margin: 0 }} {page_css} {css}"), &[kid]);
            doc.commit(WINDOW.0, WINDOW.1);
            (page_moves(&doc), scroll_height(&doc))
        };
        if core_moves != moves || (core_height - height).abs() > 0.5 {
            wrong.push(format!("{page_css} {css} | {kid}: Chromium {moves} {height}, core {core_moves} {core_height}"));
        }
    }
    assert!(wrong.is_empty(), "{} of {} pages differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}

const PLACED_450: &str = "position: absolute; top: 0; left: 0; width: 9px; height: 450px";
const WIDE: &str = "width: 600px; height: 500px; flex-shrink: 0";

/// A box that is fixed to the window does not scroll, `clip` makes no scroll container, and a `filter` on body or
/// `#root` holds the placed boxes in it. Whether the page moves down in Chromium 159.0.8154.6, and the height.
#[test]
fn a_page_ends_at_a_box_that_is_fixed_or_holds_the_placed_ones() {
    const TALL: &str = "height: 500px; flex-shrink: 0";
    const FLEX: &str = "html { display: flex; flex-direction: column; height: 100%; overflow: auto }";
    let cases = [
        ("", "html { overflow-y: scroll } body { overflow: hidden; position: fixed; width: 100% }", TALL, false, 160.),
        ("", "html { overflow-y: scroll; position: fixed; width: 100% } body { overflow: hidden }", TALL, false, 160.),
        ("", "html { overflow-y: scroll } body { overflow: hidden } #root { position: fixed; width: 100% }", TALL, false, 160.),
        ("", "html { overflow-y: scroll } body { overflow: hidden; position: fixed; width: 100% }", PLACED_450, false, 160.),
        ("", "html { overflow-y: scroll; position: fixed; width: 100% } body { overflow: hidden }", PLACED_450, false, 160.),
        ("", "body { position: fixed; width: 100% }", TALL, false, 160.),
        // Fixed to a box that scrolls with the page.
        ("", "html { overflow-y: scroll; transform: translateX(0) } body { overflow: hidden; position: fixed; width: 100% }", TALL, true, 500.),
        ("", "html { overflow-y: scroll; transform: translateX(0) } body { overflow: hidden } #root { position: fixed; width: 100% }", TALL, true, 500.),
        ("", "html { overflow: auto } body { overflow: hidden; transform: translateX(0); height: 300px } #root { position: fixed; width: 100% }", TALL, true, 300.),
        ("", "html { overflow: auto } body { overflow: hidden; position: absolute; width: 100% }", TALL, true, 500.),
        ("", "html { overflow: auto } body { overflow: hidden; position: absolute; width: 100%; height: 300px }", TALL, true, 300.),
        (FLEX, "body { overflow: clip }", TALL, true, 500.),
        (FLEX, "body { overflow-y: clip }", TALL, true, 500.),
        (FLEX, "body { overflow: hidden }", TALL, false, 160.),
        ("", "html { overflow: auto } body { overflow: hidden; height: 100px; filter: blur(1px) }", PLACED_450, false, 160.),
        ("", "html { overflow: auto } body { overflow: clip; height: 100px; filter: blur(1px) }", PLACED_450, false, 160.),
        ("", "html { overflow: auto } body { overflow: hidden; height: 100px; filter: blur(0) }", PLACED_450, false, 160.),
        ("", "html { overflow: auto } body { overflow: hidden; height: 100px } #root { filter: blur(1px) }", PLACED_450, false, 160.),
        ("", "html { overflow: auto; filter: blur(1px) } body { overflow: hidden; height: 100px }", PLACED_450, true, 450.),
        ("", "html { overflow: auto } body { overflow: hidden; height: 100px; filter: none }", PLACED_450, true, 450.),
    ];
    let mut wrong = vec![];
    for (page_css, css, kid, moves, height) in cases {
        let (core_moves, core_height) = unsafe {
            let mut doc = page(&format!("body {{ margin: 0 }} {page_css} {css}"), &[kid]);
            doc.commit(WINDOW.0, WINDOW.1);
            (page_moves(&doc), scroll_height(&doc))
        };
        if core_moves != moves || (core_height - height).abs() > 0.5 {
            wrong.push(format!("{page_css} {css} | {kid}: Chromium {moves} {height}, core {core_moves} {core_height}"));
        }
    }
    assert!(wrong.is_empty(), "{} of {} pages differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}

/// How far Chromium 159.0.8154.6 scrolls each page to the right and down, in a window of 280 x 160. Only iOS scrolls a
/// page sideways. What the page reaches depends on the box that a child is placed from, the same way in both axes.
#[test]
fn a_page_reaches_as_far_as_each_child_by_what_it_is_placed_from() {
    const CUT: &str = "html { overflow: auto } body { overflow: hidden }";
    const PLACED: &str = "position: absolute; top: 0; left: 0; width: 600px; height: 500px";
    const FIXED: &str = "position: fixed; top: 0; left: 0; width: 600px; height: 500px";
    const LINE: &str = "height: 100px; flex-shrink: 0";
    let cases: [(&str, &[&str], f32, f32); 45] = [
        ("", &[WIDE], 320., 340.),
        ("html { overflow: auto } body { overflow-y: clip }", &[WIDE], 320., 340.),
        ("html { overflow: auto } body { display: contents; overflow: hidden }", &[WIDE], 320., 340.),
        ("body { display: contents; overflow: hidden }", &[WIDE], 320., 340.),
        (CUT, &[WIDE], 0., 340.),
        ("html { overflow: auto } body { overflow: clip }", &[WIDE], 0., 340.),
        ("body { overflow-x: hidden }", &[WIDE], 0., 340.),
        ("html { overflow-x: hidden }", &[WIDE], 0., 340.),
        ("html { overflow-x: clip }", &[WIDE], 0., 340.),
        ("html { overflow: auto } body { overflow-y: clip; position: fixed; width: 100% }", &[WIDE], 0., 0.),
        ("html { overflow: auto } body { overflow: hidden } #root { position: fixed; width: 100% }", &[WIDE], 0., 0.),
        // A body that cuts and is wider than the window.
        ("html { overflow: auto } body { overflow: hidden; width: 400px }", &[WIDE], 120., 340.),
        // A static body does not hold an absolute child, so it does not cut it. One with a position does.
        ("html { overflow-y: auto } body { overflow-x: hidden }", &["height: 400px", "position: absolute; top: 0; left: 0; width: 600px; height: 30px"], 320., 240.),
        (CUT, &[LINE, PLACED], 320., 340.),
        ("html { overflow: auto } body { overflow: hidden; position: relative }", &[LINE, PLACED], 0., 0.),
        ("html { overflow: auto } body { overflow: hidden } #root { position: relative }", &[LINE, PLACED], 0., 0.),
        (CUT, &[LINE, "position: absolute; top: -450px; left: -500px; width: 600px; height: 500px"], 0., 0.),
        (CUT, &[LINE, "position: absolute; top: -50px; left: -100px; width: 600px; height: 500px"], 220., 290.),
        // What the window holds does not scroll, with other content or alone.
        ("", &["position: fixed; left: 0; width: 600px; height: 50px"], 0., 0.),
        ("", &[FIXED], 0., 0.),
        ("", &[LINE, FIXED], 0., 0.),
        (CUT, &[LINE, FIXED], 0., 0.),
        ("html { transform: translateX(0) }", &[LINE, FIXED], 320., 340.),
        ("html { overflow: auto } body { overflow: hidden; transform: translateX(0) }", &[LINE, FIXED], 0., 0.),
        // A transform and a margin count, and so does a box of the page itself.
        ("", &["width: 100px; height: 50px; transform: translateX(300px)"], 120., 0.),
        ("", &["width: 200px; height: 50px; margin-left: 200px"], 120., 0.),
        ("body { width: 400px }", &[LINE], 120., 0.),
        // Without an area nothing counts, and nothing that the window places above the page or beside it. In a page that
        // holds it, it counts with the rest.
        ("", &["width: 600px; height: 0"], 0., 0.),
        ("body { width: 400px }", &[FIXED], 0., 0.),
        ("", &[LINE, "position: absolute; top: -50px; left: 0; width: 600px; height: 50px"], 0., 0.),
        ("html { overflow: auto } body { position: absolute; top: -100px; width: 400px }", &[LINE], 0., 0.),
        ("", &[LINE, "position: absolute; top: 300px; left: -700px; width: 600px; height: 50px"], 0., 0.),
        ("", &[LINE, "position: absolute; top: 300px; left: 0; width: 600px; height: 0"], 0., 0.),
        ("", &[LINE, "position: relative; top: -300px; width: 600px; height: 50px"], 320., 0.),
        ("body { position: relative }", &[LINE, "position: absolute; top: 300px; left: -700px; width: 600px; height: 50px"], 0., 190.),
        ("html { width: 400px }", &[FIXED], 120., 0.),
        ("html { width: 400px } body { position: fixed; width: 100% }", &[LINE], 120., 0.),
        // What runs out of a box without an area counts, unless that box cuts it.
        ("", &[LINE, "width: 600px; height: 0 > width: 400px; height: 300px; flex-shrink: 0"], 320., 240.),
        ("", &[LINE, "width: 600px; height: 0; overflow: hidden > width: 400px; height: 300px; flex-shrink: 0"], 0., 0.),
        ("", &[LINE, "width: 600px; height: 0 > position: fixed; top: 0; left: 0; width: 600px; height: 500px"], 0., 0.),
        // A body that cuts below and would scroll sideways.
        ("html { overflow: auto } body { overflow-y: hidden }", &[WIDE], 0., 340.),
        // A body that scrolls keeps what is fixed in it.
        ("html { overflow: auto } body { overflow: auto; transform: translateX(0) }", &[LINE, FIXED], 0., 0.),
        // A parent without a box of its own, in a page that starts beside the corner of the window.
        ("body { margin: 20px 40px }", &["display: contents > width: 600px; height: 500px; flex-shrink: 0"], 360., 380.),
        ("body { margin: 20px 40px }", &["display: contents > position: absolute; top: 0; left: 0; width: 600px; height: 500px"], 320., 340.),
        ("body { position: relative; left: 40px }", &["display: contents > width: 400px; height: 50px; transform: scale(2)"], 360., 0.),
    ];
    let mut wrong = vec![];
    for (css, kids, right, down) in cases {
        let (got_right, got_down) = unsafe {
            let mut doc = page(&format!("body {{ margin: 0 }} {css}"), kids);
            doc.commit(WINDOW.0, WINDOW.1);
            let (w, h) = doc.page_extent();
            assert_eq!(h, doc.content_height());
            ((w - WINDOW.0).max(0.), (h - WINDOW.1).max(0.))
        };
        if (got_right - right).abs() > 0.5 || (got_down - down).abs() > 0.5 {
            wrong.push(format!("{css} | {kids:?}: Chromium {right} {down}, core {got_right} {got_down}"));
        }
    }
    assert!(wrong.is_empty(), "{} of {} pages differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}

/// The host makes such a root as high as the page says. It shows all of its content, whatever the page cuts or fixes.
#[test]
fn a_root_that_wraps_its_content_is_not_cut_short() {
    for (css, kid, height) in [
        ("body { position: fixed; width: 100% }", "height: 50px", 50.),
        ("html { position: fixed; width: 100% }", "height: 50px", 50.),
        ("#root { position: fixed; width: 100% }", "height: 50px", 50.),
        ("html { overflow: auto } body { overflow: hidden; position: fixed; width: 100% }", "height: 50px", 50.),
        ("html { overflow: auto } body { overflow: hidden; position: relative }", PLACED_450, 450.),
    ] {
        unsafe {
            let mut doc = page(&format!("body {{ margin: 0 }} {css}"), &[kid]);
            doc.set_wraps_content(true);
            for window in [1., 50., 844.] {
                doc.commit(WINDOW.0, window);
                assert_eq!(doc.content_height(), height, "{css}, window {window}");
            }
        }
    }
}

/// A lock that the root's own style, a media query or a new stylesheet adds or takes away while the app runs. A class
/// on the root is one on `#root`: it clips that box and, as in Chromium, does not lock the page.
#[test]
fn a_lock_of_the_page_comes_and_goes_while_the_app_runs() {
    unsafe {
        let tall = ["height: 500px; flex-shrink: 0"];
        let mut doc = page("body { margin: 0 } .lock { overflow: hidden }", &tall);
        let root = doc.root;
        for class in ["", "lock", ""] {
            doc.set_attr(root, "class", Some(class));
            doc.commit(WINDOW.0, WINDOW.1);
            assert!(page_moves(&doc), "class {class:?} on the root");
        }
        for css in ["body { margin: 0 }", "html { overflow: auto } body { overflow: hidden }"] {
            doc.replace_stylesheet(css);
            for locked in [false, true, false] {
                doc.set_style(root, StyleKey::OverflowY, f64::from(u8::from(locked)), UNIT_POINT);
                doc.commit(WINDOW.0, WINDOW.1);
                assert_eq!(page_moves(&doc), !locked, "the root's own style, {css}");
            }
        }
        for (html, locks) in [("visible", true), ("auto", false), ("hidden", true)] {
            let css = format!(
                "body {{ margin: 0 }} html {{ overflow: {html} }} @media (min-width: 300px) {{ body {{ overflow: hidden }} }}"
            );
            let mut doc = page(&css, &tall);
            for (width, wide) in [(280., false), (320., true), (280., false)] {
                doc.commit(width, WINDOW.1);
                assert_eq!(doc.root_scroll_locked(), html == "hidden" || wide && locks, "html {html}, {width}px wide");
            }
            doc.replace_stylesheet("body { overflow: hidden }");
            doc.commit(WINDOW.0, WINDOW.1);
            assert!(doc.root_scroll_locked(), "body alone, after html {html}");
            doc.replace_stylesheet("html { overflow: auto } body { overflow: hidden }");
            doc.commit(WINDOW.0, WINDOW.1);
            assert!(!doc.root_scroll_locked(), "html auto, after html {html}");
        }
    }
}
