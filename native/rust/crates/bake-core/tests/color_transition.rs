//! Verify CSS color transitions on container elements (e.g. `<button class="transition-all">`)
//! propagate interpolated and final colors to child text runs and child SVGs (`currentColor`).
use bake_core::doc::{Doc, HostCallbacks};
use bake_core::style::AppliedTextMeta;
use bake_core::tags::Tag;
use std::collections::HashMap;
use std::ffi::c_void;

#[derive(Default)]
struct State {
    next_view: usize,
    text_colors: HashMap<usize, u32>,
    svg_colors: HashMap<usize, u32>,
}

unsafe extern "C" fn create(ctx: *mut c_void, _: u32) -> *mut c_void {
    let st = unsafe { &mut *ctx.cast::<State>() };
    st.next_view += 1;
    st.next_view as *mut c_void
}

unsafe extern "C" fn set_text(
    ctx: *mut c_void,
    view: *mut c_void,
    _: *const u8,
    _: usize,
    meta: *const AppliedTextMeta,
) {
    let st = unsafe { &mut *ctx.cast::<State>() };
    let color = unsafe { (*meta).argb };
    st.text_colors.insert(view as usize, color);
}

unsafe extern "C" fn set_payload(ctx: *mut c_void, view: *mut c_void, arg: u32, _: *const u8, _: usize) {
    let st = unsafe { &mut *ctx.cast::<State>() };
    st.svg_colors.insert(view as usize, arg);
}

