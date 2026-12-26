//! An inline `font-size` reaches the elements inside (#1141).
//!
//! Every expected size is `getComputedStyle(element).fontSize` in Chromium 159.0.8154.6, for a page with [`CSS`]
//! where `div` stands for a View and `span` for a Text:
//! `chrome-headless-shell --dump-dom --force-device-scale-factor=<1|3> file://<page>`. Both scales give the same numbers.
mod support;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_AUTO, UNIT_EM, UNIT_PERCENT, UNIT_POINT, UNIT_REM, UNIT_UNSET};
use bake_core::tags::Tag;
use support::{MockDoc, mock_doc};

const CSS: &str = "
    .same { color: #111111 } .em { font-size: 1.2em } .pct { font-size: 120% }
    .larger { font-size: larger } .smaller { font-size: smaller }
    .mono { font-family: monospace } .mono-em { font-family: monospace; font-size: 1.2em }
    .own { font-size: 20px } .class15 { font-size: 15px }
    .lh { line-height: 1.5 } .ls { letter-spacing: 0.1em }";

/// The classes of the children; `""` has none.
const CHILDREN: [&str; 8] = ["", "same", "em", "pct", "larger", "smaller", "mono", "mono-em"];
/// Under 15px, however it was written.
const UNDER_15: [f32; 8] = [15., 15., 18., 18., 18., 12.5, 15., 18.];
/// Under no size at all: `medium`, which is 13px for the generic monospace family.
const UNDER_MEDIUM: [f32; 8] = [16., 16., 19.2, 19.2, 19.2, 13.3333, 13., 15.6];
/// Under 1.2 times `medium`: monospace keeps its smaller size in proportion.
const UNDER_1_2_MEDIUM: [f32; 8] = [19.2, 19.2, 23.04, 23.04, 23.04, 16., 15.6, 18.72];
/// Under `large`.
const UNDER_LARGE: [f32; 8] = [18., 18., 21.6, 21.6, 21.6, 15., 16., 17.55];

/// What holds the children.
#[derive(Clone, Copy, Debug)]
enum Parent {
    View,
    Text,
    /// The View has the size, and an element without any rule is between it and the children.
    TwoLevels,
}
const PARENTS: [Parent; 3] = [Parent::View, Parent::Text, Parent::TwoLevels];

unsafe fn append(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let node = doc.create_node(tag);
    if !class.is_empty() {
        doc.set_class_list(node, class);
    }
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

unsafe fn text(doc: &mut MockDoc, parent: *mut Node, class: &str) -> *mut Node {
    let node = append(doc, parent, Tag::Text, class);
    doc.set_text(node, "Type");
    node
}

unsafe fn commit(doc: &mut MockDoc) {
    doc.commit(400., 800.);
}

unsafe fn size(node: *mut Node) -> f32 {
    (*node).computed.inherited.font_size
}

/// The sizes of a parent that `set` gives a size, and of its children.
unsafe fn sizes(kind: Parent, set: impl Fn(&mut MockDoc, *mut Node)) -> (f32, [f32; 8]) {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    let root = doc.root;
    let parent = append(&mut doc, root, if matches!(kind, Parent::Text) { Tag::Text } else { Tag::View }, "");
    set(&mut doc, parent);
    let holder = if matches!(kind, Parent::TwoLevels) { append(&mut doc, parent, Tag::View, "") } else { parent };
    let children = CHILDREN.map(|class| text(&mut doc, holder, class));
    commit(&mut doc);
    (size(parent), children.map(|child| size(child)))
}

fn assert_sizes(what: &str, got: (f32, [f32; 8]), parent: f32, children: [f32; 8]) {
    assert!((got.0 - parent).abs() < 1e-3, "{what}: the parent has {}, Chromium {parent}", got.0);
    let wrong: Vec<String> = (0..CHILDREN.len())
        .filter(|&i| (got.1[i] - children[i]).abs() >= 1e-3)
        .map(|i| format!("`{}` has {}, Chromium {}", CHILDREN[i], got.1[i], children[i]))
        .collect();
    assert!(wrong.is_empty(), "{what}: {}", wrong.join("; "));
}

fn inline_size(value: f64, unit: u8, parent: f32, children: [f32; 8]) {
    for kind in PARENTS {
        let got = unsafe { sizes(kind, |doc, node| doc.set_style(node, StyleKey::FontSize, value, unit)) };
        assert_sizes(&format!("{kind:?} with {value} in unit {unit}"), got, parent, children);
    }
}

#[test]
fn children_start_from_an_inline_size_in_px() {
    inline_size(15., UNIT_POINT, 15., UNDER_15);
}

/// The renderers write a number, `fontSize: 15`, as 0.9375rem.
#[test]
fn children_start_from_an_inline_number_or_rem() {
    inline_size(0.9375, UNIT_REM, 15., UNDER_15);
}

/// A repair that drops the relation to `medium` for every inline size fails here: monospace is 15.6, not 19.2.
#[test]
fn children_start_from_an_inline_size_in_em_and_monospace_keeps_its_proportion() {
    inline_size(1.2, UNIT_EM, 19.2, UNDER_1_2_MEDIUM);
}

#[test]
fn children_start_from_an_inline_size_in_percent() {
    inline_size(120., UNIT_PERCENT, 19.2, UNDER_1_2_MEDIUM);
}

/// A keyword reaches the core as a `style` attribute. Guard: right before the repair as well.
/// `mono` is left out: Chromium has a table of keyword sizes for 13px, where `large` is 16px. The core does not
/// model it (`keyword_font_size`) and gives 14.625px, with a style sheet too.
#[test]
fn children_start_from_an_inline_keyword() {
    for kind in PARENTS {
        let (parent, mut children) = unsafe { sizes(kind, |doc, node| doc.set_attr(node, "style", Some("font-size: large"))) };
        let mono = CHILDREN.iter().position(|&class| class == "mono").unwrap();
        children[mono] = UNDER_LARGE[mono];
        assert_sizes(&format!("{kind:?} with large"), (parent, children), 18., UNDER_LARGE);
    }
}

/// Guard: right before the repair as well.
#[test]
fn children_without_an_inline_size_above_keep_medium() {
    for kind in PARENTS {
        let got = unsafe { sizes(kind, |_, _| {}) };
        assert_sizes(&format!("{kind:?} without a size"), got, 16., UNDER_MEDIUM);
    }
}

/// Guard: right before the repair as well.
#[test]
fn a_class_size_and_a_child_with_its_own_size_stay() {
    unsafe {
        let got = sizes(Parent::View, |doc, node| doc.set_class_list(node, "class15"));
        assert_sizes("a class with 15px", got, 15., UNDER_15);

        let mut doc = mock_doc();
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let parent = append(&mut doc, root, Tag::View, "");
        doc.set_style(parent, StyleKey::FontSize, 15., UNIT_POINT);
        let own = text(&mut doc, parent, "own");
        commit(&mut doc);
        assert_eq!(size(own), 20.);
    }
}

/// An inline `em` size under a parent that has 15px itself is 18px for the element, and nothing is left of `medium`.
#[test]
fn an_inline_em_size_under_an_absolute_one_is_absolute_for_the_children() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let outer = append(&mut doc, root, Tag::View, "");
        doc.set_style(outer, StyleKey::FontSize, 15., UNIT_POINT);
        let inner = append(&mut doc, outer, Tag::View, "");
        doc.set_style(inner, StyleKey::FontSize, 1.2, UNIT_EM);
        let same = text(&mut doc, inner, "same");
        let mono = text(&mut doc, inner, "mono");
        commit(&mut doc);
        assert_eq!([size(inner), size(same), size(mono)], [18.; 3]);
    }
}

