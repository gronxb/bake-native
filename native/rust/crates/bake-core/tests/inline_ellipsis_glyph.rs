//! The "…" a cut line ends in, with a text backend that has another glyph for it in Latin text.
//! A file of its own: the installed backend is shared by every test of a process.
use bake_core::doc::Doc;
use bake_core::paint_effects::display::PaintList;
use bake_core::tags::Tag;
use bake_host::{MockHostConfig, NativeHostConfig};
use bake_text::{FixedBackend, FontMetrics, LineBox, PaintTarget, Paragraph, ShapeRun, Shaped, TextBackend, TextStyle, TextSystem};
use std::sync::Arc;

/// Half an em for every character, but 14px for a "…" that is shaped as text.
struct LatinEllipsis;

impl TextBackend for LatinEllipsis {
    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        FixedBackend.font_metrics(style)
    }
    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        let mut shaped = FixedBackend.shape(text, runs);
        for run in runs.iter().filter(|r| !r.style.ellipsis) {
            for i in run.range.clone().filter(|&i| text[i] == 0x2026) {
                shaped.advances[i] = 14.0;
            }
        }
        shaped
    }
    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        FixedBackend.line_breaks(text)
    }
    fn draw(&self, _: &Paragraph, _: &[LineBox], _: (f64, f64), _: PaintTarget) {}
}

#[test]
fn an_installed_backend_measures_the_inserted_ellipsis_on_its_own() {
    unsafe {
        TextSystem::install(Arc::new(LatinEllipsis));
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.load_stylesheet(
            ".p { width: 100px; font-size: 16px; line-height: 20px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }",
        );
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "p");
        doc.insert_node(doc.root, p, std::ptr::null_mut());
        let span = doc.create_node(Tag::Text);
        doc.set_text(span, "abcdefghijklmnopqrstuvwxyz");
        doc.insert_node(p, span, std::ptr::null_mut());
        doc.commit(300., 200.);
        let view = MockHostConfig::view_from_raw((*p).view);
        let paint = PaintList::borrow((*p).paint_span, &doc.host.paint[&view]).unwrap().box_paint().unwrap();
        let ellipsis = paint.inline_texts.iter().find(|t| t.is_ellipsis).unwrap();
        // 8px of 100px are the ellipsis: eleven glyphs fit before it, ten beside a 14px one.
        assert_eq!((ellipsis.xywh[0], ellipsis.xywh[2]), (88.0, 8.0));
    }
}
