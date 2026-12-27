//! A scroll box whose content starts at its right end: right-to-left, or `row-reverse` (CSS Overflow 3 §3.3). A native
//! scroll view counts its offsets from 0 at the left end, so the document has to put the content there and the box at the
//! other end. The app counts from the start, from 0 to minus the range (CSSOM View §6).
//! All places are Chromium 159.0.8154.6, from the left edge of the box.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::KeyboardFrame;
use bake_core::{node::Node, style_keys::{HANDLER_PARENT_LAYOUT, StyleKey, UNIT_POINT}, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// `scrollLeft` at the end of the content.
unsafe fn left_end(doc: &MockDoc, node: *const Node) -> f32 {
    doc.scroll_end(node, doc.node_scroll_metrics(node).1).0
}

const SIZE: &str = "width:200px;height:100px;flex-shrink:0";
const ROW: &str = "width:600px;height:50px;flex-shrink:0";
const CARD: &str = "width:200px;height:50px;flex-shrink:0";

struct Page {
    doc: Box<MockDoc>,
    scroll: *mut Node,
    items: Vec<*mut Node>,
    /// The style of the box.
    style: String,
}

impl Page {
    /// A box of 200 px. `around` is the style of the box that holds it.
    unsafe fn new(rtl: bool, around: Option<&str>, tag: Tag, style: &str, items: &[&str]) -> Self {
        let mut doc = mock_doc();
        doc.set_environment(false, 1., rtl, "ar");
        let root = doc.root;
        let around = around.map_or(root, |style| add(&mut doc, root, Tag::View, style));
        let style = format!("{SIZE};{style}");
        let scroll = add(&mut doc, around, tag, &style);
        let items = items.iter().map(|style| add(&mut doc, scroll, Tag::View, style)).collect();
        let mut page = Self { doc, scroll, items, style };
        page.commit();
        page
    }

    unsafe fn commit(&mut self) {
        self.doc.host.calls.clear();
        self.doc.host.scroll_ranges.clear();
        self.doc.commit(400., 300.);
    }

    unsafe fn left_of(&self, node: *mut Node) -> f32 {
        self.doc.node_rect(node).x - self.doc.node_rect(self.scroll).x
    }

    unsafe fn lefts(&self) -> Vec<f32> {
        self.items.iter().map(|&item| self.left_of(item)).collect()
    }

    unsafe fn range(&self) -> f32 {
        self.doc.node_scroll_metrics(self.scroll).1.0
    }

    /// The user scrolls a right-to-left box to `left`, which is `scrollLeft`.
    unsafe fn user_scrolls(&mut self, left: f32) {
        let start = self.range();
        self.doc.set_scroll_offset(self.scroll, start + left, 0.);
    }

    unsafe fn app_scrolls(&mut self, left: f32) {
        if self.doc.scroll_to(self.scroll, left, 0., false) {
            self.commit();
        }
    }

    unsafe fn restyle(&mut self, node: *mut Node, style: &str) {
        self.doc.set_attr(node, "style", Some(style));
        self.commit();
    }

    unsafe fn widen(&mut self, width: f32) {
        self.restyle(self.items[0], &format!("width:{width}px;height:50px;flex-shrink:0"));
    }

    /// The offsets that the host got for a box or the page in the last commit.
    unsafe fn told(&self, node: *mut Node) -> Vec<f32> {
        let of_the_node = MockViewId((*node).view as usize);
        self.doc.host.calls.iter().filter_map(|call| match call {
            HostCall::SetScrollTo { view, x, .. } if *view == of_the_node => Some(*x),
            _ => None,
        }).collect()
    }
}

/// `(what, the tag, its style, its content, the left edge of the last child at the start and at the far end)`.
type Case = (&'static str, Tag, &'static str, &'static [&'static str], f32, f32);
const CASES: [Case; 8] = [
    ("ScrollView, one wide row", Tag::ScrollView, "overflow:scroll", &[ROW], -400., 0.),
    ("overflow auto", Tag::View, "overflow:auto", &[ROW], -400., 0.),
    ("horizontal ScrollView, 3 cards", Tag::ScrollView, "overflow:scroll;flex-direction:row", &[CARD; 3], -400., 0.),
    ("left-to-right in a right-to-left page", Tag::ScrollView, "overflow:scroll;direction:ltr", &[ROW], 0., -400.),
    ("row-reverse in a right-to-left page", Tag::ScrollView, "overflow:scroll;flex-direction:row-reverse", &[CARD; 3], 400., 0.),
    ("content that fits", Tag::ScrollView, "overflow:scroll", &["width:100px;height:50px;flex-shrink:0"], 100., 100.),
    ("padding 10", Tag::ScrollView, "overflow:scroll;padding:10px", &[ROW], -410., 10.),
    ("align-items center", Tag::ScrollView, "overflow:scroll;align-items:center", &[ROW], -200., 0.),
];

#[test]
fn all_content_of_a_right_to_left_box_can_be_reached() {
    unsafe {
        let mut wrong = Vec::new();
        for around in [None, Some("overflow:scroll;width:300px;height:200px;flex-shrink:0")] {
            for (what, tag, style, items, start, end) in CASES {
                let mut page = Page::new(true, around, tag, style, items);
                let first = *page.lefts().last().unwrap();
                let offset = (*page.scroll).scroll_x;
                let far = if offset == 0. { page.range() } else { 0. };
                let told = page.told(page.scroll);
                page.doc.set_scroll_offset(page.scroll, far, 0.);
                let is = (first, *page.lefts().last().unwrap());
                let should_tell = if offset == 0. { vec![] } else { vec![offset] };
                if is != (start, end) || told != should_tell {
                    wrong.push(format!("{what}, in {around:?}: {is:?}, Chromium {:?}, offset {offset}, the host got {told:?}", (start, end)));
                }
            }
        }
        assert!(wrong.is_empty(), "{} of 16:\n{}", wrong.len(), wrong.join("\n"));
    }
}

/// The same without a right-to-left page.
#[test]
fn a_row_reverse_box_starts_at_its_right_end() {
    unsafe {
        let mut page = Page::new(false, None, Tag::ScrollView, "overflow:scroll;flex-direction:row-reverse", &[CARD; 3]);
        assert_eq!(page.lefts(), [0., -200., -400.]);
        page.app_scrolls(-9999.);
        assert_eq!(page.lefts(), [400., 200., 0.]);
        page.app_scrolls(9999.);
        assert_eq!(page.lefts(), [0., -200., -400.]);
    }
}

/// The app cannot scroll a hidden box on a native host, so it stays a plain view, and its content where it is.
#[test]
fn a_hidden_box_shows_the_start_and_is_no_scroll_view() {
    unsafe {
        let mut page = Page::new(true, None, Tag::View, "overflow:hidden", &[ROW]);
        for scrolled in [false, true] {
            assert_eq!((page.lefts(), page.told(page.scroll)), (vec![-400.], vec![]), "scrolled {scrolled}");
            assert_eq!((*page.scroll).effective_view_kind(), bake_core::tags::VIEW_KIND_VIEW);
            page.app_scrolls(-100.);
        }
    }
}

