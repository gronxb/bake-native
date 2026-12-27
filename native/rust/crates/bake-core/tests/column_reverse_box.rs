//! A scroll box whose content starts at its lower end: `column-reverse`, or a row with `wrap-reverse` (CSSOM View §6).
//! `scrollTop` goes from 0 down to minus the range. The host counts from 0 at the upper end, so the start is the end of
//! its range. All places are from Chromium 159.0.8154.6, from the upper edge of the box.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{doc::KeyboardFrame, node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

const SIZE: &str = "width:200px;height:100px;flex-shrink:0";
const LINE: &str = "width:100px;height:80px;flex-shrink:0";
const REVERSED: &str = "overflow:scroll;flex-direction:column-reverse";

struct Page {
    doc: Box<MockDoc>,
    scroll: *mut Node,
    items: Vec<*mut Node>,
    style: String,
}

impl Page {
    /// A box of 200 x 100 px.
    unsafe fn new(style: &str, items: &[&str]) -> Self {
        let mut doc = mock_doc();
        let root = doc.root;
        let style = format!("{SIZE};{style}");
        let scroll = add(&mut doc, root, Tag::View, &style);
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

    unsafe fn tops(&self) -> Vec<f32> {
        let port = self.doc.node_rect(self.scroll).y;
        self.items.iter().map(|&item| self.doc.node_rect(item).y - port).collect()
    }

    unsafe fn range(&self) -> f32 {
        self.doc.node_scroll_metrics(self.scroll).1.1
    }

    /// The user scrolls a reversed box to `top`, which is `scrollTop`.
    unsafe fn user_scrolls(&mut self, top: f32) {
        let start = self.range();
        self.doc.set_scroll_offset(self.scroll, 0., start + top);
    }

    unsafe fn app_scrolls(&mut self, top: f32) {
        if self.doc.scroll_to(self.scroll, 0., top, false) {
            self.commit();
        }
    }

    unsafe fn restyle(&mut self, node: *mut Node, style: &str) {
        self.doc.set_attr(node, "style", Some(style));
        self.commit();
    }

    unsafe fn line_gets(&mut self, line: usize, height: f32) {
        self.restyle(self.items[line], &format!("width:100px;height:{height}px;flex-shrink:0"));
    }

    /// The offsets that the host got for the box in the last commit.
    unsafe fn told(&self) -> Vec<f32> {
        let of_the_box = MockViewId((*self.scroll).view as usize);
        self.doc.host.calls.iter().filter_map(|call| match call {
            HostCall::SetScrollTo { view, y, .. } if *view == of_the_box => Some(*y),
            _ => None,
        }).collect()
    }
}

/// `(style, content, the range, the tops at the start, the tops at the far end)`.
type Case = (&'static str, &'static [&'static str], f32, &'static [f32], &'static [f32]);

#[test]
fn all_content_of_a_reversed_box_can_be_reached() {
    const WIDE: &str = "width:150px;height:80px;flex-shrink:0";
    const LOW: &str = "width:100px;height:30px;flex-shrink:0";
    const HALF: &str = "width:100px;height:50px;flex-shrink:0";
    const CASES: [Case; 8] = [
        (REVERSED, &[LINE; 3], 140., &[20., -60., -140.], &[160., 80., 0.]),
        ("overflow:auto;flex-direction:column-reverse", &[LINE; 3], 140., &[20., -60., -140.], &[160., 80., 0.]),
        ("overflow:scroll;flex-direction:row;flex-wrap:wrap-reverse", &[WIDE; 3], 140., &[20., -60., -140.], &[160., 80., 0.]),
        ("overflow:scroll;flex-direction:column-reverse;padding:10px 0", &[LINE; 3], 160., &[10., -70., -150.], &[170., 90., 10.]),
        // These have nothing to scroll.
        (REVERSED, &[LOW; 2], 0., &[70., 40.], &[70., 40.]),
        (REVERSED, &[HALF; 2], 0., &[50., 0.], &[50., 0.]),
        // Chromium does not reach this content either, because it sticks out before the start.
        ("overflow:scroll;justify-content:flex-end", &[LINE; 3], 0., &[-140., -60., 20.], &[-140., -60., 20.]),
        ("overflow:scroll;flex-direction:column-reverse;justify-content:flex-end", &[LINE; 3], 0., &[160., 80., 0.], &[160., 80., 0.]),
    ];
    unsafe {
        let mut wrong = Vec::new();
        for (style, items, range, start, end) in CASES {
            let mut page = Page::new(style, items);
            let is = (page.range(), page.tops(), page.told());
            page.app_scrolls(-9999.);
            let far = page.tops();
            page.app_scrolls(9999.);
            let told = if range == 0. { vec![] } else { vec![range] };
            if is != (range, start.to_vec(), told) || far != end || page.tops() != start {
                wrong.push(format!("{style}: {is:?}, far end {far:?}, back {:?}; Chromium {range} {start:?} {end:?}", page.tops()));
            }
        }
        assert!(wrong.is_empty(), "{} of 8:\n{}", wrong.len(), wrong.join("\n"));
    }
}

#[test]
fn the_app_counts_from_the_start_up() {
    unsafe {
        let mut page = Page::new(REVERSED, &[LINE; 3]);
        for (to, tops) in [(-100., [120., 40., -40.]), (100., [20., -60., -140.]), (-9999., [160., 80., 0.]), (-50., [70., -10., -90.])] {
            page.app_scrolls(to);
            assert_eq!(page.tops(), tops, "scrollTo {to}");
        }
        // A scroll that waits for a commit counts from the start that this commit makes.
        page.doc.set_attr(page.items[2], "style", Some("width:100px;height:180px;flex-shrink:0"));
        assert!(page.doc.scroll_to(page.scroll, 0., -100., false), "it waits");
        page.commit();
        assert_eq!(page.tops(), [120., 40., -140.]);
    }
}

/// As with `overflow-anchor: none`. By itself Chromium also follows the line that the reader sees (scroll anchoring), in a
/// plain column too, and no box of ours does.
#[test]
fn the_way_from_the_start_stays_when_the_content_changes() {
    unsafe {
        let mut page = Page::new(REVERSED, &[LINE; 3]);
        page.user_scrolls(-100.);
        for (line, height, tops) in [(2, 20., [100., 20., 0.]), (1, 10., [30., 20., 0.]), (1, 300., [30., -270., -290.])] {
            page.line_gets(line, height);
            assert_eq!(page.tops(), tops, "line {line} gets {height} px");
        }
        // A new line at the lower end, then one at the upper end.
        for (scrolled, first, last) in [
            (0., [-10., -90., -170., 70.], [-10., -90., -170., 70., -200.]),
            (-50., [40., -40., -120., 120.], [40., -40., -120., 120., -150.]),
            (-140., [130., 50., -30., 210.], [130., 50., -30., 210., -60.]),
        ] {
            let mut page = Page::new(REVERSED, &[LINE; 3]);
            page.user_scrolls(scrolled);
            for (before, tops) in [(page.items[0], &first[..]), (null_mut(), &last[..])] {
                let line = page.doc.create_node(Tag::View);
                page.doc.set_attr(line, "style", Some("width:100px;height:30px;flex-shrink:0"));
                page.doc.insert_node(page.scroll, line, before);
                page.items.push(line);
                page.commit();
                assert_eq!(page.tops(), tops, "scrolled {scrolled}, {} lines", page.items.len());
            }
        }
    }
}

/// The lower edge stands still, as when a keyboard takes room.
#[test]
fn the_way_from_the_start_stays_when_the_box_changes() {
    unsafe {
        for (scrolled, low, high) in [
            (0., [-20., -100., -180.], [20., -60., -140.]),
            (-50., [30., -50., -130.], [70., -10., -90.]),
            (-140., [120., 40., -40.], [160., 80., 0.]),
        ] {
            let mut page = Page::new(REVERSED, &[LINE; 3]);
            page.user_scrolls(scrolled);
            let style = page.style.clone();
            for (height, tops) in [("60px", low), ("100px", high)] {
                page.restyle(page.scroll, &style.replace("100px", height));
                assert_eq!(page.tops(), tops, "scrolled {scrolled}, {height} high");
            }
        }
    }
}

#[test]
fn a_box_that_turns_goes_to_its_start() {
    unsafe {
        let mut page = Page::new("overflow:scroll;flex-direction:column", &[LINE; 3]);
        page.doc.set_scroll_offset(page.scroll, 0., 50.);
        let style = page.style.clone();
        page.restyle(page.scroll, &style.replace("column", "column-reverse"));
        assert_eq!(page.tops(), [20., -60., -140.], "reversed");
        page.user_scrolls(-50.);
        assert_eq!(page.tops(), [70., -10., -90.]);
        page.restyle(page.scroll, &style);
        assert_eq!(page.tops(), [0., 80., 160.], "and back");
    }
}

#[test]
fn a_box_that_scrolls_later_starts_at_its_start_and_comes_back_to_its_offset() {
    unsafe {
        let mut page = Page::new("overflow:visible;flex-direction:column-reverse", &[LINE; 3]);
        let style = page.style.clone();
        let (start, moved) = ([20., -60., -140.], [70., -10., -90.]);
        assert_eq!(page.tops(), start);
        page.restyle(page.scroll, &style.replace("visible", "scroll"));
        assert_eq!(page.tops(), start, "it scrolls now");
        page.user_scrolls(-50.);
        for (overflow, tops) in [("scroll", moved), ("visible", start), ("scroll", moved), ("hidden", moved), ("scroll", moved)] {
            page.restyle(page.scroll, &style.replace("visible", overflow));
            assert_eq!(page.tops(), tops, "{overflow}");
        }
    }
}

/// A host that got the offset first would hold it at the end of the old range.
#[test]
fn the_host_hears_the_range_before_the_offset() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let scroll = add(&mut doc, root, Tag::View, &format!("{SIZE};{REVERSED}"));
        let line = add(&mut doc, scroll, Tag::View, LINE);
        for (height, range) in [(240., 140.), (500., 400.), (180., 80.)] {
            doc.set_attr(line, "style", Some(&format!("width:100px;height:{height}px;flex-shrink:0")));
            doc.host.calls.clear();
            doc.host.scroll_ranges.clear();
            doc.commit(400., 300.);
            let told: Vec<_> = doc.host.scroll_ranges.iter().map(|told| (told.x, told.y)).collect();
            assert_eq!(told, [(0., range)], "{height}");
            let moved: Vec<_> = doc.host.calls.iter().enumerate().filter_map(|(at, call)| match call {
                HostCall::SetScrollTo { y, animated, .. } => Some((at, *y, *animated)),
                _ => None,
            }).collect();
            let &[(at, y, animated)] = &moved[..] else { panic!("{height}: one offset, not {moved:?}") };
            assert_eq!((y, animated), (range, false), "{height}");
            assert!(doc.host.scroll_ranges[0].calls_before <= at, "{height}: the range first");
        }
        doc.host.calls.clear();
        doc.commit(400., 300.);
        assert!(!doc.host.calls.iter().any(|call| matches!(call, HostCall::SetScrollTo { .. })), "nothing changed");
    }
}

#[test]
fn a_press_finds_the_line_that_is_shown() {
    unsafe {
        let mut page = Page::new(REVERSED, &[LINE; 3]);
        for (top, y, hit) in [(0., 10., 1), (0., 90., 0), (-140., 10., 2), (-140., 90., 1)] {
            page.user_scrolls(top);
            let port = page.doc.node_rect(page.scroll);
            assert_eq!(page.doc.hit_test(port.x + 10., port.y + y), page.items[hit], "{top}, at {y}");
        }
    }
}

/// A sticky line of 20 px beside the two others that stand before it, and one absolute box at each edge.
#[test]
fn sticky_and_absolute_boxes_follow_the_content() {
    unsafe {
        const TOP: &str = "width:100px;height:20px;flex-shrink:0;position:sticky;top:0";
        const BOTTOM: &str = "width:100px;height:20px;flex-shrink:0;position:sticky;bottom:0";
        for (what, items, at) in [
            ("top", [LINE, LINE, TOP, LINE], [[20., -60., 0., -160.], [80., 0., 0., -100.], [180., 100., 80., 0.]]),
            ("bottom", [LINE, BOTTOM, LINE, LINE], [[20., 0., -80., -160.], [80., 60., -20., -100.], [180., 80., 80., 0.]]),
        ] {
            let mut page = Page::new(REVERSED, &items);
            for (scrolled, tops) in [0., -60., -160.].into_iter().zip(at) {
                page.user_scrolls(scrolled);
                assert_eq!(page.tops(), tops, "sticky {what}, scrolled {scrolled}");
            }
        }
        const UPPER: &str = "position:absolute;top:5px;width:9px;height:9px";
        const LOWER: &str = "position:absolute;bottom:5px;width:9px;height:9px";
        let mut page = Page::new(&format!("{REVERSED};position:relative"), &[LINE, LINE, LINE, UPPER, LOWER]);
        for (scrolled, tops) in [(0., [20., -60., -140., 5., 86.]), (-100., [120., 40., -40., 105., 186.])] {
            page.user_scrolls(scrolled);
            assert_eq!(page.tops(), tops, "absolute, scrolled {scrolled}");
        }
    }
}

/// Both axes at once: a right-to-left page.
#[test]
fn a_reversed_box_in_a_right_to_left_page_starts_at_both_ends() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_environment(false, 1., true, "ar");
        let root = doc.root;
        let scroll = add(&mut doc, root, Tag::View, &format!("{SIZE};{REVERSED}"));
        let item = add(&mut doc, scroll, Tag::View, "width:600px;height:240px;flex-shrink:0");
        doc.commit(400., 300.);
        let place = |doc: &MockDoc| {
            let (it, port) = (doc.node_rect(item), doc.node_rect(scroll));
            (it.x - port.x, it.y - port.y)
        };
        assert_eq!((place(&doc), (*scroll).scroll_x, (*scroll).scroll_y), ((-400., -140.), 400., 140.));
        doc.scroll_to(scroll, -100., -50., false);
        assert_eq!(place(&doc), (-300., -90.));
        doc.scroll_to(scroll, -9999., -9999., false);
        assert_eq!(place(&doc), (0., 0.));
    }
}

