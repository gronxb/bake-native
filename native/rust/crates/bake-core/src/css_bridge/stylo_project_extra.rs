//! Secondary property projections from Stylo `ComputedValues` into `bake_css::ComputedStyle`:
//! paint effects, CSS grid, transforms, SVG paint, anchor positioning, container queries,
//! pseudo-element `content`, and inherited custom properties.

use std::collections::HashMap;
use std::sync::Arc;

use bake_css::{
    AnchorDim, AnchorFn, AnchorRefs, AnchorSide, ComputedStyle, ContentItem, CssBackgroundClip,
    CssContainerType, CssFilterOp, CssGridAutoFlow, CssGridLine, CssGridPlacement, CssObjectFit,
    CssOutlineStyle, CssShadow, GridTrack, IndividualTransforms, Length, RareGroup, TransformOp,
    FLIP_BLOCK, FLIP_INLINE,
};
use style::color::AbsoluteColor;
use style::properties::ComputedValues;
use style::values::computed::length_percentage::Unpacked;
use style::values::computed::{Inset, Length as StyloLength, LengthPercentage, Size, TrackBreadth, TrackSize};
use style::values::generics::Optional as StyloOptional;
use style::values::generics::basic_shape::GenericClipPath;
use style::values::generics::counters::{GenericContent, GenericContentItem};
use style::values::generics::effects::GenericFilter;
use style::values::generics::grid::{
    GenericGridLine, GenericGridTemplateComponent, GenericTrackBreadth, GenericTrackListValue,
    GenericTrackSize, RepeatCount,
};
use style::values::generics::length::{AnchorSizeKeyword, GenericSize};
use style::values::generics::position::{
    AnchorSideKeyword, GenericAnchorSide, GenericInset,
};
use style::values::generics::svg::{GenericSVGLength, GenericSVGOpacity, GenericSVGPaintKind};
use style::values::generics::transform::{
    GenericRotate, GenericScale, GenericTransformOperation, GenericTranslate,
};
use style::values::specified::background::BackgroundClip;
use style::values::specified::border::BorderStyle;
use style::values::specified::box_::ContainerType;
use style::values::specified::outline::OutlineStyle;
use style::values::specified::position::{
    GridAutoFlow, ObjectFit, PositionTryFallbacksItem, PositionTryFallbacksTryTacticKeyword,
};
use style_traits::ToCss;

use super::stylo_math::lp_to_length;
use super::stylo_project::stylo_color_to_rgba;

