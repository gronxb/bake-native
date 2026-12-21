//! A contest lasts from the first down to the last up/cancel. Targets are
//! opaque identities. Only the document knows how to hit-test or retire one.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Gesture {
    Tap,
    LongPress,
    Pan,
    Pinch,
    Scroll,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Move,
    Up,
    Cancel,
    Tick,
}

/// Supplied at down, in the same logical units as the samples.
/// None means there is no long press listener, regardless of hold duration.
#[derive(Clone, Copy, Debug)]
pub struct Recognizers {
    pub slop: f32,
    pub long_press_ms: Option<u64>,
    pub pan: bool,
    pub pinch: bool,
}

#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct ScrollAxes {
    pub x: bool,
    pub y: bool,
}

#[derive(Debug)]
struct Contact<T> {
    id: u32,
    start: (f32, f32),
    origin: Option<T>,
    capture: Option<T>,
}

#[derive(Debug, Default)]
enum Contest {
    #[default]
    Pending,
    // A press cannot recover even if no drag recognizer could claim the move.
    DragOnly,
    Won,
}

#[derive(Debug)]
struct Sequence {
    since: u64,
    options: Recognizers,
    axes: ScrollAxes,
    blocker: Option<u64>,
    contest: Contest,
}

impl Sequence {
    fn claim(&mut self, phase: Phase, delta: (f32, f32), now: u64) -> Option<Gesture> {
        if matches!(self.contest, Contest::Won) || phase == Phase::Cancel {
            return None;
        }
        let (dx, dy) = delta;
        let slop = self.options.slop;
        if phase != Phase::Tick && dx * dx + dy * dy > slop * slop {
            self.contest = Contest::DragOnly;
            if phase != Phase::Move {
                return None;
            }
            let scroll = if dx.abs() > dy.abs() {
                self.axes.x
            } else {
                self.axes.y
            };
            if scroll {
                return Some(Gesture::Scroll);
            }
            return self.options.pan.then_some(Gesture::Pan);
        }
        if !matches!(self.contest, Contest::Pending) {
            return None;
        }
        if self
            .options
            .long_press_ms
            .is_some_and(|delay| now - self.since >= delay)
        {
            return Some(Gesture::LongPress);
        }
        (phase == Phase::Up).then_some(Gesture::Tap)
    }
}

#[derive(Debug, Default)]
pub(crate) struct Arena<T> {
    contacts: Vec<Contact<T>>,
    sequence: Option<Sequence>,
}

impl<T: Copy + Eq> Arena<T> {
    pub fn down(
        &mut self,
        id: u32,
        start: (f32, f32),
        target: T,
        now: u64,
        options: Recognizers,
        axes: ScrollAxes,
        blocker: Option<u64>,
    ) -> Option<Gesture> {
        self.contacts.push(Contact {
            id,
            start,
            origin: Some(target),
            capture: None,
        });
        if self.contacts.len() == 1 {
            self.sequence = Some(Sequence {
                since: now,
                options,
                axes,
                blocker,
                contest: Contest::Pending,
            });
            return None;
        }
        let seq = self.sequence.as_mut().unwrap();
        if !matches!(seq.contest, Contest::Won) {
            if self.contacts.len() == 2
                && seq.options.pinch
                && options.pinch
                && seq.blocker == blocker
            {
                seq.contest = Contest::Won;
                return Some(Gesture::Pinch);
            }
            seq.contest = Contest::DragOnly;
        }
        None
    }

    pub fn capture(&mut self, id: u32, owner: Option<T>) {
        if let Some(p) = self.contacts.iter_mut().find(|p| p.id == id) {
            p.capture = owner;
        }
    }

    pub fn owner(&self, id: u32) -> Option<T> {
        self.contacts.iter().find(|p| p.id == id)?.capture
    }

    pub fn remove(&mut self, node: T) {
        self.contacts.retain_mut(|p| {
            if p.origin == Some(node) {
                p.origin = None;
            }
            p.capture != Some(node) && (p.origin.is_some() || p.capture.is_some())
        });
    }

