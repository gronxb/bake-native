//! Only rasterize paint the native visual payload cannot represent.
use super::{NativeDoc, NativeStyle, Ptr, Str};
use bake_core::{node::Node, paint_effects::*, tags::*, text_extras::*};
use bake_css::CssOutlineStyle;
use bake_host::{NativeHostConfig, ResolvedVisual};
use std::{collections::HashMap, fmt::Write};

type Paint = unsafe extern "C" fn(Ptr, Ptr, f32, f32, f32, f32, u32, u32, *const u8, usize);
type Clear = unsafe extern "C" fn(Ptr, Ptr);
type Typography = unsafe extern "C" fn(Ptr, Ptr, Str, usize, u8, Str, usize, u8, f32);

#[derive(Default)]
pub(super) struct PaintCache {
    boxes: HashMap<(u64, usize), (BoxEffectSpec, f32)>,
    // A resize or a per-edge color change replaces local paint even when
    // AppliedVisual is unchanged. Rebind overrides to the new recording.
    visuals: HashMap<(u64, usize), (bake_core::style::AppliedVisual, f32, u64)>,
    labels: HashMap<(u64, usize), TextStyle>,
    inline_accessibility: HashMap<(u64, usize), String>,
}

unsafe fn box_spec(doc: &NativeDoc, n: &Node) -> Option<BoxEffectSpec> {
    let c = &n.computed;
    let kind = n.effective_view_kind();
    let editor = matches!(kind, VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA);
    if !(editor || matches!(kind, VIEW_KIND_VIEW | VIEW_KIND_TEXT | VIEW_KIND_SCROLL))
        || c.display == DISPLAY_NONE || c.inherited.visibility == 1
        || c.clip_path_empty
    {
        return None;
    }
    let css = n.css_computed.as_deref();
    let ring = std::ptr::eq(doc.input.focused, n)
        && doc.input.focus_visible
        && c.ring_width <= 0.
        && !c.border_is_ring
        && !editor
        && css.is_none_or(|s| s.fx.outline_style == CssOutlineStyle::None || s.fx.outline_width <= 0.);
    let widths = [c.border_width_top, c.border_width_right, c.border_width_bottom, c.border_width_left];
    let clip = c.background_clip == 1 && widths.iter().any(|&w| w > 0.);
    if !ring && !clip && !css.is_some_and(|s| needs_effects_or_complex_gradient(&s.bg, &s.fx, c.border_is_ring)) {
        return None;
    }
    let f = n.applied.snapped_frame.or(n.applied.frame)?;
    if f.w <= 0. || f.h <= 0. {
        return None;
    }
    Some(BoxEffectSpec {
        w: f.w,
        h: f.h,
        radii: [c.border_radius_tl, c.border_radius_tr, c.border_radius_br, c.border_radius_bl],
        border_widths: if c.border_is_ring { [0.; 4] } else { widths },
        border_color: if c.border_is_ring { 0 } else { c.active_border_color() },
        bg_argb: c.background_color,
        text_color_argb: c.inherited.color,
        background_clip: c.background_clip,
        css_background: css.map(|s| s.bg.clone()).unwrap_or_default(),
        css_effects: css.map(|s| s.fx.clone()).unwrap_or_default(),
        ua_focus_ring: ring,
    })
}

#[derive(PartialEq)]
struct TextStyle {
    family: String,
    synthesis: u8,
    shadows: String,
    numeric: u8,
    offset: Option<f32>,
}
unsafe fn text_style(n: &Node) -> TextStyle {
    let mut t = TextStyle {
        family: String::new(), synthesis: 3, shadows: String::new(),
        numeric: inherited_font_variant_numeric(n),
        offset: None,
    };
    let mut styles = std::iter::successors(Some(n), |p| p.parent.as_ref()).filter_map(|p| p.css_computed.as_deref());
    if let Some(s) = styles.clone().next() {
        t.synthesis = font_synthesis_bits(s);
    }
    if let Some(s) = styles.find(|s| !s.font_family.is_empty()) {
        t.family = s.font_family.join(",");
    }
    // A field draws no underline and no shadow.
    if matches!(n.effective_view_kind(), VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA) {
        return t;
    }
    t.offset = inherited_underline_offset(n);
    for (shadow, share) in text_shadow_layers(n) {
        if !t.shadows.is_empty() {
            t.shadows.push(';');
        }
        let _ = write!(t.shadows, "{},{},{},", shadow.x, shadow.y, shadow.blur);
        write_shadow_color(&mut t.shadows, &shadow, share);
    }
    t
}