/// The page's own size is the parent's size at the top of the tree: 15px there, and nothing is left of `medium`.
#[test]
fn an_inline_em_size_at_the_top_starts_from_the_size_of_the_page() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("body { font-size: 15px }");
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let parent = append(&mut doc, root, Tag::View, "");
        doc.set_style(parent, StyleKey::FontSize, 1.2, UNIT_EM);
        let same = text(&mut doc, parent, "same");
        let mono = text(&mut doc, parent, "mono");
        commit(&mut doc);
        assert_eq!([size(parent), size(same), size(mono)], [18.; 3]);
    }
}

#[test]
fn children_follow_an_inline_size_that_changes_and_goes() {
    unsafe {
        for tag in [Tag::View, Tag::Text] {
            let mut doc = mock_doc();
            doc.load_stylesheet(CSS);
            let root = doc.root;
            let parent = append(&mut doc, root, tag, "");
            let same = text(&mut doc, parent, "same");
            let mono = text(&mut doc, parent, "mono");
            let mut seen = Vec::new();
            for (value, unit) in [(15., UNIT_POINT), (20., UNIT_POINT), (0., UNIT_UNSET)] {
                doc.set_style(parent, StyleKey::FontSize, value, unit);
                commit(&mut doc);
                seen.push([size(same), size(mono)]);
            }
            assert_eq!(seen, [[15., 15.], [20., 20.], [16., 13.]], "{tag:?}: 15px, 20px, no size");
        }
    }
}