/// `(the width of the row, its left edge)` for a box that starts at `scrollLeft` `from` and a row of 600.
#[test]
fn the_way_from_the_start_stays_when_the_content_changes() {
    unsafe {
        for (from, steps) in [
            (0., &[(600., -400.), (800., -600.), (600., -400.), (500., -300.), (100., 100.), (600., -400.)][..]),
            (-50., &[(600., -350.), (800., -550.), (600., -350.), (500., -250.), (230., 0.), (100., 100.), (600., -400.)]),
            (-400., &[(600., 0.), (800., -200.), (600., 0.), (500., 0.), (100., 100.)]),
        ] {
            let mut page = Page::new(true, None, Tag::ScrollView, "overflow:scroll", &[ROW]);
            page.user_scrolls(from);
            for &(width, left) in steps {
                page.widen(width);
                assert_eq!(page.lefts(), [left], "from {from}, now {width} wide");
            }
        }
    }
}

/// A host that got the offset first would hold it at the end of the old range.
#[test]
fn the_host_hears_the_range_before_the_offset() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_environment(false, 1., true, "ar");
        let root = doc.root;
        let scroll = add(&mut doc, root, Tag::ScrollView, &format!("{SIZE};overflow:scroll"));
        let row = add(&mut doc, scroll, Tag::View, ROW);
        for (width, range) in [(600., 400.), (900., 700.), (500., 300.)] {
            doc.set_attr(row, "style", Some(&format!("width:{width}px;height:50px;flex-shrink:0")));
            doc.host.calls.clear();
            doc.host.scroll_ranges.clear();
            doc.commit(400., 300.);
            let told: Vec<_> = doc.host.scroll_ranges.iter().map(|told| (told.x, told.y)).collect();
            assert_eq!(told, [(range, 0.)], "{width}");
            let moved: Vec<_> = doc.host.calls.iter().enumerate().filter_map(|(at, call)| match call {
                HostCall::SetScrollTo { x, animated, .. } => Some((at, *x, *animated)),
                _ => None,
            }).collect();
            let &[(at, x, animated)] = &moved[..] else { panic!("{width}: one offset, not {moved:?}") };
            assert_eq!((x, animated), (range, false), "{width}");
            assert!(doc.host.scroll_ranges[0].calls_before <= at, "{width}: the range first");
        }
        doc.host.calls.clear();
        doc.commit(400., 300.);
        assert!(!doc.host.calls.iter().any(|call| matches!(call, HostCall::SetScrollTo { .. })), "nothing changed");
    }
}

#[test]
fn a_box_that_turns_goes_to_its_start() {
    unsafe {
        for scrolled in [false, true] {
            let mut page = Page::new(false, None, Tag::ScrollView, "overflow:scroll", &[ROW]);
            if scrolled { page.doc.set_scroll_offset(page.scroll, 100., 0.) }
            let style = page.style.clone();
            page.restyle(page.scroll, &format!("{style};direction:rtl"));
            assert_eq!(page.lefts(), [-400.], "to the right, scrolled {scrolled}");
            if scrolled { page.user_scrolls(-100.) }
            page.restyle(page.scroll, &style);
            assert_eq!(page.lefts(), [0.], "to the left, scrolled {scrolled}");
        }
    }
}

#[test]
fn a_box_that_scrolls_later_starts_at_its_start_and_comes_back_to_its_offset() {
    unsafe {
        let mut page = Page::new(true, None, Tag::View, "overflow:visible", &[ROW]);
        assert_eq!(page.lefts(), [-400.]);
        let with = |page: &Page, overflow: &str| page.style.replace("visible", overflow);
        for (overflow, left) in [("scroll", -400.), ("scroll", -300.), ("visible", -400.), ("scroll", -300.), ("hidden", -300.), ("scroll", -300.)] {
            page.restyle(page.scroll, &with(&page, overflow));
            if left == -300. && overflow == "scroll" { page.user_scrolls(-100.) }
            assert_eq!(page.lefts(), [left], "{overflow}");
        }
        // Nobody scrolls it again: it still has its offset.
        page.restyle(page.scroll, &with(&page, "visible"));
        assert_eq!(page.lefts(), [-400.]);
        page.restyle(page.scroll, &with(&page, "scroll"));
        assert_eq!((page.lefts(), page.told(page.scroll)), (vec![-300.], vec![300.]), "back, and the new view stands there");
        // The row stuck out of the page by 200 px, so the page stood at 200. Now the box clips it.
        assert_eq!(page.told(page.doc.root), [0.], "the page has nothing to scroll any more");
    }
}

#[test]
fn the_app_counts_from_the_start_to_the_left() {
    unsafe {
        let mut page = Page::new(true, None, Tag::ScrollView, "overflow:scroll", &[ROW]);
        for (to, left) in [(-100., -300.), (100., -400.), (-9999., 0.), (-350., -50.), (0., -400.)] {
            page.app_scrolls(to);
            assert_eq!(page.lefts(), [left], "scrollTo {to}");
        }
        // A scroll that waits for a commit counts from the start that this commit makes.
        page.doc.set_attr(page.items[0], "style", Some("width:900px;height:50px;flex-shrink:0"));
        assert!(page.doc.scroll_to(page.scroll, -100., 0., false), "it waits");
        page.commit();
        assert_eq!(page.lefts(), [-600.]);
    }
}

#[test]
fn a_press_finds_the_card_that_is_shown() {
    unsafe {
        let mut page = Page::new(true, None, Tag::ScrollView, "overflow:scroll;flex-direction:row", &[CARD; 3]);
        for (left, lefts, hit) in [(0., [0., -200., -400.], 0), (-200., [200., 0., -200.], 1), (-400., [400., 200., 0.], 2)] {
            page.user_scrolls(left);
            assert_eq!(page.lefts(), lefts, "{left}");
            let port = page.doc.node_rect(page.scroll);
            for x in [10., 190.] {
                assert_eq!(page.doc.hit_test(port.x + x, port.y + 10.), page.items[hit], "{left}, at {x}");
            }
            // The root of an embedded page is somewhere in the window.
            let window = page.doc.measure_in_window(page.items[hit], 30., 70.);
            assert_eq!((window.x, window.y), (port.x + 30., port.y + 70.), "{left}");
        }
    }
}

