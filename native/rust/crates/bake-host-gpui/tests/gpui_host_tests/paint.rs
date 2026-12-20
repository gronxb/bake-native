use super::*;

#[test]
fn gpui_svg_presentational_width_height_yields_to_css_size_rules() {
    let mut host = BakeDesktopHost::new(380.0, 200.0, 2.0);
    host.load_stylesheet(
        r#"
        :root { --spacing: 4px; }
        .row { display: flex; flex-direction: row; gap: 8px; }
        .icon-btn {
            width: 32px;
            height: 32px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
        }
        .\[\&_svg\:not\(\[class\*\=\27 size-\27 \]\)\]\:size-4 svg:not([class*=size-]) {
            width: calc(var(--spacing) * 4);
            height: calc(var(--spacing) * 4);
        }
        .size-4 {
            width: calc(var(--spacing) * 4);
            height: calc(var(--spacing) * 4);
        }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var row = __bn.create({div});
        __bn.className(row, "row");

        // 1. Lucide <Settings /> inside shadcn <Button size="icon"> (`[&_svg:not([class*='size-'])]:size-4`)
        var btn = __bn.create({button});
        __bn.attr(btn, "role", "button");
        __bn.className(btn, "icon-btn [&_svg:not([class*='size-'])]:size-4");
        var gear = __bn.create({svg});
        __bn.className(gear, "lucide lucide-settings");
        __bn.attr(gear, "width", "24");
        __bn.attr(gear, "height", "24");
        __bn.customPayload(gear, '<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/></svg>');
        __bn.insert(btn, gear, null);

        // 2. Lucide <Check className="size-4" /> with explicit CSS class overriding width="24"
        var check = __bn.create({svg});
        __bn.className(check, "lucide lucide-check size-4");
        __bn.attr(check, "width", "24");
        __bn.attr(check, "height", "24");
        __bn.customPayload(check, '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg>');

        // 3. Plain <svg width="24" height="24"> with no CSS sizing -> keeps 24x24 presentational fallback
        var bare = __bn.create({svg});
        __bn.attr(bare, "width", "24");
        __bn.attr(bare, "height", "24");
        __bn.customPayload(bare, '<svg width="24" height="24" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>');

        __bn.insert(row, btn, null);
        __bn.insert(row, check, null);
        __bn.insert(row, bare, null);
        __bn.insert(root, row, null);
        __bn.commit();
        "#,
        div = Tag::View as u32,
        button = Tag::View as u32,
        svg = Tag::Svg as u32,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "svg_size.js")
        .expect("eval svg_size.js");

    let scene = host.build_scene(380.0, 200.0, 2.0);
    let svgs: Vec<_> = scene.records.iter().filter(|r| r.tag == Tag::Svg).collect();
    assert_eq!(svgs.len(), 3, "expected 3 SVG records");

    // 1. Settings gear inside Button: CSS `[&_svg:not([class*='size-'])]:size-4` -> 16x16 (NOT 24x24!)
    assert!(
        (svgs[0].bounds.w - 16.0).abs() < 0.5 && (svgs[0].bounds.h - 16.0).abs() < 0.5,
        "Settings gear SVG inside [&_svg:not([class*='size-'])]:size-4 must be 16x16, got {}x{}",
        svgs[0].bounds.w,
        svgs[0].bounds.h
    );
    // 2. Check icon with `.size-4`: CSS `.size-4` -> 16x16 (NOT 24x24!)
    assert!(
        (svgs[1].bounds.w - 16.0).abs() < 0.5 && (svgs[1].bounds.h - 16.0).abs() < 0.5,
        "Check SVG with .size-4 must be 16x16, got {}x{}",
        svgs[1].bounds.w,
        svgs[1].bounds.h
    );
    // 3. Bare SVG with width="24" height="24": fallback -> 24x24
    assert!(
        (svgs[2].bounds.w - 24.0).abs() < 0.5 && (svgs[2].bounds.h - 24.0).abs() < 0.5,
        "Bare SVG with width/height attrs must fall back to 24x24, got {}x{}",
        svgs[2].bounds.w,
        svgs[2].bounds.h
    );
}

