//! `aspect-ratio` (CSS Sizing 4): which ratio a box is laid out with.

/// `aspect-ratio`. As large as an `Option<f32>`.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub enum AspectRatio {
    #[default]
    Auto,
    /// `auto <ratio>`: a natural ratio, when there is one, goes before the written one.
    AutoOr(f32),
    Fixed(f32),
}

impl AspectRatio {
    /// The ratio for the layout of a box whose content has the `natural` ratio.
    pub fn used(self, natural: Option<f32>) -> Option<f32> {
        match self {
            Self::Auto => natural,
            Self::AutoOr(ratio) => natural.or(Some(ratio)),
            Self::Fixed(ratio) => Some(ratio),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::AspectRatio::{self, Auto, AutoOr, Fixed};

    #[test]
    fn only_a_ratio_without_auto_goes_before_the_natural_one() {
        let natural = Some(1.5);
        assert_eq!([Auto, AutoOr(3.0), Fixed(3.0)].map(|r| r.used(natural)), [Some(1.5), Some(1.5), Some(3.0)]);
        assert_eq!([Auto, AutoOr(3.0), Fixed(3.0)].map(|r| r.used(None)), [None, Some(3.0), Some(3.0)]);
    }

    /// Every node has one.
    #[test]
    fn it_is_as_large_as_an_optional_number() {
        assert_eq!(size_of::<AspectRatio>(), size_of::<Option<f32>>());
    }
}
