//! Pure retry policy for transient child/dialog HWND-close races during `uia-tree` walks, apart
//! from Win32 so every OS tests it without live HWNDs.

/// `RPC_E_SERVER_DIED_DNE` (`0x80010012`): UIA callee disappeared mid-walk (e.g. a modal
/// `TaskDialog` HWND closed while `ElementFromHandleBuildCache` was walking its subtree).
pub const HRESULT_RPC_E_SERVER_DIED_DNE: i32 = 0x8001_0012_u32 as i32;

/// `RPC_E_DISCONNECTED` (`0x80010108`): UIA object disconnected from its client mid-walk when a
/// child/dialog HWND tore down (observed on PR #354 Run 5).
pub const HRESULT_RPC_E_DISCONNECTED: i32 = 0x8001_0108_u32 as i32;

/// `E_FAIL` (`0x80004005`): UIA returns `E_FAIL` (e.g. `Malformed Cacheresponse pTreeStructure
/// String`) when a child/dialog HWND tears down mid-cache-response serialization.
pub const HRESULT_E_FAIL: i32 = 0x8000_4005_u32 as i32;

/// Fixed upper bound on `uia-tree` walk attempts (1 initial walk + at most 2 transient re-walks).
pub const MAX_UIA_TREE_ATTEMPTS: usize = 3;

/// Maximum owner-chain hops followed when matching top-level windows owned by the main HWND.
pub const MAX_OWNER_CHAIN_DEPTH: usize = 16;