#[test]
fn gpui_shadcn_tw_animate_css_minified_var_enter_animation_plays_smoothly() {
    let mut host = BakeDesktopHost::new(380.0, 400.0, 2.0);
    // Exact minified Tailwind v4 + tw-animate-css pattern emitted by LightningCSS:
    // adjacent `var(...)var(...)` with zero whitespace, and `translate3d(...)scale3d(...)rotate(...)`.
    host.load_stylesheet(
        r#"
        :root { --spacing: 4px; }
        .card { width: 340px; height: 200px; background-color: #18181b; }
        .animate-in {
            animation: enter var(--tw-animation-duration,var(--tw-duration,.15s))var(--tw-ease,ease)var(--tw-animation-delay,0s)var(--tw-animation-iteration-count,1)var(--tw-animation-direction,normal)var(--tw-animation-fill-mode,none);
        }
        .fade-in { --tw-enter-opacity: 0; }
        .slide-in-from-bottom-1 { --tw-enter-translate-y: calc(var(--spacing) * 1); }
        .duration-200 { --tw-duration: 200ms; }
        @keyframes enter {
            0% {
                opacity: var(--tw-enter-opacity,1);
                transform: translate3d(var(--tw-enter-translate-x,0),var(--tw-enter-translate-y,0),0)scale3d(var(--tw-enter-scale,1),var(--tw-enter-scale,1),var(--tw-enter-scale,1))rotate(var(--tw-enter-rotate,0));
            }
        }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var card = __bn.create({div});
        __bn.className(card, "card animate-in fade-in slide-in-from-bottom-1 duration-200");
        __bn.insert(root, card, null);
        __bn.commit();
        "#,
        div = Tag::View as u32,
    );

    host.boot_hermes_and_eval(js.as_bytes(), "tw_animate.js")
        .expect("eval tw_animate.js");

    assert!(
        host.has_active_motion(),
        "minified tw-animate-css `animate-in` must register an active CSS keyframe animation"
    );

    // Tick at t=0ms -> starts at opacity ~0 and translateY = +4px
    unsafe { host.document_mut().tick_motion(1000.0) };
    let card_ptr = unsafe { (&(*host.document().root).children)[0] };
    let op0 = unsafe { (*card_ptr).computed.opacity };
    let ty0 = unsafe { (*card_ptr).computed.transform.ty };
    assert!(op0 < 0.05, "at t=0ms opacity must start near 0, got {op0}");
    assert!((ty0 - 4.0).abs() < 0.5, "at t=0ms translateY must start at ~4px, got {ty0}");

    // Tick at t=100ms (mid-animation of 200ms) -> intermediate opacity and translateY
    unsafe { host.document_mut().tick_motion(1100.0) };
    let op_mid = unsafe { (*card_ptr).computed.opacity };
    let ty_mid = unsafe { (*card_ptr).computed.transform.ty };
    assert!(
        op_mid > 0.15 && op_mid < 0.95,
        "at t=100ms opacity must interpolate smoothly, got {op_mid}"
    );
    assert!(
        ty_mid > 0.1 && ty_mid < 3.8,
        "at t=100ms translateY must slide smoothly toward 0, got {ty_mid}"
    );

    // Tick at t=250ms (completed) -> settled at opacity=1, translateY=0, no active motion
    unsafe { host.document_mut().tick_motion(1250.0) };
    let op_end = unsafe { (*card_ptr).computed.opacity };
    let ty_end = unsafe { (*card_ptr).computed.transform.ty };
    assert!((op_end - 1.0).abs() < 0.01, "at t=250ms opacity must settle at 1, got {op_end}");
    assert!(ty_end.abs() < 0.1, "at t=250ms translateY must settle at 0, got {ty_end}");
    assert!(!host.has_active_motion(), "animation must finish after 200ms");

    // Regression guard: animating an SVG's opacity across 20 fade-in frames must rasterize the
    // SVG via `bake_svg` at most ONCE (no per-frame CPU SVG re-parse / re-rasterization stall).
    let mut svg_cache = bake_host_gpui::element::SvgImageCache::default();
    let qr_svg = r##"<svg viewBox="-1 -1 35 35"><path d="M0 0h7v7h-7zM10 0h3v3h-3zM26 0h7v7h-7z" fill="#16171a"/></svg>"##;
    for step in 1..=20 {
        let op = (step as f32) / 20.0;
        assert!(
            svg_cache
                .get_or_rasterize_colored(qr_svg, 136.0, 136.0, 272, 272, 0xFF16171A, op)
                .is_some()
        );
    }
    assert_eq!(
        svg_cache.svg_rasterize_count(),
        1,
        "SVG must be rasterized only once across opacity fade-in frames"
    );
}

/// `background-clip: padding-box` (shadcn/ui's bg-clip-padding): the background is painted in
/// the padding box, inset by each side's border width, its corners the outer radius less the
/// border (CSS Backgrounds 3 §3.7, at least 0); border-box keeps the whole box.
#[test]
fn gpui_background_clip_padding_box_insets_the_background_by_the_border() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 2.0);
    host.load_stylesheet(
        r#"
        .box { width: 100px; height: 40px; border: 4px solid rgb(255 0 0 / 0.5); border-radius: 10px;
               background-color: rgb(0 0 255 / 0.5); }
        .padding { background-clip: padding-box; }
        .small-radius { background-clip: padding-box; border-radius: 3px; }
        .one-side { background-clip: padding-box; border-width: 0 0 2px; border-radius: 0; }
        .gradient { background-clip: padding-box; background-image: linear-gradient(90deg, red, blue); }
        "#,
    );
    let js = format!(
        r#"
        var root = __bn.root();
        ["box", "box padding", "box small-radius", "box one-side", "box gradient"].forEach(function (c) {{
            var n = __bn.create({});
            __bn.className(n, c);
            __bn.insert(root, n, null);
        }});
        __bn.commit();
        "#,
        Tag::View as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "background_clip.js").expect("eval");
    let scene = host.build_scene(320.0, 480.0, 2.0);
    let rec = |i: usize| &scene.records[i];
    let r = |i: usize| [rec(i).radius[0], rec(i).radius[1], rec(i).radius[2], rec(i).radius[3]];

    // border-box (the initial value): the background fills the border box.
    assert_eq!(rec(0).background_clip, 0);
    assert_eq!(rec(0).padding_box(r(0)), None);
    // padding-box: inset 4px on every side, corners 10 - 4.
    assert_eq!(rec(1).background_clip, 1);
    assert_eq!(rec(1).padding_box(r(1)), Some(([4.0; 4], [[6.0; 2]; 4])));
    // A radius smaller than the border leaves square inner corners.
    assert_eq!(rec(2).padding_box(r(2)), Some(([4.0; 4], [[0.0; 2]; 4])));
    // Only the bottom border insets.
    assert_eq!(rec(3).padding_box(r(3)), Some(([0.0, 0.0, 2.0, 0.0], [[0.0; 2]; 4])));
    // A gradient is clipped the same way.
    assert!(rec(4).gradient.is_active());
    assert_eq!(rec(4).padding_box(r(4)), Some(([4.0; 4], [[6.0; 2]; 4])));

    // Calibration: padding-box without a border fills the whole box.
    let mut bare = rec(1).clone();
    bare.border_widths = [0.0; 4];
    assert_eq!(bare.padding_box(r(1)), None);
}