    pub fn dispatch(
        &mut self,
        id: u32,
        phase: Phase,
        point: (f32, f32),
        now: u64,
        hit: impl FnOnce() -> Option<T>,
        blocker: Option<u64>,
    ) -> Option<(T, Option<Gesture>)> {
        let index = self.contacts.iter().position(|p| p.id == id)?;
        let p = &self.contacts[index];
        let seq = self.sequence.as_mut().unwrap();
        // Resolve lazily. A retired pointer has no target, even on an up
        // directly over another control with an active listener.
        let target = p.capture.or_else(|| {
            if phase == Phase::Tick {
                p.origin
            } else {
                hit()
            }
        });
        if seq.blocker != blocker {
            seq.contest = Contest::Won;
        }
        let delta = (point.0 - p.start.0, point.1 - p.start.1);
        let winner = seq.claim(phase, delta, now);
        if winner.is_some() {
            seq.contest = Contest::Won;
        }
        let same_press = target == p.origin;
        // A drag can cross the viewport boundary in its first sample.
        let drag_origin = if matches!(winner, Some(Gesture::Pan | Gesture::Scroll)) {
            p.origin
        } else {
            None
        };
        if matches!(phase, Phase::Up | Phase::Cancel) {
            self.contacts.swap_remove(index);
        }
        let gesture = match winner {
            Some(Gesture::Tap | Gesture::LongPress) if !same_press => None,
            other => other,
        };
        Some((target.or(drag_origin)?, gesture))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OPTIONS: Recognizers = Recognizers {
        slop: 5.,
        long_press_ms: Some(20),
        pan: true,
        pinch: true,
    };

    #[test]
    fn radial_slop_matches_distance_for_every_signed_offset_in_a_small_square() {
        for x in -7..=7 {
            for y in -7..=7 {
                let mut arena = Arena::default();
                let start = (-2., 3.);
                arena.down(1, start, 'a', 1, OPTIONS, ScrollAxes::default(), None);
                let point = (start.0 + x as f32, start.1 + y as f32);
                let outside = f64::from(x).hypot(f64::from(y)) > 5.;
                assert_eq!(
                    arena.dispatch(1, Phase::Move, point, 2, || Some('a'), None),
                    Some(('a', outside.then_some(Gesture::Pan)))
                );
                assert_eq!(
                    arena.dispatch(1, Phase::Up, start, 3, || Some('a'), None),
                    Some(('a', (!outside).then_some(Gesture::Tap)))
                );
            }
        }
    }

    #[test]
    fn pinch_needs_both_participants_in_one_layer_and_cannot_start_on_a_third_down() {
        for (first, second, layer) in [(false, true, 1), (true, false, 1), (true, true, 2)] {
            let mut arena = Arena::default();
            let mut join = |id, pinch, layer| {
                arena.down(
                    id,
                    (0., 0.),
                    id,
                    10,
                    Recognizers { pinch, ..OPTIONS },
                    ScrollAxes::default(),
                    Some(layer),
                )
            };
            assert_eq!(join(1, first, 1), None);
            assert_eq!(join(2, second, layer), None);
            assert_eq!(join(3, true, 1), None);
        }
    }

    #[test]
    fn capture_and_removal_do_not_consult_the_hit_tester() {
        let mut arena = Arena::default();
        let pos = (1., 2.);
        let miss = || panic!("unexpected hit test");
        arena.down(1, pos, 'a', 0, OPTIONS, ScrollAxes::default(), None);
        arena.capture(1, Some('b'));
        arena.capture(1, Some('c'));
        arena.remove('b');
        assert_eq!(
            arena.dispatch(1, Phase::Move, pos, 10, miss, None),
            Some(('c', None))
        );
        arena.remove('c');
        assert_eq!(arena.owner(1), None);
        assert_eq!(arena.dispatch(1, Phase::Up, pos, 11, miss, None), None);
        arena.down(1, pos, 'a', 12, OPTIONS, ScrollAxes::default(), None);
        arena.remove('a');
        assert_eq!(arena.dispatch(1, Phase::Move, pos, 13, miss, None), None);
    }

    #[test]
    fn cancel_at_deadline_ends_the_contest_without_activation() {
        let mut arena = Arena::default();
        let pos = (1., 2.);
        arena.down(1, pos, 'a', 10, OPTIONS, ScrollAxes::default(), None);
        assert_eq!(
            arena.dispatch(1, Phase::Cancel, pos, 30, || Some('a'), None),
            Some(('a', None))
        );
        assert_eq!(
            arena.dispatch(1, Phase::Tick, pos, 30, || Some('a'), None),
            None
        );
    }
}
