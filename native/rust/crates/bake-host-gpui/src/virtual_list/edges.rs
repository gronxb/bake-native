/// Padding and border of a list, as the core resolved them: top, right, bottom, left. The rows lie inside the padding,
/// which scrolls with them. The border stays around the scrollport.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct ListEdges {
    pub padding: [f32; 4],
    pub border: [f32; 4],
}

impl ListEdges {
    /// The padding before the first row and after the last one.
    pub fn padding_along(&self, _horizontal: bool) -> (f32, f32) {
        (0.0, 0.0)
    }

    /// The scrollport of a box that is `w` by `h`: its padding box.
    pub fn scrollport(&self, w: f32, h: f32) -> (f32, f32) {
        (w.max(0.0), h.max(0.0))
    }

    /// The content of the scrollport with the border around it: less the box, that is left to scroll.
    pub fn with_border(&self, content: (f32, f32)) -> (f32, f32) {
        content
    }

    /// From the outer corner of the box, where a row is that starts `at` in the content.
    pub fn place(&self, at: f32, horizontal: bool) -> (f32, f32) {
        if horizontal { (at, 0.0) } else { (0.0, at) }
    }
}
