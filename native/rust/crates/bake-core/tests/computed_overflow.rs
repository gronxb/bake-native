//! `getComputedStyle(el).overflow`: the values of the two axes, once if they are equal (CSSOM §6.7.2, CSS Overflow 3 §3.1).
//! Chromium answers a box without the property with `visible`, and one that sets one axis with `hidden auto`.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::doc::KeyboardFrame;
use bake_core::gesture::{Gesture, Phase, Recognizers};
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_core::node::Node;
use bake_host::HostCall;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

#[test]
fn the_short_form_of_overflow_has_the_values_of_both_axes() {
    let mut doc = mock_doc();
    let mut wrong = Vec::new();
    for (style, x, y, both) in [
        ("", "visible", "visible", "visible"),
        ("overflow: hidden", "hidden", "hidden", "hidden"),
        ("overflow: auto", "auto", "auto", "auto"),
        ("overflow-x: hidden", "hidden", "auto", "hidden auto"),
        ("overflow-y: hidden", "auto", "hidden", "auto hidden"),
        ("overflow: hidden auto", "hidden", "auto", "hidden auto"),
        ("overflow: scroll", "scroll", "scroll", "scroll"),
        ("overflow: clip", "clip", "clip", "clip"),
        ("overflow-x: clip", "clip", "visible", "clip visible"),
        ("overflow-x: scroll; overflow-y: clip", "scroll", "clip", "scroll clip"),
    ] {
        unsafe {
            let node = doc.create_node(Tag::View);
            doc.set_attr(node, "style", Some(style));
            doc.insert_node(doc.root, node, null_mut());
            doc.commit(390.0, 844.0);
            let read = ["overflowX", "overflowY", "overflow"].map(|prop| doc.computed_style_prop(node, prop));
            if read != [x, y, both] {
                wrong.push(format!("{style}: {read:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// A style object sends a number, which is one for `scroll` and `auto` and one for `clip` and `hidden`. It wins over the
/// stylesheet, so the value of the stylesheet is not the answer then.
#[test]
fn the_value_of_a_stylesheet_is_kept_until_the_element_sets_its_own() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(".box { overflow: clip }");
        let node = doc.create_node(Tag::View);
        doc.set_attr(node, "class", Some("box"));
        doc.insert_node(doc.root, node, null_mut());
        doc.commit(390.0, 844.0);
        assert_eq!(doc.computed_style_prop(node, "overflow"), "clip");
        doc.set_style(node, StyleKey::OverflowX, 2.0, UNIT_POINT);
        doc.set_style(node, StyleKey::OverflowY, 1.0, UNIT_POINT);
        doc.commit(390.0, 844.0);
        assert_eq!(doc.computed_style_prop(node, "overflow"), "auto hidden");
    }
}

/// `overflow: auto` of the user agent, for the elements that scroll. An axis that the app leaves out scrolls. `clip` beside
/// it stays `clip`, see `clip_beside_another_axis_is_that_of_chromium`.
#[test]
fn an_element_that_scrolls_says_so_without_a_style_for_it() {
    let mut wrong = Vec::new();
    for tag in [Tag::ScrollView, Tag::List] {
        for (style, both) in [
            ("", "auto"),
            ("opacity: 1", "auto"),
            ("overflow-x: hidden", "hidden auto"),
            ("overflow-y: clip", "auto clip"),
            ("overflow: clip", "clip"),
            ("overflow: visible", "visible"),
        ] {
            let mut doc = mock_doc();
            unsafe {
                let node = doc.create_node(tag);
                doc.set_attr(node, "style", Some(style));
                doc.insert_node(doc.root, node, null_mut());
                doc.commit(390.0, 844.0);
                let read = doc.computed_style_prop(node, "overflow");
                if read != both {
                    wrong.push(format!("{tag:?} {style}: {read}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// The same with one axis from CSS and the other from the style object. An axis counts as left out only if neither says
/// it, and `visible` beside an axis that scrolls is `auto`, whichever of the two said it (CSS Overflow 3 §3.1).
#[test]
fn css_and_the_style_object_say_one_axis_each() {
    const VISIBLE: f64 = 0.;
    const AUTO: f64 = 2.;
    let mut wrong = Vec::new();
    for tag in [Tag::ScrollView, Tag::List] {
        for (css_axis, own_axis, own) in [("x", "y", StyleKey::OverflowY), ("y", "x", StyleKey::OverflowX)] {
            for (css, value, want) in [
                ("overflow-AXIS: visible", VISIBLE, ["visible", "visible"]),
                ("overflow-AXIS: visible", AUTO, ["auto", "auto"]),
                ("overflow-AXIS: auto", VISIBLE, ["auto", "auto"]),
                ("overflow-AXIS: hidden", AUTO, ["hidden", "auto"]),
                // Only the style object says something, without any CSS and with CSS for something else.
                ("", VISIBLE, ["auto", "auto"]),
                ("opacity: 1", VISIBLE, ["auto", "auto"]),
            ] {
                let mut doc = mock_doc();
                unsafe {
                    let node = doc.create_node(tag);
                    let css = css.replace("AXIS", css_axis);
                    if !css.is_empty() {
                        doc.load_stylesheet(&format!(".box {{ {css} }}"));
                        doc.set_attr(node, "class", Some("box"));
                    }
                    doc.set_style(node, own, value, UNIT_POINT);
                    doc.insert_node(doc.root, node, null_mut());
                    doc.commit(390.0, 844.0);
                    let read = [css_axis, own_axis].map(|axis| doc.computed_style_prop(node, &format!("overflow-{axis}")));
                    if read != want {
                        wrong.push(format!("{tag:?} {css:?}, own overflow-{own_axis} {value}: {read:?}, not {want:?}"));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// BakeNative follows Chromium here, not the standard: CSS Overflow 3 §3.1 turns `clip` beside `auto`, `scroll` or `hidden`
/// into `hidden`, and Chromium 159.0.8154.6 keeps `clip`. That axis has no scroll range then, so neither a finger nor a
/// script moves it. All values are measured there, in a box of 100 x 100 with content of 300 x 250.
#[test]
fn clip_beside_another_axis_is_that_of_chromium() {
    // The value, which is set and computed, then `scrollLeft` and `scrollTop` after `scrollTo` past the far end, then
    // whether a finger scrolls along x and along y.
    let chromium = [
        ("auto clip", (200., 0.), (true, false)),
        ("clip auto", (0., 150.), (false, true)),
        ("scroll clip", (200., 0.), (true, false)),
        ("clip scroll", (0., 150.), (false, true)),
        ("hidden clip", (200., 0.), (false, false)),
        ("clip hidden", (0., 150.), (false, false)),
        ("visible clip", (0., 0.), (false, false)),
        ("clip visible", (0., 0.), (false, false)),
        ("clip", (0., 0.), (false, false)),
    ];
    let mut wrong = Vec::new();
    for (overflow, end, touch) in chromium {
        // Right to left, the content starts at the right end of the box and `scrollLeft` goes below zero.
        for (direction, left, sign) in [("ltr", 0., 1.), ("rtl", -200., -1.)] {
            unsafe {
                let mut doc = mock_doc();
                let node = doc.create_node(Tag::View);
                let style = format!("overflow: {overflow}; direction: {direction}; width: 100px; height: 100px; flex-shrink: 0");
                doc.set_attr(node, "style", Some(&style));
                doc.insert_node(doc.root, node, null_mut());
                let content = doc.create_node(Tag::View);
                doc.set_attr(content, "style", Some("width: 300px; height: 250px; flex-shrink: 0"));
                doc.insert_node(node, content, null_mut());
                doc.commit(390.0, 844.0);

                let value = doc.computed_style_prop(node, "overflow");
                let at = doc.node_rect(node);
                let place = doc.node_rect(content);
                let place = (place.x - at.x, place.y - at.y);
                let size = doc.node_scroll_metrics(node).0;
                let drags = [(-40., 0.), (0., -40.)].map(|(x, y)| {
                    let from = (at.x + 50., at.y + 50.);
                    let options = Recognizers { slop: 5., long_press_ms: None, pan: true, pinch: false };
                    doc.gesture_down(7, from, 1, options);
                    let moved = doc.gesture_event(7, Phase::Move, (from.0 + x, from.1 + y), 2);
                    doc.gesture_event(7, Phase::Up, (from.0 + x, from.1 + y), 3);
                    moved.is_some_and(|(_, gesture)| gesture == Some(Gesture::Scroll))
                });
                // A script cannot scroll a box without an axis that is `auto` or `scroll` in BakeNative yet, and the side
                // of its start is not known. Its range is.
                let reached = if overflow.contains("hidden") {
                    let range = doc.node_scroll_metrics(node).1;
                    (range.0 * sign, range.1)
                } else {
                    if doc.scroll_to(node, 999. * sign, 999., false) {
                        doc.commit(390.0, 844.0);
                    }
                    doc.scroll_offset(node)
                };
                let read = (value.as_str(), place, size, reached, (drags[0], drags[1]));
                let want = (overflow, (left, 0.), (300., 250.), (end.0 * sign, end.1), touch);
                if read != want {
                    wrong.push(format!("{overflow}, {direction}: {read:?}, not {want:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// A box of 100 x 100 with content of 300 x 250. It changes its style with
/// `:active`, as another `class` or `style` attribute runs a layout in any case.
struct Page {
    doc: Box<MockDoc>,
    styles: Vec<String>,
    node: *mut Node,
    content: *mut Node,
}

impl Page {
    /// It has the first one of `styles`, the second one while it is pressed, and can get a third one by its class.
    unsafe fn new(tag: Tag, styles: &[&str]) -> Self {
        let mut doc = mock_doc();
        for (i, style) in styles.iter().enumerate() {
            let selector = [".s0", ".s0:active", ".s2"][i];
            doc.load_stylesheet(&format!("{selector} {{ width: 100px; height: 100px; flex-shrink: 0; {style} }}"));
        }
        let (node, content) = (doc.create_node(tag), doc.create_node(Tag::View));
        doc.insert_node(doc.root, node, null_mut());
        doc.insert_node(node, content, null_mut());
        doc.set_attr(content, "style", Some("width: 300px; height: 250px; flex-shrink: 0"));
        let mut page = Page { doc, styles: styles.iter().map(|&style| style.to_owned()).collect(), node, content };
        page.restyle(styles[0]);
        page
    }

    /// The layouts of this commit, the ranges that the host hears, and the places that it is told to go to.
    unsafe fn restyle(&mut self, style: &str) -> (u64, usize, usize) {
        let layouts = self.doc.layout_runs;
        self.doc.host.scroll_ranges.clear();
        self.doc.host.calls.clear();
        let wanted = self.styles.iter().position(|known| known == style).expect("a style of the page");
        self.doc.set_class_list(self.node, if wanted == 2 { "s2" } else { "s0" });
        self.doc.input.set_active(if wanted == 1 { self.node } else { null_mut() });
        self.doc.commit(390.0, 844.0);
        let told = self.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetScrollTo { .. })).count();
        (self.doc.layout_runs - layouts, self.doc.host.scroll_ranges.len(), told)
    }

    unsafe fn scroll_to(&mut self, to: (f32, f32)) -> (f32, f32) {
        if self.doc.scroll_to(self.node, to.0, to.1, false) {
            self.doc.commit(390.0, 844.0);
        }
        self.doc.scroll_offset(self.node)
    }

    /// `scrollLeft` and `scrollTop`, and where the content is in the box.
    unsafe fn state(&self) -> ((f32, f32), (f32, f32)) {
        let (at, place) = (self.doc.node_rect(self.node), self.doc.node_rect(self.content));
        (self.doc.scroll_offset(self.node), (place.x - at.x, place.y - at.y))
    }
}

/// What a scrolled box shows when its `overflow` changes, in Chromium 159.0.8154.6. An axis that becomes `clip` beside one
/// that scrolls goes back to its start and stays there. A box that does not scroll at all keeps its offset for later.
#[test]
fn an_axis_that_becomes_clip_goes_back_to_its_start() {
    let chromium = [
        // From, to, the offset after it, and the offset when it is `auto` again.
        ("auto", "auto clip", (60., 0.), (60., 0.)),
        ("auto", "clip auto", (0., 70.), (0., 70.)),
        ("auto", "hidden clip", (60., 0.), (60., 0.)),
        ("auto", "clip", (0., 0.), (60., 70.)),
        ("auto", "visible clip", (0., 0.), (60., 70.)),
        // `hidden` and `clip` are one number in the core.
        ("auto hidden", "auto clip", (60., 0.), (60., 0.)),
        ("hidden auto", "clip auto", (0., 70.), (0., 70.)),
        ("auto clip", "auto hidden", (60., 0.), (60., 0.)),
        ("clip auto", "hidden auto", (0., 70.), (0., 70.)),
    ];
    let mut wrong = Vec::new();
    for (from, to, after, back) in chromium {
        for (direction, start, sign) in [("ltr", 0., 1.), ("rtl", -200., -1.)] {
            unsafe {
                let style = |overflow: &str| format!("overflow: {overflow}; direction: {direction}");
                let mut page = Page::new(Tag::View, &[&style(from), &style(to), &style("auto")]);
                page.scroll_to((60. * sign, 70.));
                let want = |(x, y): (f32, f32)| ((x * sign, y), (start - x * sign, -y));
                page.restyle(&style(to));
                let read = page.state();
                page.restyle(&style("auto"));
                let again = page.state();
                if (read, again) != (want(after), want(back)) {
                    wrong.push(format!("{from} to {to}, {direction}: {read:?} and {again:?}, not {:?} and {:?}", want(after), want(back)));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// The range follows at once in both directions, also in a `ScrollView`, which scrolls along an axis without a word.
#[test]
fn the_range_follows_between_hidden_and_clip() {
    unsafe {
        for (tag, hidden, clip, end) in [
            (Tag::View, "overflow: auto hidden", "overflow: auto clip", (200., 0.)),
            (Tag::View, "overflow: hidden auto", "overflow: clip auto", (0., 150.)),
            (Tag::ScrollView, "overflow-y: hidden", "overflow-y: clip", (200., 0.)),
            (Tag::ScrollView, "overflow-x: hidden", "overflow-x: clip", (0., 150.)),
        ] {
            let mut page = Page::new(tag, &[hidden, clip]);
            for (style, end) in [(hidden, (200., 150.)), (clip, end), (hidden, (200., 150.))] {
                page.restyle(style);
                assert_eq!(page.scroll_to((999., 999.)), end, "{tag:?} {style}");
                page.scroll_to((0., 0.));
            }
            // One layout, and one call with the new range. The box is at its start, so nobody is told to go anywhere.
            assert_eq!(page.restyle(clip), (1, 1, 0), "{tag:?} {clip}");
            assert_eq!(page.restyle(hidden), (1, 1, 0), "{tag:?} {hidden}");
        }
        // The range of this box changes too, and its native view has none to hear of.
        let mut page = Page::new(Tag::View, &["overflow: hidden", "overflow: hidden clip"]);
        assert_eq!(page.restyle("overflow: hidden clip"), (1, 0, 0));
    }
}

/// A commit that changes no range runs no layout and tells the host nothing about scrolling, as before.
#[test]
fn clip_costs_nothing_where_no_range_changes() {
    unsafe {
        let mut wrong = Vec::new();
        for (from, to) in [
            ("overflow: auto clip", "overflow: auto clip; opacity: 0.5"),
            ("overflow: auto hidden", "overflow: auto hidden; opacity: 0.5"),
            ("overflow: auto clip", "overflow: scroll clip"),
            ("overflow: visible clip", "overflow: visible clip; opacity: 0.5"),
            ("overflow: clip", "overflow: clip; opacity: 0.5"),
            ("overflow: clip", "overflow: hidden"),
            ("overflow: hidden", "overflow: clip"),
        ] {
            let mut page = Page::new(Tag::View, &[from, to]);
            page.scroll_to((60., 0.));
            let cost = page.restyle(to);
            if cost != (0, 0, 0) {
                wrong.push(format!("{from} to {to}: {cost:?}"));
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }
}

/// The keyboard brings the focused field of a shorter box into view, and not along a clipped axis.
#[test]
fn the_keyboard_does_not_move_a_clipped_axis() {
    unsafe {
        for (overflow, moves) in [("auto", true), ("auto clip", false)] {
            let mut page = Page::new(Tag::View, &[""]);
            let (node, doc) = (page.node, &mut page.doc);
            let style = |height: u32| format!("overflow: {overflow}; width: 200px; height: {height}px; flex-shrink: 0");
            doc.set_attr(node, "style", Some(&style(800)));
            doc.set_attr(page.content, "style", Some("position: relative; width: 600px; height: 2000px; flex-shrink: 0"));
            let field = doc.create_node(Tag::TextInput);
            doc.set_attr(field, "style", Some("position: absolute; top: 740px; left: 0; width: 100px; height: 40px"));
            doc.insert_node(page.content, field, null_mut());
            doc.commit(400., 800.);
            doc.focus_node(field, true);
            for (phase, height) in [(2, 0.), (4, 150.), (1, 300.)] {
                let progress = height / 300.;
                doc.keyboard_frame(KeyboardFrame { height, phase, progress, target: 300., visible: true, ..Default::default() });
            }
            doc.set_attr(node, "style", Some(&style(500)));
            doc.commit(400., 800.);
            assert_eq!(doc.scroll_offset(node).1 > 0., moves, "{overflow}: {:?}", doc.scroll_offset(node));
        }
    }
}
