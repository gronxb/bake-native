//! After a layout the offset of a scroll view lies between 0 and content minus box, on both axes
//! (CSSOM View §4.5, Chromium 159). An offset that is inside already does not move, and one that the
//! host holds outside, in its own overscroll, stays with the host.
//! The model is that sentence alone: `limited`. It knows nothing of how the core gets there.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::doc::KeyboardFrame;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::{HostCall, MockHostConfig, NativeHostConfig};
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

const W: f32 = 390.;
const H: f32 = 800.;

fn limit(content: f32, port: f32) -> f32 {
    (content - port).max(0.)
}

/// An offset that was inside before the layout.
fn limited(offset: f32, content: f32, port: f32) -> f32 {
    offset.min(limit(content, port))
}

unsafe fn node(doc: &mut Doc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let n = doc.create_node(tag);
    doc.insert_node(parent, n, null_mut());
    set_style(doc, n, style);
    n
}

/// `ScrollView` of React and Octane always has `overflow: scroll`. Its padding is part of what scrolls only with it.
unsafe fn set_style(doc: &mut Doc, n: *mut Node, style: &str) {
    let overflow = if (*n).kind == Tag::ScrollView { "overflow:scroll;" } else { "" };
    doc.set_attr(n, "style", Some(&format!("{overflow}{style}")));
}

/// A scroll view with `lines` boxes of 50 px in it.
struct Page { doc: Box<Doc>, scroll: *mut Node, lines: Vec<*mut Node> }

unsafe fn page(scroll: &str, lines: usize, line: &str) -> Page {
    let mut doc = mock_doc();
    let root = doc.root;
    let scroll = node(&mut doc, root, Tag::ScrollView, scroll);
    let lines = (0..lines).map(|_| node(&mut doc, scroll, Tag::View, line)).collect();
    doc.commit(W, H);
    doc.host.calls.clear();
    Page { doc, scroll, lines }
}

const LINE: &str = "height:50px;flex-shrink:0";

/// The offsets that the core told the host for `scroll`, in this commit.
unsafe fn told(doc: &mut Doc, scroll: *mut Node) -> Vec<(f32, f32)> {
    let id = MockHostConfig::view_from_raw((*scroll).view);
    std::mem::take(&mut doc.host.calls).into_iter().filter_map(|call| match call {
        HostCall::SetScrollTo { view, x, y, animated } if view == id => {
            assert!(!animated, "a limit is no animation");
            Some((x, y))
        }
        _ => None,
    }).collect()
}

/// The cases of the port, at several scales: 150 px of 300, scrolled to the end, then a taller box or less content.
#[test]
fn a_taller_box_or_shorter_content_moves_the_offset_to_the_new_end() {
    unsafe {
        for dpr in [1., 2.625, 3.] {
            for (from, height, count) in
                [(150., 450., 6), (150., 250., 6), (150., 150., 4), (150., 200., 5), (150., 150., 2), (60., 250., 6)]
            {
                let what = format!("from {from}: {height} px, {count} lines at {dpr}");
                let Page { mut doc, scroll, lines } = page("height:150px;flex-shrink:0", 6, LINE);
                doc.dpr = dpr;
                doc.set_scroll_offset(scroll, 0., from);
                set_style(&mut doc, scroll, &format!("height:{height}px;flex-shrink:0"));
                for &line in &lines[count..] {
                    doc.remove_node(scroll, line);
                }
                doc.commit(W, H);
                let expected = limited(from, 50. * count as f32, height);
                // Layout units are 1/64 px.
                assert!(((*scroll).scroll_y - expected).abs() < 0.02, "{what}: {}, expected {expected}", (*scroll).scroll_y);
                assert_eq!(told(&mut doc, scroll), [(0., (*scroll).scroll_y)], "{what}: told once");
                doc.commit(W, H);
                assert_eq!(told(&mut doc, scroll).len(), 0, "{what}: a second commit moves nothing");
            }
        }
    }
}

