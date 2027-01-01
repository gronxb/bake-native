//! Whether a baked first screen shows anything before JavaScript runs (`bake build`, rule `first-screen-empty`).
//!
//! It answers "empty" only when that is certain. Whatever could show is enough to pass. Only what certainly lies
//! outside the screen, or under a box that is certainly painted later, does not count.

use bake_core::custom_view::CUSTOM_TYPE_CANVAS;
use bake_core::doc::Doc;
use bake_core::node::Node;
use bake_core::sticky::POSITION_STATIC;
use bake_core::style::{Dim, Frame};
use bake_core::tags::{
    Tag, DISPLAY_NONE, VIEW_KIND_CONTROL, VIEW_KIND_CUSTOM, VIEW_KIND_HEADER, VIEW_KIND_IMAGE, VIEW_KIND_INPUT,
    VIEW_KIND_LIST, VIEW_KIND_SVG, VIEW_KIND_TABBAR, VIEW_KIND_TEXTAREA, VIEW_KIND_VIDEO,
};

use crate::format::intersect;
use crate::host::StudioHost;
use crate::session::StudioSession;

/// The screen a first screen is laid out on.
#[derive(Clone, Copy, Debug)]
pub struct Screen {
    pub width: f32,
    pub height: f32,
    pub dpr: f32,
    /// top, right, bottom, left
    pub insets: [f32; 4],
}

impl StudioSession {
    /// True when the loaded first screen is certainly one color from edge to edge. A screen with a running CSS
    /// animation, or with a value that only the running app knows, never is.
    pub fn is_first_screen_empty(&mut self, screen: Screen, dark: bool) -> bool {
        self.assume_native_sizes();
        let [top, right, bottom, left] = screen.insets;
        // SAFETY: the document owns its tree, and nothing changes it after the commit.
        unsafe {
            self.doc.set_environment(dark, screen.dpr, false, "en");
            self.doc.set_root_insets(top, right, bottom, left);
            self.doc.commit(screen.width, screen.height);
            if !self.doc.motion.is_empty() || !self.detected_params.is_empty() {
                return false;
            }
            let window = Frame { x: 0.0, y: 0.0, w: screen.width, h: screen.height };
            let mut look = Look {
                doc: &self.doc,
                window,
                above: false,
                base: rgb(self.doc.canvas_argb()),
                shown: None,
                raised: false,
            };
            look.visit(self.doc.root, Around { clip: window, plain: true, scrolls: false, raised: false, below: false });
            look.shown.is_none()
        }
    }

    /// A native view without a size in its style gets one from the host, which the build does not know.
    fn assume_native_sizes(&mut self) {
        let mut stack = vec![self.doc.root];
        while let Some(node) = stack.pop() {
            // SAFETY: the document owns its tree, and a size changes no children.
            unsafe {
                stack.extend_from_slice(&(*node).children);
                if (*node).kind == Tag::Custom && (*node).custom.as_ref().is_none_or(|c| c.intrinsic_size.is_none()) {
                    self.doc.set_intrinsic_size(node, 1.0, 1.0);
                }
            }
        }
    }
}

/// What the boxes around a node do to it.
#[derive(Clone, Copy)]
struct Around {
    /// What they leave of the screen.
    clip: Frame,
    /// None has a transform, a `clip-path` or an opacity.
    plain: bool,
    /// One of them can start scrolled, so the node can start somewhere else.
    scrolls: bool,
    /// One of them is painted after the boxes in the flow.
    raised: bool,
    /// One of them can be painted before boxes that come earlier in the document.
    below: bool,
}

struct Look<'a> {
    doc: &'a Doc<StudioHost>,
    window: Frame,
    /// Something before this node in the document can be painted after it.
    above: bool,
    /// The color of the whole screen so far.
    base: u32,
    /// The area of all that could show on it.
    shown: Option<Frame>,
    /// A box without a color of its own so far can still lie over a later one in the flow.
    raised: bool,
}

/// For what can also be drawn outside its box.
const ANYWHERE: Frame = Frame { x: f32::NEG_INFINITY, y: f32::NEG_INFINITY, w: f32::INFINITY, h: f32::INFINITY };