/// Only `0x80010012` (`RPC_E_SERVER_DIED_DNE`), `0x80010108` (`RPC_E_DISCONNECTED`), and
/// `0x80004005` (`E_FAIL`) qualify as transient child-HWND-close UIA errors.
pub fn is_transient_child_close_hresult(hresult: i32) -> bool {
    hresult == HRESULT_RPC_E_SERVER_DIED_DNE
        || hresult == HRESULT_RPC_E_DISCONNECTED
        || hresult == HRESULT_E_FAIL
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RetryDecision {
    /// Re-walk the UIA tree immediately (within the fixed attempt budget).
    Retry,
    /// The app's main window is gone (`!IsWindow(main_hwnd)`): crash/exit, fail at once.
    FailMainWindowGone,
    /// Non-retryable error (unrelated HRESULT, no child/dialog HWND closed, or attempts exhausted).
    FailFatal,
}

/// Decide whether a failed `uia-tree` walk may re-walk.
///
/// Re-walks ONLY when all four conditions hold:
/// 1. `main_alive` is true (`IsWindow(main_hwnd)` — if false, FAIL AT ONCE with zero retries),
/// 2. `hresult` is specifically `0x80010012` (`RPC_E_SERVER_DIED_DNE`),
///    `0x80010108` (`RPC_E_DISCONNECTED`), or `0x80004005` (`E_FAIL`),
/// 3. A child/dialog HWND from before the walk actually closed (`!IsWindow(failing_hwnd)`),
/// 4. `attempt` (1-indexed) is strictly below `max_attempts`.
pub fn decide_uia_tree_retry(
    hresult: i32,
    main_alive: bool,
    child_closed: bool,
    attempt: usize,
    max_attempts: usize,
) -> RetryDecision {
    if !main_alive {
        return RetryDecision::FailMainWindowGone;
    }
    if attempt < max_attempts && is_transient_child_close_hresult(hresult) && child_closed {
        RetryDecision::Retry
    } else {
        RetryDecision::FailFatal
    }
}

/// Whether any candidate child/dialog HWND (distinct from `main_hwnd`) present before the walk
/// has now closed (`!is_window(child)`).
pub fn any_child_closed<H: Copy + PartialEq>(
    main_hwnd: H,
    before_children: &[H],
    mut is_window: impl FnMut(H) -> bool,
) -> bool {
    before_children.iter().copied().any(|child| child != main_hwnd && !is_window(child))
}

/// Whether following `owner_of` starting from `candidate` reaches `main_hwnd` within
/// `MAX_OWNER_CHAIN_DEPTH` hops. `main_hwnd` itself is never treated as a child of itself.
pub fn owner_chain_reaches<H: Copy + PartialEq>(
    candidate: H,
    main_hwnd: H,
    mut owner_of: impl FnMut(H) -> Option<H>,
) -> bool {
    if candidate == main_hwnd {
        return false;
    }
    let mut current = candidate;
    for _ in 0..MAX_OWNER_CHAIN_DEPTH {
        let Some(owner) = owner_of(current) else {
            return false;
        };
        if owner == main_hwnd {
            return true;
        }
        if owner == current {
            return false;
        }
        current = owner;
    }
    false
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WalkError<E> {
    /// The app's main window died (`!IsWindow(main_hwnd)`): fail immediately, never retry.
    MainWindowGone(E),
    /// Non-retryable UIA error or retry limit exhausted while the main window stayed alive.
    Failed(E),
}

/// Walk the UIA tree on `main_hwnd`, re-walking ONLY on a verified transient child-HWND-close
/// race up to `max_attempts` total attempts.
pub fn walk_uia_tree_with_retry<H, T, E>(
    main_hwnd: H,
    max_attempts: usize,
    mut snapshot_children: impl FnMut(H) -> Vec<H>,
    mut walk: impl FnMut(H) -> Result<T, (i32, E)>,
    mut is_window: impl FnMut(H) -> bool,
) -> Result<T, WalkError<E>>
where
    H: Copy + PartialEq,
{
    let limit = max_attempts.max(1);
    for attempt in 1..=limit {
        let before_children = snapshot_children(main_hwnd);
        match walk(main_hwnd) {
            Ok(tree) => return Ok(tree),
            Err((hresult, err)) => {
                let main_alive = is_window(main_hwnd);
                let child_closed = any_child_closed(main_hwnd, &before_children, &mut is_window);
                match decide_uia_tree_retry(hresult, main_alive, child_closed, attempt, limit) {
                    RetryDecision::Retry => continue,
                    RetryDecision::FailMainWindowGone => return Err(WalkError::MainWindowGone(err)),
                    RetryDecision::FailFatal => return Err(WalkError::Failed(err)),
                }
            }
        }
    }
    unreachable!("limit >= 1 guarantees the loop returns on attempt == limit")
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use super::*;

    const MAIN_HWND: usize = 0x1000;
    const DIALOG_HWND: usize = 0x2000;
    const SECOND_DIALOG_HWND: usize = 0x2001;
    const HRESULT_E_ACCESSDENIED: i32 = 0x8007_0005_u32 as i32;
    const HRESULT_E_INVALIDARG: i32 = 0x8007_0057_u32 as i32;

    #[test]
    fn only_transient_child_close_hresults_are_retryable() {
        assert!(is_transient_child_close_hresult(HRESULT_RPC_E_SERVER_DIED_DNE));
        assert!(is_transient_child_close_hresult(HRESULT_RPC_E_DISCONNECTED));
        assert!(is_transient_child_close_hresult(HRESULT_E_FAIL));
        for other in [0, 1, HRESULT_E_ACCESSDENIED, HRESULT_E_INVALIDARG] {
            assert!(!is_transient_child_close_hresult(other), "unexpected retryable HRESULT {other:#010x}");
        }
    }

    #[test]
    fn retry_decision_requires_live_main_closed_child_matching_hresult_and_remaining_budget() {
        assert_eq!(decide_uia_tree_retry(HRESULT_RPC_E_SERVER_DIED_DNE, true, true, 1, 3), RetryDecision::Retry);
        assert_eq!(decide_uia_tree_retry(HRESULT_RPC_E_DISCONNECTED, true, true, 1, 3), RetryDecision::Retry);
        assert_eq!(decide_uia_tree_retry(HRESULT_E_FAIL, true, true, 2, 3), RetryDecision::Retry);
        // Attempt budget exhausted.
        assert_eq!(decide_uia_tree_retry(HRESULT_E_FAIL, true, true, 3, 3), RetryDecision::FailFatal);
        // Main window gone always fails immediately regardless of child state or HRESULT.
        assert_eq!(
            decide_uia_tree_retry(HRESULT_RPC_E_SERVER_DIED_DNE, false, true, 1, 3),
            RetryDecision::FailMainWindowGone
        );
        assert_eq!(
            decide_uia_tree_retry(HRESULT_RPC_E_DISCONNECTED, false, true, 1, 3),
            RetryDecision::FailMainWindowGone
        );
        assert_eq!(decide_uia_tree_retry(HRESULT_E_FAIL, false, false, 1, 3), RetryDecision::FailMainWindowGone);
        // Child still alive -> never retry.
        assert_eq!(decide_uia_tree_retry(HRESULT_E_FAIL, true, false, 1, 3), RetryDecision::FailFatal);
        // Unrelated HRESULT -> never retry.
        assert_eq!(decide_uia_tree_retry(HRESULT_E_ACCESSDENIED, true, true, 1, 3), RetryDecision::FailFatal);
    }

    #[test]
    fn any_child_closed_ignores_main_hwnd_and_detects_only_closed_children() {
        assert!(!any_child_closed(MAIN_HWND, &[MAIN_HWND], |_| false));
        assert!(!any_child_closed(MAIN_HWND, &[DIALOG_HWND], |_| true));
        assert!(any_child_closed(MAIN_HWND, &[DIALOG_HWND, SECOND_DIALOG_HWND], |h| h != SECOND_DIALOG_HWND));
    }

    #[test]
    fn owner_chain_reaches_main_within_depth_limit_and_stops_on_cycles() {
        assert!(!owner_chain_reaches(MAIN_HWND, MAIN_HWND, |_| Some(MAIN_HWND)));
        assert!(owner_chain_reaches(DIALOG_HWND, MAIN_HWND, |h| (h == DIALOG_HWND).then_some(MAIN_HWND)));
        assert!(owner_chain_reaches(SECOND_DIALOG_HWND, MAIN_HWND, |h| match h {
            SECOND_DIALOG_HWND => Some(DIALOG_HWND),
            DIALOG_HWND => Some(MAIN_HWND),
            _ => None,
        }));
        assert!(!owner_chain_reaches(DIALOG_HWND, MAIN_HWND, |_| None));
        // Self-loop stops cleanly.
        assert!(!owner_chain_reaches(DIALOG_HWND, MAIN_HWND, Some));
        // Exact depth boundary: MAX_OWNER_CHAIN_DEPTH hops reaches main, +1 does not.
        assert!(owner_chain_reaches(MAX_OWNER_CHAIN_DEPTH, 0, |h| h.checked_sub(1)));
        assert!(!owner_chain_reaches(MAX_OWNER_CHAIN_DEPTH + 1, 0, |h| h.checked_sub(1)));
    }

    /// Calibration (a): a child dialog HWND closes mid-walk returning `0x80010012`, `0x80010108`,
    /// or `0x80004005` while the main window stays alive -> re-walk succeeds and returns the live
    /// main window tree.
    #[test]
    fn closing_dialog_calibration_rewalks_and_returns_live_tree() {
        for hresult in [HRESULT_RPC_E_SERVER_DIED_DNE, HRESULT_RPC_E_DISCONNECTED, HRESULT_E_FAIL] {
            let dialog_alive = Cell::new(true);
            let walks = Cell::new(0usize);
            let result = walk_uia_tree_with_retry(
                MAIN_HWND,
                MAX_UIA_TREE_ATTEMPTS,
                |_| if dialog_alive.get() { vec![DIALOG_HWND] } else { vec![] },
                |_| {
                    let count = walks.get() + 1;
                    walks.set(count);
                    if count == 1 {
                        dialog_alive.set(false);
                        Err((hresult, "transient child close"))
                    } else {
                        Ok("live-main-tree")
                    }
                },
                |h| h == MAIN_HWND || (h == DIALOG_HWND && dialog_alive.get()),
            );
            assert_eq!(result, Ok("live-main-tree"), "expected recovery for {hresult:#010x}");
            assert_eq!(walks.get(), 2, "expected single re-walk for {hresult:#010x}");
        }
    }

    /// Calibration (b): the app's main window dies during the walk -> fails at once with zero
    /// retries, even when the HRESULT is `0x80010012`, `0x80010108`, or `0x80004005` and a dialog
    /// also closed.
    #[test]
    fn dying_app_calibration_fails_immediately_with_zero_retries() {
        for hresult in [HRESULT_RPC_E_SERVER_DIED_DNE, HRESULT_RPC_E_DISCONNECTED, HRESULT_E_FAIL] {
            let main_alive = Cell::new(true);
            let dialog_alive = Cell::new(true);
            let walks = Cell::new(0usize);
            let result: Result<&str, WalkError<&str>> = walk_uia_tree_with_retry(
                MAIN_HWND,
                MAX_UIA_TREE_ATTEMPTS,
                |_| vec![DIALOG_HWND],
                |_| {
                    walks.set(walks.get() + 1);
                    main_alive.set(false);
                    dialog_alive.set(false);
                    Err((hresult, "app process died"))
                },
                |h| (h == MAIN_HWND && main_alive.get()) || (h == DIALOG_HWND && dialog_alive.get()),
            );
            assert_eq!(result, Err(WalkError::MainWindowGone("app process died")));
            assert_eq!(walks.get(), 1, "must never retry when main window died ({hresult:#010x})");
        }
    }

    #[test]
    fn live_children_unrelated_hresults_and_exhausted_budget_never_over_retry() {
        // Live child + E_FAIL -> 0 retries.
        let walks = Cell::new(0usize);
        let res: Result<(), WalkError<&str>> = walk_uia_tree_with_retry(
            MAIN_HWND,
            MAX_UIA_TREE_ATTEMPTS,
            |_| vec![DIALOG_HWND],
            |_| {
                walks.set(walks.get() + 1);
                Err((HRESULT_E_FAIL, "provider bug with live dialog"))
            },
            |_| true,
        );
        assert_eq!(res, Err(WalkError::Failed("provider bug with live dialog")));
        assert_eq!(walks.get(), 1);

        // Closed child + unrelated HRESULT -> 0 retries.
        let walks = Cell::new(0usize);
        let dialog_alive = Cell::new(true);
        let res: Result<(), WalkError<&str>> = walk_uia_tree_with_retry(
            MAIN_HWND,
            MAX_UIA_TREE_ATTEMPTS,
            |_| vec![DIALOG_HWND],
            |_| {
                walks.set(walks.get() + 1);
                dialog_alive.set(false);
                Err((HRESULT_E_ACCESSDENIED, "access denied"))
            },
            |h| h == MAIN_HWND || (h == DIALOG_HWND && dialog_alive.get()),
        );
        assert_eq!(res, Err(WalkError::Failed("access denied")));
        assert_eq!(walks.get(), 1);

        // Repeated transient closes stop strictly at MAX_UIA_TREE_ATTEMPTS (3).
        let walks = Cell::new(0usize);
        let next_dialog = Cell::new(DIALOG_HWND);
        let closed = RefCell::new(Vec::new());
        let res: Result<(), WalkError<&str>> = walk_uia_tree_with_retry(
            MAIN_HWND,
            MAX_UIA_TREE_ATTEMPTS,
            |_| vec![next_dialog.get()],
            |_| {
                walks.set(walks.get() + 1);
                let current = next_dialog.get();
                closed.borrow_mut().push(current);
                next_dialog.set(current + 1);
                Err((HRESULT_RPC_E_SERVER_DIED_DNE, "storm of closing dialogs"))
            },
            |h| h == MAIN_HWND || !closed.borrow().contains(&h),
        );
        assert_eq!(res, Err(WalkError::Failed("storm of closing dialogs")));
        assert_eq!(walks.get(), MAX_UIA_TREE_ATTEMPTS);

        // Zero max_attempts clamps to 1 attempt without panicking.
        let walks = Cell::new(0usize);
        let res: Result<&str, WalkError<&str>> = walk_uia_tree_with_retry(
            MAIN_HWND,
            0,
            |_| vec![],
            |_| {
                walks.set(walks.get() + 1);
                Ok("ok")
            },
            |_| true,
        );
        assert_eq!(res, Ok("ok"));
        assert_eq!(walks.get(), 1);
    }
}
