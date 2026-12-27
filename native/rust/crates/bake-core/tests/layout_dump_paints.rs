//! `paints` in the layout dump: what each box draws, `[]` only for a box that paints nothing.
//! parity5 keeps the text anti-aliasing allowance under such a box
//! (tests/e2e/parity5/layer-paint.ts); the names are the web dump's (tests/e2e/parity5/web.ts).

#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::custom_view::CUSTOM_TYPE_FIRST_USER;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use support::MockDoc as Doc;
use support::mock_doc;

/// The `paints` of the node at `path`. Every node of the dump must have the field.
fn paints(dump: &str, path: &str) -> Vec<String> {
    let dump: serde_json::Value = serde_json::from_str(dump).expect("valid layout_dump_json");
    let nodes = dump["nodes"].as_array().expect("nodes");
    assert!(nodes.iter().all(|n| n["paints"].is_array()), "a node without paints: {dump}");
    let node = nodes.iter().find(|n| n["path"] == path).unwrap_or_else(|| panic!("no {path} in {dump}"));
    node["paints"].as_array().unwrap().iter().map(|k| k.as_str().unwrap().to_owned()).collect()
}

unsafe fn add(doc: &mut Doc, parent: *mut Node, kind: Tag, class: &str) -> *mut Node {
    let n = doc.create_node(kind);
    doc.set_class_list(n, class);
    doc.insert_node(parent, n, std::ptr::null_mut());
    n
}

unsafe fn dump(doc: &mut Doc) -> String {
    doc.commit(390.0, 844.0);
    doc.layout_dump_json()
}

/// What a 40×40 `<View>` with `css` paints.
fn view_paints(css: &str) -> Vec<String> {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(&format!(".box {{ width: 40px; height: 40px; {css} }}"));
        let root = doc.root;
        add(&mut doc, root, Tag::View, "box");
        paints(&dump(&mut doc), "0")
    }
}

const NOTHING: [&str; 0] = [];

/// The dismiss backdrop of an open menu (#449).
#[test]
fn a_transparent_box_without_other_paint_reports_none() {
    assert_eq!(view_paints(""), NOTHING);
    assert_eq!(view_paints("position: fixed; inset: 0; background-color: transparent"), NOTHING);
    // Declared but drawing nothing: no width, no style, no colour.
    assert_eq!(view_paints("border: 0 solid red; outline: none; box-shadow: none; filter: none"), NOTHING);
    assert_eq!(view_paints("border: 2px solid transparent"), NOTHING);
    assert_eq!(view_paints("box-shadow: 0 2px 4px transparent; outline: 2px solid transparent"), NOTHING);
}

#[test]
fn a_background_colour_is_paint_however_faint() {
    assert_eq!(view_paints("background-color: #fff"), ["background"]);
    assert_eq!(view_paints("background-color: rgba(0, 0, 0, 0.01)"), ["background"]);
}

#[test]
fn a_background_image_and_every_gradient_are_paint() {
    for image in [
        "url(a.png)",
        "linear-gradient(red, blue)",
        "radial-gradient(red, blue)",
        "conic-gradient(red, blue)",
    ] {
        assert_eq!(view_paints(&format!("background-image: {image}")), ["image"], "{image}");
    }
    // A gradient the simple linear path does not take.
    assert_eq!(
        view_paints("background-image: linear-gradient(red, blue); background-size: 10px 10px"),
        ["image"]
    );
}

#[test]
fn a_border_on_any_side_is_paint() {
    assert_eq!(view_paints("border: 1px solid red"), ["border"]);
    for side in ["top", "right", "bottom", "left"] {
        assert_eq!(view_paints(&format!("border-{side}: 1px solid red")), ["border"], "{side}");
    }
}

#[test]
fn an_outline_is_paint() {
    assert_eq!(view_paints("outline: 2px solid red"), ["outline"]);
    assert_eq!(view_paints("outline: 2px solid"), ["outline"], "currentcolor");
}

/// Tailwind's `ring` is a spread-only shadow, which the hosts get in the border fields.
#[test]
fn a_shadow_is_paint_and_a_ring_is_a_shadow() {
    assert_eq!(view_paints("box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1)"), ["box-shadow"]);
    assert_eq!(view_paints("box-shadow: inset 0 0 4px red"), ["box-shadow"]);
    assert_eq!(view_paints("box-shadow: 0 0 0 2px red"), ["box-shadow"]);
    assert_eq!(view_paints("border: 1px solid red; box-shadow: 0 0 0 2px red"), ["border", "box-shadow"]);
}

#[test]
fn a_backdrop_filter_is_paint_and_a_filter_is_none() {
    assert_eq!(view_paints("filter: blur(2px)"), NOTHING);
    assert_eq!(view_paints("filter: brightness(0.5)"), NOTHING);
    assert_eq!(view_paints("backdrop-filter: blur(4px)"), ["backdrop-filter"]);
}

