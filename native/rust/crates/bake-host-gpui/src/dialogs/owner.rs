//! Each desktop document owns its pending UI tasks and displayed panels.
//! The host thread keeps weak references. A native completion holds the
//! ticket until the sheet or TaskDialog is gone, even across a host reset.
use std::cell::RefCell;
use std::sync::{Arc, Mutex, Weak};

#[derive(Default)]
pub(crate) struct Dialogs(RefCell<Vec<Weak<Presentation>>>);

pub(crate) struct Presentation {
    pub window: usize,
    id: String,
    state: Mutex<Stage>,
}

enum Stage {
    Waiting,
    Showing(Box<dyn FnOnce() + Send>),
    Closed,
}

impl Dialogs {
    pub(crate) fn reserve(&self, window: usize, id: String) -> Arc<Presentation> {
        let ticket = Arc::new(Presentation {
            window,
            id,
            state: Mutex::new(Stage::Waiting),
        });
        let mut active = self.0.borrow_mut();
        active.retain(|entry| entry.strong_count() != 0);
        active.push(Arc::downgrade(&ticket));
        ticket
    }

    pub(crate) fn dismiss(&self, id: Option<&str>) {
        let tickets: Vec<_> = self.0.borrow().iter().filter_map(Weak::upgrade).collect();
        for ticket in tickets {
            if id.is_none_or(|id| id == ticket.id) {
                let stage = std::mem::replace(&mut *ticket.state.lock().unwrap(), Stage::Closed);
                // The OS may invoke the completion inline. Release the lock first.
                if let Stage::Showing(close) = stage {
                    close();
                }
            }
        }
    }
}

impl Presentation {
    pub fn pending(&self) -> bool {
        matches!(*self.state.lock().unwrap(), Stage::Waiting)
    }

    // A Windows worker may still be creating its TaskDialog when the document ends.
    pub fn attach(&self, close: impl FnOnce() + Send + 'static) {
        let mut state = self.state.lock().unwrap();
        if matches!(*state, Stage::Closed) {
            drop(state);
            close();
        } else {
            *state = Stage::Showing(Box::new(close));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn dismiss_only_the_calling_document_and_handle_a_late_native_creation() {
        let a = Dialogs::default();
        let b = Dialogs::default();
        let (send, recv) = mpsc::channel();
        let first = a.reserve(11, "same".into());
        let other = b.reserve(22, "same".into());
        let pending = a.reserve(11, "second".into());
        let submitted = a.reserve(11, "third".into());
        assert_eq!((first.window, other.window), (11, 22));
        assert!(first.pending());
        for (ticket, name) in [(&first, "a"), (&other, "b"), (&submitted, "c")] {
            let send = send.clone();
            ticket.attach(move || send.send(name).unwrap());
            assert!(!ticket.pending());
        }
        a.dismiss(Some("same"));
        a.dismiss(Some("same"));
        assert_eq!(recv.try_iter().collect::<Vec<_>>(), ["a"]);
        assert!(pending.pending());
        a.dismiss(None);
        assert!(!pending.pending());
        pending.attach(move || send.send("late").unwrap());
        assert_eq!(recv.try_iter().collect::<Vec<_>>(), ["c", "late"]);
        b.dismiss(None);
        assert_eq!(recv.try_iter().collect::<Vec<_>>(), ["b"]);
        drop(first);
        let _new = a.reserve(11, "new".into());
        assert_eq!(a.0.borrow().len(), 3);
    }
}