/// `background-clip: padding-box` reaches the paint record of every view kind that draws a
/// background (one shared painter, `paint_record`): the repro
/// `<span style="border:4px solid transparent;background:red;background-clip:padding-box">x</span>`
/// and one element per kind. Calibration: the same elements without padding-box fill the border box.
#[test]
fn gpui_background_clip_padding_box_on_every_view_kind() {
    use bake_core::custom_view::{CUSTOM_TYPE_CHART, CUSTOM_TYPE_SELECT, CUSTOM_TYPE_VIDEO};
    let kinds = [
        ("span", Tag::Text, 0),
        ("input", Tag::TextInput, 0),
        ("textarea", Tag::TextInput, 0),
        ("select", Tag::Custom, CUSTOM_TYPE_SELECT),
        ("img", Tag::Image, 0),
        ("svg", Tag::Svg, 0),
        ("chart", Tag::Custom, CUSTOM_TYPE_CHART),
        ("scroll", Tag::ScrollView, 0),
        ("list", Tag::List, 0),
        ("video", Tag::Custom, CUSTOM_TYPE_VIDEO),
        ("button", Tag::View, 0),
    ];
    for clip in ["padding-box", "border-box"] {
        let mut host = BakeDesktopHost::new(320.0, 900.0, 2.0);
        host.load_stylesheet(&format!(
            ".k {{ display: block; width: 40px; height: 40px; border: 4px solid transparent; background: red; background-clip: {clip}; }}"
        ));
        let creates: String = kinds
            .iter()
            .map(|&(name, tag, subtype)| {
                let create = match tag {
                    Tag::Custom => format!("__bn.createCustom({subtype})"),
                    _ => format!("__bn.create({})", tag as u32),
                };
                let attrs = match name {
                    "textarea" => "__bn.attr(n, 'multiline', 'true');",
                    "button" => "__bn.attr(n, 'role', 'button');",
                    _ => "",
                };
                format!("var n = {create}; {attrs} __bn.className(n, 'k'); __bn.insert(root, n, null);")
            })
            .collect();
        let js = format!("var root = __bn.root(); {creates} __bn.commit();");
        host.boot_hermes_and_eval(js.as_bytes(), "background_clip_kinds.js").expect("eval");
        let scene = host.build_scene(320.0, 900.0, 2.0);
        let red: Vec<_> = scene.records.iter().filter(|r| r.bg_argb == 0xFFFF_0000).collect();
        assert_eq!(red.len(), kinds.len(), "{clip}: one red record per kind, got {}", red.len());
        for (rec, (name, _, _)) in red.iter().zip(kinds.iter()) {
            let want = (clip == "padding-box").then_some(([4.0; 4], [[0.0; 2]; 4]));
            assert_eq!(rec.padding_box(rec.radius), want, "{name} ({clip})");
        }
    }
}