/// Every box height and content from an offset inside: moved exactly when the end is before it.
#[test]
fn an_offset_that_is_inside_does_not_move() {
    unsafe {
        for from in [0., 1., 60., 100., 149., 150.] {
            for height in [100., 150., 199., 200., 240., 300., 500.] {
                let Page { mut doc, scroll, .. } = page("height:150px;flex-shrink:0", 6, LINE);
                doc.set_scroll_offset(scroll, 0., from);
                set_style(&mut doc, scroll, &format!("height:{height}px;flex-shrink:0"));
                doc.commit(W, H);
                let expected = limited(from, 300., height);
                assert_eq!((*scroll).scroll_y, expected, "{from}, {height} px");
                assert_eq!(told(&mut doc, scroll).len(), usize::from(expected != from), "{from}, {height} px");
            }
        }
    }
}

/// The page is the scroll view of the document: a taller window or a shorter page moves it to the new end.
#[test]
fn a_taller_window_or_a_shorter_page_moves_the_page_to_the_new_end() {
    unsafe {
        // With a stylesheet the page is a block box of its content's height, without one a flex box of the window's.
        for sheet in ["", "body { margin: 0 }"] {
            for (from, height, count) in [(150., 250., 6), (150., 150., 4), (150., 450., 6), (150., 100., 6), (60., 250., 6), (190., 250., 6)] {
                let what = format!("{sheet:?}, from {from}: {height} px, {count} lines");
                let mut doc = mock_doc();
                let root = doc.root;
                if !sheet.is_empty() {
                    doc.load_stylesheet(sheet);
                }
                let lines = [(); 6].map(|()| node(&mut doc, root, Tag::View, LINE));
                doc.commit(W, 150.);
                doc.set_scroll_offset(root, 0., from);
                doc.host.calls.clear();
                for &line in &lines[count..] {
                    doc.remove_node(root, line);
                }
                doc.commit(W, height);
                // 190 is past the end of 150: the host's own overscroll.
                let expected = if from > limit(300., 150.) { from } else { limited(from, 50. * count as f32, height) };
                assert_eq!((*root).scroll_y, expected, "{what}");
                assert_eq!(told(&mut doc, root), if expected == from { vec![] } else { vec![(0., expected)] }, "{what}");
            }
        }
    }
}

/// The margin of `body` is the padding of the page, and counts too. Chromium 159.0.8154.6 with 20 px below: 170 goes to 70.
#[test]
fn the_margin_of_the_body_counts() {
    unsafe {
        for (height, count) in [(250., 6), (150., 4)] {
            let mut doc = mock_doc();
            let root = doc.root;
            doc.load_stylesheet("body { margin: 0 0 20px }");
            let lines = [(); 6].map(|()| node(&mut doc, root, Tag::View, LINE));
            doc.commit(W, 150.);
            doc.set_scroll_offset(root, 0., 170.);
            doc.host.calls.clear();
            for &line in &lines[count..] {
                doc.remove_node(root, line);
            }
            doc.commit(W, height);
            assert_eq!((*root).scroll_y, 70., "{height} px, {count} lines");
            assert_eq!(told(&mut doc, root), [(0., 70.)], "{height} px, {count} lines");
        }
    }
}

/// A host that scrolls the page by itself gets its height once for each change, with the margin of `body`.
#[test]
fn the_host_gets_the_height_of_the_page_only_when_it_changed() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        doc.load_stylesheet("body { margin: 0 0 100px }");
        let lines = [(); 6].map(|()| node(&mut doc, root, Tag::View, LINE));
        doc.commit(W, 150.);
        assert_eq!(std::mem::take(&mut doc.host.page_heights), [400.]);
        // A taller window and a line of another width leave it alone.
        doc.commit(W, 250.);
        set_style(&mut doc, lines[0], "height:50px;flex-shrink:0;width:20px");
        doc.commit(W, 250.);
        assert!(doc.host.page_heights.is_empty());
        doc.remove_node(root, lines[5]);
        doc.commit(W, 250.);
        assert_eq!(doc.host.page_heights, [350.]);
    }
}