#[test]
fn a_sticky_card_sticks_to_both_sides() {
    unsafe {
        for (side, sticky) in [("left", 2), ("right", 0)] {
            let stuck = format!("{CARD};position:sticky;{side}:0");
            let mut cards = [CARD; 3];
            cards[sticky] = &stuck;
            let mut page = Page::new(true, None, Tag::ScrollView, "overflow:scroll;flex-direction:row", &cards);
            for left in [0., -100., -400.] {
                page.user_scrolls(left);
                assert_eq!(page.lefts()[sticky], 0., "{side}, scrolled {left}");
                assert_eq!(page.lefts()[1], -200. - left, "{side}, scrolled {left}: the card between");
            }
        }
    }
}

/// What is placed from another box moves with the content only when that box does.
#[test]
fn an_absolute_box_moves_with_the_box_that_holds_it() {
    unsafe {
        const LEFT: &str = "position:absolute;left:5px;top:0;width:20px;height:20px";
        const RIGHT: &str = "position:absolute;right:5px;top:0;width:20px;height:20px";
        const HOLDS: &str = "overflow:scroll;position:relative";
        for (what, around, style, inside, want) in [
            ("in the box", None, HOLDS, false, [[-400., 5., 175.], [-300., 105., 275.], [0., 405., 575.]]),
            ("in a plain child", None, HOLDS, true, [[-400., 5., 175.], [-300., 105., 275.], [0., 405., 575.]]),
            ("held by a box outside", Some("position:relative;width:300px;flex-shrink:0"), "overflow:scroll", false,
                [[-400., -95., 175.], [-300., -95., 175.], [0., -95., 175.]]),
        ] {
            let mut page = Page::new(true, around, Tag::ScrollView, style, &[ROW]);
            let parent = if inside { page.items[0] } else { page.scroll };
            for style in [LEFT, RIGHT] {
                let item = add(&mut page.doc, parent, Tag::View, style);
                page.items.push(item);
            }
            page.commit();
            for (left, want) in [0., -100., -400.].into_iter().zip(want) {
                page.user_scrolls(left);
                assert_eq!(page.lefts(), want, "{what}, scrolled {left}");
            }
        }
    }
}

/// `onParentLayout` tells a place that scrolling does not change, from the parent at its start.
#[test]
fn the_place_in_the_parent_is_that_of_the_start() {
    unsafe {
        let mut page = Page::new(true, None, Tag::ScrollView, "overflow:scroll;flex-direction:row", &[CARD; 3]);
        for left in [0., -100., -400.] {
            page.user_scrolls(left);
            let places: Vec<_> = page.items.iter().map(|&item| page.doc.node_layout_frame(item).x).collect();
            assert_eq!(places, [0., -200., -400.], "scrolled {left}");
        }
    }
}

/// The page follows the same rule, also for what its root does not hold directly.
#[test]
fn a_right_to_left_page_follows_the_same_rule() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("html { direction: rtl } body { margin: 0 }");
        let root = doc.root;
        let wide = add(&mut doc, root, Tag::View, "width:1000px;height:40px;flex-shrink:0");
        let inside = add(&mut doc, wide, Tag::View, "position:absolute;left:5px;top:0;width:20px;height:20px");
        let lefts = |doc: &MockDoc| [doc.node_rect(wide).x, doc.node_rect(inside).x];
        doc.commit(400., 300.);
        assert_eq!(((*root).scroll_x, lefts(&doc)), (600., [-600., 5.]), "the start");
        doc.scroll_to(root, -100., 0., false);
        assert_eq!(((*root).scroll_x, lefts(&doc)), (500., [-500., 105.]), "scrollTo");
        doc.set_attr(wide, "style", Some("width:1200px;height:40px;flex-shrink:0"));
        doc.commit(400., 300.);
        assert_eq!(((*root).scroll_x, lefts(&doc)), (700., [-700., 105.]), "wider");
    }
}

/// The keyboard takes room, and the box goes on showing the same place sideways while its focused field comes into view.
#[test]
fn the_keyboard_moves_the_box_up_and_not_sideways() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_environment(false, 1., true, "ar");
        let root = doc.root;
        let around = add(&mut doc, root, Tag::View, "height:800px;flex-shrink:0");
        let scroll = add(&mut doc, around, Tag::ScrollView, "position:relative;flex:1;min-height:0;width:200px");
        let content = add(&mut doc, scroll, Tag::View, "width:600px;height:2000px;flex-shrink:0");
        let field = add(&mut doc, content, Tag::TextInput,
            "position:absolute;box-sizing:border-box;height:40px;width:100px;top:740px;right:0");
        doc.commit(400., 800.);
        doc.focus_node(field, true);
        let place = |doc: &MockDoc, node| {
            let (it, port) = (doc.node_rect(node), doc.node_rect(scroll));
            (it.x - port.x, it.y - port.y)
        };
        assert_eq!((place(&doc, content), place(&doc, field)), ((-400., 0.), (100., 740.)));
        // 2 will show, 4 moves, 1 is shown.
        for (phase, height) in [(2, 0.), (4, 150.), (1, 300.)] {
            let progress = height / 300.;
            doc.keyboard_frame(KeyboardFrame { height, phase, progress, target: 300., visible: true, ..Default::default() });
        }
        doc.set_attr(around, "style", Some("height:500px;flex-shrink:0"));
        doc.commit(400., 800.);
        let (field, content) = (place(&doc, field), place(&doc, content));
        assert_eq!((field.0, content.0), (100., -400.), "sideways");
        assert!(content.1 < 0. && field.1 >= 0. && field.1 + 40. <= 500., "the field is at {}", field.1);
    }
}

/// `.baked`: the boxes come from the file and the offset from the first layout, then JavaScript takes the nodes over.
#[test]
fn a_first_screen_from_a_file_starts_at_the_right_end() {
    unsafe {
        let mut built = mock_doc();
        built.set_environment(false, 1., true, "ar");
        let mut parent = built.root;
        for (tag, width, height) in [(Tag::ScrollView, 200., 100.), (Tag::View, 600., 50.)] {
            let made = built.create_node(tag);
            for (key, value) in [(StyleKey::Width, width), (StyleKey::Height, height), (StyleKey::FlexShrink, 0.)] {
                built.set_style(made, key, value, UNIT_POINT);
            }
            if tag == Tag::ScrollView {
                // 2 is `scroll`.
                built.set_style(made, StyleKey::Overflow, 2., UNIT_POINT);
            }
            built.insert_node(parent, made, null_mut());
            parent = made;
        }
        let bytes = encode_baked_from_doc(&built, "", 0, 0, 400., 300.);

        let mut doc = mock_doc();
        doc.set_environment(false, 1., true, "ar");
        load_baked(&mut doc, &bytes, None).expect("a first screen");
        let scroll = (&(*doc.root).children)[0];
        let mut page = Page { items: (*scroll).children.to_vec(), doc, scroll, style: String::new() };
        page.commit();
        assert_eq!((page.lefts(), page.told(page.scroll)), (vec![-400.], vec![400.]), "the first commit");
        page.doc.set_style(page.items[0], StyleKey::Width, 700., UNIT_POINT);
        page.commit();
        assert_eq!((page.lefts(), page.told(page.scroll)), (vec![-500.], vec![500.]), "a change after it");
    }
}

