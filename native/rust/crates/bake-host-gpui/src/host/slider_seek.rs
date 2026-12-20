//! Setting the value of a slider that is only a role (`role="slider"` with `aria-valuenow`).
//!
//! Such a slider has no value the host can write: the app moves it when its user does. So the
//! host does what a keyboard user does (the WAI-ARIA slider keys, which is also how a browser
//! steps an ARIA slider for assistive technology): Home or End for an end of the range, else
//! one arrow key after another, reading the slider's value after each. [`SliderSeek`] decides
//! the next key from the values it has seen and holds no reference to the slider.

/// A key a user presses on a slider.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum SliderKey {
    Home,
    End,
    ArrowRight,
    ArrowLeft,
}

impl SliderKey {
    /// The key's DOM `key` name.
    pub(super) fn name(self) -> &'static str {
        match self {
            Self::Home => "Home",
            Self::End => "End",
            Self::ArrowRight => "ArrowRight",
            Self::ArrowLeft => "ArrowLeft",
        }
    }

    fn opposite(self) -> Self {
        match self {
            Self::ArrowRight => Self::ArrowLeft,
            Self::ArrowLeft => Self::ArrowRight,
            other => other,
        }
    }
}

/// The most keys one seek presses. A slider further from its target than this many steps is
/// left where the last key put it.
pub(super) const MAX_SEEK_KEYS: u32 = 1000;

/// A seek in progress: the keys pressed so far and what the slider read before the last one.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct SliderSeek {
    target: f64,
    min: Option<f64>,
    max: Option<f64>,
    pressed: u32,
    last: Option<(f64, SliderKey)>,
    /// Home and End moved nothing on this slider: reach the ends with arrows.
    ends_by_arrows: bool,
    /// ArrowRight lowers this slider's value (a right-to-left or inverted slider).
    right_decreases: bool,
    done: bool,
}

/// Two readings of one slider are the same value (its steps are far larger than this).
fn same(a: f64, b: f64) -> bool {
    (a - b).abs() <= 1e-9 * a.abs().max(b.abs()).max(1.0)
}

impl SliderSeek {
    /// A seek to `target`, kept within the slider's range where it tells one.
    pub(super) fn new(target: f64, min: Option<f64>, max: Option<f64>) -> Self {
        let mut clamped = target;
        if let Some(max) = max {
            clamped = clamped.min(max);
        }
        if let Some(min) = min {
            clamped = clamped.max(min);
        }
        Self {
            target: clamped,
            min,
            max,
            pressed: 0,
            last: None,
            ends_by_arrows: false,
            right_decreases: false,
            done: false,
        }
    }

    /// The value the seek ends at when the slider can reach it.
    #[cfg(test)]
    pub(super) fn target(&self) -> f64 {
        self.target
    }

    /// The key to press now that the slider reads `now`, or `None` when the seek is over: the
    /// slider is at the target, as near as its steps allow, or no key moves it.
    pub(super) fn next_key(&mut self, now: f64) -> Option<SliderKey> {
        if self.done || same(now, self.target) {
            self.done = true;
            return None;
        }
        if let Some((before, key)) = self.last {
            let arrow = matches!(key, SliderKey::ArrowRight | SliderKey::ArrowLeft);
            if same(now, before) {
                if arrow {
                    // An arrow that moves nothing: the slider takes no keys, or is at its end.
                    self.done = true;
                    return None;
                }
                self.ends_by_arrows = true;
            } else if arrow {
                let (was, is) = (self.target - before, self.target - now);
                if was.signum() != is.signum() {
                    // The step went past the target. End on the nearer side of it.
                    self.done = true;
                    return (was.abs() < is.abs()).then(|| self.press(now, key.opposite()));
                }
                if is.abs() > was.abs() {
                    // The key moved the slider away: its arrows run the other way.
                    if self.right_decreases {
                        self.done = true;
                        return None;
                    }
                    self.right_decreases = true;
                }
            }
        }
        if self.pressed >= MAX_SEEK_KEYS {
            self.done = true;
            return None;
        }
        let key = if !self.ends_by_arrows && self.min.is_some_and(|min| same(self.target, min)) {
            SliderKey::Home
        } else if !self.ends_by_arrows && self.max.is_some_and(|max| same(self.target, max)) {
            SliderKey::End
        } else if (self.target > now) != self.right_decreases {
            SliderKey::ArrowRight
        } else {
            SliderKey::ArrowLeft
        };
        Some(self.press(now, key))
    }