/// A right-to-left page keeps its distance from the right edge. For each step the left and right edge of the row and
/// `scrollY`, all from Chromium 159.0.8154.6: at its start, and 500 px to the left of it.
#[test]
fn a_right_to_left_page_keeps_its_place() {
    unsafe {
        for (moved, places) in [
            (0., [(-600., 400., 400.), (-200., 400., 400.), (-600., 400., 400.), (-600., 400., 200.)]),
            (500., [(-100., 900., 400.), (0., 600., 400.), (-400., 600., 400.), (-400., 600., 200.)]),
        ] {
            let mut doc = mock_doc();
            doc.load_stylesheet("html { direction: rtl } body { margin: 0 } .app { width: 100% }");
            let root = doc.root;
            let app = doc.create_node(Tag::View);
            doc.set_class_list(app, "app");
            doc.insert_node(root, app, null_mut());
            let row = node(&mut doc, app, Tag::View, "width:1000px;height:1200px;flex-shrink:0");
            doc.commit(400., 800.);
            let start = (*root).scroll_x;
            doc.set_scroll_offset(root, start - moved, 400.);
            for (step, (width, window)) in [(1000., 800.), (600., 800.), (1000., 800.), (1000., 1000.)].into_iter().enumerate() {
                set_style(&mut doc, row, &format!("width:{width}px;height:1200px;flex-shrink:0"));
                doc.commit(400., window);
                let place = doc.node_rect(row);
                let found = (place.x, place.x + place.w, (*root).scroll_y);
                assert_eq!(found, places[step], "moved by {moved}, step {step}: {width} px in a window {window} px high");
            }
        }
    }
}

/// A right-to-left `ScrollView` stays at its right edge, which is the end of its range for a host. For
/// each step the left and right edge of the row and `scrollTop`, all from Chromium 159.0.8154.6.
#[test]
fn a_right_to_left_scroll_view_stays_at_its_start() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("html { direction: rtl } body { margin: 0 }");
        let root = doc.root;
        let scroll = node(&mut doc, root, Tag::ScrollView, "width:200px;height:150px;flex-shrink:0");
        let row = node(&mut doc, scroll, Tag::View, "width:600px;height:300px;flex-shrink:0");
        doc.commit(400., 800.);
        let start = (*scroll).scroll_x;
        doc.set_scroll_offset(scroll, start, 150.);
        for (width, height, place) in [
            (600., 150., (-200., 400., 150.)),
            (300., 150., (100., 400., 150.)),
            (600., 150., (-200., 400., 150.)),
            (600., 250., (-200., 400., 50.)),
        ] {
            set_style(&mut doc, scroll, &format!("width:200px;height:{height}px;flex-shrink:0"));
            set_style(&mut doc, row, &format!("width:{width}px;height:300px;flex-shrink:0"));
            doc.commit(400., 800.);
            let rect = doc.node_rect(row);
            assert_eq!((rect.x, rect.x + rect.w, (*scroll).scroll_y), place, "{width} px in a box {height} px high");
            assert_eq!((*scroll).scroll_x, width - 200., "{width} px in a box {height} px high");
        }
    }
}

#[test]
fn the_other_axis_has_its_own_limit() {
    unsafe {
        let line = "height:50px;width:600px;flex-shrink:0";
        let Page { mut doc, scroll, .. } = page("width:200px;height:150px;flex-shrink:0", 6, line);
        doc.set_scroll_offset(scroll, 400., 150.);
        set_style(&mut doc, scroll, "width:350px;height:150px;flex-shrink:0");
        doc.commit(W, H);
        assert_eq!(((*scroll).scroll_x, (*scroll).scroll_y), (limited(400., 600., 350.), 150.));
        assert_eq!(told(&mut doc, scroll), [(250., 150.)]);
    }
}

