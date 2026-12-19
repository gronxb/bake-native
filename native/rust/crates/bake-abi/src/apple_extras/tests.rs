use super::*;
use crate::native_host::bake_native_doc_node_view;
use bake_core::tags::Tag;
use bake_host::CHostVTable;

unsafe extern "C" fn create_view(
    _ctx: *mut c_void,
    _kind: bake_host::HostNodeKind,
    _custom: u32,
) -> *mut c_void {
    Box::into_raw(Box::new(1u8)) as *mut c_void
}

unsafe extern "C" fn release_view(_ctx: *mut c_void, view: *mut c_void) {
    if !view.is_null() {
        drop(Box::from_raw(view as *mut u8));
    }
}

#[test]
fn sync_emits_effects_and_text_extras_and_caches_subsequent_commits() {
    #[derive(Default)]
    struct Seen {
        effects_calls: usize,
        last_w: u32,
        last_h: u32,
        text_calls: usize,
        last_family: String,
        last_shadow: String,
    }
    unsafe extern "C" fn on_fx(
        ctx: *mut c_void,
        _view: *mut c_void,
        _pl: f32,
        _pt: f32,
        _pr: f32,
        _pb: f32,
        w: u32,
        h: u32,
        _rgba: *const u8,
        rgba_len: usize,
        _suppress: u8,
    ) {
        let seen = &mut *(ctx as *mut Seen);
        seen.effects_calls += 1;
        seen.last_w = w;
        seen.last_h = h;
        assert_eq!(rgba_len, (w as usize) * (h as usize) * 4);
    }
    unsafe extern "C" fn on_text(
        ctx: *mut c_void,
        _view: *mut c_void,
        fam: *const c_char,
        fam_len: usize,
        _synth: u8,
        sh: *const c_char,
        sh_len: usize,
        _fvn: u8,
        _ul_offset: f32,
        _ph_argb: u32,
        _has_ph: u8,
    ) {
        let seen = &mut *(ctx as *mut Seen);
        seen.text_calls += 1;
        seen.last_family =
            std::str::from_utf8(std::slice::from_raw_parts(fam as *const u8, fam_len))
                .unwrap()
                .to_string();
        seen.last_shadow = std::str::from_utf8(std::slice::from_raw_parts(sh as *const u8, sh_len))
            .unwrap()
            .to_string();
    }

    let mut host = CHostVTable::default();
    host.create_view = Some(create_view);
    host.release_view = Some(release_view);
    let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
    let mut doc = Doc::new_with_host(host, root_sentinel);
    unsafe {
        doc.load_stylesheet(
            ".box { width: 80px; height: 40px; background: radial-gradient(circle, #ff0000, #0000ff); } \
             .txt { font-family: \"Bake Face\", sans-serif; text-shadow: 1px 2px 3px rgba(0, 0, 0, 0.5); }",
        );
        let b = doc.create_node(Tag::View);
        doc.set_class_list(b, "box");
        doc.insert_node(doc.root, b, std::ptr::null_mut());
        let t = doc.create_node(Tag::Text);
        doc.set_class_list(t, "txt");
        doc.set_text(t, "Shade");
        doc.insert_node(doc.root, t, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        let mut seen = Seen::default();
        let doc_ptr: *const Doc = &*doc;
        bake_native_doc_sync_css_extras(
            doc_ptr,
            (&mut seen as *mut Seen) as *mut c_void,
            2.0,
            Some(on_fx),
            None,
            Some(on_text),
        );
        assert_eq!(seen.effects_calls, 1);
        assert_eq!(seen.last_w, 160);
        assert_eq!(seen.last_h, 80);
        assert_eq!(seen.text_calls, 1);
        assert_eq!(seen.last_family, "Bake Face,sans-serif");
        assert!(seen.last_shadow.starts_with("1.000,2.000,3.000,"));

        // Second sync without style changes must hit cache (0 additional calls).
        bake_native_doc_sync_css_extras(
            doc_ptr,
            (&mut seen as *mut Seen) as *mut c_void,
            2.0,
            Some(on_fx),
            None,
            Some(on_text),
        );
        assert_eq!(seen.effects_calls, 1);
        assert_eq!(seen.text_calls, 1);

        bake_native_doc_release_extras(doc_ptr);
        drop(doc);
        drop(Box::from_raw(root_sentinel as *mut u8));
    }
}

#[test]
fn sync_backdrop_blur_and_input_effects_emit_and_cache() {
    #[derive(Default)]
    struct Seen {
        blurs: Vec<f32>,
        input_fx_calls: usize,
    }
    unsafe extern "C" fn on_blur(ctx: *mut c_void, _view: *mut c_void, r: f32) {
        let seen = &mut *(ctx as *mut Seen);
        seen.blurs.push(r);
    }
    unsafe extern "C" fn on_fx(
        ctx: *mut c_void,
        _view: *mut c_void,
        _pl: f32,
        _pt: f32,
        _pr: f32,
        _pb: f32,
        _w: u32,
        _h: u32,
        _rgba: *const u8,
        _rgba_len: usize,
        _suppress: u8,
    ) {
        let seen = &mut *(ctx as *mut Seen);
        seen.input_fx_calls += 1;
    }

    let mut host = CHostVTable::default();
    host.create_view = Some(create_view);
    host.release_view = Some(release_view);
    let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
    let mut doc = Doc::new_with_host(host, root_sentinel);
    unsafe {
        doc.load_stylesheet(
            ".scrim { width: 200px; height: 200px; backdrop-filter: blur(4px); } \
             .scrim.clear { backdrop-filter: none; } \
             input.ringed { width: 120px; height: 32px; box-shadow: 0 0 0 3px rgba(0, 0, 0, 0.25); }",
        );
        let scrim = doc.create_node(Tag::Div);
        doc.set_class_list(scrim, "scrim");
        doc.insert_node(doc.root, scrim, std::ptr::null_mut());
        let inp = doc.create_node(Tag::Input);
        doc.set_class_list(inp, "ringed");
        doc.insert_node(doc.root, inp, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        let mut seen = Seen::default();
        let doc_ptr: *const Doc = &*doc;
        let ctx = (&mut seen as *mut Seen) as *mut c_void;
        bake_native_doc_sync_css_extras(doc_ptr, ctx, 2.0, Some(on_fx), None, None);
        bake_native_doc_sync_backdrop_blur(doc_ptr, ctx, Some(on_blur));
        assert_eq!(seen.input_fx_calls, 1);
        assert_eq!(seen.blurs, vec![4.0]);

        // Unchanged commit hits cache.
        bake_native_doc_sync_backdrop_blur(doc_ptr, ctx, Some(on_blur));
        assert_eq!(seen.blurs, vec![4.0]);

        // Clearing backdrop-filter emits 0.0 once.
        doc.set_class_list(scrim, "scrim clear");
        doc.commit(390.0, 844.0);
        bake_native_doc_sync_backdrop_blur(doc_ptr, ctx, Some(on_blur));
        assert_eq!(seen.blurs, vec![4.0, 0.0]);

        bake_native_doc_release_extras(doc_ptr);
        drop(doc);
        drop(Box::from_raw(root_sentinel as *mut u8));
    }
}

#[test]
fn sync_ua_focus_ring_emits_and_caches() {
    #[derive(Default)]
    struct Seen {
        fx_calls: usize,
    }
    unsafe extern "C" fn on_fx(
        ctx: *mut c_void,
        _view: *mut c_void,
        pl: f32,
        _pt: f32,
        _pr: f32,
        _pb: f32,
        w: u32,
        h: u32,
        _rgba: *const u8,
        _rgba_len: usize,
        _suppress: u8,
    ) {
        assert!(pl >= 2.0);
        assert!(w > 0 && h > 0);
        let seen = &mut *(ctx as *mut Seen);
        seen.fx_calls += 1;
    }

    let mut host = CHostVTable::default();
    host.create_view = Some(create_view);
    host.release_view = Some(release_view);
    let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
    let mut doc = Doc::new_with_host(host, root_sentinel);
    unsafe {
        doc.load_stylesheet(".close { width: 28px; height: 28px; border-radius: 6px; }");
        let close = doc.create_node(Tag::Div);
        doc.set_class_list(close, "close");
        doc.insert_node(doc.root, close, std::ptr::null_mut());
        doc.input.focused = close;
        doc.input.focus_visible = true;

        doc.commit(200.0, 200.0);

        let mut seen = Seen::default();
        let doc_ptr: *const Doc = &*doc;
        let ctx = (&mut seen as *mut Seen) as *mut c_void;
        bake_native_doc_sync_css_extras(doc_ptr, ctx, 2.0, Some(on_fx), None, None);

        assert_eq!(seen.fx_calls, 1);

        bake_native_doc_sync_css_extras(doc_ptr, ctx, 2.0, Some(on_fx), None, None);
        assert_eq!(seen.fx_calls, 1);

        bake_native_doc_release_extras(doc_ptr);
        drop(doc);
        drop(Box::from_raw(root_sentinel as *mut u8));
    }
}

#[test]
fn resolves_live_node_view_and_guards_null_pointers() {
    let mut host = CHostVTable::default();
    host.create_view = Some(create_view);
    host.release_view = Some(release_view);
    let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
    let mut doc = Doc::new_with_host(host, root_sentinel);
    unsafe {
        assert!(bake_native_doc_node_view(std::ptr::null(), 1).is_null());
        assert!(bake_native_doc_node_view(&*doc, 0).is_null());

        let child = doc.create_node(Tag::Div);
        doc.insert_node(doc.root, child, std::ptr::null_mut());
        doc.commit(200.0, 200.0);

        let view = bake_native_doc_node_view(&*doc, child as usize);
        assert!(!view.is_null());
        assert_eq!(view, (*child).view);

        // Missing pointer returns null.
        assert!(bake_native_doc_node_view(&*doc, 0x1234).is_null());

        drop(doc);
        drop(Box::from_raw(root_sentinel as *mut u8));
    }
}

#[test]
fn sync_forwards_underline_offset_font_variant_numeric_and_placeholder_color() {
    #[derive(Default)]
    struct Seen {
        events: Vec<(usize, u8, Option<f32>, Option<u32>)>,
    }
    unsafe extern "C" fn on_text(
        ctx: *mut c_void,
        view: *mut c_void,
        _fam: *const c_char,
        _fam_len: usize,
        _synth: u8,
        _sh: *const c_char,
        _sh_len: usize,
        fvn: u8,
        ul_offset: f32,
        ph_argb: u32,
        has_ph: u8,
    ) {
        let seen = &mut *(ctx as *mut Seen);
        let ul = if ul_offset.is_finite() {
            Some(ul_offset)
        } else {
            None
        };
        let ph = if has_ph != 0 { Some(ph_argb) } else { None };
        seen.events.push((view as usize, fvn, ul, ph));
    }

    let mut host = CHostVTable::default();
    host.create_view = Some(create_view);
    host.release_view = Some(release_view);
    let root_sentinel = Box::into_raw(Box::new(0u8)) as *mut c_void;
    let mut doc = Doc::new_with_host(host, root_sentinel);
    unsafe {
        doc.load_stylesheet(
            ".nums { font-size: 16px; text-decoration: underline; text-underline-offset: 4px; font-variant-numeric: tabular-nums slashed-zero; } \
             .nums.reset { text-underline-offset: auto; font-variant-numeric: normal; } \
             input.ph::placeholder { color: #ff0000; opacity: 0.5; } \
             textarea.ph::placeholder { color: #00ff00; }",
        );
        let txt = doc.create_node(Tag::Text);
        doc.set_class_list(txt, "nums");
        doc.set_text(txt, "0123456789");
        doc.insert_node(doc.root, txt, std::ptr::null_mut());

        let inp = doc.create_node(Tag::Input);
        doc.set_class_list(inp, "ph");
        doc.insert_node(doc.root, inp, std::ptr::null_mut());

        let ta = doc.create_node(Tag::Textarea);
        doc.set_class_list(ta, "ph");
        doc.insert_node(doc.root, ta, std::ptr::null_mut());

        // Unstyled input must emit 0 callbacks (default).
        let plain_inp = doc.create_node(Tag::Input);
        doc.insert_node(doc.root, plain_inp, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        let mut seen = Seen::default();
        let doc_ptr: *const Doc = &*doc;
        let ctx = (&mut seen as *mut Seen) as *mut c_void;
        bake_native_doc_sync_css_extras(doc_ptr, ctx, 2.0, None, None, Some(on_text));

        assert_eq!(seen.events.len(), 3);
        let txt_view = (*txt).view as usize;
        let inp_view = (*inp).view as usize;
        let ta_view = (*ta).view as usize;

        let txt_ev = seen
            .events
            .iter()
            .find(|e| e.0 == txt_view)
            .expect("text event");
        assert_eq!(txt_ev.1, (1 << 3) | (1 << 4)); // tnum | zero
        assert_eq!(txt_ev.2, Some(4.0));
        assert_eq!(txt_ev.3, None);

        let inp_ev = seen
            .events
            .iter()
            .find(|e| e.0 == inp_view)
            .expect("input event");
        assert_eq!(inp_ev.1, 0);
        assert_eq!(inp_ev.2, None);
        assert_eq!(inp_ev.3, Some(0x80FF_0000));

        let ta_ev = seen
            .events
            .iter()
            .find(|e| e.0 == ta_view)
            .expect("textarea event");
        assert_eq!(ta_ev.1, 0);
        assert_eq!(ta_ev.2, None);
        assert_eq!(ta_ev.3, Some(0xFF00_FF00));

        // Second sync without changes hits cache.
        bake_native_doc_sync_css_extras(doc_ptr, ctx, 2.0, None, None, Some(on_text));
        assert_eq!(seen.events.len(), 3);

        // Clearing text extras and placeholder emits reset callbacks once, then caches default.
        doc.set_class_list(txt, "nums reset");
        doc.set_class_list(inp, "");
        doc.commit(390.0, 844.0);
        bake_native_doc_sync_css_extras(doc_ptr, ctx, 2.0, None, None, Some(on_text));
        assert_eq!(seen.events.len(), 5);
        assert!(seen.events[3..].contains(&(txt_view, 0, None, None)));
        assert!(seen.events[3..].contains(&(inp_view, 0, None, None)));

        bake_native_doc_sync_css_extras(doc_ptr, ctx, 2.0, None, None, Some(on_text));
        assert_eq!(seen.events.len(), 5);

        bake_native_doc_release_extras(doc_ptr);
        drop(doc);
        drop(Box::from_raw(root_sentinel as *mut u8));
    }
}
