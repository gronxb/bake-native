//! When a touch shows a press and when it is a click, with a clock the test drives.
use bake_core::press_intent::{Landing, PressChange, PressIntent};

const NONE: PressChange<u8> = PressChange { ended: None, started: None, lifted: None };

fn started(target: u8) -> PressChange<u8> {
    PressChange { started: Some(target), ..NONE }
}
fn ended(target: u8) -> PressChange<u8> {
    PressChange { ended: Some(target), ..NONE }
}

#[test]
fn a_touch_that_stops_a_coasting_scroll_presses_nothing_and_the_next_one_does() {
    let mut press = PressIntent::default();
    assert_eq!(press.down(Some(1), 1000, Landing::StoppedScroll), NONE);
    assert_eq!(press.deadline(), None);
    assert_eq!(press.tick(5000), NONE);
    assert_eq!(press.lift(5000), NONE);
    assert_eq!(press.down(Some(1), 6000, Landing::Still), started(1));
}

#[test]
fn in_a_scroller_the_look_waits_100_ms() {
    let mut press = PressIntent::default();
    assert_eq!(press.down(Some(1), 1000, Landing::Scrollable), NONE);
    assert_eq!(press.deadline(), Some(1100));
    assert_eq!(press.tick(1099), NONE);
    assert_eq!(press.shown(), None);
    assert_eq!(press.tick(1100), started(1));
    assert_eq!(press.shown(), Some(1));
    assert_eq!(press.deadline(), None);
    assert_eq!(press.lift(1600), PressChange { lifted: Some(1), ..ended(1) });
}

#[test]
fn a_touch_that_becomes_a_scroll_never_shows_the_look() {
    let mut press = PressIntent::default();
    press.down(Some(1), 1000, Landing::Scrollable);
    assert_eq!(press.cancel(), NONE);
    assert_eq!(press.deadline(), None);
    assert_eq!(press.tick(2000), NONE);
    assert_eq!(press.lift(2000), NONE);
}

#[test]
fn a_quick_tap_clicks_at_lift_and_shows_the_look_for_150_ms() {
    let mut press = PressIntent::default();
    press.down(Some(1), 1000, Landing::Scrollable);
    assert_eq!(press.lift(1040), PressChange { lifted: Some(1), ..started(1) });
    assert_eq!(press.lift(1041), NONE, "a second lift is not a second click");
    assert_eq!(press.deadline(), Some(1190));
    assert_eq!(press.tick(1189), NONE);
    assert_eq!(press.tick(1190), ended(1));
    assert_eq!(press.shown(), None);
}

#[test]
fn a_new_touch_ends_the_look_of_the_last_one() {
    let mut press = PressIntent::default();
    press.down(Some(1), 1000, Landing::Scrollable);
    press.lift(1040);
    assert_eq!(press.down(Some(2), 1060, Landing::Scrollable), ended(1));
    assert_eq!(press.deadline(), Some(1160));
}

#[test]
fn outside_a_scroller_the_look_follows_the_finger_without_a_wake_up() {
    let mut press = PressIntent::default();
    assert_eq!(press.down(Some(1), 1000, Landing::Still), started(1));
    assert_eq!(press.deadline(), None);
    assert_eq!(press.lift(1001), PressChange { lifted: Some(1), ..ended(1) });
    assert_eq!(press.deadline(), None);
}

#[test]
fn the_node_around_a_removed_one_gets_the_end_of_a_press_that_was_shown() {
    let mut press = PressIntent::default();
    press.down(Some(1), 1000, Landing::Still);
    press.remove(1, Some(9));
    assert_eq!(press.shown(), None);
    assert_eq!(press.lift(1300), ended(9), "no click: the pressed node is gone");
    press.down(Some(1), 2000, Landing::Scrollable);
    press.lift(2040);
    press.remove(1, Some(9));
    assert_eq!(press.tick(2190), ended(9));
    press.down(Some(1), 3000, Landing::Scrollable);
    press.remove(1, Some(9));
    assert_eq!((press.deadline(), press.lift(3050)), (None, NONE), "nothing was shown");
}

/// Stands for the node around target 1.
const AROUND: u8 = 9;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Step {
    Down(u8, Landing),
    Wait(u64),
    Lift,
    /// Scroll start, drag, second finger, system cancel or a closed root.
    Cancel,
    Remove,
    /// The pressed node goes, the one around it stays.
    Swap,
    Disown,
}

/// Names a step only when a check fails: a million cases run.
struct At<'a>(&'a [Step], usize);
impl std::fmt::Display for At<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?} step {}", self.0, self.1)
    }
}

/// The touch as the user sees it. `presses` says whether it may still become a click.
struct Touch {
    target: u8,
    landing: Landing,
    at: u64,
    presses: bool,
}

/// Follows only what the calls report, and checks each report against the touch that caused it.
#[derive(Default)]
struct Model {
    now: u64,
    touch: Option<Touch>,
    /// The look on the screen and when it began.
    look: Option<(u8, u64)>,
    /// When the look has to go.
    look_ends: Option<u64>,
    removed: Option<u8>,
}

