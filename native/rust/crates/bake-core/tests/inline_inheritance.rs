//! CSS Cascade 4 §7.1: a child inherits the computed value of its parent, whichever way the parent got
//! it: by a class or by the `style` prop (which is part of the cascade, §6.1), at mount or later.
//!
//! The cases are the inherited properties of the native support list. A `$` signal bound to `style`
//! sends the core the same calls as an update; `packages/core/src/signal/inherited-styles.test.ts`
//! checks that half.

mod support;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_FR, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use bake_css::ComputedStyle;
use support::{MockDoc, mock_doc};

/// How the JS runtime sends a `style` value: a numeric key, or text in the `style` attribute.
#[derive(Clone, Copy)]
enum Inline {
    Key(StyleKey, f64, u8),
    Attr,
}
use Inline::{Attr, Key};

struct Case {
    css: &'static str,
    inline: Inline,
    read: fn(&Node) -> String,
}

const fn case(css: &'static str, inline: Inline, read: fn(&Node) -> String) -> Case {
    Case { css, inline, read }
}

const fn key(key: StyleKey, value: f64) -> Inline {
    Key(key, value, UNIT_POINT)
}

fn css(node: &Node) -> &ComputedStyle {
    node.css_computed
        .as_deref()
        .expect("a stylesheet is loaded")
}

macro_rules! inherited {
    ($field:ident) => {
        |n| format!("{:?}", n.computed.inherited.$field)
    };
}
macro_rules! cascaded {
    ($($field:ident).+) => {
        |n| format!("{:?}", css(n).$($field).+)
    };
}

const CASES: [Case; 32] = [
    case(
        "color: #ff0000",
        key(StyleKey::Color, 0xFFFF_0000_u32 as f64),
        inherited!(color),
    ),
    case(
        "font-size: 20px",
        key(StyleKey::FontSize, 20.0),
        inherited!(font_size),
    ),
    case(
        "font-weight: 700",
        key(StyleKey::FontWeight, 700.0),
        inherited!(font_weight),
    ),
    case(
        "font-style: italic",
        key(StyleKey::FontStyle, 1.0),
        inherited!(font_style),
    ),
    case(
        "line-height: 3",
        Key(StyleKey::LineHeight, 3.0, UNIT_FR),
        inherited!(line_height),
    ),
    case(
        "letter-spacing: 2px",
        key(StyleKey::LetterSpacing, 2.0),
        inherited!(letter_spacing),
    ),
    case(
        "text-align: center",
        key(StyleKey::TextAlign, 1.0),
        inherited!(text_align),
    ),
    case(
        "direction: rtl",
        key(StyleKey::Direction, 1.0),
        inherited!(direction),
    ),
    case(
        "text-transform: uppercase",
        key(StyleKey::TextTransform, 1.0),
        inherited!(text_transform),
    ),
    case(
        "white-space: pre-wrap",
        key(StyleKey::WhiteSpace, 3.0),
        inherited!(white_space),
    ),
    case(
        "word-break: break-all",
        key(StyleKey::WordBreak, 1.0),
        inherited!(word_break),
    ),
    case(
        "overflow-wrap: anywhere",
        key(StyleKey::OverflowWrap, 2.0),
        inherited!(overflow_wrap),
    ),
    case(
        "visibility: hidden",
        key(StyleKey::Visibility, 1.0),
        inherited!(visibility),
    ),
    case(
        "pointer-events: none",
        key(StyleKey::PointerEvents, 1.0),
        inherited!(pointer_events),
    ),
    case(
        "cursor: pointer",
        key(StyleKey::Cursor, 1.0),
        inherited!(cursor),
    ),
    case("font-family: Georgia", Attr, cascaded!(font_family)),
    case(
        "font-variant-numeric: tabular-nums",
        Attr,
        inherited!(font_variant_numeric),
    ),
    case(
        "font-synthesis-weight: none",
        Attr,
        cascaded!(font_synthesis_weight),
    ),
    case(
        "font-synthesis-style: none",
        Attr,
        cascaded!(font_synthesis_style),
    ),
    case(
        "-webkit-font-smoothing: antialiased",
        Attr,
        cascaded!(font_smoothing),
    ),
    case("tab-size: 4", Attr, inherited!(tab_size)),
    case("text-wrap: balance", Attr, inherited!(text_wrap)),
    case(
        "text-underline-offset: 4px",
        Attr,
        inherited!(underline_offset_bits),
    ),
    case(
        "text-shadow: 1px 1px 2px red",
        Attr,
        cascaded!(fx.text_shadow),
    ),
    case("color-scheme: dark", Attr, cascaded!(color_scheme)),
    case("accent-color: red", Attr, cascaded!(fx.accent_color)),
    case("--gap: 4px", Attr, |n| {
        format!("{:?}", css(n).custom_properties.get("--gap"))
    }),
    case("fill: red", Attr, cascaded!(svg.fill)),
    case("stroke: red", Attr, cascaded!(svg.stroke)),
    case("stroke-width: 2", Attr, cascaded!(svg.stroke_width)),
    case("fill-opacity: 0.5", Attr, cascaded!(svg.fill_opacity)),
    case("stroke-opacity: 0.5", Attr, cascaded!(svg.stroke_opacity)),
];

