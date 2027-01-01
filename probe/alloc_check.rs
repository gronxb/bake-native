#[cfg(test)]
mod check {
    use super::*;
    struct Block { ptr: *mut u8, layout: Layout, tag: u8 }
    struct Rng(u64);
    impl Rng { fn next(&mut self, n: usize) -> usize { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; (self.0 >> 20) as usize % n } }
    unsafe fn full(b: &Block) { for i in 0..b.layout.size() { assert_eq!(*b.ptr.add(i), b.tag, "a live block changed"); } }
    fn apart(live: &[Block], p: *mut u8, size: usize) {
        for b in live { let (a, c) = (b.ptr as usize, p as usize); assert!(a + b.layout.size() <= c || c + size <= a, "overlaps a live block"); }
    }
    /// Random requests. Gives how often a named block came back.
    fn play(seed: u64, steps: usize) -> usize {
        let mut rng = Rng(seed); let mut live: Vec<Block> = Vec::new(); let mut back = 0; let mut waits: *mut u8 = null_mut();
        let sizes = [NODE, NODE, NODE, Layout::from_size_align(NODE.size(), 16).unwrap(), Layout::from_size_align(NODE.size() + 8, 8).unwrap(), Layout::from_size_align(24, 8).unwrap()];
        unsafe {
            for step in 0..steps {
                let tag = (step % 251 + 1) as u8;
                match rng.next(6) {
                    0 | 1 | 2 => {
                        let layout = sizes[rng.next(sizes.len())]; let zero = rng.next(2) == 0;
                        let ptr = if zero { GiveBack.alloc_zeroed(layout) } else { GiveBack.alloc(layout) };
                        assert!(!ptr.is_null() && ptr as usize % layout.align() == 0); apart(&live, ptr, layout.size());
                        if zero { for i in 0..layout.size() { assert_eq!(*ptr.add(i), 0, "not zeroed"); } }
                        if layout == NODE && !waits.is_null() { assert_eq!(ptr, waits, "the named block did not come back"); back += 1; waits = null_mut(); }
                        ptr.write_bytes(tag, layout.size()); live.push(Block { ptr, layout, tag });
                    }
                    3 if !live.is_empty() => {
                        let at = rng.next(live.len()); let old = live.swap_remove(at); full(&old);
                        let layout = Layout::from_size_align(sizes[rng.next(sizes.len())].size(), old.layout.align()).unwrap();
                        // The named block must not wait while a realloc to its layout takes it unseen.
                        if !waits.is_null() || WANTED.get() == old.ptr { live.push(old); continue; }
                        let ptr = GiveBack.realloc(old.ptr, old.layout, layout.size()); apart(&live, ptr, layout.size());
                        for i in 0..layout.size().min(old.layout.size()) { assert_eq!(*ptr.add(i), old.tag, "realloc lost bytes"); }
                        ptr.write_bytes(tag, layout.size()); live.push(Block { ptr, layout, tag });
                    }
                    _ if !live.is_empty() => {
                        let at = rng.next(live.len()); let old = live.swap_remove(at); full(&old);
                        if waits.is_null() && rng.next(2) == 0 { WANTED.set(old.ptr); }
                        let named = WANTED.get() == old.ptr && old.layout == NODE;
                        GiveBack.dealloc(old.ptr, old.layout); if named { waits = old.ptr; }
                        if !named && WANTED.get() == old.ptr { WANTED.set(null_mut()); }
                    }
                    _ => {}
                }
            }
            for b in live.drain(..) { full(&b); GiveBack.dealloc(b.ptr, b.layout); }
            WANTED.set(null_mut()); let kept = KEPT.replace(null_mut()); if !kept.is_null() { System.dealloc(kept, NODE); }
        }
        back
    }
    const STEPS: usize = if cfg!(miri) { 300 } else { 200_000 };
    #[test] fn random_requests_get_their_own_memory() { let back: usize = (1..=if cfg!(miri) { 6 } else { 20 }).map(|s| play(s * 7919, STEPS)).sum(); println!("\nSEEN named blocks that came back: {back}"); assert!(back > 20); }
    #[test] fn threads_do_not_share_the_kept_block() { let t: Vec<_> = (1..=4).map(|s| std::thread::spawn(move || play(s * 104_729, STEPS))).collect(); for t in t { assert!(t.join().unwrap() > 0); } }
    #[test] fn a_named_block_freed_by_another_thread_goes_to_the_system() {
        unsafe { let p = GiveBack.alloc(NODE); WANTED.set(p); let a = p as usize;
            std::thread::spawn(move || { GiveBack.dealloc(a as *mut u8, NODE); assert!(KEPT.get().is_null()); }).join().unwrap();
            assert!(KEPT.get().is_null()); WANTED.set(null_mut()); }
    }
}
