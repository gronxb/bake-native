use crate::doc::{Doc, HostCallbacks};
use crate::tags::Tag;

/// The page is laid out inside `body`'s margin, as in Chromium: 8px by the user agent sheet
/// (examples/rn-migration has no reset: Chromium puts its first box at (8, 8), 374 wide in a
/// 390px viewport), or what a stylesheet sets.
#[test]
fn the_page_is_laid_out_inside_the_body_margin() {
    unsafe {
        for (css, origin, width) in [
            (".a { height: 10px; }", (8.0, 8.0), 374.0),
            ("body { margin: 0 } .a { height: 10px; }", (0.0, 0.0), 390.0),
            ("body { margin: 4px 12px } .a { height: 10px; }", (12.0, 4.0), 366.0),
        ] {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(css);
            let a = doc.create_node(Tag::Div);
            doc.set_class_list(a, "a");
            doc.insert_node(doc.root, a, std::ptr::null_mut());
            doc.commit(390.0, 844.0);
            let r = doc.node_rect(a);
            assert_eq!((r.x, r.y, r.w), (origin.0, origin.1, width), "{css}");
        }
    }
}

/// A `<button>` with `width: auto` laid out by a block container is as wide as its content
/// (Blink `LayoutBox::AutowidthShouldFitContent`), not the container: examples/rn-migration's
/// `<TouchableOpacity>` row in a `<List>` slot is 245.28 wide in a 374px slot in Chromium. A
/// flex item stretches as any item does.
#[test]
fn a_block_level_button_fits_its_content() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(
            r#"
            * { box-sizing: border-box; margin: 0; padding: 0; border: 0; }
            .wrap { display: block; width: 300px; }
            .col { display: flex; flex-direction: column; width: 300px; }
            .b { display: flex; flex-direction: row; gap: 12px; padding: 0 16px; }
            .blk { display: block; padding: 0 16px; }
            .fixed { display: flex; width: 200px; }
            .box { width: 50px; height: 20px; flex-shrink: 0; }
            "#,
        );
        let mk = |doc: &mut Doc, tag: Tag, class: &str, parent: *mut crate::node::Node| {
            let n = doc.create_node(tag);
            doc.set_class_list(n, class);
            doc.insert_node(parent, n, std::ptr::null_mut());
            n
        };
        let root = doc.root;
        let wrap = mk(&mut doc, Tag::Div, "wrap", root);
        let row = mk(&mut doc, Tag::Button, "b", wrap);
        mk(&mut doc, Tag::Div, "box", row);
        mk(&mut doc, Tag::Div, "box", row);
        let blk = mk(&mut doc, Tag::Button, "blk", wrap);
        mk(&mut doc, Tag::Div, "box", blk);
        let fixed = mk(&mut doc, Tag::Button, "fixed", wrap);
        mk(&mut doc, Tag::Div, "box", fixed);
        let col = mk(&mut doc, Tag::Div, "col", root);
        let item = mk(&mut doc, Tag::Button, "b", col);
        mk(&mut doc, Tag::Div, "box", item);
        let div = mk(&mut doc, Tag::Div, "b", wrap);
        mk(&mut doc, Tag::Div, "box", div);
        doc.commit(390.0, 844.0);

        let w = |n: *mut crate::node::Node| (*n).applied.frame.unwrap().w;
        assert_eq!(w(row), 144.0, "flex button in a block: 16 + 50 + 12 + 50 + 16");
        assert_eq!(w(blk), 82.0, "block button in a block: 16 + 50 + 16");
        assert_eq!(w(fixed), 200.0, "a width wins");
        assert_eq!(w(item), 300.0, "a flex item stretches");
        assert_eq!(w(div), 300.0, "a div fills its block container");
    }
}