#[derive(Clone, Copy)]
enum Way {
    Class,
    Inline,
}

unsafe fn declare(doc: &mut MockDoc, node: *mut Node, case: &Case, way: Way, on: bool) {
    unsafe {
        match (way, case.inline) {
            (Way::Class, _) => doc.set_class_list(node, if on { "set" } else { "" }),
            (Way::Inline, Key(key, value, unit)) if on => doc.set_style(node, key, value, unit),
            (Way::Inline, Key(key, ..)) => doc.set_style(node, key, 0.0, UNIT_UNSET),
            (Way::Inline, Attr) => doc.set_attr(node, "style", on.then_some(case.css)),
        }
    }
}

/// A parent and its text, in the page.
unsafe fn family(doc: &mut MockDoc) -> (*mut Node, *mut Node) {
    unsafe {
        let (parent, child) = (doc.create_node(Tag::View), doc.create_node(Tag::Text));
        doc.set_text(child, "one two");
        doc.insert_node(parent, child, std::ptr::null_mut());
        doc.insert_node(doc.root, parent, std::ptr::null_mut());
        (parent, child)
    }
}

/// Runs `lost` on every case and fails with all the properties that did not reach the child.
fn every_property_reaches_the_child(lost: unsafe fn(&Case) -> Option<String>) {
    let lost: Vec<String> = CASES
        .iter()
        .filter_map(|case| unsafe { lost(case) }.map(|why| format!("  {}: {why}", case.css)))
        .collect();
    assert!(
        lost.is_empty(),
        "{} not inherited:\n{}",
        lost.len(),
        lost.join("\n")
    );
}

unsafe fn at_mount(case: &Case, way: Way) -> Option<String> {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(&format!(".set {{ {} }}", case.css));
        let (_, plain) = family(&mut doc);
        let (reference, _) = family(&mut doc);
        declare(&mut doc, reference, case, Way::Class, true);
        let (parent, child) = family(&mut doc);
        declare(&mut doc, parent, case, way, true);
        doc.commit(390.0, 800.0);
        let (unset, want) = ((case.read)(&*plain), (case.read)(&*reference));
        assert_ne!(unset, want, "{}: the declaration changes nothing", case.css);
        let got = (case.read)(&*child);
        (got != want).then(|| format!("the child has {got}, its parent {want}"))
    }
}

unsafe fn on_update(case: &Case, way: Way) -> Option<String> {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(&format!(".set {{ {} }}", case.css));
        let (reference, plain) = family(&mut doc);
        let (parent, child) = family(&mut doc);
        doc.commit(390.0, 800.0);
        let unset = (case.read)(&*plain);
        declare(&mut doc, reference, case, Way::Class, true);
        declare(&mut doc, parent, case, way, true);
        doc.commit(390.0, 800.0);
        let (want, got) = ((case.read)(&*reference), (case.read)(&*child));
        if got != want {
            return Some(format!(
                "after the update the child has {got}, its parent {want}"
            ));
        }
        declare(&mut doc, parent, case, way, false);
        doc.commit(390.0, 800.0);
        let got = (case.read)(&*child);
        (got != unset).then(|| format!("after the removal the child has {got}, not {unset}"))
    }
}

#[test]
fn from_a_class_at_mount() {
    every_property_reaches_the_child(|case| unsafe { at_mount(case, Way::Class) });
}

#[test]
fn from_the_style_prop_at_mount() {
    every_property_reaches_the_child(|case| unsafe { at_mount(case, Way::Inline) });
}

#[test]
fn from_a_class_that_changes() {
    every_property_reaches_the_child(|case| unsafe { on_update(case, Way::Class) });
}

/// Also what a signal bound to `style` does.
#[test]
fn from_a_style_prop_that_changes() {
    every_property_reaches_the_child(|case| unsafe { on_update(case, Way::Inline) });
}