/// Native draws none of these (bake-css `support.rs` rejects them): the engine knows that the box
/// is paintless, so this is `[]`, not an unknown.
#[test]
fn a_property_native_does_not_support_is_not_painted() {
    assert_eq!(view_paints("filter: invert(1)"), NOTHING);
    assert_eq!(view_paints("mix-blend-mode: multiply"), NOTHING);
    assert_eq!(view_paints("display: list-item; list-style-type: disc"), NOTHING);
}

/// Inline numeric styles reach the node without a stylesheet.
#[test]
fn inline_styles_are_paint_too() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let tinted = add(&mut doc, root, Tag::View, "");
        doc.set_style(tinted, StyleKey::BackgroundColor, f64::from(0x03ff_0000u32), UNIT_POINT);
        let blurred = add(&mut doc, root, Tag::View, "");
        doc.set_style(blurred, StyleKey::BackdropBlur, 2.0, UNIT_POINT);
        add(&mut doc, root, Tag::View, "");
        let dump = dump(&mut doc);
        assert_eq!(paints(&dump, "0"), ["background"]);
        assert_eq!(paints(&dump, "1"), ["backdrop-filter"]);
        assert_eq!(paints(&dump, "2"), NOTHING);
    }
}

/// An element answers for its own text, a text run beside elements for itself.
#[test]
fn text_is_paint_on_its_element_and_on_its_run() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(".shadow { text-shadow: 0 1px 2px red }");
        let root = doc.root;
        let label = add(&mut doc, root, Tag::Text, "");
        doc.set_text(label, "Label");
        add(&mut doc, root, Tag::Text, "");
        for class in ["", "shadow"] {
            let mixed = add(&mut doc, root, Tag::View, class);
            let run = add(&mut doc, mixed, Tag::Text, "");
            doc.set_attr(run, "data-bake-text", Some("1"));
            doc.set_text(run, "Run");
            add(&mut doc, mixed, Tag::View, "");
        }
        let dump = dump(&mut doc);
        assert_eq!(paints(&dump, "0"), ["text"]);
        assert_eq!(paints(&dump, "1"), NOTHING, "a <Text> without text");
        assert_eq!(paints(&dump, "2"), ["text"]);
        assert_eq!(paints(&dump, "2/#0"), ["text"]);
        assert_eq!(paints(&dump, "2/0"), NOTHING);
        assert_eq!(paints(&dump, "3"), ["text-shadow"]);
        assert_eq!(paints(&dump, "3/#0"), ["text-shadow"], "inherited");
    }
}

/// Chromium 159: `text-shadow: none` ends the shadow for the element and what is in it.
#[test]
fn a_text_without_a_shadow_of_its_own_choice_draws_none() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(".shadow { text-shadow: 0 1px 2px red } .flat { text-shadow: none }");
        let root = doc.root;
        let outer = add(&mut doc, root, Tag::View, "shadow");
        let flat = add(&mut doc, outer, Tag::View, "flat");
        for parent in [outer, flat] {
            let label = add(&mut doc, parent, Tag::Text, "");
            doc.set_text(label, "Label");
        }
        let dump = dump(&mut doc);
        assert_eq!(paints(&dump, "0/0/0"), ["text"], "in the box with none");
        assert_eq!(paints(&dump, "0/1"), ["text-shadow"], "beside it");
    }
}

/// `::before` / `::after` are not dump nodes.
#[test]
fn a_generated_box_is_paint_of_its_element() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            ".a::before { content: \"\"; width: 4px; height: 4px; background-color: red }
             .b::after { content: \"x\" }",
        );
        let root = doc.root;
        add(&mut doc, root, Tag::View, "a");
        add(&mut doc, root, Tag::View, "b");
        add(&mut doc, root, Tag::View, "c");
        let dump = dump(&mut doc);
        assert_eq!(paints(&dump, "0"), ["pseudo-element"]);
        assert_eq!(paints(&dump, "1"), ["pseudo-element"]);
        assert_eq!(paints(&dump, "2"), NOTHING);
    }
}

#[test]
fn what_the_host_draws_is_content_and_containers_draw_nothing() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let drawn = [
            Tag::Image,
            Tag::Svg,
            Tag::TextInput,
            Tag::Switch,
            Tag::Slider,
            Tag::ActivityIndicator,
            Tag::WebView,
        ];
        for kind in drawn {
            add(&mut doc, root, kind, "");
        }
        let custom = doc.create_custom_node(CUSTOM_TYPE_FIRST_USER);
        doc.insert_node(root, custom, std::ptr::null_mut());
        let containers = [Tag::View, Tag::ScrollView, Tag::List];
        for kind in containers {
            add(&mut doc, root, kind, "");
        }
        let dump = dump(&mut doc);
        for (i, kind) in drawn.into_iter().chain([Tag::Custom]).enumerate() {
            assert!(paints(&dump, &i.to_string()).iter().any(|k| k == "content"), "{kind:?}: {dump}");
        }
        for (i, kind) in containers.into_iter().enumerate() {
            assert_eq!(paints(&dump, &(drawn.len() + 1 + i).to_string()), NOTHING, "{kind:?}");
        }
    }
}