pub(crate) fn project_effects(
    cv: &ComputedValues,
    current_abs: &AbsoluteColor,
    out: &mut ComputedStyle,
) {
    let effects = cv.get_effects();
    let outline = cv.get_outline();
    let itext = cv.get_inherited_text();

    let shadows = &effects.get_box_shadow().0;
    if !shadows.is_empty() {
        let list: Vec<CssShadow> = shadows
            .iter()
            .map(|s| CssShadow {
                x: s.base.horizontal.px() as f64,
                y: s.base.vertical.px() as f64,
                blur: s.base.blur.0.px() as f64,
                spread: s.spread.px() as f64,
                color: stylo_color_to_rgba(&s.base.color, current_abs),
                inset: s.inset,
            })
            .collect();
        out.fx.write().box_shadow = list;
    }

    let tshadows = &itext.get_text_shadow().0;
    if !tshadows.is_empty() {
        let list: Vec<CssShadow> = tshadows
            .iter()
            .map(|s| CssShadow {
                x: s.horizontal.px() as f64,
                y: s.vertical.px() as f64,
                blur: s.blur.0.px() as f64,
                spread: 0.0,
                color: stylo_color_to_rgba(&s.color, current_abs),
                inset: false,
            })
            .collect();
        out.fx.write().text_shadow = list;
    }

    let filter = map_filters(&effects.get_filter().0, current_abs);
    if !filter.is_empty() {
        out.fx.write().filter = filter;
    }
    let bfilter = map_filters(&effects.get_backdrop_filter().0, current_abs);
    if !bfilter.is_empty() {
        out.fx.write().backdrop_filter = bfilter;
    }

    let ostyle = match *outline.get_outline_style() {
        OutlineStyle::Auto => CssOutlineStyle::Auto,
        OutlineStyle::BorderStyle(BorderStyle::None | BorderStyle::Hidden) => CssOutlineStyle::None,
        OutlineStyle::BorderStyle(BorderStyle::Solid) => CssOutlineStyle::Solid,
        OutlineStyle::BorderStyle(BorderStyle::Dashed) => CssOutlineStyle::Dashed,
        OutlineStyle::BorderStyle(BorderStyle::Dotted) => CssOutlineStyle::Dotted,
        OutlineStyle::BorderStyle(BorderStyle::Double) => CssOutlineStyle::Double,
        OutlineStyle::BorderStyle(BorderStyle::Groove) => CssOutlineStyle::Groove,
        OutlineStyle::BorderStyle(BorderStyle::Ridge) => CssOutlineStyle::Ridge,
        OutlineStyle::BorderStyle(BorderStyle::Inset) => CssOutlineStyle::Inset,
        OutlineStyle::BorderStyle(BorderStyle::Outset) => CssOutlineStyle::Outset,
    };
    if ostyle != CssOutlineStyle::None {
        let fx = out.fx.write();
        fx.outline_style = ostyle;
        fx.outline_width = outline.get_outline_width().0.to_f32_px() as f64;
        fx.outline_color = Some(stylo_color_to_rgba(outline.get_outline_color(), current_abs));
        fx.outline_offset = outline.get_outline_offset().to_f32_px() as f64;
    }

    // `clip-path: inset(50%)` (Tailwind `sr-only`) hides paint.
    if let GenericClipPath::Shape(shape, _) = cv.get_svg().get_clip_path() {
        let css = shape.to_css_string();
        if css.starts_with("inset(50%") {
            out.c1.write().clip_path_empty = true;
        }
    }
}

fn map_filters(
    list: &[style::values::computed::Filter],
    current_abs: &AbsoluteColor,
) -> Vec<CssFilterOp> {
    list.iter()
        .map(|f| match f {
            GenericFilter::Blur(l) => CssFilterOp::Blur(l.0.px() as f64),
            GenericFilter::Brightness(v) => CssFilterOp::Brightness(v.0 as f64),
            GenericFilter::Contrast(v) => CssFilterOp::Contrast(v.0 as f64),
            GenericFilter::Grayscale(v) => CssFilterOp::Grayscale((v.0 as f64).clamp(0.0, 1.0)),
            GenericFilter::Opacity(v) => CssFilterOp::Opacity((v.0 as f64).clamp(0.0, 1.0)),
            GenericFilter::Saturate(v) => CssFilterOp::Saturate(v.0 as f64),
            GenericFilter::DropShadow(s) => CssFilterOp::DropShadow(CssShadow {
                x: s.horizontal.px() as f64,
                y: s.vertical.px() as f64,
                blur: s.blur.0.px() as f64,
                spread: 0.0,
                color: stylo_color_to_rgba(&s.color, current_abs),
                inset: false,
            }),
            _ => CssFilterOp::Unsupported,
        })
        .collect()
}

