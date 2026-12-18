//! Multi-run CSS Inline Formatting Context (IFC) layout for LTR `InlineRole::Paragraph` blocks.
//!
//! Splits multi-word text runs and non-atomic inline elements (`<em>`, `<strong>`, `<span>`,
//! `<code>`, `<b>`) at word boundaries across line boxes, collapses leading/trailing whitespace
//! per CSS Text 3 §4.1, aligns baselines and `text-align` to Blink's device-pixel metrics, and
//! populates `Node::ifc_frame`, `Node::inline_fragments`, and `Node::inline_line_count`.

mod clamp;
mod layout;
mod metrics;
mod model;

#[allow(unused_imports)]
pub(crate) use model::tokenize_normal_text;

#[cfg(test)]
mod tests {
    use super::super::*;

    #[test]
    fn multi_run_paragraph_splits_inline_span_across_lines_and_updates_height() {
        unsafe extern "C" fn measure_fixed(
            _ctx: *mut c_void,
            utf8: *const u8,
            len: usize,
            _font_size: f32,
            _weight: u16,
            _max_lines: u8,
            max_w: f32,
            out_w: *mut f32,
            out_h: *mut f32,
        ) {
            let s = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap_or("");
            let w = (s.chars().count() as f32) * 10.0;
            if max_w.is_finite() && w > max_w {
                let lines = (w / max_w.max(10.0)).ceil().max(1.0);
                *out_w = max_w;
                *out_h = lines * 20.0;
            } else {
                *out_w = w;
                *out_h = 20.0;
            }
        }
        unsafe extern "C" fn fixed_metrics(
            _ctx: *mut c_void,
            _font_size: f32,
            _weight: u16,
            out_asc: *mut f32,
            out_desc: *mut f32,
            out_nlh: *mut f32,
        ) -> u8 {
            *out_asc = 14.0;
            *out_desc = 4.0;
            *out_nlh = 20.0;
            1
        }
        unsafe {
            let mut doc = Doc::new(
                HostCallbacks {
                    measure_text: Some(measure_fixed),
                    font_metrics: Some(fixed_metrics),
                    ..Default::default()
                },
                std::ptr::null_mut(),
            );
            doc.supports_inline_fragments = true;
            doc.set_stylesheet(
                "test",
                "body, p { margin: 0; } p { display: block; width: 100px; line-height: 20px; } em { display: inline; } .after { display: block; height: 10px; }",
            );
            let p = doc.create_node(Tag::P);
            let t1 = doc.create_node(Tag::Text);
            doc.set_attr(t1, "data-bake-text", Some("1"));
            doc.set_text(t1, "alpha ");
            let em = doc.create_node(Tag::Em);
            doc.set_text(em, "beta gamma");
            let after = doc.create_node(Tag::Div);
            doc.set_attr(after, "class", Some("after"));
            doc.insert_node(p, t1, std::ptr::null_mut());
            doc.insert_node(p, em, std::ptr::null_mut());
            doc.insert_node(doc.root, p, std::ptr::null_mut());
            doc.insert_node(doc.root, after, std::ptr::null_mut());
            doc.commit(200.0, 200.0);

            // "alpha " (60px) + "beta" (40px) = 100px fits on line 1; "gamma" (50px) wraps to line 2.
            let em_ref = &*em;
            assert_eq!(em_ref.inline_fragments.len(), 2);
            assert_eq!(em_ref.inline_fragments[0].text, "beta");
            assert_eq!(em_ref.inline_fragments[1].text, "gamma");
            assert_eq!(em_ref.inline_line_count, 2);
            // Paragraph height converges to 2 lines (40px) and shifts `.after` to y = 40px.
            assert!(((*p).applied.frame.unwrap().h - 40.0).abs() < 0.5);
            assert!(((*after).applied.frame.unwrap().y - 40.0).abs() < 0.5);
        }
    }

    #[test]
    fn wrapped_text_run_collapses_leading_space_without_inline_fragments() {
        unsafe extern "C" fn measure_fixed(
            _ctx: *mut c_void,
            ptr: *const u8,
            len: usize,
            _font_size: f32,
            _weight: u16,
            _max_lines: u8,
            max_w: f32,
            out_w: *mut f32,
            out_h: *mut f32,
        ) {
            let s = std::str::from_utf8(std::slice::from_raw_parts(ptr, len)).unwrap_or("");
            let w = (s.chars().count() as f32) * 10.0;
            if max_w.is_finite() && w > max_w && max_w > 0.0 {
                let lines = (w / max_w).ceil().max(1.0);
                *out_w = max_w;
                *out_h = lines * 20.0;
            } else {
                *out_w = w;
                *out_h = 20.0;
            }
        }
        unsafe {
            let mut doc = Doc::new(
                HostCallbacks {
                    measure_text: Some(measure_fixed),
                    ..Default::default()
                },
                std::ptr::null_mut(),
            );
            assert!(!doc.supports_inline_fragments);
            doc.set_stylesheet(
                "test",
                "body, p { margin: 0; } p { display: block; width: 220px; line-height: 20px; } code, strong { display: inline; }",
            );
            let p = doc.create_node(Tag::P);
            let t0 = doc.create_node(Tag::Text);
            doc.set_attr(t0, "data-bake-text", Some("1"));
            doc.set_text(t0, "Numbers are "); // 120px
            let code = doc.create_node(Tag::Code);
            doc.set_text(code, "weekly"); // 60px -> total 180px on line 1 (40px left)
            let t1 = doc.create_node(Tag::Text);
            doc.set_attr(t1, "data-bake-text", Some("1"));
            doc.set_text(t1, " filtered to "); // 130px raw, 120px without leading space -> wraps to line 2
            let strong = doc.create_node(Tag::Strong);
            doc.set_text(strong, "new"); // 30px
            doc.insert_node(p, t0, std::ptr::null_mut());
            doc.insert_node(p, code, std::ptr::null_mut());
            doc.insert_node(p, t1, std::ptr::null_mut());
            doc.insert_node(p, strong, std::ptr::null_mut());
            doc.insert_node(doc.root, p, std::ptr::null_mut());
            doc.commit(300.0, 200.0);

            assert!((*t1).collapsed_leading_ws);
            let t1_f = (*t1).applied.frame.unwrap();
            let strong_f = (*strong).applied.frame.unwrap();
            // Leading space collapsed: "filtered to " is 120px (not 130px), so `strong` starts at x=120.
            assert!((t1_f.w - 120.0).abs() < 0.5, "expected t1.w=120, got {}", t1_f.w);
            assert!((strong_f.x - 120.0).abs() < 0.5, "expected strong.x=120, got {}", strong_f.x);
        }
    }
}
