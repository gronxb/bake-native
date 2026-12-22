use super::{MeasureWidth, Measurement, inline_width, measurer};
use crate::doc::{Doc, HostCallbacks};
use crate::layout::LayoutEngine;
use crate::style_keys::{StyleKey, UNIT_POINT};
use crate::tags::Tag;
use std::{cell::RefCell, ffi::c_void, ptr::null_mut};

#[test]
fn rounding_intrinsic_advances_never_narrows_the_returned_constraint() {
    for dpr in [1.0, 1.25, 1.5, 2.0, 2.625, 3.0, 3.5, 4.0] {
        let mut seed = 493u32;
        let mut next = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            f64::from(seed) / 4294967296.0
        };
        for range in [400.0, 4096.0] {
            for _ in 0..200_000 {
                let raw = (next() * range) as f32;
                let css = inline_width(raw, f32::INFINITY, dpr);
                let device = css * dpr;
                assert!(device / dpr >= raw, "{raw} at {dpr}");
                // A second ceil used to advance 22,661 of 400,000 samples at 2.625x.
                assert_eq!(inline_width(css, f32::INFINITY, dpr), css);
                // CoreText and Android round shaped advances up in device space
                // before comparing the single line with the returned constraint.
                let u = f64::from(dpr) * 64.0;
                let ios = ((f64::from(raw) * u).ceil() / 64.0) as f32 * dpr.recip();
                let android = ((f64::from(raw * dpr) * 64.0).ceil() / u) as f32;
                for measured in [ios, android] {
                    let fit = inline_width(measured, f32::INFINITY, dpr);
                    assert!(fit * dpr / dpr >= measured);
                }
                assert_eq!(inline_width(raw, raw, dpr), raw);
                assert_eq!(inline_width(raw, raw / 2.0, dpr), css);
            }
        }
    }
    let raw = 203.286_47_f32; // 203.28646850585938 in f32
    assert_eq!(inline_width(raw, f32::INFINITY, 3.0), 39032.0 / 192.0);
    assert_eq!(inline_width(raw, 203.287, 3.0), 203.287);
}

#[test]
fn pre_keeps_explicit_breaks_and_the_widest_line_with_or_without_host_metrics() {
    unsafe extern "C" fn measure(
        _: *mut c_void,
        p: *const u8,
        len: usize,
        _: f32,
        _: u16,
        max_lines: u8,
        limit: f32,
        w: *mut f32,
        h: *mut f32,
    ) {
        unsafe {
            let text = std::str::from_utf8_unchecked(std::slice::from_raw_parts(p, len));
            let mut lines = 0;
            let mut widest = 0.0_f32;
            for line in text.split('\n') {
                let width = line.len() as f32 * 9.29;
                lines += if width > limit { 2 } else { 1 };
                widest = widest.max(width.min(limit));
            }
            *w = widest;
            *h = 16.0 * (if max_lines > 0 { lines.min(max_lines) } else { lines }) as f32;
        }
    }

    unsafe {
        for dpr in [1.0, 1.25, 1.5, 2.0, 2.625, 3.0, 3.5, 4.0] {
            for host_metrics in [false, true] {
                let mut callbacks = HostCallbacks::default();
                if host_metrics {
                    callbacks.measure_text = Some(measure);
                }
                let mut doc = Doc::new(callbacks, null_mut());
                doc.set_device_scale(dpr);
                doc.load_stylesheet(
                    "body {margin:0} .column {display:flex; flex-direction:column; width:36px; align-items:flex-start}
                     .label {white-space:pre; font-size:16px; line-height:16px}",
                );
                let root = doc.root;
                let column = doc.create_node(Tag::View);
                let label = doc.create_node(Tag::Text);
                doc.set_class_list(column, "column");
                doc.set_class_list(label, "label");
                doc.insert_node(root, column, null_mut());
                doc.insert_node(column, label, null_mut());
                doc.set_text(label, "a\n1234567\nend");
                for (max_lines, height) in [(0, 48.0), (2, 32.0)] {
                    if max_lines > 0 {
                        doc.set_style(label, StyleKey::NumberOfLines, f64::from(max_lines), UNIT_POINT);
                    }
                    doc.commit(390.0, 844.0);
                    let width: f32 = if host_metrics { 7.0 * 9.29 } else { 7.0 * (16.0 * 0.6) };
                    let units = f64::from(dpr) * 64.0;
                    let expected = ((f64::from(width) * units).ceil() / units) as f32;
                    assert_eq!(doc.layout.frame((*label).layout_id).h, height);
                    let mut metrics = Measurement {
                        hooks: doc.core.hooks,
                        run_advances: None,
                        host: &mut doc.host,
                        cache: &mut doc.core.text_cache,
                        dpr,
                    };
                    let items = RefCell::default();
                    let mut measure = measurer(&mut metrics, None, None, &items);
                    assert_eq!(
                        measure(label, MeasureWidth::Definite(36.0)),
                        (expected, height),
                        "host={host_metrics} scale={dpr} max_lines={max_lines}"
                    );
                }
            }
        }
    }
}