pub(crate) fn project_grid(cv: &ComputedValues, out: &mut ComputedStyle) {
    let pos = cv.get_position();
    let cols = map_grid_template(pos.get_grid_template_columns());
    let rows = map_grid_template(pos.get_grid_template_rows());
    let auto_rows: Vec<GridTrack> = pos.get_grid_auto_rows().0.iter().map(map_track_size).collect();
    let auto_cols: Vec<GridTrack> = pos.get_grid_auto_columns().0.iter().map(map_track_size).collect();
    let col_place = CssGridPlacement {
        start: map_grid_line(pos.get_grid_column_start()),
        end: map_grid_line(pos.get_grid_column_end()),
    };
    let row_place = CssGridPlacement {
        start: map_grid_line(pos.get_grid_row_start()),
        end: map_grid_line(pos.get_grid_row_end()),
    };
    let gaf = *pos.get_grid_auto_flow();
    let flow = if gaf.contains(GridAutoFlow::COLUMN) {
        if gaf.contains(GridAutoFlow::DENSE) {
            CssGridAutoFlow::ColumnDense
        } else {
            CssGridAutoFlow::Column
        }
    } else if gaf.contains(GridAutoFlow::DENSE) {
        CssGridAutoFlow::RowDense
    } else {
        CssGridAutoFlow::Row
    };

    if !cols.is_empty()
        || !rows.is_empty()
        || !auto_rows.is_empty()
        || !auto_cols.is_empty()
        || col_place != CssGridPlacement::default()
        || row_place != CssGridPlacement::default()
        || flow != CssGridAutoFlow::Row
    {
        let g = out.grid.write();
        g.grid_template_columns = cols;
        g.grid_template_rows = rows;
        g.grid_auto_rows = auto_rows;
        g.grid_auto_columns = auto_cols;
        g.grid_column = col_place;
        g.grid_row = row_place;
        g.grid_auto_flow = flow;
    }
}

fn map_track_breadth(b: &TrackBreadth) -> GridTrack {
    match b {
        GenericTrackBreadth::Breadth(lp) => GridTrack::Length(lp_to_length(lp)),
        GenericTrackBreadth::Flex(f) => GridTrack::Fr(f.0 as f64),
        GenericTrackBreadth::Auto => GridTrack::Auto,
        GenericTrackBreadth::MinContent => GridTrack::MinContent,
        GenericTrackBreadth::MaxContent => GridTrack::MaxContent,
    }
}

fn map_track_size(ts: &TrackSize) -> GridTrack {
    match ts {
        GenericTrackSize::Breadth(b) => map_track_breadth(b),
        GenericTrackSize::Minmax(a, b) => {
            GridTrack::Minmax(Box::new(map_track_breadth(a)), Box::new(map_track_breadth(b)))
        }
        GenericTrackSize::FitContent(b) => match b {
            GenericTrackBreadth::Breadth(lp) => GridTrack::FitContent(lp_to_length(lp)),
            _ => GridTrack::Auto,
        },
    }
}

fn map_grid_template(
    comp: &style::values::computed::GridTemplateComponent,
) -> Vec<GridTrack> {
    let GenericGridTemplateComponent::TrackList(list) = comp else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for v in list.values.iter() {
        match v {
            GenericTrackListValue::TrackSize(ts) => out.push(map_track_size(ts)),
            GenericTrackListValue::TrackRepeat(rep) => {
                let inner: Vec<GridTrack> = rep.track_sizes.iter().map(map_track_size).collect();
                match rep.count {
                    RepeatCount::Number(n) => out.push(GridTrack::RepeatCount(n as i64, inner)),
                    RepeatCount::AutoFill => out.push(GridTrack::RepeatAutoFill(inner)),
                    RepeatCount::AutoFit => out.push(GridTrack::RepeatAutoFit(inner)),
                }
            }
        }
    }
    out
}

fn map_grid_line(line: &GenericGridLine<i32>) -> CssGridLine {
    if line.is_auto() {
        return CssGridLine::Auto;
    }
    let name = if line.ident.0.is_empty() { None } else { Some(line.ident.0.to_string()) };
    let num = line.line_num as i64;
    match (line.is_span, name) {
        (false, None) => CssGridLine::Line(num),
        (true, None) => CssGridLine::Span(if num == 0 { 1 } else { num }),
        (false, Some(n)) => CssGridLine::Named(n, num),
        (true, Some(n)) => CssGridLine::NamedSpan(n, if num == 0 { 1 } else { num }),
    }
}

