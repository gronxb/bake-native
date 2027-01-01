//! Chromium 159: a `text-shadow` without a color has the color of each piece of a paragraph, one with its own color
//! keeps it.

use bake_core::style::Frame;
use bake_core::text_extras::rgba_to_argb_u32;

use super::*;
use crate::element::TextPaintParams;
use crate::native_host::GpuiNativeHost;
use crate::scene::layer_record;

const RED: u32 = 0xffff_0000;
const LIME: u32 = 0xff00_ff00;
const BLUE: u32 = 0xff00_00ff;

unsafe fn append(doc: &mut Doc, parent: *mut Node, tag: Tag, style: &str, text: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    if !text.is_empty() {
        doc.set_text(node, text);
    }
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

/// A box with `outer`, in it a paragraph with `paragraph`, and in that "A" and then "B" with `inner`.
unsafe fn two_pieces(outer: &str, paragraph: &str, inner: &str) -> (Box<Doc>, [*mut Node; 3]) {
    let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
    doc.styled_measure = Some(|_, _, text, size, _, _, _, _, _, _| {
        Some((text.chars().count() as f32 * (size * 0.5), size * 1.25))
    });
    let root = doc.root;
    let outer = append(&mut doc, root, Tag::View, outer, "");
    let paragraph = append(&mut doc, outer, Tag::Text, paragraph, "");
    append(&mut doc, paragraph, Tag::Text, "", "A");
    let inner = append(&mut doc, paragraph, Tag::Text, inner, "B");
    doc.commit(320., 480.);
    (doc, [outer, paragraph, inner])
}

/// Each piece that the painter draws for `node`, with the colors of its shadows.
unsafe fn drawn(doc: &Doc, node: *mut Node) -> Vec<(String, Vec<u32>)> {
    let view = doc.host.retained(&*node).unwrap();
    let paint = view.paint_list().unwrap().box_paint().unwrap();
    let mut record = layer_record(Frame::default(), 0);
    record.content = build_text_content(&*node, view, &paint, PaintScale::new(1., 1.), 0);
    record.css_effects = paint_effects(&*node, &record.content);
    let whole = TextPaintParams::of_record(&record, gpui::Bounds::default(), None, None).unwrap();
    let colors = |p: &TextPaintParams<'_>| {
        (p.text.to_owned(), p.shadows().map(|shadow| rgba_to_argb_u32(shadow.color)).collect())
    };
    match whole.pieces() {
        Some(pieces) => pieces.map(|piece| colors(&piece)).collect(),
        None => vec![colors(&whole)],
    }
}

fn pieces(a: &[u32], b: &[u32]) -> Vec<(String, Vec<u32>)> {
    vec![("A".to_owned(), a.to_vec()), ("B".to_owned(), b.to_vec())]
}

#[test]
fn each_piece_of_a_paragraph_colors_a_shadow_that_names_no_color() {
    let rows: [(&str, &str, &str, &[u32], &[u32]); 7] = [
        ("color: red; text-shadow: 0 60px", "color: blue", "color: red", &[BLUE], &[RED]),
        ("color: red", "color: blue; text-shadow: 0 60px", "color: red", &[BLUE], &[RED]),
        ("color: red; text-shadow: 0 60px", "color: blue", "", &[BLUE], &[BLUE]),
        ("color: red; text-shadow: 0 60px lime", "color: blue", "color: red", &[LIME], &[LIME]),
        ("text-shadow: 1px 2px, 3px 4px lime", "color: blue", "color: red", &[BLUE, LIME], &[RED, LIME]),
        // A strong word in a faint paragraph, and the other way around.
        ("text-shadow: 0 60px", "color: #0000ff80", "color: red", &[0x8000_00ff], &[RED]),
        ("text-shadow: 0 60px", "color: blue", "color: #ff000080", &[BLUE], &[0x80ff_0000]),
    ];
    for (outer, paragraph, inner, a, b) in rows {
        unsafe {
            let (doc, [_, node, _]) = two_pieces(outer, paragraph, inner);
            assert_eq!(drawn(&doc, node), pieces(a, b), "{outer} | {paragraph} | {inner}");
        }
    }
}

#[test]
fn a_new_color_of_one_piece_takes_only_its_own_shadow_with_it() {
    unsafe {
        let (mut doc, [_, paragraph, inner]) =
            two_pieces("color: red; text-shadow: 0 60px", "color: blue", "color: red");
        for (node, style, a, b) in [
            (inner, "color: lime", BLUE, LIME),
            (paragraph, "color: red", RED, LIME),
            (inner, "", RED, RED),
        ] {
            doc.set_attr(node, "style", Some(style));
            doc.commit(320., 480.);
            assert_eq!(drawn(&doc, paragraph), pieces(&[a], &[b]), "{style}");
        }
    }
}

/// A text without pieces is drawn whole, also a run without a style of its own.
#[test]
fn a_whole_text_colors_its_shadow() {
    unsafe {
        let (mut doc, [outer, ..]) = two_pieces("color: red; text-shadow: 1px 2px, 3px 4px lime", "", "");
        let label = append(&mut doc, outer, Tag::Text, "color: blue", "Label");
        let run = doc.create_node(Tag::Text);
        doc.set_text(run, "Run");
        doc.insert_node(outer, run, std::ptr::null_mut());
        doc.commit(320., 480.);
        assert_eq!(drawn(&doc, label), [("Label".to_owned(), vec![BLUE, LIME])]);
        assert_eq!(drawn(&doc, run), [("Run".to_owned(), vec![RED, LIME])]);
    }
}