/// Unequal adjacent borders: Chromium shapes each axis of the padding box's corner on its own
/// (horizontal radius = r - border-left / right, vertical = r - border-top / bottom). Expected
/// values from Chromium (tests/e2e/parity5/inner-corner-probe.ts): for `border-width: 2px 8px;
/// border-radius: 10px` the inner corner reaches full coverage at x = 8 + 2 on the top edge and
/// at y = 2 + 8 on the left edge, an ellipse 2 x 8. Calibration: the wider border on both axes
/// (2 x 2) is rejected.
#[test]
fn gpui_background_clip_padding_box_unequal_borders_shape_each_axis() {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 2.0);
    host.load_stylesheet(
        ".k { width: 44px; height: 36px; border-style: solid; border-color: transparent; border-width: 2px 8px;
              border-radius: 10px; background: red; background-clip: padding-box; }",
    );
    let js = format!(
        "var root = __bn.root(); var n = __bn.create({}); __bn.className(n, 'k'); __bn.insert(root, n, null); __bn.commit();",
        Tag::View as u32
    );
    host.boot_hermes_and_eval(js.as_bytes(), "unequal_borders.js").expect("eval");
    let scene = host.build_scene(320.0, 480.0, 2.0);
    let rec = scene.records.iter().find(|r| r.bg_argb == 0xFFFF_0000).expect("the box");
    let (insets, radii) = rec.padding_box(rec.radius).expect("padding box");
    assert_eq!(insets, [2.0, 8.0, 2.0, 8.0]);
    assert_eq!(radii, [[2.0, 8.0]; 4]);
    assert_ne!(radii, [[2.0, 2.0]; 4], "calibration: the wider border on both axes");
}

