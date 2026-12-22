//! What counts as visible on a first screen: plain values, no document.
use crate::style::{Frame, Transform2D};

/// A difference in layout this small (px) is rounding, not a gap.
const ROUNDING: f32 = 0.5;

/// Something on the screen that a device shows only after the first frame, or not at all.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Later {
    /// Decoded after the first frame, also as a background.
    Image,
    /// A view of the app's own, attached after the first frame.
    NativeView,
    WebView,
    Video,
    Canvas,
    /// `<text>` in an SVG: no host draws it (issue #580).
    SvgText,
}

/// What a first screen shows.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FirstScreen {
    pub visible: bool,
    /// What is there, but does not count, in paint order and without repeats.
    pub later: Vec<Later>,
}

/// The color behind the content, and what was found on it so far.
pub(super) struct Page {
    /// The root, not the window: an embedded root can be smaller.
    pub screen: Frame,
    /// The opaque color behind everything drawn so far. `None`: not known (the app set none, or
    /// put a translucent fill over it), so every color that is not transparent counts as visible.
    canvas: Option<u32>,
    pub seen: FirstScreen,
}

impl Page {
    /// `background`: the page's own background (ARGB), 0 when the app sets none.
    pub fn new(screen: Frame, background: u32) -> Self {
        Self { screen, canvas: opaque(background).then_some(background), seen: FirstScreen::default() }
    }

    /// `color` (ARGB) can be told from what is behind it.
    pub fn contrasts(&self, color: u32) -> bool {
        color >> 24 != 0 && self.canvas.is_none_or(|bg| (bg ^ color) << 8 != 0)
    }

    pub fn ink(&mut self, color: u32) {
        self.seen.visible |= self.contrasts(color);
    }

    pub fn found_later(&mut self, later: Later) {
        if !self.seen.later.contains(&later) {
            self.seen.later.push(later);
        }
    }

    /// A box's background. One that covers the screen is the new page: it hides what is below it,
    /// and is no content of its own.
    pub fn fill(&mut self, color: u32, opacity: f32, covers_screen: bool) {
        if !covers_screen {
            return self.ink(color);
        }
        if color >> 24 == 0 {
            return;
        }
        if opacity >= 1.0 && opaque(color) {
            self.canvas = Some(color);
            self.seen = FirstScreen::default();
        } else {
            self.canvas = None;
        }
    }

    /// A gradient. Over the whole screen it is the page, whose color is then not known.
    pub fn gradient(&mut self, stops: &[u32], opacity: f32, covers_screen: bool) {
        if covers_screen {
            if opacity >= 1.0 && stops.iter().all(|&color| opaque(color)) {
                self.seen = FirstScreen::default();
            }
            self.canvas = None;
        } else {
            stops.iter().for_each(|&color| self.ink(color));
        }
    }

    /// Premultiplied RGBA pixels, such as a rasterized SVG.
    pub fn pixels(&mut self, rgba: &[u8]) {
        self.seen.visible |= rgba.chunks_exact(4).any(|p| {
            let alpha = u32::from(p[3]);
            alpha != 0
                && self.canvas.is_none_or(|bg| {
                    p[..3].iter().zip([16, 8, 0]).any(|(&v, shift)| {
                        // One step apart is the rasterizer's rounding of the same color.
                        u32::from(v).abs_diff((((bg >> shift) & 255) * alpha + 127) / 255) > 1
                    })
                })
        });
    }

    /// A box covers the screen on all four sides. `shown`: its bounding box after `m`, which is the
    /// box itself unless it is turned.
    pub fn is_covered_by(&self, shown: Frame, m: Transform2D) -> bool {
        let s = self.screen;
        let turned = (m.b != 0.0 || m.c != 0.0) && (m.a != 0.0 || m.d != 0.0);
        !turned
            && shown.x <= s.x + ROUNDING
            && shown.y <= s.y + ROUNDING
            && shown.x + shown.w >= s.x + s.w - ROUNDING
            && shown.y + shown.h >= s.y + s.h - ROUNDING
    }
}

fn opaque(color: u32) -> bool {
    color >> 24 == 255
}

/// The part of `a` inside `b`. A box without a size that lies inside still intersects (a native
/// control gets its size on the device); `None` when they are apart.
pub(super) fn intersect(a: Frame, b: Frame) -> Option<Frame> {
    let (x, y) = (a.x.max(b.x), a.y.max(b.y));
    let (w, h) = ((a.x + a.w).min(b.x + b.w) - x, (a.y + a.h).min(b.y + b.h) - y);
    (w >= 0.0 && h >= 0.0).then_some(Frame { x, y, w, h })
}