/// A row of 600 px in a box of 200 px, at its end. The content gets narrower, then the box wider than the content.
#[test]
fn narrower_content_moves_a_row_to_its_new_end() {
    unsafe {
        let Page { mut doc, scroll, lines } = page("flex-direction:row;width:200px;height:50px;flex-shrink:0", 6, "width:100px;height:50px;flex-shrink:0");
        doc.set_scroll_offset(scroll, 400., 0.);
        for &line in &lines[3..] {
            doc.remove_node(scroll, line);
        }
        doc.commit(W, H);
        assert_eq!((*scroll).scroll_x, limited(400., 300., 200.));
        assert_eq!(told(&mut doc, scroll), [(100., 0.)]);
        set_style(&mut doc, scroll, "flex-direction:row;width:350px;height:50px;flex-shrink:0");
        doc.commit(W, H);
        assert_eq!((*scroll).scroll_x, limited(100., 300., 350.));
        assert_eq!(told(&mut doc, scroll), [(0., 0.)]);
    }
}

/// A shorter window makes the box shorter and moves nothing; the taller one moves it.
#[test]
fn a_window_change_limits_the_offset_too() {
    unsafe {
        let Page { mut doc, scroll, .. } = page("flex:1;min-height:0", 20, LINE);
        doc.commit(W, 400.);
        doc.set_scroll_offset(scroll, 0., 600.);
        doc.host.calls.clear();
        doc.commit(W, 300.);
        assert_eq!(((*scroll).scroll_y, told(&mut doc, scroll).len()), (600., 0));
        doc.commit(W, 800.);
        assert_eq!((*scroll).scroll_y, limited(600., 1000., 800.));
        assert_eq!(told(&mut doc, scroll), [(0., 200.)]);
    }
}

/// The padding of the scroll view belongs to what it scrolls. The numbers are `scrollHeight`, `clientHeight` and
/// `scrollTop` of Chromium 159.0.8154.6 for the same tree, first at the end, then with the shorter padding.
#[test]
fn the_padding_of_the_scroll_view_counts() {
    unsafe {
        for (top, before, after) in [(0, (400., 150., 250.), (320., 150., 170.)), (30, (430., 150., 280.), (350., 150., 200.))] {
            let style = |bottom| format!("height:150px;flex-shrink:0;padding:{top}px 0 {bottom}px");
            let Page { mut doc, scroll, .. } = page(&style(100), 6, LINE);
            let sizes = |doc: &Doc| {
                let ((_, height), (_, max)) = doc.node_scroll_metrics(scroll);
                (height, height - max, (*scroll).scroll_y)
            };
            doc.set_scroll_offset(scroll, 0., before.2);
            assert_eq!(sizes(&doc), before, "{top} px above, 100 px below");
            set_style(&mut doc, scroll, &style(20));
            doc.commit(W, H);
            assert_eq!(sizes(&doc), after, "{top} px above, 20 px below");
            assert_eq!(told(&mut doc, scroll), [(0., after.2)]);
        }
    }
}

/// A scroll position that is restored at mount: the first layout keeps what its content allows, in a scroll view and in the page.
#[test]
fn an_offset_from_before_the_first_layout_stays_when_the_content_is_large_enough() {
    unsafe {
        for (from, expected) in [(120., 120.), (150., 150.), (400., 150.)] {
            for of_the_page in [false, true] {
                let mut doc = mock_doc();
                let root = doc.root;
                let scroll = if of_the_page { root } else { node(&mut doc, root, Tag::ScrollView, "height:150px;flex-shrink:0") };
                (0..6).for_each(|_| { node(&mut doc, scroll, Tag::View, LINE); });
                doc.set_scroll_offset(scroll, 0., from);
                doc.commit(W, 150.);
                assert_eq!((*scroll).scroll_y, expected, "from {from}, the page: {of_the_page}");
                doc.commit(W, 150.);
                assert_eq!((*scroll).scroll_y, expected, "from {from}, the page: {of_the_page}, a second commit");
            }
        }
    }
}