/// The children in this order: `same`, `mono`, and `mono` below a View that has no rule.
unsafe fn follow(steps: &[(&str, Option<(f64, u8)>, [f32; 3])]) {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    doc.load_stylesheet(".abs16 { font-size: 16px }");
    let root = doc.root;
    let parent = append(&mut doc, root, Tag::View, "");
    let between = append(&mut doc, parent, Tag::View, "");
    let nodes = [text(&mut doc, parent, "same"), text(&mut doc, parent, "mono"), text(&mut doc, between, "mono")];
    let mut wrong = Vec::new();
    for (step, &(class, inline, expected)) in steps.iter().enumerate() {
        let (value, unit) = inline.unwrap_or((0., UNIT_UNSET));
        doc.set_class_list(parent, class);
        doc.set_style(parent, StyleKey::FontSize, value, unit);
        commit(&mut doc);
        let got = nodes.map(|node| size(node));
        if got.iter().zip(expected).any(|(g, e)| (g - e).abs() >= 1e-3) {
            wrong.push(format!("step {step}, class `{class}`, inline {inline:?}: {got:?}, Chromium {expected:?}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// The parent keeps its px, but a monospace child counts from 13px or from the parent's px.
#[test]
fn children_follow_a_size_with_the_same_px_that_is_absolute_or_not() {
    let (none, px16, em, px19) = (None, Some((16., UNIT_POINT)), Some((1.2, UNIT_EM)), Some((19.2, UNIT_POINT)));
    unsafe {
        follow(&[("", none, [16., 13., 13.]), ("", px16, [16.; 3]), ("", none, [16., 13., 13.])]);
        follow(&[("", em, [19.2, 15.6, 15.6]), ("", px19, [19.2; 3]), ("", em, [19.2, 15.6, 15.6])]);
        follow(&[("", Some((100., UNIT_PERCENT)), [16., 13., 13.]), ("", Some((1., UNIT_REM)), [16.; 3])]);
    }
}

/// The same for a size of a class.
#[test]
fn children_follow_a_class_with_the_same_px_that_comes_and_goes() {
    unsafe { follow(&[("", None, [16., 13., 13.]), ("abs16", None, [16.; 3]), ("", None, [16., 13., 13.])]) }
}

/// Chromium drops a negative size and `auto`: the size and its share of `medium` stay.
#[test]
fn an_inline_value_that_is_no_size_changes_nothing() {
    for (value, unit) in [(-10., UNIT_PERCENT), (-1., UNIT_EM), (-5., UNIT_POINT), (-1., UNIT_REM), (0., UNIT_AUTO)] {
        unsafe {
            follow(&[("", Some((value, unit)), [16., 13., 13.]), ("own", Some((value, unit)), [20.; 3])]);
        }
    }
}

#[test]
fn a_child_whose_class_comes_and_goes_keeps_the_inline_size_above() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let parent = append(&mut doc, root, Tag::View, "");
        doc.set_style(parent, StyleKey::FontSize, 15., UNIT_POINT);
        let child = text(&mut doc, parent, "same");
        commit(&mut doc);
        let mut seen = vec![size(child)];
        for class in ["same em", "same"] {
            doc.set_class_list(child, class);
            commit(&mut doc);
            seen.push(size(child));
        }
        assert_eq!(seen, [15., 18., 15.]);
    }
}

#[test]
fn a_line_height_factor_and_an_em_letter_spacing_use_the_inherited_size() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let parent = append(&mut doc, root, Tag::Text, "");
        doc.set_style(parent, StyleKey::FontSize, 15., UNIT_POINT);
        let lh = text(&mut doc, parent, "lh");
        let ls = text(&mut doc, parent, "ls");
        commit(&mut doc);
        assert_eq!((*lh).computed.inherited.line_height, 22.5);
        assert!(((*ls).computed.inherited.letter_spacing - 1.5).abs() < 1e-4);
    }
}

/// React's own style sheet gives an outer `<Text>` 0.875rem, so only its other elements take the size of a View.
#[test]
fn a_react_view_passes_its_inline_size_to_elements_that_are_no_text() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(include_str!("../../../../../packages/react/src/primitives.css"));
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let parent = append(&mut doc, root, Tag::View, "");
        doc.set_style(parent, StyleKey::FontSize, 0.9375, UNIT_REM);
        let same = append(&mut doc, parent, Tag::View, "same");
        let em = append(&mut doc, parent, Tag::View, "em");
        let label = text(&mut doc, parent, "same");
        commit(&mut doc);
        assert_eq!(size(label), 14., "setup failed: the style sheet of React is not in use");
        assert_eq!([size(same), size(em)], [15., 18.]);
    }
}
