/// Padding and border of a list, as the core resolved them: top, right, bottom, left. The rows lie inside the padding,
/// which scrolls with them. The border stays around the scrollport.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct ListEdges {
    pub padding: [f32; 4],
    pub border: [f32; 4],
}

impl ListEdges {
    /// The padding before the first row and after the last one.
    pub fn padding_along(&self, horizontal: bool) -> (f32, f32) {
        along(self.padding, horizontal)
    }

    /// The scrollport of a box that is `w` by `h`: its padding box.
    pub fn scrollport(&self, w: f32, h: f32) -> (f32, f32) {
        let [top, right, bottom, left] = self.border;
        ((w - left - right).max(0.0), (h - top - bottom).max(0.0))
    }

    /// The content of the scrollport with the border around it: less the box, that is left to scroll.
    pub fn with_border(&self, (w, h): (f32, f32)) -> (f32, f32) {
        let [top, right, bottom, left] = self.border;
        (w + left + right, h + top + bottom)
    }

    /// From the outer corner of the box, where a row is that starts `at` in the content.
    pub fn place(&self, at: f32, horizontal: bool) -> (f32, f32) {
        let ([top, _, _, left], [pad_top, _, _, pad_left]) = (self.border, self.padding);
        if horizontal { (left + at, top + pad_top) } else { (left + pad_left, top + at) }
    }
}

fn along([top, right, bottom, left]: [f32; 4], horizontal: bool) -> (f32, f32) {
    if horizontal { (left, right) } else { (top, bottom) }
}