/// A custom native view with elements of the app in it: each has its own node. Without elements it is a leaf.
#[test]
fn the_elements_inside_a_custom_native_view_are_in_the_dump() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            ".host { width: 300px; height: 200px } .pane { height: 80px; background-color: #ff0000 } .leaf { height: 40px }",
        );
        let root = doc.root;
        let host = doc.create_custom_node(CUSTOM_TYPE_FIRST_USER);
        doc.set_class_list(host, "host");
        doc.insert_node(root, host, std::ptr::null_mut());
        let pane = add(&mut doc, host, Tag::View, "pane");
        add(&mut doc, pane, Tag::View, "leaf");
        add(&mut doc, host, Tag::View, "leaf");
        let label = add(&mut doc, host, Tag::Text, "");
        doc.set_text(label, "Label");
        let empty = doc.create_custom_node(CUSTOM_TYPE_FIRST_USER);
        doc.set_class_list(empty, "host");
        doc.insert_node(root, empty, std::ptr::null_mut());

        let dump: serde_json::Value = serde_json::from_str(&dump(&mut doc)).expect("valid layout_dump_json");
        let nodes = dump["nodes"].as_array().expect("nodes");
        let paths: Vec<&str> = nodes.iter().map(|n| n["path"].as_str().unwrap()).collect();
        assert_eq!(paths, ["0", "0/0", "0/0/0", "0/1", "0/2", "1"]);
        assert_eq!([&nodes[0]["role"], &nodes[5]["role"]], ["nativeView", "nativeView"]);
        // The view's own node is the same as without nodes below it, its folded text included.
        assert_eq!([&nodes[0]["text"], &nodes[4]["text"]], ["Label", "Label"]);
        assert_eq!(nodes[1]["background"], "#ff0000ff");
        let pane_height = nodes[1]["rect"][3].as_f64().unwrap();
        assert_eq!(nodes[3]["rect"][1].as_f64().unwrap() - nodes[1]["rect"][1].as_f64().unwrap(), pane_height);
    }
}

/// The hosts draw the `:focus-visible` ring; pointer focus has none.
#[test]
fn the_focus_visible_ring_is_an_outline() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let button = add(&mut doc, root, Tag::View, "");
        doc.set_attr(button, "tabindex", Some("0"));
        doc.commit(390.0, 844.0);
        doc.focus_node(button, false);
        assert_eq!(paints(&dump(&mut doc), "0"), NOTHING);
        doc.focus_node(button, true);
        assert_eq!(paints(&dump(&mut doc), "0"), ["outline"]);
    }
}

/// How far an outline goes: parity5 gives its room to the layer the box is in, and leaves the rest to the text below.
#[test]
fn an_outline_has_its_width_and_its_offset_in_the_dump() {
    unsafe fn outline(doc: &mut Doc, path: &str) -> Option<[f64; 2]> {
        let dump: serde_json::Value = serde_json::from_str(&dump(doc)).expect("valid layout_dump_json");
        let node = dump["nodes"].as_array().unwrap().iter().find(|n| n["path"] == path).unwrap().clone();
        assert_eq!(node["outline"].is_array(), node["paints"].as_array().unwrap().iter().any(|k| k == "outline"));
        node["outline"].as_array().map(|v| [v[0].as_f64().unwrap(), v[1].as_f64().unwrap()])
    }
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            ".a { outline: 2px solid red; outline-offset: 4px } .b { outline: 1.5px dashed red; outline-offset: -3px }
             .c { outline: 2px solid transparent } .d { outline: none } .e { outline-offset: 2px }",
        );
        let root = doc.root;
        let nodes = ["a", "b", "c", "d", "e", ""].map(|class| add(&mut doc, root, Tag::View, class));
        for (i, want) in [Some([2.0, 4.0]), Some([1.5, -3.0]), None, None, None, None].into_iter().enumerate() {
            assert_eq!(outline(&mut doc, &i.to_string()), want, "{i}");
        }
        // The focus ring is 3 CSS px wide, and `outline-offset` moves it.
        for (i, want) in [(4, [3.0, 2.0]), (5, [3.0, 0.0])] {
            doc.set_attr(nodes[i], "tabindex", Some("0"));
            doc.commit(390.0, 844.0);
            doc.focus_node(nodes[i], true);
            assert_eq!(outline(&mut doc, &i.to_string()), Some(want));
        }
    }
}

/// An explicit layer paints only its own background; behind any other modal the host puts a scrim.
#[test]
fn only_a_modal_that_is_not_an_explicit_layer_has_a_backdrop() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let layer = add(&mut doc, root, Tag::Modal, "");
        doc.set_attr(layer, "data-bake-level", Some("0"));
        doc.show_modal(layer);
        let dialog = add(&mut doc, root, Tag::View, "");
        doc.show_modal(dialog);
        let dump = dump(&mut doc);
        assert_eq!(paints(&dump, "0"), NOTHING);
        assert_eq!(paints(&dump, "1"), ["backdrop"]);
    }
}