/// `transform-origin` reaches the hosts as percentages of the laid-out border box: 10px of a
/// 200px wide box is 5%, 25px of a 100px tall one 25%.
#[test]
fn transform_origin_resolves_against_the_laid_out_box() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(
            r#"
            .a { width: 200px; height: 100px; transform: scale(2); transform-origin: 10px 25px; }
            .b { width: 200px; height: 100px; transform: scale(2); transform-origin: right top; }
            .c { width: 200px; height: 100px; transform: scale(2); }
            .d { width: 200px; height: 100px; font-size: 10px; transform: scale(2); transform-origin: 2em 60%; }
            .e { width: 200px; height: 100px; transform: scale(2); transform-origin: var(--o); --o: 50% 0px; }
            "#,
        );
        let mut nodes = Vec::new();
        for class in ["a", "b", "c", "d", "e"] {
            let n = doc.create_node(Tag::Div);
            doc.set_class_list(n, class);
            doc.insert_node(doc.root, n, std::ptr::null_mut());
            nodes.push(n);
        }
        doc.commit(390.0, 844.0);
        let origin = |n: *mut crate::node::Node| {
            let f = (*n).applied.frame.unwrap();
            (*n).computed.transform_origin_pct(f.w, f.h)
        };
        assert_eq!(origin(nodes[0]), (5.0, 25.0), "10px 25px");
        assert_eq!(origin(nodes[1]), (100.0, 0.0), "right top");
        assert_eq!(origin(nodes[2]), (50.0, 50.0), "initial");
        assert_eq!(origin(nodes[3]), (10.0, 60.0), "2em 60%");
        assert_eq!(origin(nodes[4]), (50.0, 0.0), "var()");
    }
}

/// CSS Container Queries (`container`, `container-type`, `container-name`, `@container`):
/// matches Chromium's size-container pass (shadcn Field `@container field-group (width>=28rem)`
/// and unnamed `@container (min-width: 250px)`), re-resolving descendants when container size changes.
#[test]
fn container_queries_resolve_against_laid_out_container_size() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(
            r#"
            body { margin: 0; font-size: 16px; }
            .group { container: field-group / inline-size; width: 500px; }
            .group.narrow { width: 300px; }
            .unnamed { container-type: inline-size; width: 260px; }
            .field { display: flex; flex-direction: column; }
            .item { width: 100px; height: 20px; }
            @container field-group (width>=28rem) {
                .field { flex-direction: row; }
            }
            .probe { width: 50px; height: 10px; }
            @container (min-width: 250px) {
                .probe { height: 40px; }
            }
            "#,
        );
        let group = doc.create_node(Tag::Div);
        doc.set_class_list(group, "group");
        doc.insert_node(doc.root, group, std::ptr::null_mut());

        let field = doc.create_node(Tag::Div);
        doc.set_class_list(field, "field");
        doc.insert_node(group, field, std::ptr::null_mut());

        let a = doc.create_node(Tag::Div);
        doc.set_class_list(a, "item");
        doc.insert_node(field, a, std::ptr::null_mut());

        let b = doc.create_node(Tag::Div);
        doc.set_class_list(b, "item");
        doc.insert_node(field, b, std::ptr::null_mut());

        let unnamed = doc.create_node(Tag::Div);
        doc.set_class_list(unnamed, "unnamed");
        doc.insert_node(doc.root, unnamed, std::ptr::null_mut());

        let probe = doc.create_node(Tag::Div);
        doc.set_class_list(probe, "probe");
        doc.insert_node(unnamed, probe, std::ptr::null_mut());

        doc.commit(600.0, 800.0);

        // 500px >= 28rem (448px): .field is flex-direction: row, so `b` is at x=100, y=0.
        let bf_wide = (*b).applied.frame.unwrap();
        assert_eq!((bf_wide.x, bf_wide.y), (100.0, 0.0), "wide field-group should be row");
        // 260px >= 250px: unnamed container query matches, so probe height is 40px.
        assert_eq!((*probe).applied.frame.unwrap().h, 40.0, "unnamed @container should match");

        // Shrink .group to 300px (< 448px): .field returns to column, so `b` is at x=0, y=20.
        doc.set_class_list(group, "group narrow");
        doc.commit(600.0, 800.0);
        let bf_narrow = (*b).applied.frame.unwrap();
        assert_eq!(
            (bf_narrow.x, bf_narrow.y),
            (0.0, 20.0),
            "narrow field-group should revert to column"
        );
    }
}

