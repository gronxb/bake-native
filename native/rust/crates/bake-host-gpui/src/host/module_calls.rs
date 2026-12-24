//! Module calls the host has accepted and not answered yet, so that the end of the app can wait
//! for them: a write that is still running must not be lost with the process.

use std::collections::HashMap;
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use super::handle::DesktopHostHandle;

/// How long the end of the app waits for its running module calls. It is also what Windows gives
/// an app to answer `WM_ENDSESSION` when the user signs out.
const LAST_CALLS_LIMIT: Duration = Duration::from_secs(5);

/// The JS runtime of a call and its request ID there.
type CallId = (u32, u32);

enum Call {
    /// Its answer came before the host could note the call: another thread was faster.
    Answered,
    /// One of the host's own waits (a dialog, a timer). The app loses nothing with it.
    HostWait,
    /// A call into a module of the app, as `Module.method`.
    Running(String),
}

/// Only calls with a `Promise` come here, once when accepted and once when answered.
#[derive(Default)]
pub(crate) struct ModuleCalls {
    open: Mutex<HashMap<CallId, Call>>,
    answered: Condvar,
}

impl ModuleCalls {
    fn open(&self) -> MutexGuard<'_, HashMap<CallId, Call>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// `module` names a call into a module of the app, `None` one of the host's own waits.
    pub(super) fn accepted(&self, id: CallId, module: Option<(&str, &str)>) {
        let mut open = self.open();
        if open.remove(&id).is_none() {
            open.insert(id, module.map_or(Call::HostWait, |(m, f)| Call::Running(format!("{m}.{f}"))));
        }
    }

    pub(super) fn answered(&self, id: CallId) {
        let mut open = self.open();
        if open.remove(&id).is_none() {
            open.insert(id, Call::Answered);
        }
        self.answered.notify_all();
    }

    /// Wait until every call into a module of the app has its answer, at most for `limit`.
    /// Returns the calls that have none by then, and forgets them: nobody waits for them again.
    fn wait(&self, limit: Duration) -> Vec<String> {
        let running = |open: &mut HashMap<CallId, Call>| open.values().any(|c| matches!(c, Call::Running(_)));
        let (mut open, _) = self
            .answered
            .wait_timeout_while(self.open(), limit, running)
            .unwrap_or_else(PoisonError::into_inner);
        let mut late: Vec<_> = open
            .extract_if(|_, call| matches!(call, Call::Running(_)))
            .filter_map(|(_, call)| if let Call::Running(name) = call { Some(name) } else { None })
            .collect();
        late.sort();
        late
    }
}

impl DesktopHostHandle {
    /// The last thing before the process ends, on every way out: it blocks this thread.
    pub(crate) fn finish_module_calls(&self) {
        let late = self.calls.wait(LAST_CALLS_LIMIT);
        if !late.is_empty() {
            let seconds = LAST_CALLS_LIMIT.as_secs();
            super::system_console_sink()(
                2,
                &format!("[BakeNative] The app ended before these module calls did ({seconds} s): {}", late.join(", ")),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    const SHORT: Duration = Duration::from_millis(50);

    fn names(calls: &ModuleCalls) -> Vec<String> {
        calls.wait(Duration::ZERO)
    }

    #[test]
    fn a_call_runs_from_its_acceptance_to_its_answer_in_either_order() {
        let calls = ModuleCalls::default();
        calls.accepted((0, 1), Some(("Store", "save")));
        calls.answered((0, 1));
        calls.answered((0, 2));
        calls.accepted((0, 2), Some(("Store", "save")));
        assert!(calls.open().is_empty(), "nothing is kept of answered calls");

        calls.accepted((0, 3), Some(("Store", "save")));
        calls.answered((1, 3)); // the same number in the runtime after a dev reload
        assert_eq!(names(&calls), ["Store.save"]);
    }

    #[test]
    fn the_wait_ends_with_the_last_answer_and_ignores_the_hosts_own_waits() {
        let calls = ModuleCalls::default();
        calls.accepted((0, 1), None);
        calls.accepted((0, 2), Some(("Store", "save")));
        calls.accepted((0, 3), Some(("Store", "save")));
        std::thread::scope(|s| {
            s.spawn(|| {
                calls.answered((0, 2));
                std::thread::sleep(SHORT);
                calls.answered((0, 3));
            });
            let start = Instant::now();
            assert_eq!(calls.wait(Duration::from_secs(60)), [""; 0]);
            assert!((SHORT / 2..Duration::from_secs(30)).contains(&start.elapsed()));
        });
    }

    #[test]
    fn a_call_without_an_answer_is_named_at_the_limit_and_waited_for_once() {
        let calls = ModuleCalls::default();
        calls.accepted((0, 1), Some(("Store", "save")));
        calls.accepted((0, 2), Some(("Audio", "play")));
        let start = Instant::now();
        assert_eq!(calls.wait(SHORT), ["Audio.play", "Store.save"]);
        assert!(start.elapsed() >= SHORT);
        assert_eq!(calls.wait(Duration::from_secs(60)), [""; 0]);
    }
}