/// An overscroll belongs to the host, at the top (also a pull to refresh) and past the end.
/// The last row: a host rounds its offset to device pixels, so 150.095 is the end of 150, not an overscroll.
#[test]
fn the_overscroll_of_the_host_stays_alone() {
    unsafe {
        for (from, expected) in [(-40., -40.), (-0.5, -0.5), (190., 190.), (150.095, 50.)] {
            let Page { mut doc, scroll, .. } = page("height:150px;flex-shrink:0", 6, LINE);
            doc.dpr = 2.625;
            doc.set_scroll_offset(scroll, 0., from);
            set_style(&mut doc, scroll, "height:250px;flex-shrink:0");
            doc.commit(W, H);
            assert!(((*scroll).scroll_y - expected).abs() < 0.02, "from {from}: {}, expected {expected}", (*scroll).scroll_y);
            assert_eq!(told(&mut doc, scroll).len(), usize::from(from == 150.095), "from {from}");
        }
        // A row that arrives during it moves nothing either.
        for from in [-40., 190.] {
            let Page { mut doc, scroll, .. } = page("height:150px;flex-shrink:0", 6, LINE);
            doc.set_scroll_offset(scroll, 0., from);
            node(&mut doc, scroll, Tag::View, LINE);
            doc.commit(W, H);
            assert_eq!(((*scroll).scroll_y, told(&mut doc, scroll).len()), (from, 0), "a new row, from {from}");
        }
    }
}

#[test]
fn only_the_scroll_view_that_changed_is_told() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let [first, second] = [(); 2].map(|()| {
            let scroll = node(&mut doc, root, Tag::ScrollView, "height:150px;flex-shrink:0");
            (0..6).for_each(|_| { node(&mut doc, scroll, Tag::View, LINE); });
            scroll
        });
        let other = node(&mut doc, root, Tag::View, "height:10px");
        doc.commit(W, H);
        doc.set_scroll_offset(first, 0., 150.);
        doc.set_scroll_offset(second, 0., 150.);
        doc.host.calls.clear();
        set_style(&mut doc, other, "height:20px");
        doc.commit(W, H);
        assert_eq!((told(&mut doc, first).len(), told(&mut doc, second).len()), (0, 0), "neither box nor content");
        set_style(&mut doc, second, "height:300px;flex-shrink:0");
        doc.commit(W, H);
        assert_eq!(((*first).scroll_y, (*second).scroll_y), (150., 0.));
        assert!(!doc.host.calls.iter().any(|c| matches!(c, HostCall::SetScrollTo { view, .. }
            if *view == MockHostConfig::view_from_raw((*first).view))));
    }
}

/// Three scroll views, scrolled in the order 1, 0, 2 while a commit waits. Gives what the host heard of each.
unsafe fn told_of_three(animated: [bool; 3]) -> Vec<(usize, bool)> {
    let mut doc = mock_doc();
    let root = doc.root;
    let scrolls = [(); 3].map(|()| {
        let scroll = node(&mut doc, root, Tag::ScrollView, "height:150px;flex-shrink:0");
        (0..6).for_each(|_| { node(&mut doc, scroll, Tag::View, LINE); });
        scroll
    });
    let other = node(&mut doc, root, Tag::View, "height:10px");
    doc.commit(W, H);
    doc.host.calls.clear();
    // The commit settles them, and has this to do first.
    set_style(&mut doc, other, "height:20px");
    for (i, animated) in [1, 0, 2].into_iter().zip(animated) {
        assert!(doc.scroll_to(scrolls[i], 0., 40., animated), "SETUP: it waits for the commit");
    }
    doc.commit(W, H);
    doc.host.calls.iter().filter_map(|call| match call {
        HostCall::SetScrollTo { view, animated, .. } => {
            let scroll = scrolls.iter().position(|&scroll| MockHostConfig::view_from_raw((*scroll).view) == *view);
            Some((scroll.unwrap(), *animated))
        }
        _ => None,
    }).collect()
}