impl Model {
    fn check(&mut self, step: &At, change: PressChange<u8>, clicks: bool) {
        for named in [change.ended, change.started, change.lifted].into_iter().flatten() {
            assert_ne!(Some(named), self.removed, "{step}: names a removed target");
        }
        if let Some(target) = change.ended {
            let (shown, _) = self.look.take().unwrap_or_else(|| panic!("{step}: an end without a look"));
            assert_eq!(shown, target, "{step}");
            self.look_ends = None;
        }
        if let Some(target) = change.started {
            assert_eq!(self.look, None, "{step}: two looks at once");
            let touch = self.touch.as_ref().unwrap_or_else(|| panic!("{step}: a look without a touch"));
            assert!(touch.presses, "{step}: a look for a touch that cannot press");
            assert_eq!(touch.target, target, "{step}");
            match touch.landing {
                Landing::Still => assert_eq!(self.now, touch.at, "{step}"),
                Landing::Scrollable => assert!(clicks || self.now == touch.at + 100, "{step}: at {}", self.now),
                Landing::StoppedScroll => panic!("{step}: a stopped fling shows a look"),
            }
            self.look = Some((target, self.now));
        }
        let owed = self.touch.as_ref().filter(|t| clicks && t.presses).map(|t| t.target);
        assert_eq!(change.lifted, owed, "{step}: click");
    }
}

fn replay(steps: &[Step]) {
    let mut press = PressIntent::default();
    let mut model = Model { now: 1000, ..Model::default() };
    let end = [Step::Cancel, Step::Wait(1000)];
    for (index, step) in steps.iter().chain(&end).enumerate() {
        let at = At(steps, index);
        match *step {
            Step::Down(target, landing) => {
                model.removed = None;
                let change = press.down(Some(target), model.now, landing);
                let presses = landing != Landing::StoppedScroll;
                // The old look goes first, whatever its touch was.
                model.touch = Some(Touch { target, landing, at: model.now, presses });
                model.look_ends = None;
                model.check(&at, change, false);
                assert_eq!(model.look.is_some(), landing == Landing::Still, "{at}");
            }
            Step::Wait(ms) => {
                let until = model.now + ms;
                while let Some(due) = press.deadline().filter(|&due| due <= until) {
                    assert!(due > model.now, "{at}: a wake-up that repeats");
                    assert_eq!(press.tick(due - 1), NONE, "{at}: early");
                    model.now = due;
                    if model.look_ends.is_some_and(|ends| ends < due) {
                        panic!("{at}: the look stays too long");
                    }
                    let change = press.tick(due);
                    model.check(&at, change, false);
                }
                model.now = until;
                assert!(model.look_ends.is_none_or(|ends| ends > until), "{at}: the look stays too long");
            }
            Step::Lift => {
                let change = press.lift(model.now);
                model.check(&at, change, true);
                if let Some(touch) = model.touch.take()
                    && let Some((_, since)) = model.look
                    && touch.presses
                {
                    assert_eq!(touch.landing, Landing::Scrollable, "{at}: a look that outlives its touch");
                    assert!(since + 150 > model.now, "{at}: a look that was long enough");
                    model.look_ends = Some(since + 150);
                }
            }
            Step::Cancel => {
                let change = press.cancel();
                model.check(&at, change, false);
                model.touch = None;
                assert_eq!(model.look, None, "{at}: a press left over");
                assert_eq!(press.deadline(), None, "{at}: a wake-up left over");
            }
            Step::Remove => {
                press.remove(1, None);
                model.removed = Some(1);
                if model.look.is_some_and(|(target, _)| target == 1) {
                    model.look = None;
                    model.look_ends = None;
                }
                if let Some(touch) = &mut model.touch {
                    touch.presses &= touch.target != 1;
                }
            }
            Step::Swap => {
                press.remove(1, Some(AROUND));
                model.removed = Some(1);
                if let Some((target, _)) = &mut model.look
                    && *target == 1
                {
                    *target = AROUND;
                    assert_eq!(press.shown(), None, "{at}");
                }
                if let Some(touch) = &mut model.touch {
                    touch.presses &= touch.target != 1;
                }
            }
            Step::Disown => {
                press.disown();
                assert_eq!(press.shown(), None, "{at}");
                if let Some(touch) = &mut model.touch {
                    touch.presses = false;
                }
            }
        }
        let past = &steps[..steps.len().min(index + 1)];
        if !past.contains(&Step::Disown) && !past.contains(&Step::Swap) {
            assert_eq!(press.shown(), model.look.map(|(target, _)| target), "{at}: shown");
        }
    }
    assert_eq!((press.shown(), press.deadline(), model.look), (None, None, None), "{steps:?}: left over");
}

/// Every order of six steps, so each case also has every history before it.
#[test]
fn no_order_of_events_leaves_a_press_or_adds_a_click() {
    const STEPS: [Step; 11] = [
        Step::Down(1, Landing::Still),
        Step::Down(1, Landing::Scrollable),
        Step::Down(2, Landing::Scrollable),
        Step::Down(1, Landing::StoppedScroll),
        Step::Wait(60),
        Step::Wait(170),
        Step::Lift,
        Step::Cancel,
        Step::Remove,
        Step::Swap,
        Step::Disown,
    ];
    let mut steps = [STEPS[0]; 6];
    for case in 0..STEPS.len().pow(6) {
        let mut rest = case;
        for step in &mut steps {
            *step = STEPS[rest % STEPS.len()];
            rest /= STEPS.len();
        }
        replay(&steps);
    }
}