#[test]
fn scroll_margin_and_scroll_padding_computed_style_match_chromium() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(
            r#"
            .scroller {
                overflow-y: auto;
                overflow-x: hidden;
                height: 200px;
                scroll-padding-block: 12px 10%;
            }
            .item {
                height: 40px;
                scroll-margin-block: 6px 14px;
            }
            "#,
        );
        let scroller = doc.create_node(Tag::Div);
        doc.set_class_list(scroller, "scroller");
        doc.insert_node(doc.root, scroller, std::ptr::null_mut());

        let item = doc.create_node(Tag::Div);
        doc.set_class_list(item, "item");
        doc.insert_node(scroller, item, std::ptr::null_mut());

        doc.commit(320.0, 400.0);

        assert_eq!(doc.computed_style_prop(scroller, "overflow-y"), "auto");
        assert_eq!(doc.computed_style_prop(scroller, "overflow-x"), "hidden");
        assert_eq!(doc.computed_style_prop(scroller, "scroll-padding-top"), "12px");
        assert_eq!(doc.computed_style_prop(scroller, "scroll-padding-bottom"), "10%");
        assert_eq!(doc.computed_style_prop(scroller, "scroll-padding-left"), "auto");
        assert_eq!(doc.computed_style_prop(item, "scroll-margin-top"), "6px");
        assert_eq!(doc.computed_style_prop(item, "scroll-margin-bottom"), "14px");
        assert_eq!(doc.computed_style_prop(item, "scroll-margin-left"), "0px");
    }
}

#[test]
fn flex_order_and_inline_percent_translate_match_chromium() {
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(
            r#"
            body { margin: 0; }
            .row { display: flex; flex-direction: row; width: 200px; }
            .first { width: 100px; height: 20px; }
            .second { width: 30px; height: 20px; order: -9999; }
            .thumb { position: absolute; left: 50%; width: 12px; height: 12px; }
            "#,
        );
        let row = doc.create_node(Tag::Div);
        doc.set_class_list(row, "row");
        doc.insert_node(doc.root, row, std::ptr::null_mut());

        let first = doc.create_node(Tag::Div);
        doc.set_class_list(first, "first");
        doc.insert_node(row, first, std::ptr::null_mut());

        let second = doc.create_node(Tag::Div);
        doc.set_class_list(second, "second");
        doc.insert_node(row, second, std::ptr::null_mut());

        let thumb = doc.create_node(Tag::Span);
        doc.set_class_list(thumb, "thumb");
        doc.set_style(
            thumb,
            crate::style_keys::StyleKey::TranslateX,
            -50.0,
            crate::style_keys::UNIT_PERCENT,
        );
        doc.insert_node(doc.root, thumb, std::ptr::null_mut());

        doc.commit(200.0, 200.0);

        // order: -9999 moves `.second` to x=0 and shifts `.first` to x=30.
        assert_eq!(
            (*second).applied.frame.unwrap().x,
            0.0,
            "order-first child must be placed first"
        );
        assert_eq!(
            (*first).applied.frame.unwrap().x,
            30.0,
            "DOM-first child must follow order-first child"
        );
        // Inline translateX(-50%) on a 12px-wide box resolves to tx = -6px.
        assert_eq!(
            (*thumb).computed.transform.tx,
            -6.0,
            "inline translateX(-50%) must resolve against laid-out width"
        );
    }
}