/// A page never starts at its lower end: its `scrollTop` is 0 at the top, also when the content is reversed.
#[test]
fn a_reversed_page_starts_at_its_top() {
    unsafe {
        for (height, range, start, end) in [
            ("auto", 300., [400., 200., 0.], [100., -100., -300.]),
            ("100%", 0., [100., -100., -300.], [100., -100., -300.]),
        ] {
            let mut doc = mock_doc();
            doc.load_stylesheet(&format!(
                "html, body, #root {{ height: {height}; margin: 0 }} #root {{ display: flex; flex-direction: column-reverse }}"
            ));
            let root = doc.root;
            let lines = [0; 3].map(|_| add(&mut doc, root, Tag::View, "width:100px;height:200px;flex-shrink:0"));
            let tops = |doc: &MockDoc| lines.map(|line| doc.node_rect(line).y);
            doc.commit(400., 300.);
            assert_eq!((doc.node_scroll_metrics(root).1.1, tops(&doc)), (range, start), "height {height}");
            for (to, places) in [(-9999., start), (9999., end)] {
                doc.scroll_to(root, 0., to, false);
                doc.commit(400., 300.);
                assert_eq!(tops(&doc), places, "height {height}, scrollTo {to}");
            }
        }
    }
}

/// The keyboard takes room: what stands at the lower edge stays there, and a focused field that would leave comes into view.
#[test]
fn the_focused_field_stays_in_view_when_the_keyboard_opens() {
    unsafe {
        for (scrolled, top, stays) in [(0., 1900., true), (-200., 1700., true), (0., 1240., false)] {
            let mut doc = mock_doc();
            let root = doc.root;
            let around = add(&mut doc, root, Tag::View, "height:800px;flex-shrink:0");
            let scroll = add(&mut doc, around, Tag::ScrollView,
                "position:relative;flex:1;min-height:0;width:200px;flex-direction:column-reverse");
            let content = add(&mut doc, scroll, Tag::View, "position:relative;width:200px;height:2000px;flex-shrink:0");
            let field = add(&mut doc, content, Tag::TextInput,
                &format!("position:absolute;box-sizing:border-box;height:40px;width:100px;top:{top}px;left:0"));
            doc.commit(400., 800.);
            doc.focus_node(field, true);
            // The focus changes a style, so the scroll waits for a commit.
            assert!(doc.scroll_to(scroll, 0., scrolled, false), "it waits");
            doc.commit(400., 800.);
            let place = |doc: &MockDoc, node| doc.node_rect(node).y - doc.node_rect(scroll).y;
            assert_eq!((place(&doc, content), place(&doc, field)), (-1200. - scrolled, top - 1200. - scrolled), "before, a field at {top}");
            // 2 will show, 4 moves, 1 is shown.
            for (phase, height) in [(2, 0.), (4, 150.), (1, 300.)] {
                let progress = height / 300.;
                doc.keyboard_frame(KeyboardFrame { height, phase, progress, target: 300., visible: true, ..Default::default() });
            }
            doc.set_attr(around, "style", Some("height:500px;flex-shrink:0"));
            doc.commit(400., 800.);
            let (field, content) = (place(&doc, field), place(&doc, content));
            assert!(field >= 0. && field + 40. <= 500., "a field at {top} is at {field}");
            if stays { assert_eq!(content, -1500. - scrolled, "scrolled {scrolled}: the lower edge stands still") }
        }
    }
}

