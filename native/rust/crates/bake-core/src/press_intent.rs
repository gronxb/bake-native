//! When a touch shows a press. Pure: the caller supplies the target and the time.
//!
//! In something that can scroll the look waits [`SHOW_DELAY_MS`] to see whether the touch becomes a
//! scroll. A shorter tap still shows it, for [`MIN_SHOWN_MS`]. A touch that stopped a coasting
//! scroll presses nothing. The host owns the one wake-up at [`PressIntent::deadline`].

/// Android's tap timeout, which Chromium on Android uses for its "show press" too.
pub const SHOW_DELAY_MS: u64 = 100;
/// Chromium's `kMinimumActiveInterval`.
pub const MIN_SHOWN_MS: u64 = 150;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Landing {
    /// Nothing under the finger can scroll: the press shows at once.
    Still,
    /// Something under the finger can scroll.
    Scrollable,
    /// The touch stopped a coasting scroll.
    StoppedScroll,
}

/// What one call changed. A quick tap starts and lifts in the same call and ends in a later one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PressChange<T> {
    /// The look of an earlier press is over. Comes before `started`.
    pub ended: Option<T>,
    /// The press shows.
    pub started: Option<T>,
    /// The finger left a press: this touch is a click.
    pub lifted: Option<T>,
}

impl<T> PressChange<T> {
    const NONE: Self = Self { ended: None, started: None, lifted: None };
}

#[derive(Clone, Copy, Debug)]
enum State<T> {
    /// No finger, or one that cannot press any more.
    Idle,
    Waiting { target: T, due: u64 },
    /// `since` is known only where the look has a minimum time.
    Held { target: T, since: Option<u64> },
    /// The finger is gone, the look stays until `until`.
    Lingering { target: T, until: u64 },
    /// The target stopped being the pressed thing, and `ended` is still owed.
    Dropped { target: T, due: Option<u64> },
}

#[derive(Debug)]
pub struct PressIntent<T> {
    state: State<T>,
}

impl<T> Default for PressIntent<T> {
    fn default() -> Self {
        Self { state: State::Idle }
    }
}

impl<T: Copy + Eq> PressIntent<T> {
    pub fn down(&mut self, target: Option<T>, now: u64, landing: Landing) -> PressChange<T> {
        let mut change = self.cancel();
        match (target, landing) {
            (None, _) | (_, Landing::StoppedScroll) => {}
            (Some(target), Landing::Scrollable) => {
                self.state = State::Waiting { target, due: now.saturating_add(SHOW_DELAY_MS) };
            }
            (Some(target), Landing::Still) => {
                self.state = State::Held { target, since: None };
                change.started = Some(target);
            }
        }
        change
    }

    pub fn lift(&mut self, now: u64) -> PressChange<T> {
        let mut change = PressChange::NONE;
        match self.state {
            State::Waiting { target, .. } => {
                self.state = State::Lingering { target, until: now.saturating_add(MIN_SHOWN_MS) };
                change.started = Some(target);
                change.lifted = Some(target);
            }
            State::Held { target, since } => {
                change.lifted = Some(target);
                match since.map(|at| at.saturating_add(MIN_SHOWN_MS)) {
                    Some(until) if until > now => self.state = State::Lingering { target, until },
                    _ => {
                        self.state = State::Idle;
                        change.ended = Some(target);
                    }
                }
            }
            State::Dropped { .. } => change = self.cancel(),
            // A second lift of the same touch.
            State::Idle | State::Lingering { .. } => {}
        }
        change
    }

    /// The touch became a scroll or a drag, a second finger joined, or the system took it.
    pub fn cancel(&mut self) -> PressChange<T> {
        let ended = match self.state {
            State::Held { target, .. } | State::Lingering { target, .. } | State::Dropped { target, .. } => Some(target),
            State::Idle | State::Waiting { .. } => None,
        };
        self.state = State::Idle;
        PressChange { ended, ..PressChange::NONE }
    }

    pub fn tick(&mut self, now: u64) -> PressChange<T> {
        match self.state {
            State::Waiting { target, due } if due <= now => {
                self.state = State::Held { target, since: Some(now) };
                PressChange { started: Some(target), ..PressChange::NONE }
            }
            State::Lingering { until: due, .. } | State::Dropped { due: Some(due), .. } if due <= now => self.cancel(),
            _ => PressChange::NONE,
        }
    }

    /// `target` is about to be freed: nothing may name it again. `heir`, the listener around it, gets
    /// the end of a press that was shown: a pressable often swaps its content while it is pressed.
    pub fn remove(&mut self, target: T, heir: Option<T>) {
        if self.owner() != Some(target) {
            return;
        }
        self.disown();
        self.state = match (self.state, heir) {
            (State::Dropped { due, .. }, Some(heir)) => State::Dropped { target: heir, due },
            _ => State::Idle,
        };
    }

    /// The target now stands for something else, such as another row of a list. The touch can no
    /// longer press. A press that was shown still reports its end, so no one keeps a pressed look.
    pub fn disown(&mut self) {
        self.state = match self.state {
            State::Held { target, .. } => State::Dropped { target, due: None },
            State::Lingering { target, until } => State::Dropped { target, due: Some(until) },
            State::Waiting { .. } => State::Idle,
            state => state,
        };
    }

    /// The finger is still on the target, or was at the last call that could tell.
    pub fn holds(&self) -> bool {
        matches!(self.state, State::Waiting { .. } | State::Held { .. } | State::Dropped { due: None, .. })
    }

    /// When `tick` has something to do.
    pub fn deadline(&self) -> Option<u64> {
        match self.state {
            State::Waiting { due, .. } | State::Lingering { until: due, .. } => Some(due),
            State::Dropped { due, .. } => due,
            State::Idle | State::Held { .. } => None,
        }
    }

    /// What shows as pressed.
    pub fn shown(&self) -> Option<T> {
        match self.state {
            State::Held { target, .. } | State::Lingering { target, .. } => Some(target),
            _ => None,
        }
    }

    /// What the touch is on, shown or not.
    pub fn owner(&self) -> Option<T> {
        match self.state {
            State::Idle => None,
            State::Waiting { target, .. }
            | State::Held { target, .. }
            | State::Lingering { target, .. }
            | State::Dropped { target, .. } => Some(target),
        }
    }
}
