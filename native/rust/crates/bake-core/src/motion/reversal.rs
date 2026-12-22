//! CSS Transitions §3.1. The adjusted start is the interrupted end on a reversal.
use super::Easing;

#[derive(Debug, Clone)]
pub(super) struct Reversal<T> {
    pub start: T,
    pub factor: f64,
}

impl<T: PartialEq> Reversal<T> {
    pub fn new(start: T) -> Self {
        Self { start, factor: 1. }
    }
    pub fn interrupt(&self, target: &T, previous_end: &T, progress: f64) -> Option<Self>
    where
        T: Clone,
    {
        (self.start == *target).then(|| Self {
            start: previous_end.clone(),
            factor: (progress * self.factor + 1. - self.factor).abs().min(1.),
        })
    }
    pub fn shorten(&self, duration: &mut f64, delay: &mut f64) {
        *duration *= self.factor;
        if *delay < 0. {
            *delay *= self.factor;
        }
    }
}

pub(super) fn progress(now: f64, start: f64, delay: f64, duration: f64, ease: Easing) -> f64 {
    if start.is_nan() {
        return 0.;
    }
    ease.sample(((now - start - delay) / duration).clamp(0., 1.) as f32) as f64
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn repeated_reversal_scales_only_negative_delay() {
        let rev = Reversal::new(0).interrupt(&0, &1, 0.5).unwrap();
        let again = rev.interrupt(&1, &0, 0.5).unwrap();
        assert_eq!(again.factor, 0.75);
        let (mut duration, mut delay) = (800., -100.);
        again.shorten(&mut duration, &mut delay);
        assert_eq!((duration, delay), (600., -75.));
        delay = 100.;
        rev.shorten(&mut duration, &mut delay);
        assert_eq!(delay, 100.);
        assert!(again.interrupt(&2, &1, 0.5).is_none());
    }
}