pub(crate) fn project_transforms(
    cv: &ComputedValues,
    out: &mut ComputedStyle,
    declared: &mut HashMap<String, String>,
) {
    let box_s = cv.get_box();
    let mut own = Vec::new();
    for op in box_s.get_transform().0.iter() {
        match op {
            GenericTransformOperation::Translate(x, y) => {
                own.push(TransformOp::Translate(lp_to_length(x), lp_to_length(y)));
            }
            GenericTransformOperation::TranslateX(x) => {
                own.push(TransformOp::Translate(lp_to_length(x), Length::Px(0.0)));
            }
            GenericTransformOperation::TranslateY(y) => {
                own.push(TransformOp::Translate(Length::Px(0.0), lp_to_length(y)));
            }
            GenericTransformOperation::Translate3D(x, y, _) => {
                own.push(TransformOp::Translate(lp_to_length(x), lp_to_length(y)));
            }
            GenericTransformOperation::TranslateZ(_) => {
                own.push(TransformOp::Translate(Length::Px(0.0), Length::Px(0.0)));
            }
            GenericTransformOperation::Scale(x, y) => own.push(TransformOp::Scale(*x as f64, *y as f64)),
            GenericTransformOperation::ScaleX(x) => own.push(TransformOp::Scale(*x as f64, 1.0)),
            GenericTransformOperation::ScaleY(y) => own.push(TransformOp::Scale(1.0, *y as f64)),
            GenericTransformOperation::Scale3D(x, y, _) => own.push(TransformOp::Scale(*x as f64, *y as f64)),
            GenericTransformOperation::ScaleZ(_) => own.push(TransformOp::Scale(1.0, 1.0)),
            GenericTransformOperation::Rotate(a) | GenericTransformOperation::RotateZ(a) => {
                own.push(TransformOp::Rotate(a.degrees() as f64));
            }
            _ => {}
        }
    }

    let mut ind = IndividualTransforms::default();
    if let GenericTranslate::Translate(x, y, _) = box_s.get_translate() {
        ind.translate = Some((lp_to_length(x), lp_to_length(y)));
    }
    match box_s.get_rotate() {
        GenericRotate::Rotate(a) => ind.rotate = Some(a.degrees() as f64),
        GenericRotate::Rotate3D(x, y, z, a) if *x == 0.0 && *y == 0.0 && *z > 0.0 => {
            ind.rotate = Some(a.degrees() as f64);
        }
        _ => {}
    }
    if let GenericScale::Scale(x, y, _) = box_s.get_scale() {
        ind.scale = Some((*x as f64, *y as f64));
    }

    if !ind.is_none() {
        out.set_individual_transforms(ind);
        out.set_own_transform(own);
    } else if !own.is_empty() {
        out.set_own_transform(own);
    }

    // `transform-origin` is read by `merge.rs` via `declared.get("transform-origin")`.
    let origin = box_s.get_transform_origin();
    let is_default_axis = |lp: &LengthPercentage| matches!(lp.unpack(), Unpacked::Percentage(p) if (p.0 - 0.5).abs() < 1e-6);
    if !is_default_axis(&origin.horizontal) || !is_default_axis(&origin.vertical) {
        let fmt_axis = |lp: &LengthPercentage| match lp.unpack() {
            Unpacked::Length(l) => format!("{}px", ((l.px() as f64) * 1e4).round() / 1e4),
            Unpacked::Percentage(p) => format!("{}%", ((p.0 as f64) * 100.0 * 1e4).round() / 1e4),
            Unpacked::Calc(c) => c.to_css_string(),
        };
        declared.insert(
            "transform-origin".to_owned(),
            format!("{} {}", fmt_axis(&origin.horizontal), fmt_axis(&origin.vertical)),
        );
    }
}

