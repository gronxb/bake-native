//! Which documents are inside a commit on this thread.
//!
//! A commit holds `&mut Doc` while it calls the host. JavaScript that runs then writes to the same document through a
//! pointer of its own, and an optimized build may use what it read before. The hosts hold events back until the commit
//! has returned; this finds the one that does not. Release builds have none of it.

#[cfg(debug_assertions)]
thread_local! {
    static COMMITTING: std::cell::RefCell<Vec<*const ()>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// One commit of `doc`, until it is dropped.
pub(super) struct Committing;

impl Committing {
    #[inline(always)]
    pub(super) fn enter(_doc: *const ()) -> Self {
        #[cfg(debug_assertions)]
        COMMITTING.with_borrow_mut(|docs| docs.push(_doc));
        Self
    }
}

#[cfg(debug_assertions)]
impl Drop for Committing {
    fn drop(&mut self) {
        COMMITTING.with_borrow_mut(|docs| docs.pop());
    }
}

/// Whether `doc` is inside a commit on this thread. It never reads the document.
#[cfg(debug_assertions)]
pub fn is_committing(doc: *const ()) -> bool {
    COMMITTING.with_borrow(|docs| docs.contains(&doc))
}

#[cfg(all(test, debug_assertions))]
mod tests {
    use super::*;

    #[test]
    fn each_document_is_committing_until_its_own_commit_ends() {
        let (one, two) = (1u32, 2u32);
        let (one, two) = (
            std::ptr::from_ref(&one).cast(),
            std::ptr::from_ref(&two).cast(),
        );
        assert!(!is_committing(one));
        {
            let _outer = Committing::enter(one);
            assert!(is_committing(one) && !is_committing(two));
            {
                let _inner = Committing::enter(two);
                assert!(is_committing(one) && is_committing(two));
            }
            assert!(is_committing(one) && !is_committing(two));
        }
        assert!(!is_committing(one));
    }
}
