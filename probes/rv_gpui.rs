//! The review's probe through the real functions of the painter: build_text_content, paint_effects, TextPaintParams.
#![allow(unsafe_op_in_unsafe_fn, dead_code, unused_imports)]
use super::{PaintScale, build_text_content, paint_effects};
use crate::element::TextPaintParams;
use crate::native_host::GpuiNativeHost;
use crate::scene::layer_record;
use bake_core::node::Node;
use bake_core::style::Frame;
use bake_core::tags::Tag;
use bake_core::text_extras::*;
use std::fmt::Write;
use std::ptr::null_mut;

// MACROS
type MockDoc = crate::host::DesktopDoc;
fn mock_doc() -> Box<MockDoc> {
    let mut doc = MockDoc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
    doc.styled_measure = Some(|_, _, text, size, _, _, _, _, _, _| Some((text.chars().count() as f32 * (size * 0.5), size * 1.25)));
    doc
}
unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    if !style.is_empty() { doc.set_attr(node, "style", Some(style)); }
    doc.insert_node(parent, node, null_mut());
    node
}
fn phone(spec: &str, text: u32) -> Vec<u32> {
    spec.split(';').filter(|s| !s.is_empty()).map(|layer| {
        let c = layer.rsplit(',').next().unwrap();
        match c.strip_prefix('c') {
            Some(share) => ((f64::from(text >> 24) * share.parse::<f64>().unwrap()).round() as u32) << 24 | text & 0xff_ffff,
            None => c.parse().unwrap(),
        }
    }).collect()
}
fn hex(v: &[u32]) -> String { v.iter().map(|c| format!("{c:08x}")).collect::<Vec<_>>().join(" ") }
fn calls(_: &MockDoc) -> usize { 0 }
fn clear(_: &mut MockDoc) {}
unsafe fn runs(doc: &MockDoc, n: *mut Node) -> Vec<(String, u32)> {
    doc.host.retained(&*n).and_then(|v| v.text_runs.as_ref()).map(|r| r.runs.iter().map(|r| (r.text.clone(), r.argb)).collect()).unwrap_or_default()
}
unsafe fn record(doc: &MockDoc, n: *mut Node) -> crate::scene::PaintRecord {
    let view = doc.host.retained(&*n).unwrap();
    let paint = view.paint_list().unwrap().box_paint().unwrap();
    let mut record = layer_record(Frame::default(), 0);
    record.content = build_text_content(&*n, view, &paint, PaintScale::new(1., 1.), 0);
    record.css_effects = paint_effects(&*n, &record.content);
    record
}
/// What the painter draws for the piece with `text`. 9 marks: there is no such piece, or it has another color than the host got.
unsafe fn desktop_of(doc: &MockDoc, n: *mut Node, color: u32, text: &str) -> Vec<u32> {
    let record = record(doc, n);
    let whole = TextPaintParams::of_record(&record, gpui::Bounds::default(), None, None).unwrap();
    let see = |p: &TextPaintParams<'_>| (p.text.contains(text) || text.contains(p.text) && !p.text.is_empty())
        .then(|| if p.color_argb == color { layers!(p).map(|s| rgba_to_argb_u32(s.color)).collect::<Vec<_>>() } else { vec![0xdead_beef; 9] });
    match whole.pieces() {
        Some(mut pieces) => pieces.find_map(|p| see(&p)),
        None => see(&whole),
    }.unwrap_or_else(|| vec![0xdead_beef; 9])
}
mod values { use super::*; include!("rv_values.inc"); }
mod random { use super::*; include!("rv_random.inc"); }

/// Pictures that the shadow cache makes in each frame, for 10 paragraphs with two colors and a list of layers.
#[test]
fn rv_pictures() {
    use crate::text_shadows::{ShadowedText, TextMask, TextShadows};
    for shadow in ["0 6px", "0 6px 3px", "0 6px lime", "0 6px, 0 9px lime, 0 12px 2px"] {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet(&format!(".box {{ color: black; text-shadow: {shadow} }} .a {{ color: red }} .b {{ color: blue }}"));
            let root = doc.root;
            let o = add(&mut doc, root, Tag::View, "");
            doc.set_class_list(o, "box");
            let mut inner = vec![];
            let pars: Vec<_> = (0..10).map(|i| {
                let p = add(&mut doc, o, Tag::Text, "");
                let t = add(&mut doc, p, Tag::Text, ""); doc.set_text(t, &format!("P{i}"));
                let t = add(&mut doc, p, Tag::Text, ""); doc.set_class_list(t, "a"); doc.set_text(t, &format!("S{i}"));
                inner.push(t);
                p
            }).collect();
            doc.commit(390., 844.);
            let pictures = crate::pictures::Pictures::default();
            let mut cache = TextShadows::new(pictures.clone());
            let mut row = format!("PICTURES [{shadow}]");
            for what in ["first", "same", "same", "one recolored", "same", "all recolored", "same"] {
                if what == "one recolored" { doc.set_class_list(inner[0], "b"); }
                if what == "all recolored" { for &t in &inner { doc.set_class_list(t, "b"); } }
                doc.commit(390., 844.);
                cache.forget_unused();
                pictures.next_frame(|_| {});
                let (mut asked, mut made) = (0, 0);
                for &p in &pars {
                    let record = record(&doc, p);
                    let whole = TextPaintParams::of_record(&record, gpui::Bounds::default(), None, None).unwrap();
                    for piece in whole.pieces().unwrap() {
                        for s in layers!(piece).rev() {
                            asked += 1;
                            cache.get(ShadowedText::Line(key(piece.text)), one!(s), 1., || { made += 1; Some(TextMask { alpha: vec![255; 4], size: [2, 2], offset: [0., 0.] }) });
                        }
                    }
                }
                row += &format!(" | {what}: asked {asked}, made {made}");
            }
            println!("{row}");
        }
    }
}
fn key(text: &str) -> crate::fonts::FontLineKey {
    crate::fonts::FontLineKey {
        text: text.to_owned(), has_ell: false, families: Vec::new(), font_size_bits: 14.0f32.to_bits(), weight: 400, italic: false,
        font_synthesis_weight: true, font_synthesis_style: true, argb: 0xFFFF_FFFF, mask_argb: 0xFF00_0000, smoothing: 0, scale_bits: 1.0f32.to_bits(),
        quarter_x: 0, letter_spacing_bits: 0, rtl: false, font_variant_numeric: 0,
    }
}