pub(crate) fn project_svg(
    cv: &ComputedValues,
    current_abs: &AbsoluteColor,
    out: &mut ComputedStyle,
) {
    let isvg = cv.get_inherited_svg();
    let map_paint = |p: &style::values::computed::SVGPaint| -> Option<bake_css::Rgba> {
        match &p.kind {
            GenericSVGPaintKind::None => None,
            GenericSVGPaintKind::Color(c) => Some(stylo_color_to_rgba(c, current_abs)),
            _ => None,
        }
    };
    let fill = map_paint(isvg.get_fill());
    let stroke = map_paint(isvg.get_stroke());
    let sw = match isvg.get_stroke_width() {
        GenericSVGLength::LengthPercentage(lp) => lp.0.resolve(StyloLength::new(0.0)).px() as f64,
        GenericSVGLength::ContextValue => 1.0,
    };
    let fo = match *isvg.get_fill_opacity() {
        GenericSVGOpacity::Opacity(v) => v as f64,
        _ => 1.0,
    };
    let so = match *isvg.get_stroke_opacity() {
        GenericSVGOpacity::Opacity(v) => v as f64,
        _ => 1.0,
    };
    let init = bake_css::SvgStyle::initial();
    if fill != init.fill
        || stroke != init.stroke
        || (sw - init.stroke_width).abs() > 1e-6
        || (fo - init.fill_opacity).abs() > 1e-6
        || (so - init.stroke_opacity).abs() > 1e-6
    {
        let s = out.svg.write();
        s.fill = fill;
        s.stroke = stroke;
        s.stroke_width = sw;
        s.fill_opacity = fo;
        s.stroke_opacity = so;
    }
}

pub(crate) fn project_anchors(cv: &ComputedValues, out: &mut ComputedStyle) {
    let box_s = cv.get_box();
    let pos = cv.get_position();

    let names: Vec<String> = box_s
        .get_anchor_name()
        .value
        .0
        .iter()
        .map(|id| id.0.to_string())
        .collect();
    if !names.is_empty() {
        out.c1.write().anchor_name = Arc::new(names);
    }
    if let style::values::specified::position::PositionAnchorKeyword::Ident(ref id) = pos.get_position_anchor().value {
        out.c1.write().position_anchor = Some(id.0.to_string());
    }
    let mut tries = Vec::new();
    for item in pos.get_position_try_fallbacks().value.0.iter() {
        if let PositionTryFallbacksItem::IdentAndOrTactic(dt) = item {
            let mut bits = 0u8;
            for kw in dt.try_tactic.0.iter() {
                match kw {
                    PositionTryFallbacksTryTacticKeyword::FlipBlock => bits |= FLIP_BLOCK,
                    PositionTryFallbacksTryTacticKeyword::FlipInline => bits |= FLIP_INLINE,
                    _ => {}
                }
            }
            if bits != 0 {
                tries.push(bits);
            }
        }
    }
    if !tries.is_empty() {
        out.c1.write().position_try = tries;
    }

    let mut refs = AnchorRefs::default();
    refs.insets = [
        inset_anchor_fn(pos.get_top()),
        inset_anchor_fn(pos.get_right()),
        inset_anchor_fn(pos.get_bottom()),
        inset_anchor_fn(pos.get_left()),
    ];
    refs.sizes[0] = size_anchor_fn(pos.get_width());
    refs.sizes[1] = size_anchor_fn(pos.get_height());
    if !refs.is_empty() {
        out.c1.write().anchors = Some(Arc::new(refs));
    }
}

fn inset_anchor_fn(ins: &Inset) -> Option<AnchorFn<AnchorSide>> {
    match ins {
        GenericInset::AnchorFunction(af) => {
            let name = if af.target_element.value.0.is_empty() {
                None
            } else {
                Some(af.target_element.value.0.to_string())
            };
            let side = match af.side {
                GenericAnchorSide::Keyword(AnchorSideKeyword::Top) => AnchorSide::Top,
                GenericAnchorSide::Keyword(AnchorSideKeyword::Right) => AnchorSide::Right,
                GenericAnchorSide::Keyword(AnchorSideKeyword::Bottom) => AnchorSide::Bottom,
                GenericAnchorSide::Keyword(AnchorSideKeyword::Left) => AnchorSide::Left,
                GenericAnchorSide::Keyword(AnchorSideKeyword::Center) => AnchorSide::Center,
                GenericAnchorSide::Keyword(AnchorSideKeyword::Start | AnchorSideKeyword::SelfStart) => AnchorSide::Start,
                GenericAnchorSide::Keyword(AnchorSideKeyword::End | AnchorSideKeyword::SelfEnd) => AnchorSide::End,
                GenericAnchorSide::Keyword(AnchorSideKeyword::Inside) => AnchorSide::Inside,
                GenericAnchorSide::Keyword(AnchorSideKeyword::Outside) => AnchorSide::Outside,
                GenericAnchorSide::Percentage(p) => AnchorSide::Percent((p.0 as f64) * 100.0),
            };
            let fallback = match &af.fallback {
                StyloOptional::Some(fb) => Some(match fb {
                    GenericInset::LengthPercentage(lp) => lp_to_length(lp),
                    _ => Length::Auto,
                }),
                StyloOptional::None => None,
            };
            Some(AnchorFn { name, what: side, offset: 0.0, fallback })
        }
        GenericInset::AnchorContainingCalcFunction(lp) => parse_anchor_calc(&lp.to_css_string()),
        _ => None,
    }
}

