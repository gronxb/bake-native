//! An inline value of an inherited property reaches the elements inside, as one from a class does (#1170).
//!
//! The expected values are `getComputedStyle(child)` in Chromium 159.0.8154.6 for a parent with the value in its
//! `style`: a child with a class, one without, one with `inherit` or `unset`, and a grandchild have the parent's
//! value; a child with its own value has that one, and one with `initial` has the initial value.
//! `ViewRef` sets the transform and the opacity only, and neither is inherited.
//! The presses are `document.elementFromPoint` on the same page.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::node::Node;
use bake_core::style::InheritedStyle;
use bake_core::style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use bake_host::HostCall;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// Counts the allocations of the test thread that asks for it.
struct CountAllocations;
thread_local! {
    static ALLOCATIONS: Cell<Option<usize>> = const { Cell::new(None) };
}
#[global_allocator]
static ALLOCATOR: CountAllocations = CountAllocations;

// SAFETY: both operations forward the original pointer and layout to System.
unsafe impl GlobalAlloc for CountAllocations {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        ALLOCATIONS.with(|count| count.set(count.get().map(|n| n + 1)));
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        System.dealloc(ptr, layout);
    }
}

/// One property with keywords, each with its number in the typed style. The first is the initial value.
struct Keywords {
    key: StyleKey,
    css: &'static str,
    values: &'static [(&'static str, u8)],
    get: fn(&InheritedStyle) -> u8,
}

const PROPERTIES: [Keywords; 7] = [
    Keywords {
        key: StyleKey::PointerEvents,
        css: "pointer-events",
        values: &[("auto", 0), ("none", 1)],
        get: |i| i.pointer_events,
    },
    Keywords {
        key: StyleKey::Visibility,
        css: "visibility",
        values: &[("visible", 0), ("hidden", 1)],
        get: |i| i.visibility,
    },
    Keywords {
        key: StyleKey::WhiteSpace,
        css: "white-space",
        values: &[("normal", 0), ("nowrap", 1), ("pre", 2), ("pre-wrap", 3), ("pre-line", 4)],
        get: |i| i.white_space,
    },
    Keywords {
        key: StyleKey::WordBreak,
        css: "word-break",
        values: &[("normal", 0), ("break-all", 1), ("keep-all", 2)],
        get: |i| i.word_break,
    },
    Keywords {
        key: StyleKey::OverflowWrap,
        css: "overflow-wrap",
        values: &[("normal", 0), ("break-word", 1), ("anywhere", 2)],
        get: |i| i.overflow_wrap,
    },
    Keywords {
        key: StyleKey::TextTransform,
        css: "text-transform",
        values: &[("none", 0), ("uppercase", 1), ("lowercase", 2), ("capitalize", 3)],
        get: |i| i.text_transform,
    },
    Keywords {
        key: StyleKey::Cursor,
        css: "cursor",
        values: &[("auto", 0), ("pointer", 1), ("text", 2), ("not-allowed", 3)],
        get: |i| i.cursor,
    },
];

unsafe fn append(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let node = doc.create_node(tag);
    if !class.is_empty() {
        doc.set_class_list(node, class);
    }
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn text(doc: &mut MockDoc, parent: *mut Node, class: &str) -> *mut Node {
    let node = append(doc, parent, Tag::Text, class);
    doc.set_text(node, "Type");
    node
}

/// What a child of the parent with the inline value has.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Child {
    Class,
    NoClass,
    OwnClass,
    /// An inline value of another property.
    OtherInline,
    OwnInline,
    Inherit,
    Unset,
    Initial,
    Grandchild,
}
const CHILDREN: [Child; 9] = [
    Child::Class,
    Child::NoClass,
    Child::OwnClass,
    Child::OtherInline,
    Child::OwnInline,
    Child::Inherit,
    Child::Unset,
    Child::Initial,
    Child::Grandchild,
];

/// The children that do not have Chromium's value when `parent` computes to `value`.
unsafe fn wrong(p: &Keywords, children: &[*mut Node; 9], value: u8, own: u8, when: &str) -> Vec<String> {
    let mut out = Vec::new();
    for (kind, &node) in CHILDREN.iter().zip(children) {
        let expected = match kind {
            Child::OwnClass | Child::OwnInline => own,
            Child::Initial => 0,
            _ => value,
        };
        let got = (p.get)(&(*node).computed.inherited);
        if got != expected {
            out.push(format!("{} {when}: {kind:?} has {got}, Chromium {expected}", p.css));
        }
    }
    out
}