#[test]
fn tab_size_expands_pre_tabs_and_empty_clip_path_hides_paint() {
    unsafe {
        let mut captured = String::new();
        unsafe extern "C" fn on_set_text(
            ctx: *mut std::ffi::c_void,
            _view: *mut std::ffi::c_void,
            utf8: *const u8,
            len: usize,
            _meta: *const crate::style::AppliedTextMeta,
        ) {
            let s = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
            if !s.is_empty() {
                let out = &mut *(ctx as *mut String);
                *out = s.to_owned();
            }
        }
        unsafe extern "C" fn on_create(
            _ctx: *mut std::ffi::c_void,
            _kind: u32,
        ) -> *mut std::ffi::c_void {
            static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(1);
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed) as *mut std::ffi::c_void
        }
        let mut doc = Doc::new(
            HostCallbacks {
                ctx: &mut captured as *mut String as *mut std::ffi::c_void,
                create_view: Some(on_create),
                set_text: Some(on_set_text),
                ..Default::default()
            },
            1 as *mut std::ffi::c_void,
        );
        doc.load_stylesheet(
            r#"
            .code { white-space: pre; tab-size: 4; }
            .sr { width: 1px; height: 1px; background-color: #ff0000; clip-path: inset(50%); }
            "#,
        );
        let pre = doc.create_node(Tag::Pre);
        doc.set_class_list(pre, "code");
        doc.set_text(pre, "a\tb");
        doc.insert_node(doc.root, pre, std::ptr::null_mut());

        let sr = doc.create_node(Tag::Span);
        doc.set_class_list(sr, "sr");
        doc.insert_node(doc.root, sr, std::ptr::null_mut());

        doc.commit(320.0, 400.0);
        assert_eq!(captured, "a   b", "tab-size: 4 must expand 'a\\tb' to 'a   b'");
        let vis = (*sr).applied.visual.expect("sr visual");
        assert_eq!(vis.opacity, 0.0, "clip-path: inset(50%) must suppress paint via opacity 0");
    }
}

#[test]
fn text_wrap_balance_pretty_and_nowrap_match_chromium() {
    unsafe {
        let mut captured: std::collections::HashMap<usize, String> =
            std::collections::HashMap::new();
        unsafe extern "C" fn on_set_text(
            ctx: *mut std::ffi::c_void,
            view: *mut std::ffi::c_void,
            utf8: *const u8,
            len: usize,
            _meta: *const crate::style::AppliedTextMeta,
        ) {
            let s = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
            let map = &mut *(ctx as *mut std::collections::HashMap<usize, String>);
            map.insert(view as usize, s.to_owned());
        }
        unsafe extern "C" fn on_create(
            _ctx: *mut std::ffi::c_void,
            _kind: u32,
        ) -> *mut std::ffi::c_void {
            static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(100);
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed) as *mut std::ffi::c_void
        }
        // Monospace metric: 7.0 px per char, 20.0 px line height.
        unsafe extern "C" fn on_measure(
            _ctx: *mut std::ffi::c_void,
            utf8: *const u8,
            len: usize,
            _font_size: f32,
            _weight: u16,
            max_lines: u8,
            max_w: f32,
            out_w: *mut f32,
            out_h: *mut f32,
        ) {
            let s = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
            let w = (s.chars().count() as f32) * 7.0;
            if max_lines == 1 || !max_w.is_finite() || w <= max_w {
                *out_w = w.min(max_w);
                *out_h = 20.0;
            } else {
                let lines = (w / max_w).ceil().max(1.0);
                *out_w = max_w;
                *out_h = lines * 20.0;
            }
        }
        let mut doc = Doc::new(
            HostCallbacks {
                ctx: &mut captured as *mut std::collections::HashMap<usize, String>
                    as *mut std::ffi::c_void,
                create_view: Some(on_create),
                set_text: Some(on_set_text),
                measure_text: Some(on_measure),
                ..Default::default()
            },
            1 as *mut std::ffi::c_void,
        );
        doc.load_stylesheet(
            r#"
            .bal { width: 370px; font-size: 14px; line-height: 20px; text-wrap: balance; }
            .prt { width: 300px; font-size: 14px; line-height: 20px; text-wrap: pretty; }
            .nw { width: 80px; font-size: 14px; line-height: 20px; text-wrap: nowrap; }
            "#,
        );
        let alert = "Your payment of $29.99 has been processed. A receipt has been sent to your email address.";
        let bal_wrap = doc.create_node(Tag::Div);
        doc.set_class_list(bal_wrap, "bal");
        let bal = doc.create_node(Tag::Span);
        doc.set_attr(bal, "data-bake-text", Some("1"));
        doc.set_text(bal, alert);
        doc.insert_node(bal_wrap, bal, std::ptr::null_mut());
        doc.insert_node(doc.root, bal_wrap, std::ptr::null_mut());

        let prt = doc.create_node(Tag::P);
        doc.set_class_list(prt, "prt");
        doc.set_text(prt, alert);
        doc.insert_node(doc.root, prt, std::ptr::null_mut());

        let nw = doc.create_node(Tag::P);
        doc.set_class_list(nw, "nw");
        doc.set_text(nw, "Two words here");
        doc.insert_node(doc.root, nw, std::ptr::null_mut());

        doc.commit(400.0, 400.0);

        // At 370px (7px/char), greedy wraps 52+36 chars; text-wrap: balance splits 44+44 while
        // keeping DOM text untouched for a11y/textContent.
        let bal_sent = captured.get(&((*bal).view as usize)).expect("bal text");
        assert_eq!(
            bal_sent,
            "Your payment of $29.99 has been processed. A\nreceipt has been sent to your email address."
        );
        assert_eq!(
            (*bal).text.as_deref(),
            Some(alert),
            "DOM text must stay untouched for a11y/textContent"
        );

        // text-wrap: pretty avoids orphan single word "address." on the last line.
        let prt_sent = captured.get(&((*prt).view as usize)).expect("prt text");
        assert!(
            !prt_sent.ends_with("\naddress."),
            "text-wrap: pretty should avoid orphan last word; got: {prt_sent:?}"
        );

        // text-wrap: nowrap sets effective white_space = 1 (nowrap).
        assert_eq!((*nw).computed.inherited.white_space, 1);
        assert_eq!((*nw).computed.inherited.text_wrap, 1);
    }
}