/// `overflow: hidden` clips an element's own content (its text) to its padding box, not
/// only its children, on the page and in a modal: a `.sr-only` label (1x1, overflow hidden)
/// paints nothing. Its background, border and shadow are not clipped by its own overflow.
/// Repro: react-shadcn `dialog-open` on mac painted the close button's sr-only "Close".
#[test]
fn gpui_overflow_hidden_clips_the_elements_own_text_to_its_padding_box() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        ".btn { position: absolute; top: 8px; right: 8px; width: 28px; height: 28px; }
         .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; white-space: nowrap; border-width: 0; }
         .dlg { position: fixed; top: 100px; left: 20px; width: 300px; height: 200px; }
         .boxed { display: block; width: 40px; height: 20px; padding: 3px; border: 2px solid #000; overflow: hidden; white-space: nowrap; }
         .free { display: block; width: 40px; height: 20px; white-space: nowrap; }",
    );
    unsafe {
        let doc = host.document_mut();
        for (modal, label) in [(false, "PageClose"), (true, "ModalClose")] {
            let holder = doc.create_node(Tag::View);
            doc.set_class_list(holder, "dlg");
            let btn = doc.create_node(Tag::View);
            doc.set_attr(btn, "role", Some("button"));
            doc.set_class_list(btn, "btn");
            let sr = doc.create_node(Tag::Text);
            doc.set_class_list(sr, "sr-only");
            doc.set_text(sr, label);
            doc.insert_node(btn, sr, std::ptr::null_mut());
            doc.insert_node(holder, btn, std::ptr::null_mut());
            doc.insert_node(doc.root, holder, std::ptr::null_mut());
            if modal {
                doc.show_modal(holder);
            }
        }
        for (class, label) in [("boxed", "Boxed long label"), ("free", "Free long label")] {
            let n = doc.create_node(Tag::Text);
            doc.set_class_list(n, class);
            doc.set_text(n, label);
            doc.insert_node(doc.root, n, std::ptr::null_mut());
        }
    }
    host.commit_current();
    let page = host.build_scene(390.0, 844.0, 1.0);
    let modal = host.build_modal_scene(390.0, 844.0);
    let text_rec = |scene: &bake_host_gpui::SceneFrame, label: &str| {
        scene
            .records
            .iter()
            .find(|r| matches!(&r.content, PaintContent::Text { text, .. } if text == label))
            .cloned()
            .unwrap_or_else(|| panic!("no text record {label}"))
    };
    for (scene, label) in [(&page, "PageClose"), (&modal, "ModalClose")] {
        let r = text_rec(scene, label);
        let c = r.content_clip.unwrap_or_else(|| panic!("{label}: overflow hidden clips its own text"));
        assert_eq!((c.x, c.y, c.w, c.h), (r.bounds.x, r.bounds.y, 1.0, 1.0), "{label}: clip is its 1x1 box");
    }
    let boxed = text_rec(&page, "Boxed long label");
    let c = boxed.content_clip.expect("boxed text is clipped");
    let b = boxed.bounds;
    assert_eq!((c.x, c.y, c.w, c.h), (b.x + 2.0, b.y + 2.0, b.w - 4.0, b.h - 4.0), "padding box, inside the border");
    assert!(text_rec(&page, "Free long label").content_clip.is_none(), "overflow: visible text is not clipped");
}

