//! Integration tests verifying `text-underline-offset`, `font-variant-numeric`, and
//! `::placeholder` propagation from `bake-core` CSS into GPUI `PaintContent::Text` and
//! `PaintContent::Control`.

use bake_core::tags::Tag;
use bake_css::FontVariantNumeric;
use bake_host_gpui::{BakeDesktopHost, PaintContent};

#[test]
fn scene_text_carries_underline_offset_and_font_variant_numeric() {
    let css = r#"
        .parent {
            font-size: 20px;
            text-decoration: underline;
            text-underline-offset: 4px;
            font-variant-numeric: tabular-nums slashed-zero;
        }
        .pct {
            font-size: 24px;
            text-decoration: underline;
            text-underline-offset: 25%;
            font-variant-numeric: oldstyle-nums;
        }
        .plain {
            font-size: 16px;
            text-decoration: underline;
        }
    "#;
    let js = format!(
        r#"
        const root = __bn.root();
        const p = __bn.create({div});
        __bn.className(p, "parent");
        const t1 = __bn.create({text});
        __bn.text(t1, "1200");
        __bn.insert(p, t1, null);
        __bn.insert(root, p, null);

        const pct = __bn.create({div});
        __bn.className(pct, "pct");
        const t2 = __bn.create({text});
        __bn.text(t2, "9876");
        __bn.insert(pct, t2, null);
        __bn.insert(root, pct, null);

        const plain = __bn.create({div});
        __bn.className(plain, "plain");
        const t3 = __bn.create({text});
        __bn.text(t3, "plain");
        __bn.insert(plain, t3, null);
        __bn.insert(root, plain, null);

        __bn.commit();
        "#,
        div = Tag::View as u32,
        text = Tag::Text as u32,
    );

    let mut host = BakeDesktopHost::new(400.0, 400.0, 2.0);
    host.load_stylesheet(css);
    host.boot_hermes_and_eval(js.as_bytes(), "text-extras.js")
        .expect("eval");
    host.commit_current();

    let scene = host.build_scene(400.0, 400.0, 2.0);
    let find_text = |needle: &str| {
        scene
            .records
            .iter()
            .find_map(|r| match &r.content {
                PaintContent::Text {
                    text,
                    font_variant_numeric,
                    underline_offset,
                    ..
                } if text == needle => Some((*font_variant_numeric, *underline_offset)),
                _ => None,
            })
            .unwrap_or_else(|| panic!("missing text record `{needle}`"))
    };

    let (fvn1, off1) = find_text("1200");
    assert_eq!(
        fvn1,
        FontVariantNumeric::TABULAR_NUMS.bits() | FontVariantNumeric::SLASHED_ZERO.bits()
    );
    assert_eq!(off1, Some(4.0));

    let (fvn2, off2) = find_text("9876");
    assert_eq!(fvn2, FontVariantNumeric::OLDSTYLE_NUMS.bits());
    assert_eq!(off2, Some(6.0)); // 25% of 24px = 6px

    let (fvn3, off3) = find_text("plain");
    assert_eq!(fvn3, 0);
    assert_eq!(off3, None);
}

#[test]
fn scene_control_carries_placeholder_color_and_font_variant_numeric() {
    let css = r#"
        .styled {
            font-variant-numeric: lining-nums tabular-nums;
        }
        .styled::placeholder {
            color: rgb(32, 64, 96);
            opacity: 0.5;
        }
        .unstyled {
            color: rgb(17, 17, 17);
        }
    "#;
    let js = format!(
        r#"
        const root = __bn.root();
        const inp1 = __bn.create({input});
        __bn.className(inp1, "styled");
        __bn.attr(inp1, "placeholder", "Enter code");
        __bn.insert(root, inp1, null);

        const inp2 = __bn.create({input});
        __bn.className(inp2, "unstyled");
        __bn.attr(inp2, "placeholder", "Default");
        __bn.insert(root, inp2, null);

        __bn.commit();
        "#,
        input = Tag::TextInput as u32,
    );

    let mut host = BakeDesktopHost::new(400.0, 400.0, 2.0);
    host.load_stylesheet(css);
    host.boot_hermes_and_eval(js.as_bytes(), "control-extras.js")
        .expect("eval");
    host.commit_current();

    let scene = host.build_scene(400.0, 400.0, 2.0);
    let find_ctrl = |ph: &str| {
        scene
            .records
            .iter()
            .find_map(|r| match &r.content {
                PaintContent::Control {
                    placeholder,
                    placeholder_color_argb,
                    font_variant_numeric,
                    ..
                } if placeholder == ph => Some((*placeholder_color_argb, *font_variant_numeric)),
                _ => None,
            })
            .unwrap_or_else(|| panic!("missing control record with placeholder `{ph}`"))
    };

    let (ph1, fvn1) = find_ctrl("Enter code");
    assert_eq!(ph1, Some(0x8020_4060));
    assert_eq!(
        fvn1,
        FontVariantNumeric::LINING_NUMS.bits() | FontVariantNumeric::TABULAR_NUMS.bits()
    );

    let (ph2, fvn2) = find_ctrl("Default");
    assert_eq!(ph2, Some(0xFF75_7575), "the browser's default, not the text color");
    assert_eq!(fvn2, 0);
}