/// `<Pressable>` renders `<button>` with inline `display: flex; flex-direction: column;
/// text-align: start`. Inline `display: flex` disables `<button>`'s UA intrinsic centering
/// (`align-items: center` / `justify-content: center`), and inline `text-align: start`
/// inherits through `css_computed` to descendant `<Text>` nodes instead of leaking UA
/// `button { text-align: center }`.
#[test]
fn pressable_inline_flex_and_text_align_override_button_ua_defaults() {
    use crate::style_keys::{StyleKey, UNIT_POINT};
    use crate::tags::DISPLAY_FLEX;

    unsafe {
        // Case 1: With CSS stylesheet (UA `button { display: inline-block; text-align: center }`)
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(
            "* { box-sizing: border-box; margin: 0; padding: 0; } .bake-text { display: block; }",
        );

        // Switch-like Pressable: 42x24 column flex, justify-content: center, padding-horizontal: 3,
        // NO align-items specified -> 18x18 thumb must align left at x=3, NOT centered at x=12.
        let switch_btn = doc.create_node(Tag::Button);
        doc.set_style(switch_btn, StyleKey::Display, DISPLAY_FLEX as f64, UNIT_POINT);
        doc.set_style(switch_btn, StyleKey::FlexDirection, 1.0, UNIT_POINT); // column
        doc.set_style(switch_btn, StyleKey::JustifyContent, 2.0, UNIT_POINT); // center
        doc.set_style(switch_btn, StyleKey::TextAlign, 0.0, UNIT_POINT); // start
        doc.set_style(switch_btn, StyleKey::Width, 42.0, UNIT_POINT);
        doc.set_style(switch_btn, StyleKey::Height, 24.0, UNIT_POINT);
        doc.set_style(switch_btn, StyleKey::PaddingLeft, 3.0, UNIT_POINT);
        doc.set_style(switch_btn, StyleKey::PaddingRight, 3.0, UNIT_POINT);
        doc.set_style(switch_btn, StyleKey::BorderWidth, 0.0, UNIT_POINT);

        let thumb = doc.create_node(Tag::Div);
        doc.set_style(thumb, StyleKey::Width, 18.0, UNIT_POINT);
        doc.set_style(thumb, StyleKey::Height, 18.0, UNIT_POINT);
        doc.insert_node(switch_btn, thumb, std::ptr::null_mut());
        doc.insert_node(doc.root, switch_btn, std::ptr::null_mut());

        // Row-like Pressable with child Text: child Text must inherit text-align: start (0),
        // NOT UA button text-align: center (1).
        let row_btn = doc.create_node(Tag::Button);
        doc.set_style(row_btn, StyleKey::Display, DISPLAY_FLEX as f64, UNIT_POINT);
        doc.set_style(row_btn, StyleKey::FlexDirection, 0.0, UNIT_POINT); // row
        doc.set_style(row_btn, StyleKey::TextAlign, 0.0, UNIT_POINT); // start
        doc.set_style(row_btn, StyleKey::Width, 200.0, UNIT_POINT);

        let row_label = doc.create_node(Tag::Span);
        doc.set_class_list(row_label, "bake-text");
        doc.set_text(row_label, "src");
        doc.insert_node(row_btn, row_label, std::ptr::null_mut());
        doc.insert_node(doc.root, row_btn, std::ptr::null_mut());

        // Plain HTML <button> (no inline display / textAlign) keeps UA intrinsic centering and
        // child text-align: center (1).
        let plain_btn = doc.create_node(Tag::Button);
        doc.set_style(plain_btn, StyleKey::Width, 100.0, UNIT_POINT);
        doc.set_style(plain_btn, StyleKey::Height, 40.0, UNIT_POINT);
        let plain_label = doc.create_node(Tag::Span);
        doc.set_text(plain_label, "OK");
        doc.insert_node(plain_btn, plain_label, std::ptr::null_mut());
        doc.insert_node(doc.root, plain_btn, std::ptr::null_mut());

        doc.commit(390.0, 844.0);

        assert_eq!(
            (*switch_btn).computed.align_items,
            0,
            "Pressable inline display: flex must not inherit button_intrinsic_center align_items=center"
        );
        let thumb_frame = (*thumb).applied.frame.expect("thumb frame");
        assert_eq!(
            thumb_frame.x, 3.0,
            "unchecked switch thumb must sit at left padding (x=3), not centered (x=12)"
        );
        assert_eq!(
            (*row_btn).computed.justify_content,
            0,
            "Pressable inline display: flex must default justify_content to flex-start (0)"
        );
        assert_eq!(
            (*row_label).computed.inherited.text_align,
            0,
            "child Text inside Pressable must inherit inline text-align: start (0), not UA center (1)"
        );
        assert_eq!(
            (*plain_btn).computed.align_items,
            3,
            "plain <button> keeps UA vertical centering"
        );
        assert_eq!(
            (*plain_btn).computed.justify_content,
            2,
            "plain <button> keeps UA horizontal centering"
        );
        assert_eq!(
            (*plain_label).computed.inherited.text_align,
            1,
            "child inside plain <button> still inherits UA text-align: center"
        );

        // Case 2: Zero-CSS fast path (`StyleComputed::resolve`) must match.
        let mut nocss = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        let nb = nocss.create_node(Tag::Button);
        nocss.set_style(nb, StyleKey::Display, DISPLAY_FLEX as f64, UNIT_POINT);
        nocss.set_style(nb, StyleKey::FlexDirection, 1.0, UNIT_POINT);
        nocss.set_style(nb, StyleKey::JustifyContent, 2.0, UNIT_POINT);
        nocss.set_style(nb, StyleKey::Width, 42.0, UNIT_POINT);
        nocss.set_style(nb, StyleKey::Height, 24.0, UNIT_POINT);
        nocss.set_style(nb, StyleKey::PaddingLeft, 3.0, UNIT_POINT);
        let nt = nocss.create_node(Tag::Div);
        nocss.set_style(nt, StyleKey::Width, 18.0, UNIT_POINT);
        nocss.set_style(nt, StyleKey::Height, 18.0, UNIT_POINT);
        nocss.insert_node(nb, nt, std::ptr::null_mut());
        nocss.insert_node(nocss.root, nb, std::ptr::null_mut());
        nocss.commit(390.0, 844.0);
        assert_eq!((*nb).computed.align_items, 0, "no-CSS Pressable align_items");
        assert_eq!((*nt).applied.frame.expect("nt frame").x, 3.0, "no-CSS switch thumb x=3");
    }
}