/// A host tells the app of scrolls in the order in which it hears of them (CSSOM View §13.2).
#[test]
fn the_host_hears_of_scrolls_in_the_order_in_which_the_app_made_them() {
    assert_eq!(unsafe { told_of_three([false; 3]) }, [(1, false), (0, false), (2, false)]);
}

#[test]
fn an_animated_scroll_does_not_overtake_the_scrolls_before_it() {
    for bits in 1..8 {
        let animated = [0, 1, 2].map(|i| (bits >> i) & 1 == 1);
        let expected = [(1, animated[0]), (0, animated[1]), (2, animated[2])];
        assert_eq!(unsafe { told_of_three(animated) }, expected, "{animated:?}");
    }
}

/// A box with `display: none` has no layout, and no limit: Chromium shows it again where it was.
#[test]
fn a_hidden_scroll_view_keeps_its_offset() {
    unsafe {
        let shown = "height:150px;flex-shrink:0";
        let Page { mut doc, scroll, .. } = page(shown, 6, LINE);
        doc.set_scroll_offset(scroll, 0., 120.);
        set_style(&mut doc, scroll, "display:none");
        doc.commit(W, H);
        assert_eq!((*scroll).scroll_y, 120., "hidden");
        set_style(&mut doc, scroll, shown);
        doc.commit(W, H);
        assert_eq!(((*scroll).scroll_y, told(&mut doc, scroll).len()), (120., 0), "shown again");
    }
}

/// The view of a scroll view inside another one: the outer is not limited by what the inner lost.
#[test]
fn a_nested_scroll_view_is_limited_by_itself() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let outer = node(&mut doc, root, Tag::ScrollView, "height:300px;flex-shrink:0");
        let inner = node(&mut doc, outer, Tag::ScrollView, "height:150px;flex-shrink:0");
        (0..6).for_each(|_| { node(&mut doc, inner, Tag::View, LINE); });
        (0..6).for_each(|_| { node(&mut doc, outer, Tag::View, LINE); });
        doc.commit(W, H);
        doc.set_scroll_offset(inner, 0., 150.);
        doc.set_scroll_offset(outer, 0., 150.);
        set_style(&mut doc, inner, "height:250px;flex-shrink:0");
        doc.commit(W, H);
        assert_eq!(((*inner).scroll_y, (*outer).scroll_y), (50., 150.));
    }
}

/// `KeyboardAvoidingView` gives the height back when the keyboard has closed. On the way the host
/// moves the box, and nothing is limited there.
#[test]
fn a_closed_keyboard_leaves_no_empty_space() {
    unsafe {
        for (kind, name) in [(1, "padding"), (2, "height")] {
            let mut doc = mock_doc();
            let root = doc.root;
            let around = node(&mut doc, root, Tag::View, "height:800px;flex-shrink:0");
            let scroll = node(&mut doc, around, Tag::ScrollView, "flex:1;min-height:0");
            node(&mut doc, scroll, Tag::View, "height:1000px;flex-shrink:0");
            doc.bind_keyboard(around, kind, 0., 0.);
            doc.commit(W, H);
            let frame = |phase, height: f64| KeyboardFrame {
                height, phase, progress: height / 300., target: 300., visible: phase != 0, ..Default::default()
            };
            for f in [frame(2, 0.), frame(4, 150.), frame(1, 300.)] {
                doc.keyboard_frame(f);
            }
            assert_eq!(doc.node_rect(scroll).h, 500., "{name}");
            doc.set_scroll_offset(scroll, 0., 500.);
            doc.keyboard_frame(frame(3, 300.));
            doc.keyboard_frame(frame(4, 150.));
            assert_eq!((*scroll).scroll_y, 500., "{name}: on the way");
            doc.host.calls.clear();
            doc.keyboard_frame(frame(0, 0.));
            assert_eq!((*scroll).scroll_y, limited(500., 1000., 800.), "{name}");
            assert_eq!(told(&mut doc, scroll), [(0., 200.)], "{name}");
        }
    }
}