/// The bounding box of a `w` x `h` box after `m`. `None` when a value is not finite.
pub(super) fn bounds(w: f32, h: f32, m: Transform2D) -> Option<Frame> {
    let corners = [(0.0, 0.0), (w, 0.0), (0.0, h), (w, h)]
        .map(|(x, y)| (m.a * x + m.c * y + m.tx, m.b * x + m.d * y + m.ty));
    let edge = |pick: fn(f32, f32) -> f32, axis: fn((f32, f32)) -> f32| corners.map(axis).into_iter().reduce(pick);
    let (x0, y0) = (edge(f32::min, |p| p.0)?, edge(f32::min, |p| p.1)?);
    let (x1, y1) = (edge(f32::max, |p| p.0)?, edge(f32::max, |p| p.1)?);
    let frame = Frame { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    [frame.x, frame.y, frame.w, frame.h].iter().all(|v| v.is_finite()).then_some(frame)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Frame = Frame { x: 0.0, y: 0.0, w: 100.0, h: 200.0 };
    const WHITE: u32 = 0xffff_ffff;
    const BLACK: u32 = 0xff00_0000;

    fn page(background: u32) -> Page {
        Page::new(SCREEN, background)
    }

    #[test]
    fn a_color_is_visible_when_it_differs_from_a_known_page() {
        assert!(page(WHITE).contrasts(BLACK));
        assert!(!page(WHITE).contrasts(WHITE));
        assert!(!page(WHITE).contrasts(0x80ff_ffff), "translucent white on white");
        assert!(page(WHITE).contrasts(0xffff_fffe));
        assert!(!page(WHITE).contrasts(0x0012_3456), "transparent");
        // The app set no background, or a translucent one: the host's color shows through.
        assert!(page(0).contrasts(WHITE));
        assert!(page(0x80ff_ffff).contrasts(WHITE));
    }

    #[test]
    fn a_fill_that_covers_the_screen_is_the_page_and_hides_what_is_below() {
        let mut p = page(WHITE);
        p.ink(BLACK);
        assert!(p.seen.visible);
        p.fill(BLACK, 1.0, true);
        assert!(!p.seen.visible, "covered");
        p.ink(BLACK);
        assert!(!p.seen.visible, "black on the new black page");
        p.ink(WHITE);
        assert!(p.seen.visible);
        p.found_later(Later::Image);
        p.found_later(Later::Image);
        p.fill(0, 1.0, true);
        assert_eq!(p.seen, FirstScreen { visible: true, later: vec![Later::Image] }, "a transparent fill hides nothing");
        p.fill(WHITE, 1.0, true);
        assert_eq!(p.seen, FirstScreen::default());
    }

    #[test]
    fn a_translucent_page_fill_hides_nothing_and_leaves_the_page_unknown() {
        for (color, opacity) in [(0x8000_0000, 1.0), (BLACK, 0.5)] {
            let mut p = page(WHITE);
            p.fill(color, opacity, true);
            assert!(!p.seen.visible, "a page fill is no content");
            p.ink(WHITE);
            assert!(p.seen.visible);
        }
    }

    #[test]
    fn a_gradient_over_the_screen_is_the_page() {
        for (stops, hides) in [([WHITE, BLACK], true), ([0x80ff_ffff, BLACK], false)] {
            let mut p = page(WHITE);
            p.ink(BLACK);
            p.gradient(&stops, 1.0, true);
            assert_eq!(p.seen.visible, !hides);
            p.ink(WHITE);
            assert!(p.seen.visible, "the color of the page is not known");
        }
        let mut p = page(WHITE);
        p.gradient(&[WHITE, BLACK], 1.0, false);
        assert!(p.seen.visible);
    }

    #[test]
    fn pixels_are_compared_with_the_page() {
        let seen = |background, rgba: &[u8]| {
            let mut p = page(background);
            p.pixels(rgba);
            p.seen.visible
        };
        assert!(!seen(WHITE, &[0, 0, 0, 0]));
        assert!(!seen(WHITE, &[255, 255, 255, 255]));
        assert!(!seen(WHITE, &[128, 128, 128, 128]), "half white, premultiplied");
        assert!(seen(WHITE, &[0, 0, 0, 0, 0, 0, 0, 128]), "the second pixel");
        assert!(seen(0xff10_2030, &[0x30, 0x20, 0x10, 255]), "channels in ARGB order");
        assert!(!seen(0xff10_2030, &[0x10, 0x20, 0x30, 255]));
        assert!(seen(0, &[255, 255, 255, 255]));
    }

    #[test]
    fn only_a_box_over_all_sides_covers_the_screen() {
        let p = page(WHITE);
        let id = Transform2D::IDENTITY;
        assert!(p.is_covered_by(SCREEN, id));
        assert!(p.is_covered_by(Frame { h: 199.75, ..SCREEN }, id), "layout rounding");
        assert!(!p.is_covered_by(Frame { h: 199.0, ..SCREEN }, id));
        assert!(!p.is_covered_by(SCREEN, Transform2D { b: 0.1, ..id }), "turned");
        let quarter_turn = Transform2D { a: 0.0, b: 1.0, c: -1.0, d: 0.0, tx: 100.0, ty: 0.0 };
        assert!(p.is_covered_by(SCREEN, quarter_turn));
    }

    #[test]
    fn boxes_intersect_when_they_touch() {
        let dot = |x| Frame { x, y: 10.0, w: 0.0, h: 0.0 };
        assert_eq!(intersect(dot(10.0), SCREEN), Some(dot(10.0)));
        assert_eq!(intersect(dot(101.0), SCREEN), None);
        assert_eq!(
            intersect(Frame { x: -10.0, y: 190.0, w: 20.0, h: 20.0 }, SCREEN),
            Some(Frame { x: 0.0, y: 190.0, w: 10.0, h: 10.0 })
        );
    }

    #[test]
    fn bounds_follow_the_transform() {
        let quarter_turn = Transform2D { a: 0.0, b: 1.0, c: -1.0, d: 0.0, tx: 50.0, ty: 5.0 };
        assert_eq!(bounds(20.0, 10.0, quarter_turn), Some(Frame { x: 40.0, y: 5.0, w: 10.0, h: 20.0 }));
        assert_eq!(bounds(20.0, 10.0, Transform2D { tx: f32::NAN, ..quarter_turn }), None);
    }
}