impl Look<'_> {
    unsafe fn visit(&mut self, node: *const Node, around: Around) {
        let n = &*node;
        let style = &n.computed;
        let t = &style.transform;
        if n.removed || style.display == DISPLAY_NONE || style.opacity <= 0.0 || t.a * t.d - t.b * t.c == 0.0 {
            return;
        }
        let rect = self.doc.node_rect(node);
        let plain = around.plain && !style.establishes_fixed_cb() && style.opacity >= 1.0 && !style.clip_path_empty;
        let raised = around.raised || style.position != POSITION_STATIC || style.z_index != 0 || !plain;
        let below = around.below || style.z_index < 0 || style.order != 0;
        // A child can be visible in a hidden box.
        if style.inherited.visibility != 1 {
            let color = style.background_color;
            if rect.w > 0.0 && rect.h > 0.0 && visible(color) && (around.scrolls || !self.is_outside(rect)) {
                let square = style.border_radius_tl.max(style.border_radius_tr) <= 0.0
                    && style.border_radius_bl.max(style.border_radius_br) <= 0.0;
                let solid = plain && square && style.background_clip == 0 && color >> 24 == 255;
                self.paint(rect, rgb(color), solid.then(|| intersect(rect, around.clip)), raised, below);
            }
            if let Some(area) = self.content(n, rect, plain, around.scrolls) {
                self.show(area);
            }
        }
        let cuts = style.overflow_x != 0 || style.overflow_y != 0;
        // A scroll view starts at its beginning, which only the host knows from right to left. A list can start anywhere.
        let scrolls = around.scrolls
            || (style.overflow_x > 1 && style.inherited.direction == 1)
            || n.effective_view_kind() == VIEW_KIND_LIST;
        let clip = if cuts && !n.is_root { intersect(around.clip, rect) } else { around.clip };
        for &child in &n.children {
            self.visit(child, Around { clip, plain, scrolls, raised, below });
        }
        // What is in this box stays in order, but not with what comes after the box.
        self.above |= style.z_index > 0 || style.order != 0 || n.kind == Tag::Modal;
    }

    /// A box of one color. `solid`: the part of the screen that it certainly fills.
    fn paint(&mut self, rect: Frame, color: u32, solid: Option<Frame>, raised: bool, below: bool) {
        let solid = solid.filter(|_| !below);
        let fills = solid.is_some_and(|area| contains(area, self.window));
        let last = raised && !self.above;
        let hides = |shown: Frame| fills || (color == self.base && solid.is_some_and(|area| contains(area, shown)));
        let hidden = self.shown.is_none_or(|shown| last && hides(shown));
        if hidden && (color == self.base || (fills && (last || !self.raised))) {
            self.base = color;
            self.shown = None;
        } else if color != self.base {
            self.show(rect);
        }
        self.raised |= raised;
    }

    fn show(&mut self, area: Frame) {
        self.shown = Some(match self.shown {
            Some(shown) if contains(shown, area) => shown,
            Some(shown) if contains(area, shown) => area,
            Some(_) => ANYWHERE,
            None => area,
        });
    }

    fn is_outside(&self, rect: Frame) -> bool {
        rect.x + rect.w <= 0.0 || rect.y + rect.h <= 0.0 || rect.x >= self.window.w || rect.y >= self.window.h
    }

    /// The area of what the node draws besides its background color.
    unsafe fn content(&self, n: &Node, rect: Frame, plain: bool, scrolls: bool) -> Option<Frame> {
        let style = &n.computed;
        let css = n.css_computed.as_deref();
        let edges = [
            (style.border_width_top, style.border_color_top),
            (style.border_width_right, style.border_color_right),
            (style.border_width_bottom, style.border_color_bottom),
            (style.border_width_left, style.border_color_left),
            (style.ring_width, style.ring_color),
            (style.outline_width, style.outline_color),
        ];
        if edges.iter().any(|&(width, color)| width > 0.0 && visible(color) && rgb(color) != self.base)
            || style.shadow.is_visible()
            || css.is_some_and(|css| css.fx.box_shadow.iter().any(|shadow| shadow.color.a > 0.0))
        {
            return Some(ANYWHERE);
        }
        if n.text.as_deref().is_some_and(|text| !text.trim().is_empty())
            && style.inherited.font_size > 0.0
            && (visible(style.inherited.color) || css.is_some_and(|css| css.fx.text_shadow.layers().next().is_some()))
        {
            return Some(if plain && !scrolls { self.text_area(n, rect) } else { ANYWHERE });
        }
        let payload = || n.custom.as_ref().and_then(|c| c.styled_svg.as_deref().or(c.payload.as_deref())).unwrap_or("");
        let sized = rect.w > 0.0 && rect.h > 0.0 && (scrolls || !self.is_outside(rect));
        let has_image = style.gradient.is_active() || css.is_some_and(|css| css.bg.has_image());
        match n.effective_view_kind() {
            // The host draws the bar, also without a title.
            VIEW_KIND_HEADER | VIEW_KIND_TABBAR => (!payload().contains("\"hidden\":true")).then_some(ANYWHERE),
            VIEW_KIND_SVG => (rect.w > 0.0 && rect.h > 0.0 && has_shape(payload())).then_some(ANYWHERE),
            // JavaScript draws a canvas.
            VIEW_KIND_CUSTOM if n.custom_type_id() == CUSTOM_TYPE_CANVAS => (sized && has_image).then_some(rect),
            // An image that is laid out with no size can still get the one of its file, which the build does not know.
            VIEW_KIND_IMAGE if (rect.w <= 0.0 || rect.h <= 0.0) && !zero(style.width) && !zero(style.height) => {
                Some(ANYWHERE)
            }
            VIEW_KIND_IMAGE | VIEW_KIND_CUSTOM | VIEW_KIND_CONTROL | VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA
            | VIEW_KIND_VIDEO => sized.then_some(rect),
            _ => (sized && has_image).then_some(rect),
        }
    }

    /// The area that the text certainly stays in, also where it sticks out of its box.
    fn text_area(&self, n: &Node, rect: Frame) -> Frame {
        let font = &n.computed.inherited;
        let text = n.text.as_deref().unwrap_or("").trim();
        let letter = font.font_size * 1.5 + font.letter_spacing.max(0.0);
        let widest = text.chars().count() as f32 * letter;
        let one_word =
            text.bytes().all(|b| b.is_ascii_alphanumeric()) && font.word_break == 0 && font.overflow_wrap == 0;
        // More than one line can also stick out below.
        if rect.h < font.font_size || text.contains('\n') || (widest > rect.w && !one_word) {
            return ANYWHERE;
        }
        let out = (widest - rect.w).max(0.0);
        intersect(Frame { x: rect.x - out, y: rect.y, w: rect.w + 2.0 * out, h: rect.h }, self.window)
    }
}

