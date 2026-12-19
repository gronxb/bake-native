//! Unit tests for CSS Backgrounds 3 gradient `background-size`, `background-position`,
//! `background-repeat`, `background-color` underpainting, `border-radius` clipping, and
//! padding-box positioning (`background-origin: padding-box`).

use bake_css::{
    BackgroundStyle, CssBackgroundRepeat, CssBackgroundSize, CssImagePosition, EffectsStyle,
    GradientDirection, GradientStop, Length, LinearGradient, RadialGradient, RadialShape,
    RadialSize, Rare, Rgba,
};

use super::box_pipeline::raster_box_effects_premul_rgba;
use super::geometry::{has_custom_gradient_layout, needs_effects_or_complex_gradient};
use super::gradient::{compute_gradient_tile_layout, raster_gradient_straight_rgba};
use super::mask::bg_gradient_fingerprint;
use super::BoxEffectSpec;

fn red_blue_horizontal() -> LinearGradient {
    LinearGradient {
        direction: GradientDirection::Angle(90.0),
        stops: vec![
            GradientStop {
                color: Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 },
                position: None,
            },
            GradientStop {
                color: Rgba { r: 0.0, g: 0.0, b: 1.0, a: 1.0 },
                position: None,
            },
        ],
    }
}

fn make_spec(
    w: f32,
    h: f32,
    bg_argb: u32,
    radii: [f32; 4],
    border_widths: [f32; 4],
    border_color: u32,
    bg: Rare<BackgroundStyle>,
) -> BoxEffectSpec {
    BoxEffectSpec {
        w,
        h,
        radii,
        border_widths,
        border_color,
        bg_argb,
        text_color_argb: 0xFF00_0000,
        background_clip: 0,
        css_background: bg,
        css_effects: Rare::<EffectsStyle>::new(),
        children: Vec::new(),
        clip_children: false,
        ua_focus_ring: false,
    }
}

fn px_at(bmp: &super::RasterizedBitmap, x: u32, y: u32) -> [u8; 4] {
    let i = ((y * bmp.width + x) * 4) as usize;
    [
        bmp.premul_rgba[i],
        bmp.premul_rgba[i + 1],
        bmp.premul_rgba[i + 2],
        bmp.premul_rgba[i + 3],
    ]
}

#[test]
fn compute_tile_layout_follows_css_backgrounds_3_no_intrinsic_ratio_rules() {
    let mut bg = Rare::<BackgroundStyle>::new();
    // 100% 4px at bottom (0% 100%) inside a 200x60 positioning area -> y = 56..60
    {
        let w = bg.write();
        w.background_size = CssBackgroundSize::Explicit(Length::Percent(100.0), Length::Px(4.0));
        w.background_position = CssImagePosition {
            x: Length::Percent(0.0),
            y: Length::Percent(100.0),
        };
        w.background_repeat = CssBackgroundRepeat { x: false, y: false };
    }
    let layout = compute_gradient_tile_layout(&bg, (0.0, 0.0, 200.0, 60.0)).unwrap();
    assert_eq!(layout.tile_w, 200.0);
    assert_eq!(layout.tile_h, 4.0);
    assert_eq!(layout.origin_x, 0.0);
    assert_eq!(layout.origin_y, 56.0);
    assert!(!layout.repeat_x && !layout.repeat_y);

    // 40px auto: gradients have NO intrinsic aspect ratio, so `auto` takes full area height (60px).
    bg.write().background_size = CssBackgroundSize::Explicit(Length::Px(40.0), Length::Auto);
    bg.write().background_position = CssImagePosition::CENTER;
    let layout_w_auto = compute_gradient_tile_layout(&bg, (0.0, 0.0, 200.0, 60.0)).unwrap();
    assert_eq!(layout_w_auto.tile_w, 40.0);
    assert_eq!(layout_w_auto.tile_h, 60.0);
    assert_eq!(layout_w_auto.origin_x, 80.0);
    assert_eq!(layout_w_auto.origin_y, 0.0);

    // auto 4px -> full area width (200px) x 4px.
    bg.write().background_size = CssBackgroundSize::Explicit(Length::Auto, Length::Px(4.0));
    let layout_auto_h = compute_gradient_tile_layout(&bg, (0.0, 0.0, 200.0, 60.0)).unwrap();
    assert_eq!(layout_auto_h.tile_w, 200.0);
    assert_eq!(layout_auto_h.tile_h, 4.0);
    assert_eq!(layout_auto_h.origin_y, 28.0);

    // cover / contain -> full positioning area (200 x 60).
    bg.write().background_size = CssBackgroundSize::Cover;
    let cover = compute_gradient_tile_layout(&bg, (4.0, 2.0, 200.0, 60.0)).unwrap();
    assert_eq!((cover.origin_x, cover.origin_y, cover.tile_w, cover.tile_h), (4.0, 2.0, 200.0, 60.0));
    bg.write().background_size = CssBackgroundSize::Contain;
    let contain = compute_gradient_tile_layout(&bg, (4.0, 2.0, 200.0, 60.0)).unwrap();
    assert_eq!((contain.origin_x, contain.origin_y, contain.tile_w, contain.tile_h), (4.0, 2.0, 200.0, 60.0));

    // Zero concrete size yields None (empty background image).
    bg.write().background_size = CssBackgroundSize::Explicit(Length::Px(0.0), Length::Px(4.0));
    assert!(compute_gradient_tile_layout(&bg, (0.0, 0.0, 200.0, 60.0)).is_none());
}

