//! Environment changes update the process-wide font scale. Run these 2x cases in their own
//! integration test process so other hosts can compare 1x text geometry deterministically.
use bake_core::tags::Tag;
use bake_host_gpui::{BakeDesktopHost, PaintContent};

#[test]
fn gpui_set_environment_toggles_prefers_color_scheme_dark_css_variables() {
    let mut host = BakeDesktopHost::new(360.0, 480.0, 2.0);
    host.load_stylesheet(
        r#"
        :root {
            --bg: #ffffff;
            --fg: #09090b;
            --card: #f4f4f5;
        }
        @media (prefers-color-scheme: dark) {
            :root {
                --bg: #09090b;
                --fg: #fafafa;
                --card: #18181b;
            }
        }
        .page { width: 360px; height: 480px; background-color: var(--bg); }
        .card { width: 320px; height: 80px; background-color: var(--card); border-radius: 12px; }
        .label { font-size: 14px; color: var(--fg); }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var page = __bn.create({div});
        __bn.className(page, "page");
        var card = __bn.create({div});
        __bn.className(card, "card");
        var lbl = __bn.create({span});
        __bn.className(lbl, "label");
        __bn.text(lbl, "Theme Check");
        __bn.insert(card, lbl, null);
        __bn.insert(page, card, null);
        __bn.insert(root, page, null);
        __bn.commit();
        "#,
        div = Tag::View as u32,
        span = Tag::Text as u32,
    );

    host.set_environment(false, 2.0, false, "en-US");
    host.boot_hermes_and_eval(js.as_bytes(), "theme.js")
        .expect("eval theme");

    let light_scene = host.build_scene(360.0, 480.0, 2.0);
    assert_eq!(host.detect_page_background_argb(), 0xFFFFFFFF);
    assert_eq!(light_scene.records[0].bg_argb, 0xFFFFFFFF);
    assert_eq!(light_scene.records[1].bg_argb, 0xFFF4F4F5);
    assert!(matches!(
        light_scene.records[2].content,
        PaintContent::Text { color_argb: 0xFF09090B, .. }
    ));

    // Toggle to dark mode
    host.set_environment(true, 2.0, false, "en-US");
    let dark_scene = host.build_scene(360.0, 480.0, 2.0);
    assert_eq!(host.detect_page_background_argb(), 0xFF09090B);
    assert_eq!(dark_scene.records[0].bg_argb, 0xFF09090B);
    assert_eq!(dark_scene.records[1].bg_argb, 0xFF18181B);
    assert!(matches!(
        dark_scene.records[2].content,
        PaintContent::Text { color_argb: 0xFFFAFAFA, .. }
    ));

    // Toggle back to light mode
    host.set_environment(false, 2.0, false, "en-US");
    let light_again = host.build_scene(360.0, 480.0, 2.0);
    assert_eq!(light_again.records[0].bg_argb, 0xFFFFFFFF);
    assert_eq!(light_again.records[1].bg_argb, 0xFFF4F4F5);
}

