use super::*;

thread_local! {
    static MEASURE_CTX: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    static METRICS_CTX: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

unsafe extern "C" fn fake_measure(
    ctx: *mut c_void,
    _fam: *const c_char,
    _fam_len: usize,
    _text: *const c_char,
    text_len: usize,
    font_size: f32,
    _weight: u16,
    _italic: u8,
    _max_lines: u8,
    _max_w: f32,
    font_variant_numeric: u8,
    out_w: *mut f32,
    out_h: *mut f32,
) -> bool {
    MEASURE_CTX.set(ctx as usize);
    let factor = if (font_variant_numeric & (1 << 3)) != 0 {
        0.6
    } else {
        0.5
    };
    *out_w = (text_len as f32) * font_size * factor;
    *out_h = font_size;
    true
}

unsafe extern "C" fn fake_metrics(
    ctx: *mut c_void,
    _fam: *const c_char,
    _fam_len: usize,
    font_size: f32,
    _weight: u16,
    _italic: u8,
    out_ascent: *mut f32,
    out_descent: *mut f32,
    out_normal_line_height: *mut f32,
) -> bool {
    METRICS_CTX.set(ctx as usize);
    *out_ascent = font_size * 0.8;
    *out_descent = font_size * 0.2;
    *out_normal_line_height = font_size * 1.2;
    true
}

unsafe extern "C" fn fake_advances(
    ctx: *mut c_void,
    fam: *const c_char,
    fam_len: usize,
    font_size: f32,
    _weight: u16,
    _italic: u8,
    out_x: *mut f32,
    out_zero: *mut f32,
) -> bool {
    MEASURE_CTX.set(ctx as usize);
    let families = std::slice::from_raw_parts(fam.cast::<u8>(), fam_len);
    *out_x = font_size * if families == b"Probe,Other" { 0.25 } else { 0.5 };
    *out_zero = font_size;
    true
}

#[test]
fn character_advances_reach_the_document_until_its_hooks_are_replaced() {
    use crate::native_host::*;
    let mut mock = bake_host::MockHostConfig::new();
    let root = mock.root_view().0 as *mut c_void;
    let mut sentinel = 0u8;
    let ctx = std::ptr::from_mut(&mut sentinel).cast();
    mock.with_c_vtable(|table| unsafe {
        let doc = bake_native_doc_new(table, root);
        bake_native_doc_set_hooks(doc, ctx, None, None, None);
        let state = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
        assert!((&(*doc)).char_advances.is_none());
        bake_native_doc_set_char_advances_hook(doc, state, Some(fake_advances));
        let hook = (&(*doc)).char_advances.unwrap();
        assert_eq!(hook(state.cast(), &[], 10., 400, false), Some((5., 10.)));
        assert_eq!(MEASURE_CTX.get(), ctx as usize);
        let families = ["Probe".to_owned(), "Other".to_owned()];
        assert_eq!(hook(state.cast(), &families, 10., 400, false), Some((2.5, 10.)));
        bake_native_doc_set_hooks(doc, ctx, None, None, None);
        assert!((&(*doc)).char_advances.is_none());
        bake_native_doc_free(doc);
        bake_native_style_free(state);
    });
}

thread_local! {
    static WORD: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
}

unsafe extern "C" fn fake_word_advances(
    ctx: *mut c_void,
    fam: *const c_char,
    fam_len: usize,
    text: *const c_char,
    text_len: usize,
    font_size: f32,
    weight: u16,
    italic: u8,
    font_variant_numeric: u8,
    out: *mut f32,
    units: usize,
) -> bool {
    MEASURE_CTX.set(ctx as usize);
    let string = |at: *const c_char, len| String::from_utf8_lossy(std::slice::from_raw_parts(at.cast::<u8>(), len)).into_owned();
    let (families, text) = (string(fam, fam_len), string(text, text_len));
    let known = !text.starts_with('?');
    WORD.with_borrow_mut(|asked| asked.push(format!("{families}|{text}|{font_size}|{weight}|{italic}|{font_variant_numeric}")));
    for (i, advance) in std::slice::from_raw_parts_mut(out, units).iter_mut().enumerate() {
        *advance = i as f32 + 1.;
    }
    known
}

#[test]
fn word_advances_reach_the_document_until_its_hooks_are_replaced() {
    use crate::native_host::*;
    let mut mock = bake_host::MockHostConfig::new();
    let root = mock.root_view().0 as *mut c_void;
    let mut sentinel = 0u8;
    let ctx = std::ptr::from_mut(&mut sentinel).cast();
    mock.with_c_vtable(|table| unsafe {
        let doc = bake_native_doc_new(table, root);
        bake_native_doc_set_hooks(doc, ctx, None, None, None);
        let state = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
        assert!((&(*doc)).word_advances.is_none());
        bake_native_doc_set_word_advances_hook(doc, state, Some(fake_word_advances));
        let hook = (&(*doc)).word_advances.unwrap();
        let families = ["Probe".to_owned(), "Other".to_owned()];
        // One number for each UTF-16 unit, and the emoji has two.
        assert_eq!(hook(state.cast(), &families, "aé😀", 10., 700, true, 8), Some(vec![1., 2., 3., 4.]));
        assert_eq!(MEASURE_CTX.get(), ctx as usize);
        assert_eq!(hook(state.cast(), &[], "?", 11., 400, false, 0), None);
        assert_eq!(WORD.take(), ["Probe,Other|aé😀|10|700|1|8", "|?|11|400|0|0"]);
        bake_native_doc_set_hooks(doc, ctx, None, None, None);
        assert!((&(*doc)).word_advances.is_none());
        bake_native_doc_free(doc);
        bake_native_style_free(state);
    });
}

thread_local! {
    static SWITCH_ASKED: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

unsafe extern "C" fn fake_switch_size(width: *mut f32, height: *mut f32) -> bool {
    SWITCH_ASKED.set(SWITCH_ASKED.get() + 1);
    (*width, *height) = (63., 28.);
    true
}

#[test]
fn the_platform_switch_size_reaches_the_layout_until_the_hooks_are_replaced() {
    use crate::native_host::*;
    let mut mock = bake_host::MockHostConfig::new();
    let root = mock.root_view().0 as *mut c_void;
    mock.with_c_vtable(|table| unsafe {
        let doc = bake_native_doc_new(table, root);
        bake_native_doc_set_hooks(doc, std::ptr::null_mut(), None, None, None);
        let document = &mut *doc;
        let toggle = document.create_node(bake_core::tags::Tag::Switch);
        document.insert_node(document.root, toggle, std::ptr::null_mut());
        let size = |document: &mut NativeDoc| {
            document.commit(390., 844.);
            let frame = (*toggle).applied.frame.unwrap();
            (frame.w, frame.h)
        };
        assert_eq!(size(document), (51., 31.));
        bake_native_doc_set_switch_size_hook(document, Some(fake_switch_size));
        assert_eq!([size(document), size(document)], [(63., 28.); 2]);
        assert_eq!(SWITCH_ASKED.get(), 1);
        bake_native_doc_set_hooks(document, std::ptr::null_mut(), None, None, None);
        assert_eq!(size(document), (51., 31.));
        bake_native_doc_free(doc);
    });
}

unsafe extern "C" fn fake_ellipsis(
    ctx: *mut c_void, _: *const c_char, families_len: usize, text: *const c_char, text_len: usize, font_size: f32,
    weight: u16, italic: u8, numeric: u8, out_w: *mut f32,
) -> bool {
    MEASURE_CTX.set(ctx as usize);
    assert_eq!(std::slice::from_raw_parts(text.cast::<u8>(), text_len), "...".as_bytes());
    // `italic` and `numeric` have one type, so only their values tell them apart.
    let in_place = (weight, italic, numeric) == (700, 1, 8);
    *out_w = if in_place { font_size + families_len as f32 } else { 0. };
    families_len != 0
}

#[test]
fn the_inserted_ellipsis_has_a_callback_of_its_own() {
    use crate::native_host::*;
    let mut mock = bake_host::MockHostConfig::new();
    let root = mock.root_view().0 as *mut c_void;
    let mut sentinel = 0u8;
    let ctx: Ptr = std::ptr::from_mut(&mut sentinel).cast();
    mock.with_c_vtable(|table| unsafe {
        let doc = bake_native_doc_new(table, root);
        bake_native_doc_set_hooks(doc, ctx, None, None, None);
        let state = bake_native_doc_set_styled_text_hooks(doc, None, None, Some(fake_ellipsis));
        assert!((*doc).core.ellipsis_width.is_some() && (*doc).core.styled_measure.is_none());
        MEASURE_CTX.set(0);
        assert_eq!(ellipsis_width(state.cast(), &["Ab".into()], "...", 10., 700, true, 8), Some(12.));
        assert_eq!(MEASURE_CTX.get(), ctx as usize);
        assert_eq!(ellipsis_width(state.cast(), &[], "...", 10., 700, true, 8), None);
        // Installing other hooks drops it.
        bake_native_doc_set_hooks(doc, ctx, None, None, None);
        assert!((*doc).core.ellipsis_width.is_none());
        bake_native_doc_free(doc);
        bake_native_style_free(state);
    });
}

#[test]
fn layout_passes_service_context_to_both_styled_callbacks() {
    use crate::native_host::*;
    use bake_core::tags::Tag;
    let mut mock = bake_host::MockHostConfig::new();
    let root = mock.root_view().0 as *mut c_void;
    let mut sentinel = 0u8;
    let ctx = std::ptr::from_mut(&mut sentinel).cast();
    mock.with_c_vtable(|table| unsafe {
        let doc = bake_native_doc_new(table, root);
        bake_native_doc_set_hooks(doc, ctx, None, None, None);
        let state = bake_native_doc_set_styled_text_hooks(doc, Some(fake_measure), Some(fake_metrics), None);
        let hooks = state.cast();
        assert_eq!(
            measure_styled(hooks, &[], "1234", 10., 400, false, 0, 100., 0, 8),
            Some((24., 10.))
        );
        assert_eq!(
            measure_styled(hooks, &[], "1234", 10., 400, false, 0, 100., 0, 0),
            None
        );
        assert!(styled_metrics(hooks, &[], 10., 400, false).is_none());
        let row = bake_native_node_create(doc, Tag::View as u32);
        let label = bake_native_node_create(doc, Tag::Text as u32);
        let small = bake_native_node_create(doc, Tag::Text as u32);
        (*doc).set_stylesheet(
            "test",
            "bake-container { flex-direction:row; align-items:baseline }
                bake-text { font-family: Probe; font-size:20px; font-variant-numeric:tabular-nums }
                .small { font-size:10px }",
        );
        bake_native_node_set_attr(small, c"class".as_ptr(), 5, c"small".as_ptr(), 5);
        bake_native_node_insert(bake_native_doc_root(doc), row, std::ptr::null_mut());
        for n in [label, small] {
            bake_native_node_set_text(n, c"1234".as_ptr(), 4);
            bake_native_node_insert(row, n, std::ptr::null_mut());
        }
        bake_native_doc_commit(doc, 320., 480.);
        assert_eq!(MEASURE_CTX.get(), ctx as usize);
        assert_eq!(METRICS_CTX.get(), ctx as usize);
        let a = (*doc).node_rect(label);
        let b = (*doc).node_rect(small);
        assert_eq!((a.w, b.w), (48., 24.));
        // The probe reports 0.8em ascent and 0.2em leading, half above.
        assert_eq!(a.y + 18., b.y + 9.);
        bake_native_doc_free(doc);
        bake_native_style_free(state);
    });
}

#[derive(Default)]
struct Events {
    bitmaps: Vec<(u32, u32, Vec<u8>)>,
    clears: usize,
    labels: Vec<(String, String, u8, Option<f32>)>,
}
unsafe extern "C" fn paint(
    ctx: Ptr,
    _: Ptr,
    _: f32,
    _: f32,
    _: f32,
    _: f32,
    w: u32,
    h: u32,
    bytes: *const u8,
    len: usize,
) {
    (*ctx.cast::<Events>())
        .bitmaps
        .push((w, h, std::slice::from_raw_parts(bytes, len).to_vec()));
}
unsafe extern "C" fn clear(ctx: Ptr, _: Ptr) {
    (*ctx.cast::<Events>()).clears += 1;
}
unsafe extern "C" fn text(
    ctx: Ptr,
    _: Ptr,
    f: Str,
    len: usize,
    _: u8,
    sh: Str,
    count: usize,
    bits: u8,
    offset: f32,
) {
    let read =
        |p: Str, n| String::from_utf8_lossy(std::slice::from_raw_parts(p.cast(), n)).into_owned();
    (*ctx.cast::<Events>()).labels.push((
        read(f, len),
        read(sh, count),
        bits,
        offset.is_finite().then_some(offset),
    ));
}

const STYLE: &str = "
    .strip { width:100px;height:40px;background-color:#f1f5f9;
        background-image:linear-gradient(90deg,#ff0000,#0000ff);
        background-size:100% 4px;background-position:top;background-repeat:no-repeat; }
    .label { font-family:Probe;font-variant-numeric:tabular-nums;text-shadow:2px 3px 4px red;
        text-underline-offset:3px; }
    .field { font-variant-numeric:slashed-zero; }
    .field::placeholder {color:#336699}
    .outlined {width:40px;height:20px;outline:2px solid blue;box-shadow:0 2px 4px red;}
";

#[test]
fn native_paint_tracks_gradient_pixels_typography_and_resets() {
    use crate::native_host::*;
    use bake_core::tags::Tag;
    let mut host = bake_host::MockHostConfig::new();
    let root = host.root_view().0 as Ptr;
    host.with_c_vtable(|table| unsafe {
        let mut events = Events::default();
        let ctx = std::ptr::from_mut(&mut events).cast();
        let doc = bake_native_doc_new(table, root);
        bake_native_doc_set_hooks(doc, ctx, None, None, None);
        let state = bake_native_doc_set_styled_text_hooks(doc, Some(fake_measure), Some(fake_metrics), None);
        assert_eq!(bake_native_style_context(state), ctx);
        (*doc).load_stylesheet(STYLE);
        let add = |tag, class: &str| {
            let n = (*doc).create_node(tag);
            (*doc).set_class_list(n, class);
            (*doc).insert_node((*doc).core.root, n, std::ptr::null_mut());
            n
        };
        let strip = add(Tag::View, "strip");
        let label = add(Tag::Text, "label");
        let field = add(Tag::TextInput, "field");
        (*doc).set_text(label, "123");
        let apply = move |scale| {
            bake_native_doc_apply_effects(doc, state, scale, Some(paint), Some(clear), Some(text))
        };
        bake_native_doc_commit(doc, 390., 844.);
        apply(1.);
        apply(1.);
        assert_eq!(events.bitmaps.len(), 1);
        let (w, h, bytes) = &events.bitmaps[0];
        assert_eq!((*w, *h), (100, 40));
        let px = |x: usize, y: usize| &bytes[(y * 100 + x) * 4..(y * 100 + x + 1) * 4];
        assert!(px(1, 2)[0] > 230 && px(98, 2)[2] > 230);
        assert_eq!(px(50, 10), [241, 245, 249, 255]);
        assert_eq!(
            events.labels,
            vec![
                ("Probe".into(), "2,3,4,4294901760".into(), 8, Some(3.)),
                // The text input `.field`: STYLE names no font for it, so it has the one of the user agent style.
                ("system-ui".into(), "".into(), 16, None)
            ]
        );
        apply(2.);
        assert_eq!(events.bitmaps[1].0, 200);
        (*doc).set_class_list(strip, "outlined");
        bake_native_doc_commit(doc, 390., 844.);
        apply(1.);
        assert!(events.bitmaps[2].0 > 40);
        for node in [strip, label, field] {
            (*doc).set_class_list(node, "");
        }
        bake_native_doc_commit(doc, 390., 844.);
        apply(1.);
        apply(1.);
        assert_eq!(events.clears, 1);
        assert_eq!(
            events.labels[2..],
            [
                ("Times".into(), String::new(), 0, None),
                // The field without its class: its number style is gone, the font is still the user agent's.
                ("system-ui".into(), String::new(), 0, None)
            ]
        );
        bake_native_doc_free(doc);
        bake_native_style_free(state);
    });
}

#[test]
fn null_callbacks_and_null_style_context_are_ignored_safely() {
    use crate::native_host::*;
    use bake_core::tags::Tag;
    let mut host = bake_host::MockHostConfig::new();
    let root = host.root_view().0 as Ptr;
    host.with_c_vtable(|table| unsafe {
        assert!(bake_native_style_context(std::ptr::null()).is_null());
        let doc = bake_native_doc_new(table, root);
        let state = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
        assert!(!state.is_null());
        assert!((*doc).core.styled_measure.is_none());
        assert!((*doc).core.styled_font_metrics.is_none());
        assert!((*doc).core.ellipsis_width.is_none());
        (*doc).load_stylesheet(STYLE);
        let strip = (*doc).create_node(Tag::View);
        (*doc).set_class_list(strip, "strip");
        (*doc).insert_node((*doc).core.root, strip, std::ptr::null_mut());
        let label = (*doc).create_node(Tag::Text);
        (*doc).set_class_list(label, "label");
        (*doc).set_text(label, "123");
        (*doc).insert_node((*doc).core.root, label, std::ptr::null_mut());
        bake_native_doc_commit(doc, 390., 844.);
        bake_native_doc_apply_effects(doc, state, 1., None, None, None);
        bake_native_doc_free(doc);
        bake_native_style_free(state);
    });
}

/// A `filter` reaches no picture: not one that would draw, and not one that changes no pixel. The children stay live.
#[test]
fn a_filter_makes_no_picture() {
    use crate::native_host::*;
    use bake_core::tags::Tag;
    use bake_host::HostCall;
    let mut host = bake_host::MockHostConfig::new();
    let root = host.root_view().0 as Ptr;
    host.with_c_vtable(|table| unsafe {
        let mut events = Events::default();
        let doc = bake_native_doc_new(table, root);
        bake_native_doc_set_hooks(doc, std::ptr::from_mut(&mut events).cast(), None, None, None);
        let state = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
        let panel = (*doc).create_node(Tag::View);
        let child = (*doc).create_node(Tag::View);
        (*doc).set_class_list(panel, "panel");
        (*doc).insert_node((*doc).core.root, panel, std::ptr::null_mut());
        (*doc).insert_node(panel, child, std::ptr::null_mut());
        for filter in ["blur(4px)", "brightness(0.5)", "drop-shadow(6px 0 0 blue)", "sepia(1)", "blur(0)", "brightness(1)", "none"] {
            (*doc).set_stylesheet("test", &format!(
                "bake-container {{width:32px;height:32px;background-color:red}} .panel {{filter:{filter}}}"
            ));
            bake_native_doc_commit(doc, 100., 100.);
            bake_native_doc_apply_effects(doc, state, 1., Some(paint), Some(clear), None);
            assert_eq!((events.bitmaps.len(), events.clears), (0, 0), "{filter}");
        }
        (*doc).set_stylesheet("test", "@keyframes soften {from {filter:blur(0)} to {filter:blur(8px)}} \
            bake-container {width:32px;height:32px;background-color:red} \
            .panel {opacity:0.99;filter:blur(0);transition:filter 100ms linear} .panel.moved {filter:blur(8px)} \
            .panel.animated {animation:soften 100ms linear forwards}");
        bake_native_doc_commit(doc, 100., 100.);
        for (start, class) in [(0., "panel moved"), (1000., "panel animated")] {
            (*doc).set_class_list(panel, class);
            bake_native_doc_commit(doc, 100., 100.);
            for step in [0., 50., 100., 150.] {
                bake_native_doc_tick_motion(doc, start + step);
                bake_native_doc_apply_effects(doc, state, 1., Some(paint), Some(clear), None);
                assert_eq!((events.bitmaps.len(), events.clears), (0, 0), "{class} at {step}");
            }
        }
        bake_native_doc_free(doc);
        bake_native_style_free(state);
    });
    assert!(host.calls.iter().all(|c| !matches!(c, HostCall::SetVisual { visual, .. } if visual.filter_blur != 0.)));
}

#[test]
fn backdrop_only_changes_reach_the_visual_callback_and_reset() {
    use crate::native_host::*;
    use bake_core::tags::Tag;
    use bake_host::HostCall;
    let mut host = bake_host::MockHostConfig::new();
    let root = host.root_view().0 as Ptr;
    host.with_c_vtable(|table| unsafe {
        let doc = bake_native_doc_new(table, root);
        let state = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
        let node = (*doc).create_node(Tag::View);
        (*doc).insert_node((*doc).core.root, node, std::ptr::null_mut());
        for value in ["blur(8px)", "blur(4px)", "none"] {
            (*doc).set_stylesheet("test", &format!(
                "bake-container {{width:32px;height:32px;backdrop-filter:{value}}}"
            ));
            bake_native_doc_commit(doc, 100., 100.);
            for _ in 0..2 {
                bake_native_doc_apply_effects(doc, state, 1., None, None, None);
            }
        }
        bake_native_doc_free(doc);
        bake_native_style_free(state);
    });
    let radii: Vec<_> = host.calls.iter().filter_map(|c| match c {
        HostCall::SetVisual { visual, .. } => Some(visual.backdrop_blur),
        _ => None,
    }).collect();
    assert_eq!(radii, [0., 8., 4., 0.]);
}

/// The bit of the tick is what a host draws its glasses again for. A closed menu that stays mounted at opacity 0 has no
/// glass, and the first frame in which it shows has one.
#[test]
fn a_glass_follows_what_is_behind_it_and_what_it_is_in() {
    use crate::native_host::*;
    use bake_core::tags::Tag;
    use bake_host::HostCall;
    const REFRESH: u32 = 1 << 30;
    let mut host = bake_host::MockHostConfig::new();
    let root = host.root_view().0 as Ptr;
    let mut glass_view = 0;
    host.with_c_vtable(|table| unsafe {
        let doc = bake_native_doc_new(table, root);
        let state = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
        let menu = (*doc).create_node(Tag::View);
        let glass = (*doc).create_node(Tag::View);
        let inside = (*doc).create_node(Tag::View);
        (*doc).insert_node((*doc).core.root, menu, std::ptr::null_mut());
        (*doc).insert_node(menu, glass, std::ptr::null_mut());
        (*doc).insert_node(glass, inside, std::ptr::null_mut());
        (*doc).set_stylesheet("test", ".menu {opacity:0;transition:opacity 100ms linear} .open {opacity:1} \
            .glass {width:32px;height:32px;backdrop-filter:blur(8px)} \
            .dot {transition:transform 100ms linear} .moved {transform:translateX(9px)}");
        let frame = move |now: f64| {
            let ticked = bake_native_doc_tick_motion(doc, now);
            bake_native_doc_apply_effects(doc, state, 1., None, None, None);
            ticked
        };
        let commit = move || {
            bake_native_doc_commit(doc, 100., 100.);
            bake_native_doc_apply_effects(doc, state, 1., None, None, None);
        };
        (*doc).set_class_list(menu, "menu");
        (*doc).set_class_list(glass, "glass");
        (*doc).set_class_list(inside, "dot");
        commit();
        glass_view = (*glass).view as usize;
        (*doc).set_class_list(menu, "menu open");
        commit();
        assert_eq!([0., 50., 100., 150.].map(frame), [1, 1 | REFRESH, REFRESH, 0], "the menu opens");
        (*doc).set_class_list(inside, "dot moved");
        commit();
        assert_eq!([1000., 1050., 1100., 1150.].map(frame), [1, 1, 0, 0], "a movement in the glass");
        bake_native_doc_free(doc);
        bake_native_style_free(state);
    });
    let mut radii: Vec<_> = host.calls.iter().filter_map(|c| match c {
        HostCall::SetVisual { view, visual, .. } if view.0 as usize == glass_view => Some(visual.backdrop_blur),
        _ => None,
    }).collect();
    radii.dedup();
    assert_eq!(radii, [0., 8.], "none while the menu is closed, then one");
}

#[test]
fn inline_accessibility_follows_the_paragraph_without_mounting_more_labels() {
    use crate::native_host::*;
    use bake_core::tags::Tag;
    use bake_host::HostCall;
    let mut host = bake_host::MockHostConfig::new();
    let root = host.root_view().0 as Ptr;
    host.with_c_vtable(|table| unsafe {
        let doc = bake_native_doc_new(table, root);
        let state = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
        let paragraph = (*doc).create_node(Tag::Text);
        let price = (*doc).create_node(Tag::Text);
        (*doc).insert_node((*doc).core.root, paragraph, std::ptr::null_mut());
        (*doc).insert_node(paragraph, price, std::ptr::null_mut());
        (*doc).set_attr(price, "data-testid", Some("price"));
        bake_native_node_set_text(price, c"$10".as_ptr(), 3);
        bake_native_doc_commit(doc, 320., 480.);
        assert!((*price).view.is_null());
        for _ in 0..2 {
            bake_native_doc_apply_effects(doc, state, 1., None, None, None);
        }
        (*doc).set_attr(price, "aria-hidden", Some("true"));
        bake_native_doc_commit(doc, 320., 480.);
        bake_native_doc_apply_effects(doc, state, 1., None, None, None);
        bake_native_doc_free(doc);
        bake_native_style_free(state);
    });
    let updates: Vec<_> = host.calls.iter().filter_map(|c| match c {
        HostCall::SetCustom { payload, .. } => Some(payload.utf8.as_str()),
        _ => None,
    }).collect();
    assert_eq!(updates.len(), 2);
    assert!(updates[0].contains(r#""testId":"price""#));
    assert!(updates[0].contains(r#""name":"$10""#));
    assert_eq!(updates[1], "");
}

/// A text inside another text has no place on the page, and keeps the lines it had. iOS still asks it for its parts after
/// each commit. What it says then stays off the page, and once it is a box of its own again its view gets the new parts.
#[test]
fn a_text_that_comes_back_from_another_text_sends_its_new_parts() {
    use crate::native_host::*;
    use bake_core::{doc::Doc, node::Node, tags::Tag};
    use bake_host::{HostCall, NativeHostConfig};
    use std::ptr::null_mut;
    unsafe fn text(doc: *mut NativeDoc, parent: *mut Node, attrs: &[(&str, &str)], words: &str) -> *mut Node {
        let node = (*doc).create_node(Tag::Text);
        attrs.iter().for_each(|(name, value)| (*doc).set_attr(node, name, Some(value)));
        if !words.is_empty() {
            (*doc).set_text(node, words);
        }
        (*doc).insert_node(parent, node, null_mut());
        node
    }
    const STEPS: [&str; 4] = ["at first", "away", "changed while away", "back"];
    for moves in [true, false] {
        for freed in [true, false] {
            let mut host = bake_host::MockHostConfig::new();
            let page = host.root_view();
            // Another kind of box is another view, so each step has its own.
            let mut views = Vec::new();
            host.with_c_vtable(|table| unsafe {
                let doc = bake_native_doc_new(table, page.0 as Ptr);
                let state = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
                (*doc).load_stylesheet(".flex { display: flex }");
                let root = (*doc).core.root;
                let outer = text(doc, root, &[], "");
                text(doc, outer, &[], "Around");
                (*doc).set_class_list(outer, if moves { "" } else { "flex" });
                let inner = text(doc, if moves { root } else { outer }, &[], "");
                let parts = ["one", "two"].map(|id| text(doc, inner, &[("data-testid", id)], "Old"));
                for step in STEPS {
                    match step {
                        "away" if moves => (*doc).insert_node(outer, inner, null_mut()),
                        "back" if moves => (*doc).insert_node(root, inner, null_mut()),
                        "away" => (*doc).set_class_list(outer, ""),
                        "back" => (*doc).set_class_list(outer, "flex"),
                        "changed while away" if freed => {
                            for part in parts {
                                (*doc).remove_node(inner, part);
                                Doc::release_node_async(part);
                            }
                            (*doc).drain_release_queue();
                            text(doc, inner, &[("data-testid", "three")], "New");
                        }
                        "changed while away" => parts.iter().for_each(|&part| (*doc).set_text(part, "New")),
                        _ => {}
                    }
                    bake_native_doc_commit(doc, 320., 480.);
                    // A call for the root tells where the step starts in the log.
                    (*doc).host.set_custom(page.0 as Ptr, &bake_host::CustomPayload {
                        utf8_ptr: step.as_ptr(),
                        utf8_len: step.len(),
                        ..Default::default()
                    });
                    bake_native_doc_apply_effects(doc, state, 1., None, None, None);
                    views.push(((*inner).view as usize, (*outer).view as usize));
                }
                bake_native_doc_free(doc);
                bake_native_style_free(state);
            });
            let what = format!("moves {moves}, parts freed {freed}");
            let mut parents = std::collections::HashMap::new();
            let mut told = Vec::new();
            for call in &host.calls {
                match call {
                    HostCall::InsertChild { parent, child, .. } => drop(parents.insert(*child, *parent)),
                    HostCall::RemoveChild { child, .. } => drop(parents.remove(child)),
                    HostCall::SetCustom { view, payload } if *view == page => told.push((payload.utf8.clone(), vec![])),
                    HostCall::SetCustom { view, payload } => {
                        let (mut at, mut steps) = (*view, 0);
                        while let Some(&parent) = parents.get(&at) {
                            (at, steps) = (parent, steps + 1);
                            assert!(steps < 9, "{what}: a circle of views");
                        }
                        told.last_mut().unwrap().1.push((view.0 as usize, at == page, payload.utf8.clone()));
                    }
                    _ => {}
                }
            }
            assert_eq!(told.iter().map(|(step, _)| step.as_str()).collect::<Vec<_>>(), STEPS, "{what}");
            let mut outer_before = 0;
            for ((step, sent), (inner_view, outer_view)) in told.iter().zip(views) {
                let of = |view| sent.iter().filter(|call| call.0 == view).collect::<Vec<_>>();
                let (own, around) = (of(inner_view), of(outer_view));
                assert_eq!(own.len() + around.len(), sent.len(), "{what}, {step}: a call for another view");
                match step.as_str() {
                    "at first" => assert!(own.len() == 1 && own[0].1 && own[0].2.contains("Old"), "{what}: {sent:?}"),
                    "back" => {
                        assert!(own.len() == 1 && own[0].1, "{what}: {sent:?}");
                        assert!(own[0].2.contains("New") && !own[0].2.contains("Old"), "{what}: {sent:?}");
                        // A new view has no old parts to lose.
                        assert_eq!(around.len(), usize::from(outer_view == outer_before), "{what}: {sent:?}");
                        assert!(around.iter().all(|call| call.2.is_empty()), "{what}: {sent:?}");
                    }
                    _ => {
                        assert!(own.iter().all(|call| !call.1), "{what}, {step}: a view on the page: {sent:?}");
                        let words = if step == "away" { "Old" } else { "New" };
                        assert!(around.len() == 1 && around[0].1 && around[0].2.contains(words), "{what}, {step}: {sent:?}");
                    }
                }
                outer_before = outer_view;
            }
        }
    }
}

/// `text-shadow` is inherited, and `none` ends it (Chromium 159).
#[test]
fn a_text_gets_the_shadow_of_its_own_style() {
    use crate::native_host::*;
    use bake_core::tags::Tag;
    unsafe extern "C" fn typography(ctx: Ptr, _: Ptr, _: Str, _: usize, _: u8, sh: Str, count: usize, _: u8, _: f32) {
        let shadows = String::from_utf8_lossy(std::slice::from_raw_parts(sh.cast(), count)).into_owned();
        (*ctx.cast::<Vec<String>>()).push(shadows);
    }
    let mut host = bake_host::MockHostConfig::new();
    let root = host.root_view().0 as Ptr;
    host.with_c_vtable(|table| unsafe {
        let mut seen = Vec::<String>::new();
        let ctx = std::ptr::from_mut(&mut seen).cast();
        let doc = bake_native_doc_new(table, root);
        bake_native_doc_set_hooks(doc, ctx, None, None, None);
        let state = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
        (*doc).load_stylesheet(".outer { font-family: Latin; text-shadow: 1px 1px red } .flat { text-shadow: none }");
        let outer = (*doc).create_node(Tag::View);
        (*doc).set_class_list(outer, "outer");
        (*doc).insert_node((*doc).core.root, outer, std::ptr::null_mut());
        for class in ["", "flat"] {
            let text = (*doc).create_node(Tag::Text);
            (*doc).set_class_list(text, class);
            (*doc).set_text(text, "Label");
            (*doc).insert_node(outer, text, std::ptr::null_mut());
        }
        bake_native_doc_commit(doc, 390., 844.);
        bake_native_doc_apply_effects(doc, state, 1., None, None, Some(typography));
        let mut told = std::mem::take(&mut *ctx.cast::<Vec<String>>());
        told.sort();
        assert_eq!(told, ["", "1,1,0,4294901760"]);
        bake_native_doc_free(doc);
        bake_native_style_free(state);
    });
}

/// A text field draws its value and its placeholder with the fonts of `font-family`, as a text does (#458). As in a
/// browser it does not take the fonts of the box around it by itself. The core's user agent style gives it `system-ui`.
#[test]
fn a_field_gets_the_font_family_and_the_synthesis_of_its_style() {
    use crate::native_host::*;
    use bake_core::tags::Tag;
    type Seen = Vec<(String, u8, String, Option<f32>)>;
    unsafe extern "C" fn typography(
        ctx: Ptr, _: Ptr, f: Str, len: usize, synthesis: u8, sh: Str, count: usize, _: u8, offset: f32,
    ) {
        let read = |p: Str, n| String::from_utf8_lossy(std::slice::from_raw_parts(p.cast(), n)).into_owned();
        (*ctx.cast::<Seen>()).push((read(f, len), synthesis, read(sh, count), offset.is_finite().then_some(offset)));
    }
    let mut host = bake_host::MockHostConfig::new();
    let root = host.root_view().0 as Ptr;
    host.with_c_vtable(|table| unsafe {
        let mut seen = Seen::new();
        let ctx = std::ptr::from_mut(&mut seen).cast();
        let doc = bake_native_doc_new(table, root);
        bake_native_doc_set_hooks(doc, ctx, None, None, None);
        let state = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
        (*doc).load_stylesheet(
            ".outer { font-family: Latin, Korean; text-shadow: 1px 1px red; text-underline-offset: 3px }
             .heir { font-family: inherit }
             .upright { font-synthesis-style: none }
             .other { font-family: Korean }",
        );
        let outer = (*doc).create_node(Tag::View);
        (*doc).set_class_list(outer, "outer");
        (*doc).insert_node((*doc).core.root, outer, std::ptr::null_mut());
        for multiline in ["false", "true"] {
            let field = (*doc).create_node(Tag::TextInput);
            (*doc).set_attr(field, "multiline", Some(multiline));
            (*doc).insert_node(outer, field, std::ptr::null_mut());
            for class in ["", "heir", "heir upright", "heir upright", "other"] {
                (*doc).set_class_list(field, class);
                bake_native_doc_commit(doc, 390., 844.);
                bake_native_doc_apply_effects(doc, state, 1., None, None, Some(typography));
            }
            // Told once for each change, without the shadow and the underline, which a field does not draw.
            let told = [("system-ui", 3), ("Latin,Korean", 3), ("Latin,Korean", 1), ("Korean", 3)];
            let told = told.map(|(family, synthesis)| (family.to_owned(), synthesis, String::new(), None));
            assert_eq!(std::mem::take(&mut *ctx.cast::<Seen>()), told, "multiline: {multiline}");
        }
        bake_native_doc_free(doc);
        bake_native_style_free(state);
    });
}

/// The ring lies on the edge of the box until every side has a line. A width whose style is `none` is no line.
#[test]
fn a_border_without_a_style_leaves_the_focus_ring_at_the_edge() {
    use crate::native_host::*;
    use bake_core::tags::Tag;
    let ring = |border: &str| {
        let mut events = Events::default();
        let ctx = std::ptr::from_mut(&mut events).cast();
        let mut host = bake_host::MockHostConfig::new();
        let root = host.root_view().0 as Ptr;
        host.with_c_vtable(|table| unsafe {
            let doc = bake_native_doc_new(table, root);
            bake_native_doc_set_hooks(doc, ctx, None, None, None);
            let state = bake_native_doc_set_styled_text_hooks(doc, None, None, None);
            (*doc).load_stylesheet(&format!(".box {{ width: 40px; height: 20px; {border} }}"));
            let node = (*doc).create_node(Tag::View);
            (*doc).set_class_list(node, "box");
            (*doc).insert_node((*doc).core.root, node, std::ptr::null_mut());
            bake_native_doc_commit(doc, 390., 844.);
            (*doc).focus_node(node, true);
            bake_native_doc_apply_effects(doc, state, 1., Some(paint), Some(clear), None);
            bake_native_doc_free(doc);
            bake_native_style_free(state);
        });
        assert_eq!(events.bitmaps.len(), 1, "one ring: {border}");
        events.bitmaps.remove(0)
    };
    let at_the_edge = ring("");
    for border in ["border-width: 1px", "border-width: 1px; border-style: none", "border-width: 1px; border-style: hidden"] {
        assert!(ring(border) == at_the_edge, "{border}");
    }
    assert!(ring("border: 1px solid transparent") != at_the_edge, "a line on every side");
}