/// A child aligned with a rounded `overflow: hidden` ancestor's corners (e.g. `tests/rn-parity-suite`
/// `clippedFill` inside `clippedCard` with `borderRadius: 12, overflow: 'hidden'`) inherits those
/// inner corner radii so GPUI's rectangular `ContentMask` does not let sharp corners stick out.
#[test]
fn gpui_rounded_overflow_hidden_clips_child_corners() {
    let mut host = BakeDesktopHost::new(380.0, 400.0, 1.0);
    host.load_stylesheet(
        r#"
        .card {
            position: relative;
            width: 72px;
            height: 42px;
            border-radius: 12px;
            overflow: hidden;
            background-color: #fef3c7;
        }
        .fill {
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            height: 16px;
            background-color: #f59e0b;
        }
        "#,
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var card = __bn.create({div});
        __bn.className(card, "card");
        var fill = __bn.create({div});
        __bn.className(fill, "fill");
        __bn.insert(card, fill, null);
        __bn.insert(root, card, null);
        __bn.commit();
        "#,
        div = Tag::View as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "clip_corners.js")
        .expect("eval clip_corners.js");
    let scene = host.build_scene(380.0, 400.0, 1.0);
    assert_eq!(scene.records.len(), 2);
    let fill_rec = &scene.records[1];
    assert_eq!(
        fill_rec.radius,
        [12.0, 12.0, 0.0, 0.0],
        "top-aligned fill inside rounded overflow:hidden card must inherit top radii"
    );
}

#[test]
fn gpui_wrap_text_lines_ex_preserves_prewrap_space_and_separates_ellipsis() {
    // Fixed 10px per char so widths are exact and deterministic.
    let measure = |s: &str| (s.chars().count() as f32) * 10.0;
    // "hello world" (11 chars = 110px) clamped to 1 line in 80px with 10px ellipsis:
    // word-wrap puts "hello " (6 chars = 60px) on line 1; + 10px ellipsis = 70px <= 80px.
    // Under white-space: pre-wrap (preserve_spaces=true), the space before the ellipsis is kept
    // and the ellipsis is signaled separately so it shapes as Common script (matching Blink).
    let pre = bake_host_gpui::host::wrap_text_lines_ex("hello world", 80.0, 1, true, true, measure);
    assert_eq!(pre, vec![("hello ".to_owned(), true)]);

    // Under white-space: normal (preserve_spaces=false), trailing space before ellipsis is trimmed.
    let norm = bake_host_gpui::host::wrap_text_lines_ex("hello world", 80.0, 1, true, false, measure);
    assert_eq!(norm, vec![("hello".to_owned(), true)]);
}