#[test]
fn inline_font_size_recomputes_unitless_css_line_height() {
    use crate::style_keys::{StyleKey, UNIT_POINT};
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(
            "body { font-size: 16px; line-height: 1.4; }
             .text-base { font-size: 14px; line-height: 1.4; }
             .fixed-lh { font-size: 14px; line-height: 24px; }",
        );
        // 1. Unitless CSS line-height + inline fontSize: 12 -> 12 * 1.4 = 16.8 (1/64 truncated = 16.796875).
        let a = doc.create_node(Tag::Text);
        doc.set_class_list(a, "text-base");
        doc.set_style(a, StyleKey::FontSize, 12.0, UNIT_POINT);
        doc.insert_node(doc.root, a, std::ptr::null_mut());

        // 2. Fixed px CSS line-height + inline fontSize: 12 -> stays 24px.
        let b = doc.create_node(Tag::Text);
        doc.set_class_list(b, "fixed-lh");
        doc.set_style(b, StyleKey::FontSize, 12.0, UNIT_POINT);
        doc.insert_node(doc.root, b, std::ptr::null_mut());

        // 3. Unitless CSS line-height + inline fontSize: 12 + inline lineHeight: 20 -> 20px wins.
        let c = doc.create_node(Tag::Text);
        doc.set_class_list(c, "text-base");
        doc.set_style(c, StyleKey::FontSize, 12.0, UNIT_POINT);
        doc.set_style(c, StyleKey::LineHeight, 20.0, UNIT_POINT);
        doc.insert_node(doc.root, c, std::ptr::null_mut());

        doc.commit(390.0, 844.0);
        let expected = ((12.0_f64 * 1.4) as f32 * 64.0).trunc() / 64.0;
        assert!(
            ((*a).computed.inherited.line_height - expected).abs() < 0.001,
            "unitless line-height must scale with inline fontSize: expected {expected}, got {}",
            (*a).computed.inherited.line_height
        );
        assert!(
            ((*b).computed.inherited.line_height - 24.0).abs() < 0.001,
            "fixed px line-height must not change with inline fontSize: got {}",
            (*b).computed.inherited.line_height
        );
        assert!(
            ((*c).computed.inherited.line_height - 20.0).abs() < 0.001,
            "inline lineHeight must override CSS factor: got {}",
            (*c).computed.inherited.line_height
        );
    }
}