#[test]
fn button_transition_all_propagates_color_change_to_text_and_svg_children() {
    let mut state = State::default();
    let mut doc = Doc::new(
        HostCallbacks {
            ctx: (&raw mut state).cast(),
            create_view: Some(create),
            set_text: Some(set_text),
            set_custom_payload: Some(set_payload),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );
    unsafe {
        doc.load_stylesheet(
            ".page { color: #1c1917; }
             .btn { color: inherit; transition: all 150ms linear; }
             .btn-primary { color: #fafafa; }",
        );

        let page = doc.create_node(Tag::Div);
        doc.set_class_list(page, "page");
        let btn = doc.create_node(Tag::Button);
        doc.set_class_list(btn, "btn btn-primary");
        let svg = doc.create_node(Tag::Svg);
        doc.set_custom_payload(
            svg,
            r#"<svg width="16" height="16"><rect width="16" height="16" fill="currentColor"/></svg>"#,
        );
        let text = doc.create_node(Tag::Text);
        doc.set_attr(text, "data-bake-text", Some("1"));
        doc.set_text(text, "All");

        doc.insert_node(btn, svg, std::ptr::null_mut());
        doc.insert_node(btn, text, std::ptr::null_mut());
        doc.insert_node(page, btn, std::ptr::null_mut());
        doc.insert_node(doc.root, page, std::ptr::null_mut());

        doc.commit(390.0, 844.0);
        let text_view = (*text).view as usize;
        let svg_view = (*svg).view as usize;
        assert_eq!(state.text_colors.get(&text_view).copied(), Some(0xFFFA_FAFA));
        assert_eq!(state.svg_colors.get(&svg_view).copied(), Some(0xFFFA_FAFA));

        // Switch button from primary (white) to ghost (inherited #1c1917)
        doc.set_class_list(btn, "btn");
        doc.commit(390.0, 844.0);

        // Start transition at t=0, advance to midpoint, then finish past 150ms
        doc.tick_motion_and_flush(0.0);
        assert_eq!(state.text_colors.get(&text_view).copied(), Some(0xFFFA_FAFA));
        assert_eq!(state.svg_colors.get(&svg_view).copied(), Some(0xFFFA_FAFA));

        doc.tick_motion_and_flush(75.0);
        let mid_text = state.text_colors.get(&text_view).copied().unwrap();
        let mid_svg = state.svg_colors.get(&svg_view).copied().unwrap();
        assert_ne!(mid_text, 0xFFFA_FAFA, "child text color should interpolate mid-transition");
        assert_ne!(mid_text, 0xFF1C_1917, "child text color should not snap before end");
        assert_eq!(mid_svg, mid_text, "child svg currentColor should track interpolated text color");

        doc.tick_motion_and_flush(200.0);
        assert_eq!(
            state.text_colors.get(&text_view).copied(),
            Some(0xFF1C_1917),
            "child text must reach inherited target color after transition completes"
        );
        assert_eq!(
            state.svg_colors.get(&svg_view).copied(),
            Some(0xFF1C_1917),
            "child svg currentColor must reach inherited target color after transition completes"
        );
    }
}

#[test]
fn dark_class_toggle_propagates_inherited_color_through_transitioning_button() {
    let mut state = State::default();
    let mut doc = Doc::new(
        HostCallbacks {
            ctx: (&raw mut state).cast(),
            create_view: Some(create),
            set_text: Some(set_text),
            set_custom_payload: Some(set_payload),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );
    unsafe {
        doc.load_stylesheet(
            ":root { --fg: #1c1917; }
             .dark { --fg: #fafafa; }
             .shell { color: var(--fg); }
             .btn { color: inherit; transition: all 150ms linear; }",
        );

        let shell = doc.create_node(Tag::Div);
        doc.set_class_list(shell, "shell");
        let btn = doc.create_node(Tag::Button);
        doc.set_class_list(btn, "btn");
        let svg = doc.create_node(Tag::Svg);
        doc.set_custom_payload(
            svg,
            r#"<svg width="16" height="16"><rect width="16" height="16" fill="currentColor"/></svg>"#,
        );
        let text = doc.create_node(Tag::Text);
        doc.set_attr(text, "data-bake-text", Some("1"));
        doc.set_text(text, "Reopen");

        doc.insert_node(btn, svg, std::ptr::null_mut());
        doc.insert_node(btn, text, std::ptr::null_mut());
        doc.insert_node(shell, btn, std::ptr::null_mut());
        doc.insert_node(doc.root, shell, std::ptr::null_mut());

        doc.commit(390.0, 844.0);
        let text_view = (*text).view as usize;
        let svg_view = (*svg).view as usize;
        assert_eq!(state.text_colors.get(&text_view).copied(), Some(0xFF1C_1917));
        assert_eq!(state.svg_colors.get(&svg_view).copied(), Some(0xFF1C_1917));

        // Toggle .dark on ancestor shell
        doc.set_class_list(shell, "dark shell");
        doc.commit(390.0, 844.0);
        doc.tick_motion_and_flush(0.0);
        doc.tick_motion_and_flush(200.0);

        assert_eq!(
            state.text_colors.get(&text_view).copied(),
            Some(0xFFFA_FAFA),
            "button text must transition to dark-mode foreground"
        );
        assert_eq!(
            state.svg_colors.get(&svg_view).copied(),
            Some(0xFFFA_FAFA),
            "button svg icon must transition to dark-mode foreground"
        );
    }
}

#[test]
fn keyframes_color_animation_propagates_to_children_and_restores_without_forwards() {
    let mut state = State::default();
    let mut doc = Doc::new(
        HostCallbacks {
            ctx: (&raw mut state).cast(),
            create_view: Some(create),
            set_text: Some(set_text),
            set_custom_payload: Some(set_payload),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );
    unsafe {
        doc.load_stylesheet(
            "@keyframes flash { from { color: #1c1917; } to { color: #ff0000; } }
             .box { color: #1c1917; animation: flash 100ms linear; }",
        );

        let container = doc.create_node(Tag::Div);
        doc.set_class_list(container, "box");
        let svg = doc.create_node(Tag::Svg);
        doc.set_custom_payload(
            svg,
            r#"<svg width="16" height="16"><rect width="16" height="16" fill="currentColor"/></svg>"#,
        );
        let text = doc.create_node(Tag::Text);
        doc.set_attr(text, "data-bake-text", Some("1"));
        doc.set_text(text, "Pulse");

        doc.insert_node(container, svg, std::ptr::null_mut());
        doc.insert_node(container, text, std::ptr::null_mut());
        doc.insert_node(doc.root, container, std::ptr::null_mut());

        doc.commit(390.0, 844.0);
        let text_view = (*text).view as usize;
        let svg_view = (*svg).view as usize;

        doc.tick_motion_and_flush(0.0);
        doc.tick_motion_and_flush(50.0);
        let mid_text = state.text_colors.get(&text_view).copied().unwrap();
        let mid_svg = state.svg_colors.get(&svg_view).copied().unwrap();
        assert_ne!(mid_text, 0xFF1C_1917, "child text must animate color mid-keyframe");
        assert_eq!(mid_svg, mid_text, "child svg must match animated keyframe color");

        // Complete past 100ms with default `fill-mode: none`: subtree must restore to #1c1917
        doc.tick_motion_and_flush(150.0);
        assert_eq!(
            state.text_colors.get(&text_view).copied(),
            Some(0xFF1C_1917),
            "child text must restore to base CSS color when non-forwards @keyframes ends"
        );
        assert_eq!(
            state.svg_colors.get(&svg_view).copied(),
            Some(0xFF1C_1917),
            "child svg must restore to base CSS color when non-forwards @keyframes ends"
        );
    }
}

#[test]
fn nested_css_element_and_direct_svg_and_nested_transitions_converge() {
    let mut state = State::default();
    let mut doc = Doc::new(
        HostCallbacks {
            ctx: (&raw mut state).cast(),
            create_view: Some(create),
            set_text: Some(set_text),
            set_custom_payload: Some(set_payload),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );
    unsafe {
        doc.load_stylesheet(
            ".wrap { color: #1c1917; transition: all 100ms linear; }
             .wrap.alt { color: #0f766e; }
             .btn { color: inherit; transition: all 100ms linear; }
             .inner { font-weight: 600; }
             .direct-svg { color: #1c1917; transition: all 100ms linear; }
             .direct-svg.alt { color: #0f766e; }",
        );

        let wrap = doc.create_node(Tag::Div);
        doc.set_class_list(wrap, "wrap");
        let btn = doc.create_node(Tag::Button);
        doc.set_class_list(btn, "btn");
        let inner = doc.create_node(Tag::Span);
        doc.set_class_list(inner, "inner");
        let text = doc.create_node(Tag::Text);
        doc.set_attr(text, "data-bake-text", Some("1"));
        doc.set_text(text, "Nested");
        let direct_svg = doc.create_node(Tag::Svg);
        doc.set_class_list(direct_svg, "direct-svg");
        doc.set_custom_payload(
            direct_svg,
            r#"<svg width="16" height="16"><rect width="16" height="16" fill="currentColor"/></svg>"#,
        );

        doc.insert_node(inner, text, std::ptr::null_mut());
        doc.insert_node(btn, inner, std::ptr::null_mut());
        doc.insert_node(wrap, btn, std::ptr::null_mut());
        doc.insert_node(doc.root, wrap, std::ptr::null_mut());
        doc.insert_node(doc.root, direct_svg, std::ptr::null_mut());

        doc.commit(390.0, 844.0);
        let text_view = (*text).view as usize;
        let svg_view = (*direct_svg).view as usize;
        assert_eq!(state.text_colors.get(&text_view).copied(), Some(0xFF1C_1917));
        assert_eq!(state.svg_colors.get(&svg_view).copied(), Some(0xFF1C_1917));

        doc.set_class_list(wrap, "wrap alt");
        doc.set_class_list(direct_svg, "direct-svg alt");
        doc.commit(390.0, 844.0);

        // Advance in 50ms steps until parent + nested child transitions both finish finitely
        for step in 0..8 {
            doc.tick_motion_and_flush((step as f64) * 50.0);
        }
        assert_eq!(
            state.text_colors.get(&text_view).copied(),
            Some(0xFF0F_766E),
            "nested CSS span inside parent+child transition-all must converge to target color"
        );
        assert_eq!(
            state.svg_colors.get(&svg_view).copied(),
            Some(0xFF0F_766E),
            "directly transitioning svg must converge to target color"
        );
    }
}

#[test]
fn keyframes_color_plateau_differing_from_base_css_propagates_on_frame_zero_and_restores() {
    let mut state = State::default();
    let mut doc = Doc::new(
        HostCallbacks {
            ctx: (&raw mut state).cast(),
            create_view: Some(create),
            set_text: Some(set_text),
            set_custom_payload: Some(set_payload),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );
    unsafe {
        doc.load_stylesheet(
            "@keyframes hold { 0%, 100% { color: #ff0000; } }
             .box { color: #1c1917; animation: hold 100ms linear; }",
        );

        let container = doc.create_node(Tag::Div);
        doc.set_class_list(container, "box");
        let svg = doc.create_node(Tag::Svg);
        doc.set_custom_payload(
            svg,
            r#"<svg width="16" height="16"><rect width="16" height="16" fill="currentColor"/></svg>"#,
        );
        let text = doc.create_node(Tag::Text);
        doc.set_attr(text, "data-bake-text", Some("1"));
        doc.set_text(text, "Hold");

        doc.insert_node(container, svg, std::ptr::null_mut());
        doc.insert_node(container, text, std::ptr::null_mut());
        doc.insert_node(doc.root, container, std::ptr::null_mut());

        // Even on frame-0 commit (before any display-link tick), children must get 0% color #ff0000
        doc.commit(390.0, 844.0);
        let text_view = (*text).view as usize;
        let svg_view = (*svg).view as usize;
        assert_eq!(
            state.text_colors.get(&text_view).copied(),
            Some(0xFFFF_0000),
            "child text must receive 0% keyframe color on initial commit"
        );
        assert_eq!(
            state.svg_colors.get(&svg_view).copied(),
            Some(0xFFFF_0000),
            "child svg must receive 0% keyframe color on initial commit"
        );

        // Across ticks on a constant plateau, children remain #ff0000
        doc.tick_motion_and_flush(0.0);
        doc.tick_motion_and_flush(50.0);
        assert_eq!(state.text_colors.get(&text_view).copied(), Some(0xFFFF_0000));
        assert_eq!(state.svg_colors.get(&svg_view).copied(), Some(0xFFFF_0000));

        // Completion without `forwards` restores base CSS color #1c1917
        doc.tick_motion_and_flush(150.0);
        assert_eq!(
            state.text_colors.get(&text_view).copied(),
            Some(0xFF1C_1917),
            "child text must restore to base CSS color after non-forwards plateau ends"
        );
        assert_eq!(
            state.svg_colors.get(&svg_view).copied(),
            Some(0xFF1C_1917),
            "child svg must restore to base CSS color after non-forwards plateau ends"
        );
    }
}