/// A `KeyboardAwareScrollView` goes back to the `scrollTop` that it had before the keyboard, also when its range is another
/// one by then: the keyboard adds its height at the lower end, and content can come while it is open.
#[test]
fn the_box_goes_back_to_its_scroll_top_when_the_keyboard_closes() {
    // See `KeyboardFrame` and `scroll_to_focus`.
    const HIDDEN: u8 = 0;
    const SHOWN: u8 = 1;
    const WILL_SHOW: u8 = 2;
    const WILL_HIDE: u8 = 3;
    const MOVE: u8 = 4;
    const REVEAL: f32 = 0.;
    const RESTORE: f32 = 2.;
    let frame = |phase, height: f64| {
        let target = if phase == WILL_HIDE || phase == HIDDEN { 0. } else { 300. };
        KeyboardFrame { height, phase, progress: height / 300., target, visible: height > 0., ..Default::default() }
    };
    let (mut wrong, mut tried) = (Vec::new(), 0);
    for (flow, before) in [("column", 300.), ("column-reverse", -100.)] {
        for grown in [1200, 1400] {
            for end in ["it stays open", "it closes at once", "it moves out"] {
                unsafe {
                    let mut doc = mock_doc();
                    let root = doc.root;
                    let scroll = add(&mut doc, root, Tag::ScrollView,
                        &format!("position:relative;height:800px;width:200px;flex-shrink:0;flex-direction:{flow}"));
                    let content = add(&mut doc, scroll, Tag::View, "position:relative;width:200px;flex-shrink:0");
                    let tall = add(&mut doc, content, Tag::View, "width:200px;height:1200px;flex-shrink:0");
                    let field = add(&mut doc, content, Tag::TextInput,
                        "position:absolute;box-sizing:border-box;height:40px;width:100px;top:900px;left:0");
                    doc.bind_keyboard(content, 6, 0., 0.);
                    doc.commit(400., 800.);
                    doc.focus_node(field, true);
                    doc.scroll_to(scroll, 0., before, false);
                    doc.commit(400., 800.);
                    // The keyboard comes up to 500, and the field ends at 640.
                    assert_eq!((doc.scroll_offset(scroll).1, doc.node_rect(field).y), (before, 600.), "{flow}");
                    doc.keyboard_frame(frame(WILL_SHOW, 0.));
                    doc.scroll_to_focus(scroll, 0., REVEAL);
                    doc.keyboard_frame(frame(MOVE, 150.));
                    doc.keyboard_frame(frame(SHOWN, 300.));
                    doc.scroll_to_focus(scroll, 0., REVEAL);
                    let shown = doc.node_rect(field).y;
                    assert!((0. ..=460.).contains(&shown), "{flow}: the field is at {shown}");
                    doc.set_attr(tall, "style", Some(&format!("width:200px;height:{grown}px;flex-shrink:0")));
                    doc.commit(400., 800.);
                    match end {
                        "it stays open" => doc.scroll_to_focus(scroll, 0., RESTORE),
                        "it closes at once" => {
                            doc.keyboard_frame(frame(HIDDEN, 0.));
                            doc.scroll_to_focus(scroll, 0., RESTORE);
                        }
                        _ => {
                            doc.keyboard_frame(frame(WILL_HIDE, 300.));
                            doc.scroll_to_focus(scroll, 0., RESTORE);
                            let (from, at) = (doc.scroll_offset(scroll).1, doc.node_rect(field).y);
                            doc.keyboard_frame(frame(MOVE, 150.));
                            let (moved, half) = (doc.node_rect(field).y - at, (from - before) / 2.);
                            if (moved - half).abs() > 0.01 {
                                wrong.push(format!("{flow}, {grown}, half way: moved by {moved}, not {half}"));
                            }
                            doc.keyboard_frame(frame(HIDDEN, 0.));
                            doc.scroll_to_focus(scroll, 0., RESTORE);
                        }
                    }
                    tried += 1;
                    let is = doc.scroll_offset(scroll).1;
                    if is != before {
                        wrong.push(format!("{flow}, {grown}, {end}: {is}, not {before}"));
                    }
                }
            }
        }
    }
    assert_eq!(tried, 12);
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// The app changes a style of a box, or makes the box, and scrolls it in one event. After the commit it stands where Chromium
/// 159.0.8154.6 has it. Until then Chromium already reads that number. Ours is not checked against the styles that wait: a
/// known limit, for only the commit settles them. `scrollLeft` is the number that was asked for, and `scrollTop` is limited
/// by the side that the last layout had.
#[test]
fn a_scroll_in_the_event_of_a_turn_counts_from_the_new_start() {
    const DOWN: &str = "flex-direction:column";
    const UP: &str = "flex-direction:column-reverse";
    const LTR: &str = "flex-direction:row;direction:ltr";
    const RTL: &str = "flex-direction:row;direction:rtl";
    // Before, after, and for each number that the app asks for: what it reads at once, and after the commit.
    type Case = (&'static str, &'static str, [(f32, f32, f32); 4]);
    const CASES: [Case; 8] = [
        (DOWN, UP, [(-50., 0., -50.), (50., 50., 0.), (-999., 0., -140.), (999., 999., 0.)]),
        (UP, DOWN, [(-50., -50., 0.), (50., 0., 50.), (-999., -999., 0.), (999., 0., 140.)]),
        (DOWN, DOWN, [(-50., 0., 0.), (50., 50., 50.), (-999., 0., 0.), (999., 999., 140.)]),
        // A new box.
        ("", UP, [(-50., 0., -50.), (50., 50., 0.), (-999., 0., -140.), (999., 999., 0.)]),
        (LTR, RTL, [(-50., -50., -50.), (50., 50., 0.), (-999., -999., -140.), (999., 999., 0.)]),
        (RTL, LTR, [(-50., -50., 0.), (50., 50., 50.), (-999., -999., 0.), (999., 999., 140.)]),
        (LTR, LTR, [(-50., -50., 0.), (50., 50., 50.), (-999., -999., 0.), (999., 999., 140.)]),
        (RTL, RTL, [(-50., -50., -50.), (50., 50., 0.), (-999., -999., -140.), (999., 999., 0.)]),
    ];
    unsafe {
        let (mut wrong, mut tried) = (Vec::new(), 0);
        for (before, after, asks) in CASES {
            let sideways = after.contains("row");
            let content = if sideways { "width:340px;height:50px;flex-shrink:0" } else { "width:100px;height:240px;flex-shrink:0" };
            for (asked, at_once, later) in asks {
                let mut doc = mock_doc();
                let root = doc.root;
                let style = |flow: &str, color: &str| format!("{SIZE};overflow:auto;{flow};background-color:{color}");
                let scroll = doc.create_node(Tag::View);
                add(&mut doc, scroll, Tag::View, content);
                if !before.is_empty() {
                    doc.set_attr(scroll, "style", Some(&style(before, "blue")));
                    doc.insert_node(root, scroll, null_mut());
                    doc.commit(400., 300.);
                }
                // Another color, so a style waits also without a turn.
                doc.set_attr(scroll, "style", Some(&style(after, "red")));
                if before.is_empty() {
                    doc.insert_node(root, scroll, null_mut());
                }
                let to = if sideways { (asked, 0.) } else { (0., asked) };
                assert!(doc.scroll_to(scroll, to.0, to.1, false), "it waits");
                let read = |doc: &MockDoc| {
                    let (left, top) = doc.scroll_offset(scroll);
                    if sideways { left } else { top }
                };
                let first = read(&doc);
                doc.commit(400., 300.);
                let is = (first, read(&doc));
                tried += 1;
                if is != (at_once, later) {
                    wrong.push(format!("{before} to {after}, asked for {asked}: {is:?}, not {:?}", (at_once, later)));
                }
            }
        }
        assert_eq!(tried, 32);
        assert!(wrong.is_empty(), "{} of 32:\n{}", wrong.len(), wrong.join("\n"));
    }
}