/// # Safety
/// Pass a live document and its unique style state between commits on its
/// thread. Callbacks must not reenter, unwind or retain borrowed bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_apply_effects(
    doc: *const NativeDoc,
    state: *mut NativeStyle,
    dpr: f32,
    paint: Option<Paint>,
    clear: Option<Clear>,
    text: Option<Typography>,
) {
    let (Some(doc), Some(s)) = (doc.as_ref(), state.as_mut()) else {
        return;
    };
    let dpr = if dpr.is_finite() && dpr >= 1. { dpr } else { doc.dpr.max(1.) };
    let mut stack = vec![doc.root];
    let mut visuals = HashMap::new();
    let mut host = doc.host;
    let mut boxes = HashMap::new();
    let mut labels = HashMap::new();
    let mut inline_accessibility = HashMap::new();
    while let Some(ptr) = stack.pop() {
        let Some(n) = ptr.as_ref() else { continue };
        if n.removed { continue; }
        if n.is_root || n.view.is_null() {
            stack.extend(n.children.iter().rev());
            continue;
        }
        let key = (u64::from(n.layout_id), n.view as usize);
        let old = s.paint.boxes.remove(&key);
        if let Some(paint_fn) = paint
            && let Some(spec) = box_spec(doc, n)
        {
            let next = (spec, dpr);
            if old.as_ref() == Some(&next) {
                boxes.insert(key, next);
            } else if let Some(img) = raster_box_effects_premul_rgba(&next.0, dpr) {
                let [top, right, bottom, left] = effects_outsets_for_spec(&next.0, dpr);
                paint_fn(s.ctx, n.view, left, top, right, bottom, img.width, img.height,
                         img.premul_rgba.as_ptr(), img.premul_rgba.len());
                boxes.insert(key, next);
            }
        }
        stack.extend(n.children.iter().rev());

        // AppliedVisual omits backdrop blur. Complete the native visual after commit.
        let c = &n.computed;
        let radius = if matches!(n.effective_view_kind(), VIEW_KIND_VIEW | VIEW_KIND_SCROLL)
            && c.display != DISPLAY_NONE && c.inherited.visibility != 1 && !c.clip_path_empty
            && !(c.backdrop_blur > 0. && doc.in_unseen_box(n))
        { c.backdrop_blur.max(0.) } else { 0. };
        let previous = s.paint.visuals.get(&key);
        if let Some(base) = n.applied.visual {
            let next = (base, radius, n.paint_records);
            let active = radius > 0.;
            if (active && previous != Some(&next))
                || (!active && previous.is_some_and(|prev| prev.0 == base))
            {
                let mut visual = ResolvedVisual::from(base);
                visual.backdrop_blur = radius;
                host.with_paint(n.view, &visual, bake_host::paint::PaintSpan {
                    flat: n.paint_span.flat,
                    ..Default::default()
                }, |_| {});
            }
            if active { visuals.insert(key, next); }
        }
        if old.is_some() && !boxes.contains_key(&key)
            && let Some(clear_fn) = clear
        {
            clear_fn(s.ctx, n.view);
        }
        // Inline Text has no child views. Project the core accessibility tree
        // into the paragraph's coordinates, including changes to geometry alone.
        if n.kind == Tag::Text {
            let previous = s.paint.inline_accessibility.get(&key);
            let json = bake_core::a11y::inline_accessibility(ptr, doc.input.focused);
            if previous.map(String::as_str).unwrap_or_default() != json {
                host.set_custom(n.view, &bake_host::CustomPayload {
                    utf8_ptr: json.as_ptr(),
                    utf8_len: json.len(),
                    ..Default::default()
                });
            }
            if !json.is_empty() { inline_accessibility.insert(key, json); }
        }
        if let Some(text_fn) = text
            && matches!(n.effective_view_kind(), VIEW_KIND_TEXT | VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA | VIEW_KIND_CONTROL)
        {
            let t = text_style(n);
            let initial = t.family.is_empty() && t.synthesis == 3 && t.shadows.is_empty()
                && t.numeric == 0 && t.offset.is_none();
            let old = s.paint.labels.get(&key);
            if old != Some(&t) && (old.is_some() || !initial) {
                text_fn(s.ctx, n.view, t.family.as_ptr().cast(), t.family.len(), t.synthesis,
                        t.shadows.as_ptr().cast(), t.shadows.len(), t.numeric, t.offset.unwrap_or(f32::NAN));
            }
            if !initial { labels.insert(key, t); }
        }
    }
    s.paint.visuals = visuals;
    s.paint.boxes = boxes;
    s.paint.labels = labels;
    s.paint.inline_accessibility = inline_accessibility;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native_host::*;
    use bake_host::MockHostConfig;
    use std::{cell::RefCell, ptr::null_mut};

    thread_local!(static CALLS: RefCell<Vec<(usize, String)>> = const { RefCell::new(Vec::new()) });

    unsafe extern "C" fn record(_: Ptr, view: Ptr, _: Str, _: usize, _: u8, spec: Str, len: usize, _: u8, _: f32) {
        // SAFETY: the host passes the bytes of a live string.
        let spec = unsafe { std::slice::from_raw_parts(spec.cast::<u8>(), len) };
        CALLS.with_borrow_mut(|calls| calls.push((view as usize, String::from_utf8(spec.to_vec()).unwrap())));
    }

    /// A shadow without a color says that it follows the text color. The view has that color already, so a new one calls
    /// no text, also not during a transition.
    #[test]
    fn a_new_text_color_sends_no_shadow() {
        let mut mock = MockHostConfig::new();
        let root = mock.root_view().0 as Ptr;
        mock.with_c_vtable(|table| unsafe {
            let doc = bake_native_doc_new(table, root);
            let style = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
            (*doc).load_stylesheet(
                ".bare { color: red; text-shadow: 1px 2px 3px } .named { color: red; text-shadow: 1px 2px 3px lime } \
                 .own { text-shadow: 1px 2px color-mix(in srgb, currentColor 50%, transparent), 3px 4px lime } \
                 .blue { color: blue } .black { color: #000 } .slow { color: blue; transition: color 200ms linear }",
            );
            let texts = ["bare", "named", "own", ""].map(|class| {
                let outer = (*doc).create_node(Tag::View);
                (*doc).set_class_list(outer, class);
                (*doc).insert_node(bake_native_doc_root(doc), outer, null_mut());
                let text = (*doc).create_node(Tag::Text);
                (*doc).set_text(text, "Label");
                (*doc).insert_node(outer, text, null_mut());
                text
            });
            let calls = || {
                bake_native_doc_apply_effects(doc, style, 1., None, None, Some(record));
                CALLS.take()
            };
            let set = |class: &str| {
                for text in texts {
                    (*doc).set_class_list(text, class);
                }
                bake_native_doc_commit(doc, 320., 480.);
                calls()
            };
            let first = set("blue");
            let specs = ["1,2,3,c1", "1,2,3,4278255360", "1,2,0,c0.5;3,4,0,4278255360", ""];
            let expected: Vec<_> =
                texts.iter().zip(specs).map(|(&text, spec)| ((*text).view as usize, spec.to_owned())).collect();
            assert_eq!(first, expected, "the first commit gives every text its typography");
            for (row, class) in [("nothing changed", "blue"), ("another color", "black"), ("a transition starts", "slow")] {
                assert_eq!(set(class), [], "{row}");
            }
            for now in [0., 50., 100., 150., 200.] {
                bake_native_doc_tick_motion(doc, now);
                assert_eq!(calls(), [], "{now} ms after the start");
            }
            assert!(texts.iter().all(|&text| (*text).computed.inherited.color == 0xff00_00ff), "the end color");
            bake_native_doc_free(doc);
            bake_native_style_free(style);
        });
    }
}