/// The host rounded the end of the box, 150.6, to the pixel 151 of the old scale. At a finer scale that is more than a
/// pixel past the end, but it is still the end and no overscroll.
#[test]
fn the_end_of_a_box_stays_its_end_at_a_finer_scale() {
    unsafe {
        const HIDDEN: &str = "a hidden box, then less content";
        let (mut wrong, mut tried) = (Vec::new(), 0);
        for scale in [3., 4.] {
            for alone in [false, true] {
                // `(what happens, the lines in the end, whether they come or go only in a later commit)`
                for (what, count, later) in [
                    ("the same content", 6, false), ("less content", 4, false), ("less content, later", 4, true),
                    (HIDDEN, 4, true), ("more content", 7, false),
                ] {
                    let Page { mut doc, scroll, lines } = page("height:149.4px;flex-shrink:0", 6, LINE);
                    doc.set_scroll_offset(scroll, 0., 151.);
                    if what == HIDDEN {
                        set_style(&mut doc, scroll, "height:149.4px;flex-shrink:0;display:none");
                        doc.commit(W, H);
                    }
                    if alone { doc.dpr = scale } else { doc.set_environment(false, scale, false, "en-US") }
                    if later {
                        doc.commit(W, H);
                    }
                    lines.iter().skip(count).for_each(|&line| doc.remove_node(scroll, line));
                    if count > lines.len() {
                        node(&mut doc, scroll, Tag::View, LINE);
                    }
                    if what == HIDDEN {
                        set_style(&mut doc, scroll, "height:149.4px;flex-shrink:0");
                    }
                    doc.commit(W, H);
                    tried += 1;
                    let (is, expected) = ((*scroll).scroll_y, 151f32.min(50. * count as f32 - 149.4));
                    // Layout units are 1/64 px.
                    if (is - expected).abs() >= 0.02 {
                        wrong.push(format!("{what}, 1 to {scale}, alone: {alone}: at {is}, the end is {expected}"));
                    }
                }
            }
        }
        assert!(wrong.is_empty(), "{} of {tried}:\n{}", wrong.len(), wrong.join("\n"));
    }
}

/// The host ends its overscroll by itself, but not when its view left the screen or made place for another one. So such a box
/// comes back at the end that it was held past, and the host hears that.
#[test]
fn a_box_that_leaves_during_its_overscroll_comes_back_at_the_end_of_it() {
    unsafe {
        let mut wrong = Vec::new();
        for (from, want) in [(-30., 0.), (180., 150.), (60., 60.)] {
            for how in ["the box is hidden", "its parent is hidden", "it is no scroll box for a while"] {
                let mut doc = mock_doc();
                let root = doc.root;
                let around = node(&mut doc, root, Tag::View, "");
                let own = "height:150px;flex-shrink:0;overflow:auto";
                let scroll = node(&mut doc, around, Tag::View, own);
                (0..6).for_each(|_| { node(&mut doc, scroll, Tag::View, LINE); });
                doc.commit(W, H);
                doc.set_scroll_offset(scroll, 0., from);
                let (changed, style, away) = match how {
                    "the box is hidden" => (scroll, own, "height:150px;overflow:auto;display:none"),
                    "its parent is hidden" => (around, "", "display:none"),
                    _ => (scroll, own, "height:150px;flex-shrink:0"),
                };
                doc.host.calls.clear();
                set_style(&mut doc, changed, away);
                doc.commit(W, H);
                set_style(&mut doc, changed, style);
                doc.commit(W, H);
                let last = told(&mut doc, scroll).pop();
                // A new scroll view starts at 0, so it has to hear every other place.
                let heard = if how.starts_with("it is no") { want == 0. || last == Some((0., want)) } else { last == (from != want).then_some((0., want)) };
                if (*scroll).scroll_y != want || !heard {
                    wrong.push(format!("from {from}, {how}: at {}, the host heard {last:?}", (*scroll).scroll_y));
                }
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }
}