/// `overflow: hidden` on a box that was scrolled: only the layout moves it, and it keeps its way from the start.
#[test]
fn a_held_box_keeps_its_way_from_the_start() {
    unsafe {
        let mut page = Page::new(true, None, Tag::View, "overflow:auto", &[ROW]);
        page.user_scrolls(-100.);
        let hidden = page.style.replace("auto", "hidden");
        page.restyle(page.scroll, &hidden);
        for (width, left) in [(600., -300.), (800., -500.), (600., -300.)] {
            page.widen(width);
            assert_eq!(page.lefts(), [left], "{width}");
        }
        page.restyle(page.scroll, &hidden.replace("hidden", "auto"));
        assert_eq!(page.lefts(), [-300.], "it scrolls again");
        // At its far end it stands at the offset 0 of the host, and at its start it was not scrolled.
        for (from, left, held) in [(-400., 0., true), (0., -400., false)] {
            let mut page = Page::new(true, None, Tag::View, "overflow:auto", &[ROW]);
            page.user_scrolls(from);
            page.restyle(page.scroll, &hidden);
            assert_eq!((page.lefts(), (*page.scroll).holds_scroll()), (vec![left], held), "hidden at {from}");
        }
    }
}

/// A `ScrollView` scrolls without a word about `overflow`, also when its other styles are CSS.
#[test]
fn a_scroll_view_needs_no_overflow_style() {
    unsafe {
        for style in ["", "opacity:1", "overflow-x:visible", "overflow-y:clip"] {
            for (rtl, left, end) in [(false, 0., 100.), (true, -100., -100.)] {
                let mut doc = mock_doc();
                doc.set_environment(false, 1., rtl, "ar");
                let root = doc.root;
                let scroll = add(&mut doc, root, Tag::ScrollView, style);
                let wide = add(&mut doc, scroll, Tag::View, "width:500px;height:400px;flex-shrink:0");
                doc.commit(400., 800.);
                let told = (doc.node_rect(wide).x, left_end(&doc, scroll));
                assert_eq!(told, (left, end), "{style:?}, right-to-left {rtl}");
            }
        }
    }
}

/// The user agent's `overflow: auto` is the same with CSS and without it, for both elements that scroll. What the app writes
/// on both axes wins.
#[test]
fn both_elements_that_scroll_have_the_same_default() {
    unsafe {
        for tag in [Tag::ScrollView, Tag::List] {
            for (style, want) in [("", "auto"), ("opacity:1", "auto"), ("overflow-y:visible", "auto"), ("overflow:hidden", "hidden")] {
                let mut doc = mock_doc();
                let root = doc.root;
                let node = add(&mut doc, root, tag, style);
                doc.commit(400., 800.);
                let told = ["overflow-x", "overflow-y"].map(|name| doc.computed_style_prop(node, name));
                assert_eq!(told, [want, want], "{tag:?} {style:?}");
            }
        }
    }
}

/// The far end is `scrollLeft` at it. Chromium has the same numbers at a scale of 1 and 1.5, for `fixed` and `absolute`.
#[test]
fn a_box_out_of_flow_counts_only_on_the_side_that_scrolls() {
    unsafe {
        // The insets, then the place and the far end: left to right without a width of the box and with 100 px, then
        // right to left.
        for (inset, wants) in [
            ("left:2px", [(2., 12.), (2., 0.), (2., 0.), (2., 0.)]),
            ("right:2px", [(-12., 0.), (88., 0.), (-12., -12.), (88., 0.)]),
            ("left:-30px", [(-30., 0.), (-30., 0.), (-30., -30.), (-30., -30.)]),
            ("right:-30px", [(20., 30.), (120., 30.), (20., 0.), (120., 0.)]),
            ("left:95px", [(95., 105.), (95., 5.), (95., 0.), (95., 0.)]),
            ("", [(0., 10.), (0., 0.), (-10., -10.), (90., 0.)]),
        ] {
            for position in ["fixed", "absolute"] {
                for (i, want) in wants.into_iter().enumerate() {
                    for scale in [1., 1.5] {
                        let (rtl, size) = (i > 1, ["", "width:100px;height:60px"][i % 2]);
                        let mut doc = mock_doc();
                        doc.set_environment(false, scale, rtl, "ar");
                        let root = doc.root;
                        let row = add(&mut doc, root, Tag::View, "flex-direction:row;flex-wrap:wrap");
                        let scroll = add(&mut doc, row, Tag::ScrollView, &format!("transform:translateX(5px);{size}"));
                        let out = add(&mut doc, scroll, Tag::View, &format!("position:{position};top:2px;{inset}"));
                        add(&mut doc, out, Tag::View, "width:10px;height:10px");
                        doc.commit(400., 800.);
                        let left = doc.node_rect(out).x - doc.node_rect(scroll).x;
                        let told = (left.round(), left_end(&doc, scroll).round());
                        assert_eq!(told, want, "{position} {inset:?}, {size:?}, right-to-left {rtl}, {scale}");
                    }
                }
            }
        }
    }
}

/// The finger holds the content past the end while the box turns around. That is no place in the content, so the box goes to
/// its new start.
#[test]
fn a_turn_ends_the_bounce_of_a_plain_scroll_view() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let scroll = add(&mut doc, root, Tag::ScrollView, "opacity:1");
        let wide = add(&mut doc, scroll, Tag::View, "width:500px;height:400px;flex-shrink:0");
        doc.commit(400., 800.);
        doc.set_scroll_offset(scroll, -30., 0.);
        doc.set_environment(false, 1.5, true, "ar");
        doc.commit(400., 800.);
        assert_eq!(((*scroll).scroll_x, doc.node_rect(wide).x), (100., -100.));
    }
}

/// As above, but all content fits after the turn. The start is 0 then on both sides, and there the host ends its own
/// bounce. The content that comes back finds the box at its start, also after a second turn.
#[test]
fn a_turn_without_a_range_leaves_the_bounce_to_the_host() {
    unsafe {
        const WIDE: &str = "width:500px;height:400px;flex-shrink:0";
        for (released, turned_back, want) in
            [(true, false, (100., -100.)), (false, false, (100., -100.)), (true, true, (0., 0.)), (false, true, (-30., 30.))]
        {
            let mut doc = mock_doc();
            let root = doc.root;
            let scroll = add(&mut doc, root, Tag::ScrollView, "opacity:1");
            let wide = add(&mut doc, scroll, Tag::View, WIDE);
            doc.commit(400., 800.);
            doc.set_scroll_offset(scroll, -30., 0.);
            doc.set_environment(false, 1.5, true, "ar");
            doc.set_attr(wide, "style", Some("display:none"));
            doc.commit(400., 800.);
            assert_eq!(left_end(&doc, scroll), 0.);
            if turned_back {
                doc.set_environment(false, 1.5, false, "ar");
                doc.commit(400., 800.);
            }
            if released {
                doc.set_scroll_offset(scroll, 0., 0.);
                assert_eq!(doc.scroll_from_start(scroll, ((*scroll).scroll_x, 0.)).0, 0.);
            }
            doc.set_attr(wide, "style", Some(WIDE));
            doc.commit(400., 800.);
            // The last row: left-to-right again, and the finger still holds it.
            assert_eq!(((*scroll).scroll_x, doc.node_rect(wide).x), want, "released {released}, turned back {turned_back}");
        }
    }
}