#[test]
fn sized_4px_gradient_top_and_bottom_no_repeat_reveals_background_color_outside_band() {
    let slate_argb = 0xFFF1_F5F9u32;
    let slate_rgba = [0xF1u8, 0xF5, 0xF9, 0xFF];

    // 1. Top 4px strip (background-position: 0 0; background-size: 100% 4px; no-repeat).
    let mut bg_top = Rare::<BackgroundStyle>::new();
    {
        let w = bg_top.write();
        w.background_gradient = Some(red_blue_horizontal());
        w.background_size = CssBackgroundSize::Explicit(Length::Percent(100.0), Length::Px(4.0));
        w.background_position = CssImagePosition::TOP_LEFT;
        w.background_repeat = CssBackgroundRepeat { x: false, y: false };
    }
    let bmp_top = raster_box_effects_premul_rgba(
        &make_spec(100.0, 40.0, slate_argb, [0.0; 4], [0.0; 4], 0, bg_top),
        1.0,
    )
    .unwrap();
    // Row y=2 is inside the 4px top strip: left edge red, right edge blue.
    let tl = px_at(&bmp_top, 1, 2);
    let tr = px_at(&bmp_top, 98, 2);
    assert!(tl[0] > 230 && tl[2] < 25 && tl[3] == 255, "expected red at top-left, got {tl:?}");
    assert!(tr[2] > 230 && tr[0] < 25 && tr[3] == 255, "expected blue at top-right, got {tr:?}");
    // Row y=4 and y=20 and y=38 are outside the 4px strip -> exact #f1f5f9 background-color!
    for y in [4u32, 20, 38] {
        assert_eq!(px_at(&bmp_top, 1, y), slate_rgba, "expected slate bg at y={y}");
        assert_eq!(px_at(&bmp_top, 50, y), slate_rgba, "expected slate bg at center y={y}");
        assert_eq!(px_at(&bmp_top, 98, y), slate_rgba, "expected slate bg at right y={y}");
    }

    // 2. Bottom 4px strip (background-position: 0 100%; background-size: 100% 4px; no-repeat).
    let mut bg_bot = Rare::<BackgroundStyle>::new();
    {
        let w = bg_bot.write();
        w.background_gradient = Some(red_blue_horizontal());
        w.background_size = CssBackgroundSize::Explicit(Length::Percent(100.0), Length::Px(4.0));
        w.background_position = CssImagePosition {
            x: Length::Percent(0.0),
            y: Length::Percent(100.0),
        };
        w.background_repeat = CssBackgroundRepeat { x: false, y: false };
    }
    let bmp_bot = raster_box_effects_premul_rgba(
        &make_spec(100.0, 40.0, slate_argb, [0.0; 4], [0.0; 4], 0, bg_bot),
        1.0,
    )
    .unwrap();
    // Top 36 rows (y=0..36) must be pure #f1f5f9.
    for y in [1u32, 18, 35] {
        assert_eq!(px_at(&bmp_bot, 50, y), slate_rgba, "expected slate bg above bottom band at y={y}");
    }
    // Bottom 4 rows (y=36..40) must paint red -> blue gradient.
    let bl = px_at(&bmp_bot, 1, 38);
    let br = px_at(&bmp_bot, 98, 38);
    assert!(bl[0] > 230 && bl[2] < 25 && bl[3] == 255, "expected red at bottom-left, got {bl:?}");
    assert!(br[2] > 230 && br[0] < 25 && br[3] == 255, "expected blue at bottom-right, got {br:?}");
}