fn size_anchor_fn(sz: &Size) -> Option<AnchorFn<AnchorDim>> {
    let GenericSize::AnchorSizeFunction(af) = sz else {
        return None;
    };
    let name = if af.target_element.value.0.is_empty() {
        None
    } else {
        Some(af.target_element.value.0.to_string())
    };
    let dim = match af.size {
        AnchorSizeKeyword::Width | AnchorSizeKeyword::Inline | AnchorSizeKeyword::SelfInline => AnchorDim::Width,
        AnchorSizeKeyword::Height | AnchorSizeKeyword::Block | AnchorSizeKeyword::SelfBlock => AnchorDim::Height,
        AnchorSizeKeyword::None => AnchorDim::Same,
    };
    let fallback = match &af.fallback {
        StyloOptional::Some(fb) => Some(match fb {
            GenericSize::LengthPercentage(lp) => lp_to_length(&lp.0),
            _ => Length::Auto,
        }),
        StyloOptional::None => None,
    };
    Some(AnchorFn { name, what: dim, offset: 0.0, fallback })
}

fn parse_anchor_calc(css: &str) -> Option<AnchorFn<AnchorSide>> {
    let idx = css.find("anchor(")?;
    let rest = &css[idx + 7..];
    let end = rest.find(')')?;
    let inside = rest[..end].trim();
    let mut name = None;
    let mut side = AnchorSide::Top;
    for tok in inside.split_whitespace() {
        if tok.starts_with("--") {
            name = Some(tok.to_owned());
        } else {
            side = match tok {
                "top" => AnchorSide::Top,
                "right" => AnchorSide::Right,
                "bottom" => AnchorSide::Bottom,
                "left" => AnchorSide::Left,
                "center" => AnchorSide::Center,
                "start" | "self-start" => AnchorSide::Start,
                "end" | "self-end" => AnchorSide::End,
                "inside" => AnchorSide::Inside,
                "outside" => AnchorSide::Outside,
                _ => side,
            };
        }
    }
    let after = rest[end + 1..].trim();
    let mut offset = 0.0f64;
    if let Some(op_pos) = after.find('+').or_else(|| after.find('-')) {
        let sign = if after.as_bytes()[op_pos] == b'-' { -1.0 } else { 1.0 };
        let tail = after[op_pos + 1..].trim().trim_end_matches(')').trim();
        if let Some(px) = tail.strip_suffix("px").and_then(|n| n.trim().parse::<f64>().ok()) {
            offset = sign * px;
        }
    }
    Some(AnchorFn { name, what: side, offset, fallback: None })
}