#[test]
fn children_have_the_inline_value_of_their_parent() {
    let mut all = Vec::new();
    for p in &PROPERTIES {
        for tag in [Tag::View, Tag::Text] {
            for (i, &(name, value)) in p.values.iter().enumerate().skip(1) {
                // Another value than the parent's.
                let (own_name, own) = p.values[(i + 1) % p.values.len()];
                unsafe {
                    let mut doc = mock_doc();
                    doc.load_stylesheet(&format!(
                        ".other {{ width: 24px }} .own {{ {0}: {own_name} }} .value {{ {0}: {name} }}",
                        p.css
                    ));
                    let root = doc.root;
                    let parent = append(&mut doc, root, Tag::View, "");
                    doc.set_style(parent, p.key, f64::from(value), UNIT_POINT);
                    let children = CHILDREN.map(|kind| {
                        let wide = match kind {
                            Child::Inherit => "inherit",
                            Child::Unset => "unset",
                            Child::Initial => "initial",
                            _ => "",
                        };
                        let class = match kind {
                            Child::Class => "other",
                            Child::OwnClass => "own",
                            _ => "",
                        };
                        let holder = if kind == Child::Grandchild {
                            append(&mut doc, parent, Tag::View, "other")
                        } else {
                            parent
                        };
                        let node = append(&mut doc, holder, tag, class);
                        match kind {
                            Child::OtherInline => doc.set_style(node, StyleKey::Width, 24., UNIT_POINT),
                            Child::OwnInline => doc.set_style(node, p.key, f64::from(own), UNIT_POINT),
                            _ => {}
                        }
                        if !wide.is_empty() {
                            doc.set_attr(node, "style", Some(&format!("{}: {wide}", p.css)));
                        }
                        node
                    });
                    doc.commit(400., 800.);
                    all.extend(wrong(p, &children, value, own, &format!("{tag:?} {name}")));
                    for &(later, value) in p.values {
                        doc.set_style(parent, p.key, f64::from(value), UNIT_POINT);
                        doc.commit(400., 800.);
                        all.extend(wrong(p, &children, value, own, &format!("{tag:?} {name}, later {later}")));
                    }
                    doc.set_style(parent, p.key, f64::from(value), UNIT_POINT);
                    doc.commit(400., 800.);
                    doc.set_style(parent, p.key, 0., UNIT_UNSET);
                    doc.commit(400., 800.);
                    all.extend(wrong(p, &children, 0, own, &format!("{tag:?} {name}, removed")));
                    // From a class, which always worked.
                    doc.set_class_list(parent, "value");
                    doc.commit(400., 800.);
                    all.extend(wrong(p, &children, value, own, &format!("{tag:?} {name} from a class")));
                }
            }
        }
    }
    assert!(all.is_empty(), "{} wrong:\n{}", all.len(), all.join("\n"));
}

/// The other inherited properties an inline style can set: the children have all they get from a class.
#[test]
fn children_inherit_the_other_inline_values_as_from_a_class() {
    let cases = [
        (StyleKey::Direction, 1., "direction: rtl"),
        (StyleKey::Color, f64::from(0xff01_0203u32), "color: #010203"),
        (StyleKey::FontSize, 30., "font-size: 30px"),
        (StyleKey::FontWeight, 700., "font-weight: 700"),
        (StyleKey::FontStyle, 1., "font-style: italic"),
        (StyleKey::LineHeight, 50., "line-height: 50px"),
        (StyleKey::LetterSpacing, 3., "letter-spacing: 3px"),
        (StyleKey::TextAlign, 1., "text-align: center"),
    ];
    for (key, value, css) in cases {
        unsafe {
            let inherited = |inline: bool| {
                let mut doc = mock_doc();
                doc.load_stylesheet(&format!(".other {{ width: 24px }} .value {{ {css} }}"));
                let root = doc.root;
                let parent = append(&mut doc, root, Tag::View, if inline { "" } else { "value" });
                if inline {
                    doc.set_style(parent, key, value, UNIT_POINT);
                }
                let child = text(&mut doc, parent, "other");
                let holder = append(&mut doc, parent, Tag::View, "");
                let grandchild = text(&mut doc, holder, "");
                doc.commit(400., 800.);
                [child, grandchild].map(|node| (*node).computed.inherited)
            };
            assert_eq!(inherited(true), inherited(false), "{css}");
        }
    }
}