#[test]
fn gradient_repeat_x_repeat_y_and_repeat_tile_across_box() {
    let slate_argb = 0xFFF1_F5F9u32;
    let slate_rgba = [0xF1u8, 0xF5, 0xF9, 0xFF];
    // Sharp 2-color vertical split inside each 20x10 tile: left half red, right half blue.
    let split = LinearGradient {
        direction: GradientDirection::Angle(90.0),
        stops: vec![
            GradientStop {
                color: Rgba { r: 1.0, g: 0.0, b: 0.0, a: 1.0 },
                position: Some(Length::Percent(50.0)),
            },
            GradientStop {
                color: Rgba { r: 0.0, g: 0.0, b: 1.0, a: 1.0 },
                position: Some(Length::Percent(50.0)),
            },
        ],
    };

    // repeat-x: tiles along X at top (y=0..10), slate below (y=10..30).
    let mut bg_rx = Rare::<BackgroundStyle>::new();
    {
        let w = bg_rx.write();
        w.background_gradient = Some(split.clone());
        w.background_size = CssBackgroundSize::Explicit(Length::Px(20.0), Length::Px(10.0));
        w.background_position = CssImagePosition::TOP_LEFT;
        w.background_repeat = CssBackgroundRepeat { x: true, y: false };
    }
    let bmp_rx = raster_box_effects_premul_rgba(
        &make_spec(60.0, 30.0, slate_argb, [0.0; 4], [0.0; 4], 0, bg_rx),
        1.0,
    )
    .unwrap();
    // Tile 0 (x=0..20), Tile 1 (x=20..40), Tile 2 (x=40..60) at y=5.
    assert_eq!(px_at(&bmp_rx, 5, 5), [255, 0, 0, 255]);
    assert_eq!(px_at(&bmp_rx, 15, 5), [0, 0, 255, 255]);
    assert_eq!(px_at(&bmp_rx, 25, 5), [255, 0, 0, 255]);
    assert_eq!(px_at(&bmp_rx, 35, 5), [0, 0, 255, 255]);
    assert_eq!(px_at(&bmp_rx, 45, 5), [255, 0, 0, 255]);
    // Below y=10 is uncovered -> slate background.
    assert_eq!(px_at(&bmp_rx, 5, 15), slate_rgba);
    assert_eq!(px_at(&bmp_rx, 35, 25), slate_rgba);

    // repeat-y: tiles along Y on the left (x=0..20), slate to the right (x=20..60).
    let mut bg_ry = Rare::<BackgroundStyle>::new();
    {
        let w = bg_ry.write();
        w.background_gradient = Some(split.clone());
        w.background_size = CssBackgroundSize::Explicit(Length::Px(20.0), Length::Px(10.0));
        w.background_position = CssImagePosition::TOP_LEFT;
        w.background_repeat = CssBackgroundRepeat { x: false, y: true };
    }
    let bmp_ry = raster_box_effects_premul_rgba(
        &make_spec(60.0, 30.0, slate_argb, [0.0; 4], [0.0; 4], 0, bg_ry),
        1.0,
    )
    .unwrap();
    for y in [5u32, 15, 25] {
        assert_eq!(px_at(&bmp_ry, 5, y), [255, 0, 0, 255]);
        assert_eq!(px_at(&bmp_ry, 15, y), [0, 0, 255, 255]);
        assert_eq!(px_at(&bmp_ry, 30, y), slate_rgba);
    }

    // repeat (both axes): tiles across entire 60x30 box.
    let mut bg_rep = Rare::<BackgroundStyle>::new();
    {
        let w = bg_rep.write();
        w.background_gradient = Some(split);
        w.background_size = CssBackgroundSize::Explicit(Length::Px(20.0), Length::Px(10.0));
        w.background_position = CssImagePosition::TOP_LEFT;
        w.background_repeat = CssBackgroundRepeat { x: true, y: true };
    }
    let bmp_rep = raster_box_effects_premul_rgba(
        &make_spec(60.0, 30.0, slate_argb, [0.0; 4], [0.0; 4], 0, bg_rep),
        1.0,
    )
    .unwrap();
    assert_eq!(px_at(&bmp_rep, 45, 25), [255, 0, 0, 255]);
    assert_eq!(px_at(&bmp_rep, 55, 25), [0, 0, 255, 255]);
}