    fn press(&mut self, now: f64, key: SliderKey) -> SliderKey {
        self.pressed += 1;
        self.last = Some((now, key));
        key
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A slider as an app implements one: arrows step, Home and End jump, all within the range.
    struct Slider {
        value: f64,
        min: f64,
        max: f64,
        step: f64,
        takes_ends: bool,
        right_decreases: bool,
        takes_keys: bool,
    }

    impl Slider {
        fn new(value: f64, min: f64, max: f64, step: f64) -> Self {
            Self {
                value,
                min,
                max,
                step,
                takes_ends: true,
                right_decreases: false,
                takes_keys: true,
            }
        }

        fn press(&mut self, key: SliderKey) {
            if !self.takes_keys {
                return;
            }
            let right = if self.right_decreases {
                -self.step
            } else {
                self.step
            };
            self.value = match key {
                SliderKey::Home if self.takes_ends => self.min,
                SliderKey::End if self.takes_ends => self.max,
                SliderKey::Home | SliderKey::End => self.value,
                SliderKey::ArrowRight => self.value + right,
                SliderKey::ArrowLeft => self.value - right,
            }
            .clamp(self.min, self.max);
        }
    }

    /// Runs a seek to its end and returns the keys it pressed.
    fn seek(slider: &mut Slider, target: f64) -> Vec<SliderKey> {
        let mut seek = SliderSeek::new(target, Some(slider.min), Some(slider.max));
        let mut keys = Vec::new();
        while let Some(key) = seek.next_key(slider.value) {
            keys.push(key);
            slider.press(key);
            assert!(
                keys.len() <= MAX_SEEK_KEYS as usize + 1,
                "the seek never ends"
            );
        }
        assert_eq!(
            seek.next_key(slider.value),
            None,
            "a finished seek stays finished"
        );
        keys
    }

    #[test]
    fn arrows_step_to_a_value_inside_the_range() {
        let mut slider = Slider::new(50.0, 0.0, 100.0, 1.0);
        assert_eq!(seek(&mut slider, 60.0), vec![SliderKey::ArrowRight; 10]);
        assert_eq!(slider.value, 60.0);
        assert_eq!(seek(&mut slider, 57.0), vec![SliderKey::ArrowLeft; 3]);
        assert_eq!(slider.value, 57.0);
        // Already there: no key at all.
        assert!(seek(&mut slider, 57.0).is_empty());
    }

    #[test]
    fn home_and_end_reach_the_ends_in_one_key() {
        let mut slider = Slider::new(50.0, 0.0, 100.0, 1.0);
        assert_eq!(seek(&mut slider, 100.0), [SliderKey::End]);
        assert_eq!(slider.value, 100.0);
        assert_eq!(seek(&mut slider, 0.0), [SliderKey::Home]);
        assert_eq!(slider.value, 0.0);
        // A target outside the range is the end of the range.
        assert_eq!(seek(&mut slider, 250.0), [SliderKey::End]);
        assert_eq!(slider.value, 100.0);
    }

    #[test]
    fn a_slider_without_home_and_end_is_walked_to_its_end() {
        let mut slider = Slider::new(3.0, 0.0, 5.0, 1.0);
        slider.takes_ends = false;
        assert_eq!(
            seek(&mut slider, 5.0),
            [SliderKey::End, SliderKey::ArrowRight, SliderKey::ArrowRight]
        );
        assert_eq!(slider.value, 5.0);
    }

    #[test]
    fn a_slider_whose_arrows_run_the_other_way_is_still_reached() {
        let mut slider = Slider::new(50.0, 0.0, 100.0, 5.0);
        slider.right_decreases = true;
        let keys = seek(&mut slider, 70.0);
        assert_eq!(slider.value, 70.0);
        // One key to find out, then the other direction all the way.
        assert_eq!(keys[0], SliderKey::ArrowRight);
        assert!(keys[1..].iter().all(|k| *k == SliderKey::ArrowLeft));
        assert_eq!(keys.len(), 6);
    }

    #[test]
    fn a_target_between_two_steps_ends_on_the_nearer_one() {
        let mut slider = Slider::new(0.0, 0.0, 100.0, 10.0);
        seek(&mut slider, 34.0);
        assert_eq!(slider.value, 30.0);
        seek(&mut slider, 36.0);
        assert_eq!(slider.value, 40.0);
        seek(&mut slider, 12.0);
        assert_eq!(slider.value, 10.0);
    }

    #[test]
    fn a_slider_that_takes_no_keys_gets_one_arrow_and_no_more() {
        let mut slider = Slider::new(50.0, 0.0, 100.0, 1.0);
        slider.takes_keys = false;
        assert_eq!(seek(&mut slider, 60.0), [SliderKey::ArrowRight]);
        assert_eq!(slider.value, 50.0);
        // To an end: Home first, then one arrow, then it gives up.
        assert_eq!(
            seek(&mut slider, 0.0),
            [SliderKey::Home, SliderKey::ArrowLeft]
        );
    }

    #[test]
    fn a_seek_presses_a_bounded_number_of_keys() {
        let mut slider = Slider::new(0.0, 0.0, 1_000_000.0, 1.0);
        let keys = seek(&mut slider, 500_000.0);
        assert_eq!(keys.len(), MAX_SEEK_KEYS as usize);
        assert_eq!(slider.value, MAX_SEEK_KEYS as f64);
    }

    #[test]
    fn a_slider_without_a_stated_range_is_stepped_with_arrows() {
        let mut slider = Slider::new(2.0, 0.0, 10.0, 1.0);
        let mut seek = SliderSeek::new(4.0, None, None);
        assert_eq!(seek.target(), 4.0);
        let mut keys = Vec::new();
        while let Some(key) = seek.next_key(slider.value) {
            keys.push(key);
            slider.press(key);
        }
        assert_eq!(keys, vec![SliderKey::ArrowRight; 2]);
        assert_eq!(SliderSeek::new(40.0, Some(0.0), Some(10.0)).target(), 10.0);
    }
}