/// The parent's inline value is the one its children get, not the one it would have inherited itself.
#[test]
fn an_inline_initial_value_ends_what_a_class_above_gave() {
    let mut all = Vec::new();
    for p in &PROPERTIES {
        for &(name, _) in &p.values[1..] {
            unsafe {
                let mut doc = mock_doc();
                doc.load_stylesheet(&format!(".outer {{ {}: {name} }}", p.css));
                let root = doc.root;
                let outer = append(&mut doc, root, Tag::View, "outer");
                let parent = append(&mut doc, outer, Tag::View, "");
                doc.set_style(parent, p.key, 0., UNIT_POINT);
                let child = text(&mut doc, parent, "");
                doc.commit(400., 800.);
                let got = (p.get)(&(*child).computed.inherited);
                if got != 0 {
                    all.push(format!("{} under {name}: {got}", p.css));
                }
            }
        }
    }
    assert!(all.is_empty(), "{}", all.join("\n"));
}

/// `white-space` is a shorthand, so an inline `normal` also ends `text-wrap: nowrap` of a class.
#[test]
fn an_inline_white_space_resets_text_wrap_for_the_children() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(".nowrap { text-wrap: nowrap }");
        let root = doc.root;
        let parent = append(&mut doc, root, Tag::View, "nowrap");
        let child = text(&mut doc, parent, "");
        doc.commit(400., 800.);
        assert_eq!((*child).computed.inherited.white_space, 1, "from the class");
        doc.set_style(parent, StyleKey::WhiteSpace, 0., UNIT_POINT);
        doc.commit(400., 800.);
        assert_eq!((*child).computed.inherited.white_space, 0, "after the inline value");
    }
}

const PRESS_CSS: &str = "
    .stage { position: absolute; left: 40px; top: 30px; width: 48px; height: 48px }
    .button { width: 48px; height: 48px } .icon { width: 24px; height: 24px } .on { pointer-events: auto }";

/// A button with a layer over it, and a small icon in the layer: `[button, layer, icon]`.
unsafe fn covered_button(doc: &mut MockDoc) -> [*mut Node; 3] {
    doc.load_stylesheet(PRESS_CSS);
    let root = doc.root;
    let stage = append(doc, root, Tag::View, "stage");
    let button = append(doc, stage, Tag::View, "button");
    let layer = append(doc, stage, Tag::View, "");
    doc.set_style(layer, StyleKey::Position, 1., UNIT_POINT);
    for side in [StyleKey::Top, StyleKey::Right, StyleKey::Bottom, StyleKey::Left] {
        doc.set_style(layer, side, 0., UNIT_POINT);
    }
    let icon = append(doc, layer, Tag::View, "icon");
    [button, layer, icon]
}

/// What a press on the icon and one beside it, on the layer, reach.
unsafe fn presses(doc: &mut MockDoc) -> [*mut Node; 2] {
    doc.commit(400., 800.);
    [doc.hit_test(45., 35.), doc.hit_test(80., 70.)]
}

#[test]
fn a_press_goes_through_a_layer_and_what_is_in_it() {
    unsafe {
        let mut doc = mock_doc();
        let [button, layer, icon] = covered_button(&mut doc);
        assert_eq!(presses(&mut doc), [icon, layer], "no value");
        doc.set_style(layer, StyleKey::PointerEvents, 1., UNIT_POINT);
        assert_eq!(presses(&mut doc), [button, button], "none");
        doc.set_class_list(icon, "icon on");
        assert_eq!(presses(&mut doc), [icon, button], "the icon has its own auto");
        doc.set_class_list(icon, "icon");
        doc.set_style(layer, StyleKey::PointerEvents, 0., UNIT_POINT);
        assert_eq!(presses(&mut doc), [icon, layer], "changed to auto");
        doc.set_style(layer, StyleKey::PointerEvents, 1., UNIT_POINT);
        doc.commit(400., 800.);
        doc.set_style(layer, StyleKey::PointerEvents, 0., UNIT_UNSET);
        assert_eq!(presses(&mut doc), [icon, layer], "removed");
    }
}

/// `box-none` and `box-only` are no CSS values: they speak about the element itself, and its children keep
/// what the stylesheet gives them.
#[test]
fn the_children_of_box_none_can_still_be_pressed() {
    unsafe {
        let mut doc = mock_doc();
        let [button, layer, icon] = covered_button(&mut doc);
        doc.set_style(layer, StyleKey::PointerEvents, 2., UNIT_POINT);
        assert_eq!(presses(&mut doc), [icon, button], "box-none");
        doc.set_class_list(icon, "");
        doc.set_style(icon, StyleKey::Width, 24., UNIT_POINT);
        doc.set_style(icon, StyleKey::Height, 24., UNIT_POINT);
        assert_eq!(presses(&mut doc), [icon, button], "box-none, a child without a class");
        doc.set_style(layer, StyleKey::PointerEvents, 3., UNIT_POINT);
        assert_eq!(presses(&mut doc), [layer, layer], "box-only");
    }
}

