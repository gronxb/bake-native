//! A layer has one draw order. Only join masks that cannot cover each other.
//! Use device coordinates so bearings, accents and subpixel placement are accounted for.

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Span {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Span {
    pub fn join(self, next: Self) -> Option<Self> {
        if next.left < self.right && next.right > self.left {
            return None;
        }
        Some(Self {
            left: self.left.min(next.left),
            right: self.right.max(next.right),
            top: self.top.min(next.top),
            bottom: self.bottom.max(next.bottom),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_order_per_disjoint_run_in_either_direction() {
        for step in [-8, 8] {
            let glyph = |x| Span {
                left: x,
                right: x + 8,
                top: -12,
                bottom: 3,
            };
            let mut line = glyph(0);
            for i in 1..32 {
                line = line.join(glyph(i * step)).expect("no extra draw order");
            }
            assert_eq!(line.right - line.left, 256);
            assert_eq!(line.join(glyph(line.right - 1)), None);
            assert_eq!(line.join(glyph(line.left - 7)), None);
            let raised = Span {
                top: -16,
                ..glyph(line.right)
            };
            assert_eq!(line.join(raised).unwrap().top, -16);
        }
    }
}