#[test]
fn gpui_scene_propagates_background_smoothing_and_preserved_spaces_to_text() {
    let mut host = BakeDesktopHost::new(380.0, 400.0, 1.0);
    host.load_stylesheet(
        r#"
        .btn { width: 120px; height: 36px; background-color: #1d4ed8; -webkit-font-smoothing: antialiased; }
        .lbl { color: #ffffff; font-size: 12px; white-space: pre-wrap; }
        "#,
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var btn = __bn.create({div});
        __bn.className(btn, "btn");
        var lbl = __bn.create({span});
        __bn.className(lbl, "lbl");
        __bn.text(lbl, "Fixed");
        __bn.insert(btn, lbl, null);
        __bn.insert(root, btn, null);
        __bn.commit();
        "#,
        div = Tag::View as u32,
        span = Tag::Text as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "text_bg_ws.js")
        .expect("eval text_bg_ws.js");
    let scene = host.build_scene(380.0, 400.0, 1.0);
    let text_rec = scene
        .records
        .iter()
        .find(|r| matches!(r.content, PaintContent::Text { .. }))
        .expect("expected text record");
    match &text_rec.content {
        PaintContent::Text {
            bg_argb,
            preserve_spaces,
            smoothing,
            ..
        } => {
            assert_eq!(*smoothing, bake_css::CssFontSmoothing::Antialiased);
            assert_eq!(*bg_argb, 0xFF1D_4ED8);
            assert!(*preserve_spaces);
        }
        other => panic!("expected Text, got {other:?}"),
    }
}

#[test]
fn gpui_wrap_text_lines_preserves_unwrapped_trailing_space() {
    // An unwrapped single run like "Outer bold " before an inline child span must keep its
    // trailing space so the next inline run ("accent") starts after the space, not flush.
    let measure = |s: &str| (s.chars().count() as f32) * 10.0;
    let lines = bake_host_gpui::host::wrap_text_lines("Outer bold ", 300.0, 0, true, measure);
    assert_eq!(lines, vec!["Outer bold ".to_owned()]);
}

#[test]
fn gpui_ttf_cmap_glyph_id_reads_raw_ellipsis_glyph_from_bake_parity_sans() {
    let font_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf");
    let bytes = std::fs::read(&font_path).expect("read BakeParitySans-Regular.ttf");
    assert_eq!(
        bake_host_gpui::host::ttf_cmap_glyph_id(&bytes, '\u{2026}'),
        Some(205),
        "raw cmap glyph for U+2026 in BakeParitySans-Regular.ttf must be 205 (before Latin locl 496)"
    );
    assert_eq!(bake_host_gpui::host::ttf_cmap_glyph_id(&bytes, '\u{10FFFF}'), None);
}

#[test]
fn gpui_opacity_group_preblends_foreground_over_solid_backdrop() {
    // CSS `opacity: 0.5` on a filled button (`bg: #171717`, `color: #fafafa`) over `#ffffff`:
    // group compositing yields background 0.5*23 + 0.5*255 = 139 and text 0.5*250 + 0.5*255 = 252.5
    // (253 / 252), NOT 0.5-alpha text painted over the already-faded background (195).
    assert_eq!(
        bake_host_gpui::element::preblend_argb_over_backdrop(0xFFFA_FAFA, 0xFFFF_FFFF, 0.5),
        0xFFFD_FDFD
    );
    // Dark mode: `#171717` text inside `#fafafa` button at opacity 0.5 over `#0a0a0a` -> 17.
    assert_eq!(
        bake_host_gpui::element::preblend_argb_over_backdrop(0xFF17_1717, 0xFF0A_0A0A, 0.5),
        0xFF11_1111
    );

    let mut host = BakeDesktopHost::new(390.0, 200.0, 2.0);
    host.load_stylesheet(
        ".btn { display: flex; align-items: center; justify-content: center; width: 90px; height: 32px; background-color: #171717; color: #fafafa; opacity: 0.5; }
         .lbl { color: #fafafa; font-size: 14px; }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var btn = __bn.create({button});
        __bn.attr(btn, "role", "button");
        __bn.className(btn, "btn");
        var lbl = __bn.create({span});
        __bn.className(lbl, "lbl");
        __bn.text(lbl, "Disabled");
        __bn.insert(btn, lbl, null);
        __bn.insert(root, btn, null);
        __bn.commit();
        "#,
        button = Tag::View as u32,
        span = Tag::Text as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "opacity_group.js")
        .expect("eval opacity_group.js");
    let scene = host.build_scene(390.0, 200.0, 2.0);
    let btn_rec = scene
        .records
        .iter()
        .find(|r| r.tag == Tag::View)
        .expect("Disabled button record");
    let grp = btn_rec
        .opacity_group
        .expect("opacity < 1 over solid page backdrop must record an OpacityGroup");
    assert_eq!(grp.backdrop_argb, 0xFFFF_FFFF);
    assert!((grp.group_opacity - 0.5).abs() < 1e-4);
    assert!((grp.inner_opacity - 1.0).abs() < 1e-4);
    assert!(!btn_rec.opacity_group_has_ancestor_bg);
    let lbl_rec = scene
        .records
        .iter()
        .find(|r| matches!(&r.content, PaintContent::Text { text, .. } if text == "Disabled"))
        .expect("Disabled label text record");
    assert_eq!(lbl_rec.opacity_group, Some(grp));
    assert!(lbl_rec.opacity_group_has_ancestor_bg);
}