/// None of the three changes a size, so none may lay out or measure anything. The core decides what a press
/// reaches and which cursor shows, so a new cursor tells the host nothing.
#[test]
fn a_new_value_that_changes_no_size_starts_no_layout() {
    for p in PROPERTIES.iter().filter(|p| matches!(p.css, "pointer-events" | "visibility" | "cursor")) {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet(".other { padding: 1px }");
            let root = doc.root;
            let parent = append(&mut doc, root, Tag::View, "");
            let child = append(&mut doc, parent, Tag::View, "other");
            let label = text(&mut doc, child, "other");
            doc.commit(400., 800.);
            for value in [1u8, 0, 1] {
                doc.host.calls.clear();
                doc.set_style(parent, p.key, f64::from(value), UNIT_POINT);
                let stats = doc.commit(400., 800.);
                for node in [child, label] {
                    assert_eq!((p.get)(&(*node).computed.inherited), value, "{} arrives", p.css);
                }
                assert_eq!(stats.layout_ms, 0., "{} {value} lays nothing out", p.css);
                let calls: Vec<_> = doc.host.calls.iter().filter(|c| !matches!(c, HostCall::OnCommitEnd)).collect();
                let costly = calls
                    .iter()
                    .filter(|c| p.css == "cursor" || matches!(c, HostCall::MeasureText { .. } | HostCall::SetFrame { .. }))
                    .count();
                assert_eq!(costly, 0, "{} {value}: {calls:?}", p.css);
            }
        }
    }
}

/// Which change of the parent is counted.
#[derive(Clone, Copy, Debug)]
enum Change {
    /// `pointer-events: none` from a class.
    Class,
    /// `pointer-events: none` inline.
    Inline,
    /// Another inline value, with this inline `pointer-events` before and after it.
    OpacityWith(Option<u8>),
}

/// The allocations of the commit with `change` for a parent of `count` children.
unsafe fn allocations(change: Change, count: usize) -> usize {
    let mut doc = mock_doc();
    doc.load_stylesheet(".other { height: 1px } .none { pointer-events: none }");
    let root = doc.root;
    let parent = append(&mut doc, root, Tag::View, "");
    for _ in 0..count {
        append(&mut doc, parent, Tag::View, "other");
    }
    if let Change::OpacityWith(Some(value)) = change {
        doc.set_style(parent, StyleKey::PointerEvents, f64::from(value), UNIT_POINT);
    }
    let mut apply = |on: bool| {
        match change {
            Change::Class => doc.set_class_list(parent, if on { "none" } else { "" }),
            Change::Inline => doc.set_style(parent, StyleKey::PointerEvents, f64::from(u8::from(on)), UNIT_POINT),
            Change::OpacityWith(_) => {
                doc.set_style(parent, StyleKey::Opacity, if on { 0.5 } else { 0.75 }, UNIT_POINT);
            }
        }
        doc.host.calls.clear();
        doc.commit(400., 800.);
    };
    // Every buffer has its size and every rule was matched once.
    for on in [false, true, false, true, false] {
        apply(on);
    }
    ALLOCATIONS.with(|n| n.set(Some(0)));
    apply(true);
    ALLOCATIONS.with(|n| n.take()).expect("counted")
}

#[test]
fn a_child_costs_no_more_than_under_a_class() {
    unsafe {
        let per_child = |change| (allocations(change, 220) as f64 - allocations(change, 20) as f64) / 200.;
        let (class, inline) = (per_child(Change::Class), per_child(Change::Inline));
        println!("allocations per child: class {class}, inline {inline}");
        println!("with 20 children: class {}, inline {}", allocations(Change::Class, 20), allocations(Change::Inline, 20));
        assert!(inline <= class + 0.05, "inline {inline}, class {class}");
    }
}

#[test]
fn a_parent_without_a_new_value_for_its_children_costs_nothing_more() {
    unsafe {
        let plain = allocations(Change::OpacityWith(None), 20);
        let none = allocations(Change::OpacityWith(Some(1)), 20);
        println!("another inline value: {plain} without pointer-events, {none} with `none`");
        assert_eq!(allocations(Change::OpacityWith(None), 220), plain, "no child is restyled");
        assert_eq!(allocations(Change::OpacityWith(Some(0)), 20), plain, "`auto` is what the children have already");
        assert_eq!(allocations(Change::OpacityWith(Some(1)), 220), none, "one copy, however many children");
    }
}