#[test]
fn gpui_tailwind_v4_pill_radius_ring_border_and_instant_dark_mode_flip() {
    let mut host = BakeDesktopHost::new(380.0, 400.0, 2.0);
    host.load_stylesheet(
        r#"
        :root {
            --surface: #ffffff;
            --ring-color: rgba(0, 0, 0, 0.12);
        }
        @media (prefers-color-scheme: dark) {
            :root {
                --surface: #18181b;
                --ring-color: rgba(255, 255, 255, 0.15);
            }
        }
        .card {
            width: 340px;
            height: 80px;
            background-color: var(--surface);
            box-shadow: 0 0 0 1px var(--ring-color);
            border-radius: 12px;
            transition: background-color 200ms ease;
        }
        .pill {
            width: 36px;
            height: 20px;
            display: flex;
            flex-direction: row;
            align-items: center;
            border-radius: 3.40282e38px;
            background-color: #22c55e;
        }
        .thumb {
            width: 16px;
            height: 16px;
            border-radius: 3.40282e38px;
            background-color: #ffffff;
        }
        "#,
    );

    let js = format!(
        r#"
        var root = __bn.root();
        var card = __bn.create({div});
        __bn.className(card, "card");
        var pill = __bn.create({button});
        __bn.attr(pill, "role", "button");
        __bn.className(pill, "pill");
        var thumb = __bn.create({span});
        __bn.className(thumb, "thumb");
        __bn.insert(pill, thumb, null);
        __bn.insert(card, pill, null);
        __bn.insert(root, card, null);
        __bn.commit();
        "#,
        div = Tag::View as u32,
        button = Tag::View as u32,
        span = Tag::Text as u32,
    );

    host.set_environment(false, 2.0, false, "en-US");
    host.boot_hermes_and_eval(js.as_bytes(), "tw_v4.js")
        .expect("eval tw_v4.js");

    let light = host.build_scene(380.0, 400.0, 2.0);
    let card_rec = &light.records[0];
    let pill_rec = &light.records[1];
    let thumb_rec = &light.records[2];

    // 1. Tailwind v4 ring-1 box-shadow extracts 1px outer ring (border_is_ring = true, no padding_box inset)
    assert!(
        card_rec.border_widths.iter().all(|&w| (w - 1.0).abs() < 0.01),
        "ring-1 must extract 1px border widths, got {:?}",
        card_rec.border_widths
    );
    assert!(card_rec.border_is_ring, "ring-1 must set border_is_ring so GPUI paints it outside bounds");
    assert!(card_rec.border.padding.is_none(), "outer ring must not inset padding_box");
    assert_ne!(card_rec.border.uniform.unwrap_or(0), 0, "ring-1 must extract non-zero border color");

    // 2. Tailwind v4 rounded-full (3.40282e38px) clamps from f32::MAX to finite <= 9999px
    assert!(
        pill_rec.radius.iter().all(|&r| r.is_finite() && r > 0.0 && r <= 9999.5),
        "pill rounded-full must clamp to finite <= 9999px, got {:?}",
        pill_rec.radius
    );
    assert!(
        thumb_rec.radius.iter().all(|&r| r.is_finite() && r > 0.0 && r <= 9999.5),
        "thumb rounded-full must clamp to finite <= 9999px, got {:?}",
        thumb_rec.radius
    );

    // 3. Switch thumb is vertically centered inside 20px-tall inline-flex button
    let thumb_cy = thumb_rec.bounds.y + thumb_rec.bounds.h * 0.5;
    let pill_cy = pill_rec.bounds.y + pill_rec.bounds.h * 0.5;
    assert!(
        (thumb_cy - pill_cy).abs() < 1.5,
        "thumb center ({thumb_cy}) must align with pill center ({pill_cy})"
    );

    // 4. Switching OS theme must update bg immediately even with CSS transition
    host.set_environment(true, 2.0, false, "en-US");
    let dark = host.build_scene(380.0, 400.0, 2.0);
    assert_eq!(
        dark.records[0].bg_argb, 0xFF18181B,
        "dark mode flip must commit final surface color immediately without transition lag"
    );
}

#[test]
fn a_media_query_listener_hears_the_new_scheme_after_the_commit() {
    let mut host = BakeDesktopHost::new(380.0, 400.0, 2.0);
    host.load_stylesheet("body { margin: 0 } @media (prefers-color-scheme: dark) { .card { width: 100px } }");
    // Dark before the bundle runs, as `run_desktop_window` sets it.
    host.set_environment(true, 2.0, false, "en-US");
    let js = r#"
        var b = __bn, dark = '(prefers-color-scheme: dark)', card = b.create(0), heard = [];
        if (!b.mediaMatches(dark)) throw Error('a dark window starts in light');
        b.className(card, 'card');
        b.attr(card, 'role', 'img');
        b.attr(card, 'aria-label', 'nothing');
        b.insert(b.root(), card, null);
        b.commit();
        b.watchMedia(true);
        globalThis.__bnHostEvent = (name) => {
            if (name !== '__bakeMedia') return;
            heard.push(b.mediaMatches(dark));
            b.attr(card, 'aria-label', heard.join() + ' at ' + b.rect(card).width);
        };
    "#;
    host.boot_hermes_and_eval(js.as_bytes(), "media.js").expect("eval media.js");
    let expect = |host: &BakeDesktopHost, label: &str, when: &str| {
        let tree = host.a11y_tree_json();
        assert!(tree.contains(&format!("\"{label}\"")), "{when}: {tree}");
    };
    host.commit_current();
    expect(&host, "nothing", "no change");

    host.set_environment(false, 2.0, false, "en-US");
    host.commit_current();
    expect(&host, "false at 380", "after the styles have the new scheme");

    host.set_environment(true, 2.0, false, "en-US");
    host.commit_current();
    host.commit_current();
    expect(&host, "false,true at 100", "once for each change");
}