pub(crate) fn project_misc_and_custom_props(
    cv: &ComputedValues,
    out: &mut ComputedStyle,
    declared: &mut HashMap<String, String>,
) {
    let box_s = cv.get_box();
    let pos = cv.get_position();
    let bg = cv.get_background();
    let counters = cv.get_counters();

    // Container queries
    let ct = *box_s.get_container_type();
    if ct.intersects(ContainerType::SIZE) {
        out.c1.write().container_type = CssContainerType::Size;
    } else if ct.intersects(ContainerType::INLINE_SIZE) {
        out.c1.write().container_type = CssContainerType::InlineSize;
    }
    let cnames: Vec<String> = box_s
        .get_container_name()
        .0
        .iter()
        .map(|n| n.0.to_string())
        .collect();
    if !cnames.is_empty() {
        out.c1.write().container_name = Arc::new(cnames);
    }

    // Object-fit & background-clip
    let of = match *pos.get_object_fit() {
        ObjectFit::Fill => CssObjectFit::Fill,
        ObjectFit::Contain => CssObjectFit::Contain,
        ObjectFit::Cover => CssObjectFit::Cover,
        ObjectFit::None => CssObjectFit::None,
        ObjectFit::ScaleDown => CssObjectFit::ScaleDown,
    };
    if of != CssObjectFit::Fill {
        out.bg.write().object_fit = of;
        declared.entry("object-fit".to_owned()).or_insert_with(|| of.as_str().to_owned());
    }
    if let Some(first_clip) = bg.background_clip.0.first() {
        let clip = match first_clip {
            BackgroundClip::BorderBox | BackgroundClip::BorderArea => CssBackgroundClip::BorderBox,
            BackgroundClip::PaddingBox => CssBackgroundClip::PaddingBox,
            BackgroundClip::ContentBox => CssBackgroundClip::ContentBox,
            BackgroundClip::Text | BackgroundClip::BorderAreaText => CssBackgroundClip::Text,
        };
        if clip != CssBackgroundClip::BorderBox {
            out.bg.write().background_clip = clip;
        }
    }

    // Pseudo-element `content`
    if let GenericContent::Items(items) = counters.get_content() {
        let mut parsed = Vec::new();
        for item in items.items.iter() {
            if let GenericContentItem::String(s) = item {
                parsed.push(ContentItem::Text(s.to_string()));
            }
        }
        if !parsed.is_empty() {
            out.c1.write().content = Some(Arc::new(parsed));
        }
    }

    // Inherited CSS custom properties (`--*`) for SVG / `getComputedStyle`, plus internal
    // Servo-shimmed Gecko-only properties (`scroll-padding-*` / `scroll-margin-*`).
    let mut cp = HashMap::new();
    let parse_simple_len = |raw: &str| -> Option<Length> {
        let t = raw.trim();
        if t.eq_ignore_ascii_case("auto") {
            Some(Length::Auto)
        } else if let Some(v) = t.strip_suffix("px") {
            v.trim().parse::<f64>().ok().map(Length::Px)
        } else if let Some(v) = t.strip_suffix('%') {
            v.trim().parse::<f64>().ok().map(Length::Percent)
        } else if t == "0" {
            Some(Length::Px(0.0))
        } else {
            None
        }
    };
    let mut apply_scroll_prop = |name: &str, raw: &str| {
        if let Some(side) = name.strip_prefix("__bake-sp-")
            && let Some(l) = parse_simple_len(raw)
        {
            let sp = &mut out.c1.write().scroll_padding;
            match side {
                "top" => sp.top = l,
                "right" => sp.right = l,
                "bottom" => sp.bottom = l,
                "left" => sp.left = l,
                _ => {}
            }
        } else if let Some(side) = name.strip_prefix("__bake-sm-")
            && let Some(l) = parse_simple_len(raw)
        {
            let sm = &mut out.c1.write().scroll_margin;
            match side {
                "top" => sm.top = l,
                "right" => sm.right = l,
                "bottom" => sm.bottom = l,
                "left" => sm.left = l,
                _ => {}
            }
        }
    };
    for (name, val) in cv.custom_properties().inherited.iter() {
        let k = name.to_string();
        let v = val.to_css_string();
        if k.starts_with("__bake-") {
            apply_scroll_prop(&k, &v);
        } else {
            cp.insert(format!("--{k}"), v);
        }
    }
    for (name, val) in cv.custom_properties().non_inherited.iter() {
        let k = name.to_string();
        let v = val.to_css_string();
        if k.starts_with("__bake-") {
            apply_scroll_prop(&k, &v);
        } else {
            cp.insert(format!("--{k}"), v);
        }
    }
    if !cp.is_empty() {
        out.custom_properties = Arc::new(cp);
    }
}