#[test]
fn nested_and_mixed_percent_math_layout() {
    let css = "
        .box-min { width: min(200px, 100%); height: 20px; }
        .box-clamp { width: clamp(100px, 50%, 180px); height: 20px; }
        .box-calc-min { width: calc(100% - min(40px, 20%)); height: 20px; }
        .box-pad { box-sizing: border-box; width: 100%; padding-left: max(12px, min(10%, 32px)); }
        .box-pad-child { width: 100%; height: 10px; }
    ";
    let measure = |container_w: f32, cls: &str| -> (f32, f32) {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(css);
            let container = doc.create_node(Tag::Div);
            doc.set_attr(container, "style", Some(&format!("width: {container_w}px; display: block;")));
            doc.insert_node(doc.root, container, std::ptr::null_mut());
            let target = doc.create_node(Tag::Div);
            doc.set_class_list(target, cls);
            doc.insert_node(container, target, std::ptr::null_mut());
            let child = if cls == "box-pad" {
                let c = doc.create_node(Tag::Div);
                doc.set_class_list(c, "box-pad-child");
                doc.insert_node(target, c, std::ptr::null_mut());
                Some(c)
            } else {
                None
            };
            doc.commit(600.0, 600.0);
            let w = doc.node_rect(target).w;
            let child_x = child.map(|c| doc.node_rect(c).x - doc.node_rect(target).x).unwrap_or(0.0);
            (w, child_x)
        }
    };

    // width: min(200px, 100%) -> 200px in 300px, 150px in 150px
    assert!((measure(300.0, "box-min").0 - 200.0).abs() < 0.05);
    assert!((measure(150.0, "box-min").0 - 150.0).abs() < 0.05);

    // width: clamp(100px, 50%, 180px) -> 100px in 160px, 150px in 300px, 180px in 500px
    assert!((measure(160.0, "box-clamp").0 - 100.0).abs() < 0.05);
    assert!((measure(300.0, "box-clamp").0 - 150.0).abs() < 0.05);
    assert!((measure(500.0, "box-clamp").0 - 180.0).abs() < 0.05);

    // width: calc(100% - min(40px, 20%)) -> 80px in 100px, 260px in 300px
    assert!((measure(100.0, "box-calc-min").0 - 80.0).abs() < 0.05);
    assert!((measure(300.0, "box-calc-min").0 - 260.0).abs() < 0.05);

    // padding-left: max(12px, min(10%, 32px)) -> 20px in 200px, 32px in 400px, 12px in 80px
    assert!((measure(200.0, "box-pad").1 - 20.0).abs() < 0.05);
    assert!((measure(400.0, "box-pad").1 - 32.0).abs() < 0.05);
    assert!((measure(80.0, "box-pad").1 - 12.0).abs() < 0.05);
}