/// With half a pixel for rounding.
fn contains(outer: Frame, inner: Frame) -> bool {
    outer == ANYWHERE
        || (outer.x <= inner.x + 0.5
            && outer.y <= inner.y + 0.5
            && outer.x + outer.w >= inner.x + inner.w - 0.5
            && outer.y + outer.h >= inner.y + inner.h - 0.5)
}

fn zero(size: Dim) -> bool {
    matches!(size, Dim::Point(value) | Dim::Percent(value) if value <= 0.0)
}

fn visible(argb: u32) -> bool {
    argb >> 24 != 0
}

fn rgb(argb: u32) -> u32 {
    argb & 0xff_ffff
}

/// Whether the SVG has a shape, whatever its size and place. One with no fill and no stroke does not show.
fn has_shape(svg: &str) -> bool {
    const SHAPES: [&str; 11] =
        ["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "use", "image", "foreignObject"];
    let plain = !["stroke", "class", "<animate", "<set", "filter", "marker"].iter().any(|word| svg.contains(word));
    // What is in `<defs>` shows only where a `<use>` names it.
    let drawn = svg.split("<defs").enumerate().map(|(i, part)| match part.split_once("</defs>") {
        Some((_, rest)) if i > 0 => rest,
        _ => part,
    });
    drawn.flat_map(|part| part.split('<')).any(|part| {
        let name = part.split(|c: char| c.is_ascii_whitespace() || c == '/' || c == '>').next().unwrap_or("");
        let clear = plain && has_no_fill(part);
        SHAPES.contains(&name) && !(clear && !matches!(name, "use" | "image" | "foreignObject"))
    })
}

/// Whether the element names a fill, and each one is clear. The core also writes the one that CSS gives into `style`.
fn has_no_fill(element: &str) -> bool {
    let mut fills = element
        .split("fill")
        .skip(1)
        .filter_map(|rest| rest.strip_prefix(':').or_else(|| rest.strip_prefix("=\"")))
        .map(|rest| rest.split(['"', ';']).next().unwrap_or("").trim())
        .peekable();
    fills.peek().is_some()
        && fills.all(|fill| matches!(fill, "none" | "transparent") || (fill.len() == 9 && fill.starts_with('#') && fill.ends_with("00")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_element_that_draws_is_a_shape() {
        assert!(has_shape("<svg><g><path d=\"M0 0h9\"/></g></svg>"));
        assert!(has_shape("<svg><line x1=\"1\"/></svg>"));
        assert!(!has_shape("<svg width=\"9\"><title>path</title><linearGradient/></svg>"));
        assert!(!has_shape(""));
        assert!(!has_shape("<svg><circle r=\"9\" fill=\"transparent\"/></svg>"));
        assert!(!has_shape("<svg><defs><circle r=\"9\"/></defs></svg>"));
        assert!(has_shape("<svg><defs><circle id=\"a\" r=\"9\"/></defs><use href=\"#a\"/></svg>"));
        assert!(has_shape("<svg stroke=\"red\"><circle r=\"9\" fill=\"none\"/></svg>"));
        assert!(!has_shape("<svg><circle r=\"9\" fill=\"none\" style=\"color:#f00;fill:none\"/></svg>"));
        assert!(!has_shape("<svg><circle fill=\"transparent\" style=\"fill:#00000000\"/></svg>"));
        assert!(has_shape("<svg><circle fill-opacity=\"1\"/></svg>"));
        assert!(has_shape("<svg><circle r=\"9\" fill=\"none\" style=\"color:#f00;fill:#f00\"/></svg>"));
        assert!(has_shape("<svg><image fill=\"none\" href=\"a.png\"/></svg>"));
    }

    fn empty(boxes: &[(&str, &str)]) -> bool {
        let mut session = StudioSession::new();
        let doc = &mut session.doc;
        let mut parents = vec![doc.root];
        // Each box is in the one before it, unless its name starts with `next`.
        unsafe {
            for (name, style) in boxes {
                if name.starts_with("next") {
                    parents.truncate(1);
                }
                let node = doc.create_node(Tag::View);
                doc.set_attr(node, "style", Some(style));
                doc.insert_node(*parents.last().unwrap(), node, std::ptr::null_mut());
                parents.push(node);
            }
        }
        session.is_first_screen_empty(Screen { width: 100.0, height: 50.0, dpr: 1.0, insets: [0.0; 4] }, false)
    }

    const FULL: &str = "position: absolute; inset: 0; background-color: #f00";
    const WHITE: &str = "position: absolute; inset: 0; background-color: #fff";

    #[test]
    fn one_color_is_empty_only_when_it_certainly_fills_the_screen() {
        assert!(empty(&[]));
        assert!(empty(&[("white", "height: 9px; background-color: #fff")]));
        assert!(empty(&[("full", FULL)]));
        assert!(empty(&[("full", "height: 50px; background-color: #f00")]));
        assert!(empty(&[("full", FULL), ("same", "height: 9px; background-color: #f00")]));
        assert!(!empty(&[("part", "height: 9px; background-color: #f00")]));
        assert!(!empty(&[("full", FULL), ("other", "height: 9px; background-color: #fff")]));
        assert!(!empty(&[("round", &format!("{FULL}; border-radius: 9px"))]));
        assert!(!empty(&[("faint", &format!("{FULL}; opacity: 0.5"))]));
        assert!(!empty(&[("moved", "position: absolute; inset: 0; transform: rotate(9deg)"), ("full", FULL)]));
        assert!(!empty(&[("small", "position: absolute; width: 9px; height: 9px; overflow: hidden"),
            ("full", "position: absolute; top: 0; left: 0; width: 100px; height: 50px; background-color: #f00")]));
    }

    #[test]
    fn a_later_box_hides_only_what_is_certainly_under_it() {
        let red = ("next", "height: 9px; width: 9px; background-color: #f00");
        assert!(empty(&[red, ("next", WHITE)]));
        assert!(empty(&[red, ("next", FULL)]));
        assert!(empty(&[red, ("next", "position: absolute; top: 0; left: 0; width: 9px; height: 9px; background-color: #fff")]));
        assert!(!empty(&[red, ("next", "position: absolute; top: 0; left: 0; width: 9px; height: 5px; background-color: #fff")]));
        assert!(!empty(&[("next", WHITE), red]), "a box that comes first");
        assert!(!empty(&[red, ("next", "height: 50px; margin-top: -9px; background-color: #fff")]), "a box in the flow");
        let above = ("next", "position: absolute; z-index: 1; height: 9px; width: 9px; background-color: #f00");
        assert!(!empty(&[above, ("next", WHITE)]));
        let inside = [
            ("next", "position: relative; z-index: 1; height: 50px"),
            ("red", "height: 9px; background-color: #f00"),
            ("cover", "position: absolute; top: 0; left: 0; width: 100px; height: 50px; background-color: #fff"),
        ];
        assert!(empty(&inside), "both in one box with a z-index");
        assert!(!empty(&[red, ("next", &format!("{WHITE}; z-index: -1"))]));
        assert!(!empty(&[red, ("next", "order: -1"), ("cover", WHITE)]));
        let white_above = ("next", "position: absolute; height: 9px; width: 9px; background-color: #fff");
        assert!(!empty(&[white_above, ("next", "height: 50px; background-color: #f00")]));
    }

    #[test]
    fn text_is_hidden_only_by_a_box_that_it_cannot_stick_out_of() {
        let under = |text: &str, style: &str, cover: &str| {
            let mut session = StudioSession::new();
            let doc = &mut session.doc;
            unsafe {
                let [node, top] = [doc.create_node(Tag::Text), doc.create_node(Tag::View)];
                doc.set_text(node, text);
                doc.set_attr(node, "style", Some(style));
                let cover = format!("position: absolute; top: 0; left: 0; background-color: #fff; {cover}");
                doc.set_attr(top, "style", Some(&cover));
                doc.insert_node(doc.root, node, std::ptr::null_mut());
                doc.insert_node(doc.root, top, std::ptr::null_mut());
            }
            session.is_first_screen_empty(Screen { width: 400.0, height: 90.0, dpr: 1.0, insets: [0.0; 4] }, false)
        };
        assert!(under("Hi", "", "width: 400px; height: 50px"));
        assert!(under("Hi all of you", "", "width: 400px; height: 50px"));
        assert!(!under("Hi", "", "width: 20px; height: 50px"));
        assert!(!under("Hi all of you", "width: 20px; height: 20px", "width: 400px; height: 50px"));
        assert!(under("Hi all of you", "width: 20px; height: 20px", "width: 400px; height: 90px"));
    }

    #[test]
    fn a_box_outside_the_screen_does_not_show() {
        let at = |place: &str| format!("position: absolute; {place}; width: 9px; height: 9px; background-color: #f00");
        assert!(empty(&[("box", &at("left: -9px"))]) && empty(&[("box", &at("top: 50px"))]));
        assert!(!empty(&[("box", &at("left: -8px"))]));
        assert!(empty(&[("scroll", "height: 50px; overflow: scroll"), ("box", &at("top: 50px"))]));
        assert!(!empty(&[("scroll", "height: 50px; overflow: scroll; direction: rtl"), ("box", &at("top: 50px"))]));
        assert!(empty(&[("none", "transform: scale(0)"), ("box", &at("top: 5px"))]));
        // The wrapper does not move a box that is placed from the page.
        assert!(!empty(&[("next", "height: 48px"), ("next", "position: static"), ("box", &at("top: 30px"))]));
    }
}
