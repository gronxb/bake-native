mod paint;
mod shapes;
mod style;
mod walk;

use std::collections::HashSet;

use crate::{Path, PathCommand, Point, Rect, Size, SvgElement, SvgRgba, Transform};

pub(crate) use style::{Doc, Style, text_length};

use shapes::{layout_size, parse_view_box, view_box};
use style::absolute_length;
use walk::Renderer;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FillRule {
    Winding,
    EvenOdd,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LineCap {
    Butt,
    Round,
    Square,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LineJoin {
    Miter,
    Round,
    Bevel,
}

/// Stroke parameters in user units. An empty dash array means a solid stroke.
#[derive(Clone, Debug, PartialEq)]
pub struct StrokeStyle {
    pub width: f64,
    pub line_cap: LineCap,
    pub line_join: LineJoin,
    pub miter_limit: f64,
    pub dash_array: Vec<f64>,
    pub dash_phase: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SpreadMethod {
    Pad,
    Reflect,
    Repeat,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GradientStop {
    /// 0...1, ascending.
    pub offset: f64,
    /// `stop-color` with `stop-opacity` and the fill / stroke opacity applied.
    pub color: SvgRgba,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum GradientKind {
    Linear { x1: f64, y1: f64, x2: f64, y2: f64 },
    /// Focal point `(fx, fy)` with radius 0, end circle `(cx, cy, r)` (`r` > 0).
    Radial { cx: f64, cy: f64, r: f64, fx: f64, fy: f64 },
}

/// A gradient paint server, resolved: geometry in gradient space, `transform` from gradient
/// space to the user space of the painted element.
#[derive(Clone, Debug, PartialEq)]
pub struct Gradient {
    pub kind: GradientKind,
    /// Two or more stops.
    pub stops: Vec<GradientStop>,
    pub spread: SpreadMethod,
    pub transform: Transform,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Paint<'a> {
    Color(SvgRgba),
    Gradient(&'a Gradient),
}

/// How the content of a mask becomes coverage.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MaskKind {
    /// Luminance times alpha (`mask-type: luminance`, the default).
    Luminance,
    /// Alpha (`mask-type: alpha`, and clip paths drawn as masks).
    Alpha,
}

/// A top-left-origin, y-down 2D surface with a transform and clip stack.
pub trait SvgCanvas {
    fn save(&mut self);
    fn restore(&mut self);
    /// Intersects the current clip with a rectangle in user coordinates.
    fn clip(&mut self, rect: Rect);
    /// Intersects the current clip with an anti-aliased path in user coordinates.
    fn clip_path(&mut self, path: &Path, rule: FillRule);
    /// Composes `transform` before the current user-to-canvas transform.
    fn concatenate(&mut self, transform: Transform);
    /// Starts a group composited once at the given opacity when ended.
    fn begin_layer(&mut self, opacity: f64);
    fn end_layer(&mut self);
    /// Starts a masked group: what is drawn until [`Self::mask_content`] is the content, what is
    /// drawn after it until [`Self::end_mask`] the mask (each drawn into its own transparent
    /// layer; the transform and clip in effect at `begin_mask` apply to both). The content is
    /// composited once, multiplied by the mask's coverage.
    fn begin_mask(&mut self);
    fn mask_content(&mut self, kind: MaskKind);
    fn end_mask(&mut self);
    fn fill(&mut self, path: &Path, paint: &Paint<'_>, rule: FillRule);
    fn stroke(&mut self, path: &Path, paint: &Paint<'_>, style: &StrokeStyle);
    /// Fills a `<rect>` without rounded corners (Chromium draws it with `drawRect`, whose
    /// edges are not snapped like a path's). By default, the rectangle as a path.
    fn fill_rect(&mut self, rect: Rect, paint: &Paint<'_>) {
        self.fill(&rect_path(rect), paint, FillRule::Winding);
    }
    /// Fills a run of `<text>`: `outline` is its glyph outlines; `glyphs` lets a bitmap
    /// canvas draw the platform browser's glyph masks instead (Chromium does not fill outlines).
    /// By default, the outline.
    fn fill_text(&mut self, glyphs: &TextGlyphs, outline: &Path, paint: &Paint<'_>) {
        let _ = glyphs;
        self.fill(outline, paint, FillRule::Winding);
    }
}

/// The shaped glyphs of a `<text>` run ([`SvgCanvas::fill_text`]).
pub struct TextGlyphs {
    #[cfg(feature = "text")]
    pub(crate) backend: std::sync::Arc<dyn bake_text::TextBackend>,
    #[cfg(feature = "text")]
    pub(crate) paragraph: bake_text::Paragraph,
    /// The run's start on its baseline, in the text element's user space.
    pub origin: Point,
}

#[cfg(feature = "text")]
impl TextGlyphs {
    /// Glyph coverage from the text backend with the run's origin at `origin` (device px) and
    /// `scale` device px per user unit ([`bake_text::TextBackend::glyph_mask`]).
    pub fn masks(&self, origin: Point, scale: f64, color: SvgRgba) -> Option<Vec<bake_text::GlyphMask>> {
        self.backend.glyph_mask(&self.paragraph, (origin.x, origin.y), scale, [color.r, color.g, color.b, color.a])
    }
}

/// A shaped piece of `<text>`: glyph outlines in the text element's user space, its style and
/// its cell (advance by ascent + descent) for bounding boxes.
pub(crate) struct TextRun {
    pub path: Path,
    pub style: Style,
    pub cell: Rect,
    pub glyphs: Option<TextGlyphs>,
}

/// A rectangle as a closed path (clockwise from the top left).
pub fn rect_path(r: Rect) -> Path {
    let mut path = Path::default();
    path.move_to(Point::new(r.min_x(), r.min_y()));
    path.line_to(Point::new(r.max_x(), r.min_y()));
    path.line_to(Point::new(r.max_x(), r.max_y()));
    path.line_to(Point::new(r.min_x(), r.max_y()));
    path.close();
    path
}

/// Intrinsic ratio from the viewBox, or from absolute width and height.
pub fn aspect_ratio(svg: &SvgElement) -> Option<f64> {
    aspect_ratio_from_attributes(svg.attribute("viewBox"), svg.exact("width"), svg.exact("height"))
}

/// Intrinsic ratio for layout before constructing the drawable SVG subtree.
pub fn aspect_ratio_from_attributes(view_box: Option<&str>, width: Option<&str>, height: Option<&str>) -> Option<f64> {
    let size = match view_box.and_then(parse_view_box) {
        Some(vb) => vb.standardized_size(),
        None => Size::new(
            absolute_length(width?)?,
            absolute_length(height?)?,
        ),
    };
    size.is_positive().then(|| size.width / size.height)
}

/// Intrinsic size from absolute dimensions, with the viewBox as fallback.
pub fn intrinsic_size(svg: &SvgElement) -> Option<Size> {
    let w = svg.exact("width").and_then(absolute_length);
    let h = svg.exact("height").and_then(absolute_length);
    match (w, h) {
        (Some(w), Some(h)) => Some(Size::new(w, h)),
        (Some(w), None) => Some(Size::new(w, w / aspect_ratio(svg)?)),
        (None, Some(h)) => Some(Size::new(h * aspect_ratio(svg)?, h)),
        (None, None) => view_box(svg).map(Rect::size),
    }
}

/// Viewport size for rasterizing an SVG used as an external image (`<img>` or CSS
/// `background-image`) into a `target` box. When the `<svg>` carries an explicit `viewBox`, its
/// own `viewBox` + `preserveAspectRatio` scales to `target`; when it omits `viewBox` but declares
/// positive intrinsic `width`/`height`, Chromium scales that intrinsic coordinate space to fill
/// `target` rather than drawing unscaled in the top-left corner.
pub fn image_viewport(svg: &SvgElement, target: Size) -> Size {
    if view_box(svg).is_some() {
        return target;
    }
    intrinsic_size(svg).filter(|s| s.is_positive()).unwrap_or(target)
}

/// Root attribute with the box's layout size before pixel snapping, `"<width> <height>"` in
/// CSS px (LayoutUnits; set by bake-document's `snap_specs` on SVG views whose snapped box differs).
pub const LAYOUT_SIZE_ATTRIBUTE: &str = "data-bake-layout-size";

/// Draws an SVG into its laid-out box, using `current_color` for inherited currentColor.
///
/// When the root carries [`LAYOUT_SIZE_ATTRIBUTE`], `size` is the pixel-snapped box and the
/// SVG is laid out as Chromium 159 paints an SVG root: viewBox, preserveAspectRatio and
/// percentages against the unsnapped layout size, drawn unscaled at the snapped origin and
/// clipped to the snapped box. Laid out in the snapped box instead, a `height: auto` chart
/// (308 x 92.390625 → 92) took its meet scale from the height and moved its content 0.65 px
/// right (60 / 255 on every vertical edge); stretched to the snapped box, edges still moved up
/// to 0.4 px (measured against Chromium: unscaled is within 2 / 255).
pub fn draw(
    svg: &SvgElement,
    canvas: &mut (impl SvgCanvas + ?Sized),
    size: Size,
    current_color: SvgRgba,
) {
    if !size.is_positive() {
        return;
    }
    let layout = layout_size(svg).unwrap_or(size);
    let doc = Doc::new(svg, layout);
    canvas.save();
    let mut renderer = Renderer {
        canvas,
        doc: &doc,
        using: HashSet::new(),
    };
    let style = Style::initial(current_color);
    if svg.local_name() == "svg" {
        let clip = Rect::new(0.0, 0.0, size.width, size.height);
        renderer.clipped_viewport(svg, svg, Rect::new(0.0, 0.0, layout.width, layout.height), clip, &style, None);
    } else {
        renderer.render(svg, &style, layout);
    }
    renderer.canvas.restore();
}

impl Path {
    /// The path with every point mapped through `t` (exact for lines and Béziers).
    pub fn transformed(&self, t: Transform) -> Path {
        let mut out = Path::default();
        for &c in self.commands() {
            match c {
                PathCommand::MoveTo(p) => out.move_to(t.apply(p)),
                PathCommand::LineTo(p) => out.line_to(t.apply(p)),
                PathCommand::QuadTo { control, end } => out.quad_to(t.apply(control), t.apply(end)),
                PathCommand::CubicTo { control1, control2, end } => {
                    out.cubic_to(t.apply(control1), t.apply(control2), t.apply(end))
                }
                PathCommand::ConicTo { control, end, weight } => out.conic_to(t.apply(control), t.apply(end), weight),
                PathCommand::Close => out.close(),
            }
        }
        out
    }
}