#[test]
fn math_clamp_min_gt_max_grid_border_radius_and_dynamic_gap_relayout() {
    let css = "
        body { margin: 0; }
        .clamp-inverted { width: clamp(140px, 50%, 100px); height: 20px; }
        .row-a { display: flex; flex-direction: row; width: 400px; gap: min(12px, 5%); }
        .row-b { display: flex; flex-direction: row; width: 400px; gap: min(32px, 10%); }
        .item { width: 50px; height: 20px; }
        .grid-math { display: grid; width: 400px; grid-template-columns: min(120px, 25%) 1fr; }
        .rounded { width: 200px; height: 100px; border-radius: min(24px, 10%); }
    ";
    unsafe {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        doc.load_stylesheet(css);

        // 1. clamp(min > max): min wins (CSS Values 4: max(140, min(50%, 100)) = 140).
        let clamped = doc.create_node(Tag::Div);
        doc.set_class_list(clamped, "clamp-inverted");
        doc.insert_node(doc.root, clamped, std::ptr::null_mut());

        // 2. Dynamic gap change: min(12px, 5% of 400=20) = 12px -> min(32px, 10% of 400=40) = 32px.
        let row = doc.create_node(Tag::Div);
        doc.set_class_list(row, "row-a");
        doc.insert_node(doc.root, row, std::ptr::null_mut());
        let i1 = doc.create_node(Tag::Div);
        doc.set_class_list(i1, "item");
        doc.insert_node(row, i1, std::ptr::null_mut());
        let i2 = doc.create_node(Tag::Div);
        doc.set_class_list(i2, "item");
        doc.insert_node(row, i2, std::ptr::null_mut());

        // 3. grid-template-columns: min(120px, 25% of 400 = 100px) 1fr -> 100px + 300px.
        let grid = doc.create_node(Tag::Div);
        doc.set_class_list(grid, "grid-math");
        doc.insert_node(doc.root, grid, std::ptr::null_mut());
        let g1 = doc.create_node(Tag::Div);
        let g2 = doc.create_node(Tag::Div);
        doc.insert_node(grid, g1, std::ptr::null_mut());
        doc.insert_node(grid, g2, std::ptr::null_mut());

        // 4. border-radius: min(24px, 10% of min(200, 100) = 10px) -> 10px.
        let rounded = doc.create_node(Tag::Div);
        doc.set_class_list(rounded, "rounded");
        doc.insert_node(doc.root, rounded, std::ptr::null_mut());

        doc.commit(400.0, 600.0);
        assert!((doc.node_rect(clamped).w - 140.0).abs() < 0.05);
        assert!((doc.node_rect(i2).x - doc.node_rect(row).x - 62.0).abs() < 0.05); // 50 + 12
        assert!((doc.node_rect(g1).w - 100.0).abs() < 0.05);
        assert!((doc.node_rect(g2).w - 300.0).abs() < 0.05);
        assert!(((*rounded).computed.border_radius_tl - 10.0).abs() < 0.05);

        // Toggle class to trigger dynamic CSS gap relayout.
        doc.set_class_list(row, "row-b");
        doc.commit(400.0, 600.0);
        assert!((doc.node_rect(i2).x - doc.node_rect(row).x - 82.0).abs() < 0.05); // 50 + 32
    }
}
