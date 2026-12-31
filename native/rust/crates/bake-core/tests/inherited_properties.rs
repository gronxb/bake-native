//! Every inherited property reaches the elements inside, however the parent got its value (#1170).
//!
//! `bake_css::inherited_properties()` is the one list. A name in it without a row here, and a row whose value
//! does not arrive, are red. The expected values are `getComputedStyle` in Chromium 159.0.8154.6 for each row, with
//! the value from a class and from `style`, after another value, and after its removal: a child with a class, one
//! without and a grandchild always have the parent's value.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::node::Node;
use bake_core::style_keys::{STYLE_KEY_COUNT, StyleKey, UNIT_POINT, UNIT_UNSET, style_key_name_cstr};
use bake_core::tags::Tag;
use bake_css::{ComputedStyle, Rgba};
use std::ffi::CStr;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

struct Row {
    name: &'static str,
    /// Two values. The first is not the initial one.
    css: [&'static str; 2],
    /// The same two in the typed inline style, for a property that has a [`StyleKey`].
    typed: Option<[f64; 2]>,
    get: fn(&ComputedStyle) -> String,
}

fn argb(c: Rgba) -> String {
    format!("{:?}", [c.a, c.r, c.g, c.b].map(|v| (v * 255.).round() as u32))
}

macro_rules! row {
    ($name:literal, $css:expr, $typed:expr, $($field:ident).+) => {
        Row { name: $name, css: $css, typed: $typed, get: |s| format!("{:?}", s.$($field).+) }
    };
}

fn rows() -> Vec<Row> {
    let colors = ["#010203", "#040506"];
    vec![
        Row { name: "color", css: colors, typed: Some([f64::from(0xff01_0203u32), f64::from(0xff04_0506u32)]), get: |s| argb(s.color) },
        Row { name: "accent-color", css: colors, typed: None, get: |s| s.fx.accent_color.map_or_else(String::new, argb) },
        Row { name: "fill", css: colors, typed: None, get: |s| s.svg.fill.map_or_else(String::new, argb) },
        Row { name: "stroke", css: colors, typed: None, get: |s| s.svg.stroke.map_or_else(String::new, argb) },
        row!("color-scheme", ["dark", "light"], None, color_scheme),
        row!("font-family", ["serif", "monospace"], None, font_family),
        row!("font-size", ["30px", "40px"], Some([30., 40.]), font_size),
        row!("font-weight", ["700", "300"], Some([700., 300.]), font_weight),
        row!("font-style", ["italic", "normal"], Some([1., 0.]), italic),
        row!("line-height", ["50px", "60px"], Some([50., 60.]), line_height),
        row!("letter-spacing", ["3px", "4px"], Some([3., 4.]), letter_spacing),
        row!("text-align", ["center", "justify"], Some([1., 3.]), text_align),
        row!("text-transform", ["uppercase", "lowercase"], Some([1., 2.]), text_transform),
        row!("white-space", ["pre", "nowrap"], Some([2., 1.]), white_space),
        row!("visibility", ["hidden", "visible"], Some([1., 0.]), visibility),
        row!("list-style-type", ["square", "circle"], None, list_style_type),
        row!("tab-size", ["3", "4"], None, c1.tab_size),
        row!("text-wrap", ["nowrap", "balance"], None, c1.text_wrap),
        row!("text-underline-offset", ["4px", "5px"], None, c1.text_underline_offset),
        row!("font-variant-numeric", ["tabular-nums", "ordinal"], None, c1.font_variant_numeric),
        row!("cursor", ["pointer", "text"], Some([1., 2.]), cursor),
        row!("stroke-width", ["3px", "4px"], None, svg.stroke_width),
        row!("fill-opacity", ["0.5", "0.25"], None, svg.fill_opacity),
        row!("stroke-opacity", ["0.5", "0.25"], None, svg.stroke_opacity),
        row!("font-synthesis-weight", ["none", "auto"], None, font_synthesis_weight),
        row!("font-synthesis-style", ["none", "auto"], None, font_synthesis_style),
        row!("-webkit-font-smoothing", ["antialiased", "auto"], None, font_smoothing),
        row!("word-break", ["break-all", "keep-all"], Some([1., 2.]), c1.word_break),
        row!("overflow-wrap", ["anywhere", "break-word"], Some([2., 1.]), c1.overflow_wrap),
        row!("pointer-events", ["none", "auto"], Some([1., 0.]), c1.pointer_events),
        row!("text-shadow", ["1px 2px 3px red", "0 1px lime"], None, fx.text_shadow),
        row!("direction", ["rtl", "ltr"], Some([1., 0.]), direction),
        row!("border-collapse", ["collapse", "separate"], None, c1.border_collapse),
        row!("caption-side", ["bottom", "top"], None, c1.caption_side),
    ]
}

/// Inherited too, but only their initial value is built, so there is nothing to hand on.
const ONLY_INITIAL: [(&str, &str); 3] =
    [("text-indent", "5px"), ("font-feature-settings", "\"tnum\""), ("font-variation-settings", "\"wght\" 300")];

/// The key of the typed inline style with the CSS name `name`.
fn style_key(name: &str) -> Option<StyleKey> {
    (0..STYLE_KEY_COUNT).filter_map(StyleKey::from_u16).find(|&key| {
        // SAFETY: a key below the count has a static name.
        let camel = unsafe { CStr::from_ptr(style_key_name_cstr(key as u16)) }.to_str().unwrap();
        let mut css = String::new();
        for c in camel.chars() {
            if c.is_ascii_uppercase() {
                css.push('-');
            }
            css.push(c.to_ascii_lowercase());
        }
        css == name
    })
}

#[test]
fn the_rows_are_the_inherited_properties() {
    let rows = rows();
    let mut named: Vec<_> = rows.iter().map(|r| r.name).chain(ONLY_INITIAL.map(|(name, _)| name)).collect();
    let mut inherited: Vec<_> = bake_css::inherited_properties().collect();
    named.sort_unstable();
    inherited.sort_unstable();
    assert_eq!(named, inherited);
    for row in &rows {
        assert_eq!(row.typed.is_some(), style_key(row.name).is_some(), "{}: typed inline values", row.name);
    }
    for (name, value) in ONLY_INITIAL {
        assert!(!bake_css::lint(&format!(".x {{ {name}: {value} }}")).is_empty(), "{name} is built now: give it a row");
    }
}

#[derive(Clone, Copy, Debug)]
enum Way {
    Class,
    StyleAttribute,
    Typed(StyleKey, [f64; 2]),
}

struct Page {
    doc: Box<MockDoc>,
    parent: *mut Node,
    /// With a class, without one, and a grandchild.
    inside: [*mut Node; 3],
    /// Elements that have the two values from a class of their own, and one that has none.
    own: [*mut Node; 3],
}

unsafe fn page(row: &Row) -> Page {
    let mut doc = mock_doc();
    let [first, second] = row.css;
    let name = row.name;
    doc.load_stylesheet(&format!(".other {{ width: 24px }} .first {{ {name}: {first} }} .second {{ {name}: {second} }}"));
    let mut add = |parent: *mut Node, class: &str| {
        let node = doc.create_node(Tag::View);
        if !class.is_empty() {
            doc.set_class_list(node, class);
        }
        doc.insert_node(if parent.is_null() { doc.root } else { parent }, node, null_mut());
        node
    };
    let own = ["first", "second", ""].map(|class| add(null_mut(), class));
    let parent = add(null_mut(), "");
    let holder = add(parent, "other");
    let inside = [add(parent, "other"), add(parent, ""), add(holder, "")];
    Page { doc, parent, inside, own }
}

/// Gives the parent the first or the second value, or takes it away.
unsafe fn set(page: &mut Page, row: &Row, from: Way, value: Option<usize>) {
    let Page { doc, parent, .. } = page;
    match from {
        Way::Class => doc.set_class_list(*parent, value.map_or("", |i| ["first", "second"][i])),
        Way::StyleAttribute => {
            let style = value.map(|i| format!("{}: {}", row.name, row.css[i]));
            doc.set_attr(*parent, "style", style.as_deref());
        }
        Way::Typed(key, values) => match value {
            Some(i) => doc.set_style(*parent, key, values[i], UNIT_POINT),
            None => doc.set_style(*parent, key, 0., UNIT_UNSET),
        },
    }
    doc.commit(400., 800.);
}

#[test]
fn every_inherited_property_reaches_the_elements_inside() {
    let mut wrong = Vec::new();
    for row in &rows() {
        let mut ways = vec![Way::Class, Way::StyleAttribute];
        if let (Some(key), Some(values)) = (style_key(row.name), row.typed) {
            ways.push(Way::Typed(key, values));
        }
        for from in ways {
            unsafe {
                let mut page = page(row);
                page.doc.commit(400., 800.);
                let get = |node: *mut Node| (row.get)((*node).css_computed.as_deref().expect("a style"));
                let [first, second, none] = page.own.map(get);
                assert!(first != second && first != none, "{}: the values say nothing: {first}, {second}, {none}", row.name);
                let steps = [("set", Some(0)), ("changed", Some(1)), ("removed", None), ("set again", Some(0)), ("removed again", None)];
                for (step, value) in steps {
                    set(&mut page, row, from, value);
                    let expected = value.map_or(&none, |i| [&first, &second][i]);
                    let got = page.inside.map(get);
                    if got.iter().any(|v| v != expected) {
                        wrong.push(format!("{} by {from:?}, {step}: {got:?}, Chromium {expected}", row.name));
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}