#[test]
fn sized_gradient_respects_border_radius_clip_and_padding_box_origin() {
    let slate_argb = 0xFFF1_F5F9u32;
    let slate_rgba = [0xF1u8, 0xF5, 0xF9, 0xFF];

    // Rounded 60x40 box with bottom 6px gradient strip: outer corners stay transparent.
    let mut bg = Rare::<BackgroundStyle>::new();
    {
        let w = bg.write();
        w.background_gradient = Some(red_blue_horizontal());
        w.background_size = CssBackgroundSize::Explicit(Length::Percent(100.0), Length::Px(6.0));
        w.background_position = CssImagePosition {
            x: Length::Percent(0.0),
            y: Length::Percent(100.0),
        };
        w.background_repeat = CssBackgroundRepeat { x: false, y: false };
    }
    let bmp = raster_box_effects_premul_rgba(
        &make_spec(60.0, 40.0, slate_argb, [12.0; 4], [0.0; 4], 0, bg.clone()),
        1.0,
    )
    .unwrap();
    assert_eq!(px_at(&bmp, 0, 0)[3], 0, "top-left corner must be clipped");
    assert_eq!(px_at(&bmp, 0, 39)[3], 0, "bottom-left corner must be clipped");
    assert_eq!(px_at(&bmp, 59, 39)[3], 0, "bottom-right corner must be clipped");
    assert_eq!(px_at(&bmp, 30, 15), slate_rgba);
    // Bottom center inside the 6px band is a purple midpoint of red -> blue.
    let bot_mid = px_at(&bmp, 30, 37);
    assert!(bot_mid[0] > 100 && bot_mid[2] > 100 && bot_mid[1] < 20 && bot_mid[3] == 255);

    // Box with 4px solid border: default background-origin is padding-box, so top 4px gradient
    // strip sits at y=4..8 (right below the top border, not hidden underneath y=0..4).
    bg.write().background_size = CssBackgroundSize::Explicit(Length::Percent(100.0), Length::Px(4.0));
    bg.write().background_position = CssImagePosition::TOP_LEFT;
    let bmp_bordered = raster_box_effects_premul_rgba(
        &make_spec(60.0, 30.0, slate_argb, [0.0; 4], [4.0; 4], 0xFF00_0000, bg),
        1.0,
    )
    .unwrap();
    assert_eq!(px_at(&bmp_bordered, 30, 1), [0, 0, 0, 255], "top border at y=1");
    let strip_px = px_at(&bmp_bordered, 30, 6);
    assert!(strip_px[0] > 100 && strip_px[2] > 100 && strip_px[1] < 20, "4px strip at y=4..8, got {strip_px:?}");
    assert_eq!(px_at(&bmp_bordered, 30, 12), slate_rgba, "slate bg below 4px strip");
}

