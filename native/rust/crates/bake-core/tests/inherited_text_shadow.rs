//! Chromium 159: `text-shadow` is inherited, and a shadow without a color (or with `currentColor`) has the color of
//! each text that it is drawn on. A shadow with its own color keeps it.
#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::Doc;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_core::text_extras::{inherited_text_shadow, rgba_to_argb_u32, text_shadows};
use bake_host::MockHostConfig;

const RED: u32 = 0xffff_0000;
const LIME: u32 = 0xff00_ff00;
const BLUE: u32 = 0xff00_00ff;

type MockDoc = Doc<MockHostConfig>;

fn mock_doc(css: &str) -> Box<MockDoc> {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe { doc.load_stylesheet(css) };
    doc
}

unsafe fn append_to_root(doc: &mut MockDoc, tag: Tag, style: &str) -> *mut Node {
    append(doc, doc.root, tag, style)
}

unsafe fn append(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

/// A red box with `shadow` and a blue text in it.
unsafe fn blue_in_red(doc: &mut MockDoc, shadow: &str) -> [*mut Node; 2] {
    let outer = append_to_root(doc, Tag::View, &format!("color: red; {shadow}"));
    let text = append(doc, outer, Tag::Text, "color: blue");
    [outer, text]
}

unsafe fn colors(node: *mut Node) -> Vec<u32> {
    text_shadows(&*node).map(|shadow| rgba_to_argb_u32(shadow.color)).collect()
}

#[test]
fn each_text_colors_a_shadow_that_names_no_color() {
    let rows: [(&str, &[u32]); 10] = [
        ("text-shadow: 1px 2px 3px", &[BLUE]),
        ("text-shadow: 1px 2px 3px currentColor", &[BLUE]),
        ("text-shadow: 1px 2px 3px lime", &[LIME]),
        ("text-shadow: 1px 2px, 3px 4px lime, 5px 6px currentColor", &[BLUE, LIME, BLUE]),
        ("text-shadow: 1px 2px color-mix(in srgb, currentColor 50%, transparent)", &[0x8000_00ff]),
        // A mix with another color keeps the color of the element that declares it. Chromium mixes it for each text.
        ("text-shadow: 1px 2px color-mix(in srgb, currentColor 50%, blue)", &[0xff80_0080]),
        ("text-shadow: 1px 2px light-dark(currentColor, lime)", &[BLUE]),
        ("text-shadow: 1px 2px transparent", &[0]),
        ("text-shadow: none", &[]),
        ("", &[]),
    ];
    for (shadow, expected) in rows {
        unsafe {
            let mut doc = mock_doc("");
            let [_, text] = blue_in_red(&mut doc, shadow);
            doc.commit(320., 480.);
            assert_eq!(colors(text), expected, "{shadow}");
            assert_eq!(inherited_text_shadow(&*text).len(), expected.len(), "{shadow}");
        }
    }
}

#[test]
fn a_shadow_passes_on_its_missing_color_and_not_the_color_of_a_text_between() {
    unsafe {
        for between in ["color: blue", "color: blue; text-shadow: inherit", "color: blue; text-shadow: unset"] {
            let mut doc = mock_doc("");
            let outer = append_to_root(&mut doc, Tag::View, "color: red; text-shadow: 1px 2px");
            let middle = append(&mut doc, outer, Tag::View, between);
            let inherits = append(&mut doc, middle, Tag::Text, "");
            let lime = append(&mut doc, middle, Tag::Text, "color: lime");
            let none = append(&mut doc, middle, Tag::Text, "text-shadow: none");
            doc.commit(320., 480.);
            assert_eq!([inherits, lime, none].map(|n| colors(n)), [vec![BLUE], vec![LIME], vec![]], "{between}");
        }
    }
}

#[test]
fn the_color_follows_each_change_of_the_text_and_of_the_shadow() {
    unsafe {
        let mut doc = mock_doc("");
        let [outer, text] = blue_in_red(&mut doc, "text-shadow: 1px 2px");
        for (row, node, style, expected) in [
            ("the first commit", text, "color: blue", BLUE),
            ("another text color", text, "color: lime", LIME),
            ("the color of the box again", text, "", RED),
            ("another color of the box", outer, "color: blue; text-shadow: 1px 2px", BLUE),
            ("its own text color", text, "color: lime", LIME),
            // The resolved color of the box stays the same in the next two rows. Only its origin changes.
            ("the shadow names the color of the box", outer, "color: blue; text-shadow: 1px 2px blue", BLUE),
            ("the shadow names no color again", outer, "color: blue; text-shadow: 1px 2px", LIME),
        ] {
            doc.set_attr(node, "style", Some(style));
            doc.commit(320., 480.);
            assert_eq!(colors(text), [expected], "{row}");
        }
    }
}

/// Chromium 159, half way from red to blue: both the text and its shadow are `rgb(128, 0, 128)`.
#[test]
fn a_color_transition_takes_the_shadow_with_it() {
    unsafe {
        let mut doc = mock_doc(
            ".outer { color: lime; text-shadow: 1px 2px } \
             .text { transition: color 200ms linear } .a { color: red } .b { color: blue }",
        );
        let outer = append_to_root(&mut doc, Tag::View, "");
        doc.set_class_list(outer, "outer");
        let text = append(&mut doc, outer, Tag::Text, "");
        doc.set_class_list(text, "text a");
        doc.commit(320., 480.);
        doc.set_class_list(text, "text b");
        doc.commit(320., 480.);
        assert_eq!(colors(text), [RED], "the start");
        doc.tick_motion_and_flush(0.);
        doc.tick_motion_and_flush(100.);
        assert_eq!(colors(text), [0xff80_0080], "half way");
        doc.tick_motion_and_flush(200.);
        assert_eq!(colors(text), [BLUE], "the end");
    }
}

/// A `.baked` file has the stylesheet and no computed color, so the restore resolves it again.
#[test]
fn a_restored_file_has_the_color_of_each_text() {
    unsafe {
        let css = ".outer { color: red; text-shadow: 1px 2px, 3px 4px lime } .blue { color: blue }";
        let mut doc = mock_doc(css);
        let outer = append_to_root(&mut doc, Tag::View, "");
        doc.set_class_list(outer, "outer");
        let text = append(&mut doc, outer, Tag::Text, "");
        doc.set_class_list(text, "blue");
        doc.set_text(text, "Label");
        doc.commit(320., 480.);
        let bytes = encode_baked_from_doc(&doc, css, 0, 0, 320., 480.);

        let mut restored = mock_doc("");
        load_baked(&mut restored, &bytes, None).expect("load_baked");
        restored.commit(320., 480.);
        let text = (&*(&*restored.root).children[0]).children[0];
        assert_eq!(colors(text), [BLUE, LIME]);
    }
}

/// One paragraph is one native text with one list of shadows, and a desktop host gets them in the color of the outer
/// text. Chromium gives the shadow of the inner text the color of the inner text, as the iOS and Android views do. This
/// row records the difference, so a change shows.
#[test]
fn a_text_inside_a_paragraph_is_drawn_with_the_shadow_of_the_paragraph() {
    unsafe {
        let mut doc = mock_doc("");
        let paragraph = append_to_root(&mut doc, Tag::Text, "color: red; text-shadow: 1px 2px");
        let inner = append(&mut doc, paragraph, Tag::Text, "color: blue");
        doc.set_text(inner, "Label");
        doc.commit(320., 480.);
        assert!((*inner).view.is_null(), "the inner text has no native text of its own");
        assert_eq!(colors(paragraph), [RED]);
    }
}