/// A child with `align-self: stretch` is never narrower than its padding and border (CSS Sizing 3 §5.2), so it can be wider
/// than its line. Then it stands at the start of the line, which is the right side in a right-to-left column.
#[test]
fn a_stretched_child_that_does_not_fit_starts_at_the_start() {
    unsafe {
        let mut wrong = Vec::new();
        // Its place and width in a box of 13 px, left to right and right to left.
        for (kid, own, want) in [
            ("padding:11px", "", [(0., 22.), (-9., 22.)]),
            ("padding:6px;margin:3px 5px", "", [(5., 12.), (-4., 12.)]),
            ("border:solid 11px", "", [(0., 22.), (-9., 22.)]),
            ("padding:11px;max-width:5px", "", [(0., 22.), (-9., 22.)]),
            ("padding:11px;min-width:30px", "", [(0., 30.), (-17., 30.)]),
            ("padding:11px", "flex-wrap:wrap", [(0., 22.), (-9., 22.)]),
            ("padding:11px", "align-items:flex-end", [(-9., 22.), (0., 22.)]),
            ("padding:11px", "align-items:center", [(-4.5, 22.), (-4.5, 22.)]),
            ("padding:0 60%", "", [(0., 15.59375), (-2.59375, 15.59375)]),
        ] {
            for overflow in ["visible", "scroll"] {
                for (rtl, want) in [false, true].into_iter().zip(want) {
                    let mut doc = mock_doc();
                    doc.set_environment(false, 1., rtl, "ar");
                    let root = doc.root;
                    let parent = add(&mut doc, root, Tag::View, &format!("width:13px;flex-shrink:0;overflow:{overflow};{own}"));
                    let child = add(&mut doc, parent, Tag::View, kid);
                    doc.commit(400., 800.);
                    let rect = doc.node_rect(child);
                    let told = (rect.x - doc.node_rect(parent).x, rect.w);
                    if (told.0 - want.0).abs() > 0.02 || (told.1 - want.1).abs() > 0.02 {
                        wrong.push(format!("{kid} {own}, overflow {overflow}, right-to-left {rtl}: {told:?}, not {want:?}"));
                    }
                }
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }
}

/// The finger holds a box past an end while a commit changes its content. A host ends that by itself, so it gets no
/// command as long as the content stays where it is in the numbers of the host. When the start of the content moves, the
/// host has to be told, and an offset outside the new range is no place: each host would make another one of it.
#[test]
fn an_overscroll_gets_no_command_or_one_inside_the_range() {
    unsafe {
        let mut wrong = Vec::new();
        // Whether it is right-to-left before and after, the offset of the host, the new width of the content, and the
        // offset that the host gets.
        for (before, after, held, width, tell) in [
            (true, true, -30., 500., Some(0.)),
            (true, true, -30., 700., Some(70.)),
            (true, true, -30., 100., Some(0.)),
            (true, true, 430., 500., Some(300.)),
            (true, true, 430., 700., Some(500.)),
            (true, true, 430., 100., Some(0.)),
            (true, false, -30., 100., Some(0.)),
            (true, false, 430., 100., Some(0.)),
            (true, false, -30., 500., Some(0.)),
            (false, true, -30., 100., None),
            (false, true, 430., 100., None),
            (false, true, -30., 500., Some(300.)),
            (false, false, -30., 500., None),
            (false, false, -30., 100., None),
            (false, false, 430., 500., None),
            (false, false, 430., 700., None),
        ] {
            let mut page = Page::new(before, None, Tag::ScrollView, "overflow:scroll", &[ROW]);
            page.doc.set_scroll_offset(page.scroll, held, 0.);
            page.doc.set_environment(false, 1., after, "ar");
            page.widen(width);
            let is = ((*page.scroll).scroll_x, page.told(page.scroll));
            let want = (tell.unwrap_or(held), Vec::from_iter(tell));
            if is != want {
                wrong.push(format!("right-to-left {before} to {after}, held at {held}, content {width}: {is:?}, not {want:?}"));
            }
        }
        assert!(wrong.is_empty(), "{} of 16:\n{}", wrong.len(), wrong.join("\n"));
    }
}

/// The place in the parent is that of the parent at its start, also when the box is placed from another one.
#[test]
fn an_absolute_box_counts_from_its_own_parent() {
    unsafe {
        const OUT: &str = "position:absolute;left:5px;top:0;width:20px;height:20px";
        const AROUND: &str = "width:200px;flex-shrink:0";
        let mut wrong = Vec::new();
        for (what, around, style, child, deep, want) in [
            ("held by the box", "", "position:relative", "", false, 405.),
            ("held by the child", "", "", "position:relative", false, 5.),
            ("held by a box outside", "position:relative", "", "", false, 405.),
            ("held by the box, deep", "", "position:relative", "", true, -95.),
            ("held by a box outside, deep", "position:relative", "", "", true, -95.),
        ] {
            let around = format!("{AROUND};{around}");
            let mut page = Page::new(true, Some(&around), Tag::ScrollView, &format!("overflow:scroll;{style}"), &[&format!("{ROW};{child}")]);
            let mut parent = page.items[0];
            if deep {
                parent = add(&mut page.doc, parent, Tag::View, "width:100px;height:30px");
            }
            let out = add(&mut page.doc, parent, Tag::View, OUT);
            page.commit();
            for left in [0., -100., -400.] {
                page.user_scrolls(left);
                let is = page.doc.node_layout_frame(out).x;
                if is != want {
                    wrong.push(format!("{what}, scrolled {left}: {is}, Chromium {want}"));
                }
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }
}

/// `onParentLayout` is noted when the place that it tells changes, also when the numbers of the host stay. JavaScript reads
/// the places then and leaves out an equal one, so a note too many is no event.
#[test]
fn a_place_in_the_parent_is_noted_when_it_changes() {
    unsafe {
        let mut wrong = Vec::new();
        for (what, box_width, second, place, noted) in [
            ("the box grows", 250, "width:200px;height:50px;flex-shrink:0", 50., true),
            ("nothing changes", 200, CARD, 0., false),
        ] {
            const BOX: &str = "overflow:scroll;flex-direction:row";
            let mut page = Page::new(true, None, Tag::ScrollView, BOX, &[CARD; 3]);
            page.doc.set_handlers(page.items[0], HANDLER_PARENT_LAYOUT);
            page.commit();
            let count = page.doc.layout_changes();
            page.doc.set_attr(page.items[1], "style", Some(second));
            page.restyle(page.scroll, &format!("width:{box_width}px;height:100px;flex-shrink:0;{BOX}"));
            let is = (page.doc.node_layout_frame(page.items[0]).x, page.doc.layout_changes() != count);
            if is != (place, noted) {
                wrong.push(format!("{what}: {is:?}, not {:?}", (place, noted)));
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }
}

/// The width that `max-width` leaves is never below the padding (CSS Sizing 3 §5.2), and `wrap-reverse` shows which width
/// the layout placed the child with: it stands at the other side of its line.
#[test]
fn a_stretched_child_stands_at_the_far_side_of_a_reversed_line() {
    unsafe {
        for overflow in ["visible", "auto"] {
            for (rtl, max, want) in [
                (false, "", (0., 100.)),
                (false, "max-width:5px", (78., 22.)),
                (true, "", (0., 100.)),
                (true, "max-width:5px", (0., 22.)),
            ] {
                let mut doc = mock_doc();
                doc.set_environment(false, 1., rtl, "ar");
                let root = doc.root;
                let style = format!("width:100px;flex-shrink:0;flex-wrap:wrap-reverse;align-content:stretch;overflow:{overflow}");
                let parent = add(&mut doc, root, Tag::View, &style);
                let child = add(&mut doc, parent, Tag::View, &format!("padding:11px;{max}"));
                doc.commit(400., 800.);
                let rect = doc.node_rect(child);
                assert_eq!((rect.x - doc.node_rect(parent).x, rect.w), want, "right-to-left {rtl}, {max:?}, overflow {overflow}");
            }
        }
    }
}

/// A command names both axes. So one for the height ends an overscroll sideways too, in every direction of the text.
#[test]
fn a_command_ends_the_overscroll_of_both_axes() {
    unsafe {
        for rtl in [false, true] {
            const TALL: &str = "width:600px;height:400px;flex-shrink:0";
            let mut page = Page::new(rtl, None, Tag::ScrollView, "overflow:scroll", &[TALL]);
            for (held, ends) in [(-30., 0.), (430., 400.)] {
                page.restyle(page.items[0], TALL);
                page.doc.set_scroll_offset(page.scroll, held, 300.);
                page.restyle(page.items[0], "width:600px;height:200px;flex-shrink:0");
                assert_eq!(((*page.scroll).scroll_x, (*page.scroll).scroll_y), (ends, 100.), "right-to-left {rtl}, held at {held}");
                assert_eq!(page.told(page.scroll), [ends]);
            }
        }
    }
}

/// A scroll that waits for the commit of another change. No side before the start is ever a place, so the app does not read
/// one. Chromium 159.0.8154.6 does the layout for the read. The far end is known only after it.
#[test]
fn a_scroll_that_waits_is_never_read_before_the_start() {
    unsafe {
        let mut wrong = Vec::new();
        for (rtl, to, want) in [
            (false, (-25., -25.), (0., 0.)),
            (true, (25., -25.), (0., 0.)),
            (false, (30., 0.), (30., 0.)),
            (true, (-30., 0.), (-30., 0.)),
        ] {
            let mut page = Page::new(rtl, None, Tag::ScrollView, "overflow:scroll", &[ROW]);
            let root = page.doc.root;
            add(&mut page.doc, root, Tag::View, CARD);
            assert!(page.doc.scroll_to(page.scroll, to.0, to.1, false), "it waits");
            let waits = page.doc.scroll_offset(page.scroll);
            page.commit();
            let is = (waits, page.doc.scroll_offset(page.scroll));
            if is != (want, want) {
                wrong.push(format!("right-to-left {rtl}, to {to:?}: {is:?}, Chromium {want:?}"));
            }
        }
        // Before its first layout nobody knows the side of the start.
        let mut page = Page::new(true, None, Tag::View, "", &[]);
        let root = page.doc.root;
        let scroll = add(&mut page.doc, root, Tag::ScrollView, &format!("{SIZE};overflow:scroll"));
        add(&mut page.doc, scroll, Tag::View, ROW);
        page.doc.scroll_to(scroll, -30., 0., false);
        let waits = page.doc.scroll_offset(scroll);
        page.commit();
        let is = (waits, page.doc.scroll_offset(scroll));
        if is != ((-30., 0.), (-30., 0.)) {
            wrong.push(format!("a new box: {is:?}, Chromium -30"));
        }
        assert!(wrong.is_empty(), "{} of 5:\n{}", wrong.len(), wrong.join("\n"));
    }
}

/// What the last layout and the settled styles say about a box is known while a scroll waits: where its content starts,
/// and whether it scrolls at all. Chromium 159.0.8154.6. While the styles of the box wait too, the app reads what it asked for.
#[test]
fn a_scroll_that_waits_is_read_as_its_box_will_take_it() {
    unsafe {
        const BIG: &str = "width:600px;height:400px;flex-shrink:0";
        const NONE: [&str; 0] = [];
        type Change = fn(&mut Page);
        let turn_right: Change = |page| {
            page.doc.set_attr(page.scroll, "style", Some(&format!("{SIZE};overflow:scroll;direction:rtl")));
        };
        let turn_left: Change = |page| {
            page.doc.set_attr(page.scroll, "style", Some(&format!("{SIZE};overflow:scroll;direction:ltr")));
        };
        let more: Change = |page| {
            add(&mut page.doc, page.scroll, Tag::View, BIG);
        };
        let beside: Change = |page| {
            let root = page.doc.root;
            add(&mut page.doc, root, Tag::View, CARD);
        };
        let show: Change = |page| {
            page.doc.set_attr((*page.scroll).parent, "style", Some(""));
        };
        let (scrolls, plain) = ("overflow:scroll", "");
        let mut wrong = Vec::new();
        for (what, rtl, parent, style, items, change, to, want) in [
            ("a turn to the right", false, "", scrolls, &[BIG][..], turn_right, -30., (-30., 40.)),
            ("a turn to the left", true, "", scrolls, &[BIG][..], turn_left, 30., (30., 40.)),
            ("content after no range, before the start", true, "", scrolls, &[CARD][..], more, 25., (0., 40.)),
            ("content after none, before the start", true, "", scrolls, &NONE[..], more, 25., (0., 40.)),
            ("content after no range", true, "", scrolls, &[CARD][..], more, -25., (-25., 40.)),
            ("left-to-right content, before the start", false, "", scrolls, &[CARD][..], more, -25., (0., 40.)),
            ("left-to-right content", false, "", scrolls, &[CARD][..], more, 25., (25., 40.)),
            ("a parent that is hidden", true, "display:none", scrolls, &[BIG][..], beside, -30., (0., 0.)),
            ("a parent that is shown again", true, "display:none", scrolls, &[BIG][..], show, -30., (-30., 40.)),
            ("a box that does not scroll", true, "", plain, &[BIG][..], beside, -30., (0., 0.)),
        ] {
            let mut page = Page::new(rtl, Some(parent), Tag::View, style, items);
            change(&mut page);
            assert!(page.doc.scroll_to(page.scroll, to, 40., false), "{what}: it waits");
            let waits = page.doc.scroll_offset(page.scroll);
            page.commit();
            let is = (waits, page.doc.scroll_offset(page.scroll));
            if is != (want, want) {
                wrong.push(format!("{what}: {is:?}, Chromium {want:?}"));
            }
        }
        assert!(wrong.is_empty(), "{} of 10:\n{}", wrong.len(), wrong.join("\n"));
    }
}

/// A limit, with its numbers. The layout of a box without children knows its direction and not its `flex-direction`. So
/// while the first content of a `row-reverse` box waits, the app reads a scroll as if the box had the other start. The
/// commit takes the scroll to the right place. Chromium 159.0.8154.6 has that place in both columns.
#[test]
fn only_an_empty_row_reverse_box_is_read_from_the_wrong_side_and_only_until_the_commit() {
    unsafe {
        const NONE: [&str; 0] = [];
        let mut wrong = Vec::new();
        for (items, rtl, to, waiting, chromium) in [
            (&NONE[..], false, -25., 0., -25.),
            (&NONE[..], false, 25., 25., 0.),
            (&NONE[..], true, -25., -25., 0.),
            (&NONE[..], true, 25., 0., 25.),
            (&[CARD][..], false, -25., -25., -25.),
            (&[CARD][..], false, 25., 0., 0.),
            (&[CARD][..], true, -25., 0., 0.),
            (&[CARD][..], true, 25., 25., 25.),
        ] {
            let mut page = Page::new(rtl, None, Tag::View, "overflow:scroll;flex-direction:row-reverse", items);
            add(&mut page.doc, page.scroll, Tag::View, "width:600px;height:400px;flex-shrink:0");
            assert!(page.doc.scroll_to(page.scroll, to, 40., false), "it waits");
            let waits = page.doc.scroll_offset(page.scroll);
            page.commit();
            let is = (waits, page.doc.scroll_offset(page.scroll));
            let want = ((waiting, 40.), (chromium, 40.));
            if is != want {
                wrong.push(format!("{} items, right-to-left {rtl}, to {to}: {is:?}, not {want:?}", items.len()));
            }
        }
        assert!(wrong.is_empty(), "{} of 8:\n{}", wrong.len(), wrong.join("\n"));
    }
}

/// An app hears of scrolls in the order in which they were made (CSSOM View §13.2). Content that grows at the start moves
/// the host, and is no scroll. So it takes no place in this order.
#[test]
fn a_moved_start_takes_no_place_in_the_order_of_the_scrolls() {
    unsafe {
        const GROWS: (f32, f32) = (0., 700.);
        // From its far end, which comes nearer: that is a scroll.
        const SHRINKS: (f32, f32) = (-400., 500.);
        let mut wrong = Vec::new();
        for (what, (from, width), the_box_is_first, want) in [
            ("the start moves, then the other box and this one", GROWS, false, ["other", "box"]),
            ("the start moves, then this box and the other one", GROWS, true, ["box", "other"]),
            ("the layout scrolls it, then the other box and this one", SHRINKS, false, ["box", "other"]),
        ] {
            let mut page = Page::new(true, None, Tag::ScrollView, "overflow:scroll", &[ROW]);
            let root = page.doc.root;
            let other = add(&mut page.doc, root, Tag::ScrollView, &format!("{SIZE};overflow:scroll"));
            add(&mut page.doc, other, Tag::View, "width:200px;height:400px;flex-shrink:0");
            page.commit();
            page.user_scrolls(from);
            page.doc.set_attr(page.items[0], "style", Some(&format!("width:{width}px;height:50px;flex-shrink:0")));
            let mut scrolls = [(other, 0., 10.), (page.scroll, -20., 0.)];
            if the_box_is_first { scrolls.reverse() }
            for (node, left, top) in scrolls {
                assert!(page.doc.scroll_to(node, left, top, false), "{what}: it waits");
            }
            page.commit();
            let name = |id: MockViewId| if id == MockViewId((*other).view as usize) { "other" } else { "box" };
            let told: Vec<_> = page.doc.host.calls.iter().filter_map(|call| match call {
                HostCall::SetScrollTo { view, .. } => Some(name(*view)),
                _ => None,
            }).collect();
            let at = (page.doc.scroll_offset(page.scroll), page.doc.scroll_offset(other));
            if told != want || at != ((-20., 0.), (0., 10.)) {
                wrong.push(format!("{what}: told {told:?} at {at:?}, not {want:?}"));
            }
        }
        assert!(wrong.is_empty(), "{} of 3:\n{}", wrong.len(), wrong.join("\n"));
    }
}

/// What happens around a turn of direction. `Gone` is `display: none`.
#[derive(Clone, Copy, Debug, PartialEq)]
enum How {
    Shown,
    ThereAndBackInOneEvent,
    WhileGone,
    ThereAndBackWhileGone,
    WhileItDoesNotScroll,
}
use How::*;

/// `direction` turns while a page or box of 200 px stands 60 px from its start and 40 px down. All from Chromium
/// 159.0.8154.6: the other direction has no such `scrollLeft`, so it goes to 0 with one `scroll` event, and `scrollTop`
/// stays. A turn and one back that no layout of the box sees are none, without an event. A host counts from the left end.
#[test]
fn a_turn_goes_to_the_start_and_keeps_the_height() {
    unsafe {
        let (mut wrong, mut tried) = (Vec::new(), 0);
        for what in ["the page", "a box", "a hidden box", "a box that turns itself"] {
            for from_rtl in [false, true] {
                for how in [Shown, ThereAndBackInOneEvent, WhileGone, ThereAndBackWhileGone, WhileItDoesNotScroll] {
                    if what == "the page" && !matches!(how, Shown | ThereAndBackInOneEvent) {
                        continue;
                    }
                    let mut doc = mock_doc();
                    doc.load_stylesheet("body { margin: 0 }");
                    let root = doc.root;
                    let outer = add(&mut doc, root, Tag::View, "width:100%");
                    let scroll = if what == "the page" { root } else { add(&mut doc, outer, Tag::View, "") };
                    let holder = if what == "the page" { outer } else { scroll };
                    add(&mut doc, holder, Tag::View, "width:700px;height:900px;flex-shrink:0");
                    let set = |doc: &mut MockDoc, rtl: bool, more: &str| {
                        let itself = what == "a box that turns itself";
                        if !itself {
                            doc.set_environment(false, 1., rtl, "ar");
                        }
                        if what != "the page" {
                            let direction = if itself { ["direction:ltr", "direction:rtl"][usize::from(rtl)] } else { "" };
                            doc.set_attr(scroll, "style", Some(&format!("{SIZE};{more};{direction}")));
                        }
                    };
                    let scrolls = if what == "a hidden box" { "overflow:hidden" } else { "overflow:auto" };
                    let gone = format!("{scrolls};display:none");
                    let gone = gone.as_str();
                    let range = if what == "the page" { 300. } else { 500. };
                    let start = |rtl: bool| if rtl { range } else { 0. };

                    set(&mut doc, from_rtl, "overflow:auto");
                    doc.commit(400., 300.);
                    assert_eq!((*scroll).scroll_x, start(from_rtl), "{what}, {how:?}: before the test");
                    let left = if from_rtl { -60. } else { 60. };
                    doc.set_scroll_offset(scroll, start(from_rtl) + left, 40.);
                    set(&mut doc, from_rtl, scrolls);
                    doc.commit(400., 300.);
                    let at = (doc.scroll_from_start(scroll, ((*scroll).scroll_x, 0.)).0, (*scroll).scroll_y);
                    assert_eq!(at, (left, 40.), "{what}, {how:?}: before the test");
                    let to = !from_rtl;
                    let turns: Vec<(bool, &str)> = match how {
                        Shown => vec![(to, scrolls)],
                        ThereAndBackInOneEvent => vec![(from_rtl, scrolls)],
                        WhileGone => vec![(from_rtl, gone), (to, gone), (to, scrolls)],
                        ThereAndBackWhileGone => vec![
                            (from_rtl, gone), (to, gone), (from_rtl, gone), (from_rtl, scrolls),
                        ],
                        WhileItDoesNotScroll => vec![(from_rtl, "overflow:visible"), (to, "overflow:visible"), (to, scrolls)],
                    };
                    if how == ThereAndBackInOneEvent {
                        set(&mut doc, to, scrolls);
                    }
                    doc.host.scroll_events.clear();
                    for (rtl, more) in turns {
                        set(&mut doc, rtl, more);
                        doc.host.calls.clear();
                        doc.commit(400., 300.);
                    }

                    tried += 1;
                    let stays = matches!(how, ThereAndBackInOneEvent | ThereAndBackWhileGone);
                    let want = if stays { (left, 40.) } else { (0., 40.) };
                    let is = (doc.scroll_from_start(scroll, ((*scroll).scroll_x, 0.)).0, (*scroll).scroll_y);
                    let view = MockViewId((*scroll).view as usize);
                    let told: Vec<_> = doc.host.calls.iter().filter_map(|call| match call {
                        HostCall::SetScrollTo { view: of, x, y, animated } if *of == view => Some((*x, *y, *animated)),
                        _ => None,
                    }).collect();
                    // A box that is gone keeps its host view, so that one still stands there.
                    let host = match how {
                        ThereAndBackInOneEvent | ThereAndBackWhileGone => vec![],
                        _ => vec![(start(to), 40., false)],
                    };
                    let (events, one) = (doc.host.scroll_events.clone(), if stays { vec![] } else { vec![view] });
                    if (is, &told, &events) != (want, &host, &one) {
                        wrong.push(format!(
                            "{what}, from right to left {from_rtl}, {how:?}: {is:?} {told:?} {events:?}, not {want:?} {host:?} {one:?}"
                        ));
                    }
                }
            }
        }
        assert_eq!(tried, 34);
        assert!(wrong.is_empty(), "{} of {tried}:\n{}", wrong.len(), wrong.join("\n"));
    }
}

/// The start changes its side with `direction` and with `row-reverse`, so both together leave it where it is. All from
/// Chromium 159.0.8154.6: only a start on the other side brings `scrollLeft` to 0, with one `scroll` event. That a box
/// does not scroll in the event of the change, and scrolls again later, is no difference.
#[test]
fn only_a_start_on_the_other_side_moves_a_box_that_turns() {
    const ALL: [(&str, bool); 4] = [
        ("direction:ltr;flex-direction:row", false),
        ("direction:ltr;flex-direction:row-reverse", true),
        ("direction:rtl;flex-direction:row", true),
        ("direction:rtl;flex-direction:row-reverse", false),
    ];
    unsafe {
        let (mut wrong, mut tried) = (Vec::new(), 0);
        for (from, from_right) in ALL {
            for (to, to_right) in ALL.into_iter().filter(|(to, _)| *to != from) {
                for scrolls_in_the_event in [true, false] {
                    let mut doc = mock_doc();
                    let root = doc.root;
                    let scroll = add(&mut doc, root, Tag::View, &format!("{SIZE};{from};overflow:auto"));
                    add(&mut doc, scroll, Tag::View, "width:700px;height:900px;flex-shrink:0");
                    doc.commit(400., 300.);
                    let start = |right: bool| if right { 500. } else { 0. };
                    assert_eq!((*scroll).scroll_x, start(from_right), "{from}: before the test");
                    let left = if from_right { -60. } else { 60. };
                    doc.set_scroll_offset(scroll, start(from_right) + left, 40.);
                    doc.commit(400., 300.);
                    doc.host.scroll_events.clear();
                    if !scrolls_in_the_event {
                        doc.set_attr(scroll, "style", Some(&format!("{SIZE};{to};overflow:visible")));
                        doc.commit(400., 300.);
                    }
                    doc.set_attr(scroll, "style", Some(&format!("{SIZE};{to};overflow:auto")));
                    doc.host.calls.clear();
                    doc.commit(400., 300.);

                    tried += 1;
                    let turned = from_right != to_right;
                    let view = MockViewId((*scroll).view as usize);
                    let is = (doc.scroll_from_start(scroll, ((*scroll).scroll_x, 0.)).0, (*scroll).scroll_y);
                    let told: Vec<_> = doc.host.calls.iter().filter_map(|call| match call {
                        HostCall::SetScrollTo { view: of, x, y, .. } if *of == view => Some((*x, *y)),
                        _ => None,
                    }).collect();
                    let want = if turned { (0., 40.) } else { (left, 40.) };
                    // A box that scrolls again has a new view, which stands at 0 until it hears of its place.
                    let host = if turned || !scrolls_in_the_event { vec![(start(to_right) + want.0, 40.)] } else { vec![] };
                    let (events, one) = (doc.host.scroll_events.clone(), if turned { vec![view] } else { vec![] });
                    if (is, &told, &events) != (want, &host, &one) {
                        wrong.push(format!(
                            "{from} to {to}, scrolls in the event {scrolls_in_the_event}: {is:?} {told:?} {events:?}, not {want:?} {host:?} {one:?}"
                        ));
                    }
                }
            }
        }
        assert_eq!(tried, 24);
        assert!(wrong.is_empty(), "{} of {tried}:\n{}", wrong.len(), wrong.join("\n"));
    }
}