#[test]
fn radial_gradient_with_explicit_size_center_no_repeat_paints_only_center_tile() {
    let slate_argb = 0xFFF1_F5F9u32;
    let slate_rgba = [0xF1u8, 0xF5, 0xF9, 0xFF];
    let mut bg = Rare::<BackgroundStyle>::new();
    {
        let w = bg.write();
        w.background_radial = Some(RadialGradient {
            shape: RadialShape::Circle,
            size: RadialSize::ClosestSide,
            center: (Length::Percent(50.0), Length::Percent(50.0)),
            stops: vec![
                GradientStop {
                    color: Rgba { r: 0.0, g: 0.8, b: 0.0, a: 1.0 },
                    position: None,
                },
                GradientStop {
                    color: Rgba { r: 0.0, g: 0.2, b: 0.0, a: 1.0 },
                    position: None,
                },
            ],
        });
        w.background_size = CssBackgroundSize::Explicit(Length::Px(20.0), Length::Px(20.0));
        w.background_position = CssImagePosition::CENTER;
        w.background_repeat = CssBackgroundRepeat { x: false, y: false };
    }
    let bmp = raster_box_effects_premul_rgba(
        &make_spec(60.0, 60.0, slate_argb, [0.0; 4], [0.0; 4], 0, bg.clone()),
        1.0,
    )
    .unwrap();
    // Center (30, 30) is green from radial gradient; corners (5, 5) and (55, 55) are slate bg.
    let center = px_at(&bmp, 30, 30);
    assert!(center[1] > 180 && center[0] < 20 && center[2] < 20 && center[3] == 255);
    assert_eq!(px_at(&bmp, 5, 5), slate_rgba);
    assert_eq!(px_at(&bmp, 55, 55), slate_rgba);

    // Direct straight-RGBA raster leaves outside-tile pixels transparent.
    let raw = raster_gradient_straight_rgba(&bg, 60, 60, 1.0);
    assert_eq!(&raw[((5 * 60 + 5) * 4) as usize..((5 * 60 + 5) * 4 + 4) as usize], &[0, 0, 0, 0]);
    assert!(raw[((30 * 60 + 30) * 4 + 1) as usize] > 180);
}

#[test]
fn custom_gradient_layout_predicate_and_fingerprint_track_size_position_and_repeat() {
    let fx = Rare::<EffectsStyle>::new();
    let mut bg = Rare::<BackgroundStyle>::new();
    bg.write().background_gradient = Some(red_blue_horizontal());
    // Default axis-aligned opaque linear gradient stays on the fast path.
    assert!(!has_custom_gradient_layout(&bg));
    assert!(!needs_effects_or_complex_gradient(&bg, &fx, false));
    let fp_default = bg_gradient_fingerprint(&bg);

    // Non-auto background-size routes through complex effects rasterizer.
    bg.write().background_size = CssBackgroundSize::Explicit(Length::Percent(100.0), Length::Px(4.0));
    assert!(has_custom_gradient_layout(&bg));
    assert!(needs_effects_or_complex_gradient(&bg, &fx, false));
    let fp_sized = bg_gradient_fingerprint(&bg);
    assert_ne!(fp_default, fp_sized);

    // Changing position or repeat changes fingerprint and triggers custom layout.
    bg.write().background_size = CssBackgroundSize::default();
    bg.write().background_position = CssImagePosition {
        x: Length::Px(10.0),
        y: Length::Px(0.0),
    };
    assert!(has_custom_gradient_layout(&bg));
    assert!(needs_effects_or_complex_gradient(&bg, &fx, false));
    let fp_pos = bg_gradient_fingerprint(&bg);
    assert_ne!(fp_default, fp_pos);

    bg.write().background_position = CssImagePosition::TOP_LEFT;
    bg.write().background_repeat = CssBackgroundRepeat { x: false, y: false };
    assert!(has_custom_gradient_layout(&bg));
    assert!(needs_effects_or_complex_gradient(&bg, &fx, false));
    assert_ne!(fp_default, bg_gradient_fingerprint(&bg));
}
