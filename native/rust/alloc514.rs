//! Allocation-only experiment, compiled into the final mobile library.
//! The platform tally includes the backing mallocs for Rust. Never add the two.
use std::alloc::{GlobalAlloc, Layout, System};
use std::ffi::c_void;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering::Relaxed, Ordering::SeqCst};

struct Counting;
#[global_allocator]
static ALLOCATOR: Counting = Counting;

#[derive(Default)]
struct Tally {
    bytes: AtomicU64,
    calls: AtomicU64,
}

impl Tally {
    const fn new() -> Self {
        Self {
            bytes: AtomicU64::new(0),
            calls: AtomicU64::new(0),
        }
    }

    fn reset(&self) {
        self.bytes.store(0, Relaxed);
        self.calls.store(0, Relaxed);
    }

    #[inline]
    fn add(&self, size: usize) {
        if ACTIVE.load(SeqCst) == 0 {
            return;
        }
        IN_FLIGHT.fetch_add(1, SeqCst);
        let selected = ACTIVE.load(SeqCst);
        if selected == ALL || (selected != 0 && selected == unsafe { pthread_self() }) {
            self.bytes.fetch_add(size as u64, Relaxed);
            self.calls.fetch_add(1, Relaxed);
        }
        IN_FLIGHT.fetch_sub(1, SeqCst);
    }

    fn matches(&self, bytes: u64, calls: u64) -> bool {
        self.bytes.load(Relaxed) == bytes && self.calls.load(Relaxed) == calls
    }
}

static RUST: Tally = Tally::new();
static LIBC: Tally = Tally::new();
const ALL: usize = usize::MAX;
static IN_FLIGHT: AtomicUsize = AtomicUsize::new(0);
static ACTIVE: AtomicUsize = AtomicUsize::new(0);

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let p = unsafe { System.alloc(layout) };
        if !p.is_null() {
            RUST.add(layout.size());
        }
        p
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        let p = unsafe { System.alloc_zeroed(layout) };
        if !p.is_null() {
            RUST.add(layout.size());
        }
        p
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        let p = unsafe { System.realloc(ptr, layout, size) };
        if !p.is_null() {
            RUST.add(size);
        }
        p
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }
}

unsafe extern "C" {
    fn pthread_self() -> usize;
    fn malloc(size: usize) -> *mut c_void;
    fn calloc(count: usize, size: usize) -> *mut c_void;
    fn realloc(ptr: *mut c_void, size: usize) -> *mut c_void;
    fn posix_memalign(ptr: *mut *mut c_void, align: usize, size: usize) -> i32;
    fn free(ptr: *mut c_void);
}

fn start(selected: usize) {
    RUST.reset();
    LIBC.reset();
    ACTIVE.store(selected, SeqCst);
}

fn stop() {
    ACTIVE.store(0, SeqCst);
    while IN_FLIGHT.load(SeqCst) != 0 {
        std::hint::spin_loop();
    }
}

// Check on the calling thread so unrelated app threads cannot hide a broken
// counter. All memory is freed BEFORE checking. Use the actual Rust global
// allocator entry points, including zeroed allocations and the full new size.
fn calibrate() -> i64 {
    use std::alloc::{alloc, alloc_zeroed, dealloc, realloc as grow};
    use std::hint::black_box;
    let this = unsafe { pthread_self() };
    let first = Layout::from_size_align(4093, 8).unwrap();
    let second = Layout::from_size_align(8219, 8).unwrap();
    start(this);
    unsafe {
        let p = black_box(alloc(first));
        if p.is_null() {
            stop();
            return -1;
        }
        let q = black_box(grow(p, first, second.size()));
        if q.is_null() {
            dealloc(p, first);
            stop();
            return -1;
        }
        dealloc(q, second);
        let z = black_box(alloc_zeroed(first));
        if !z.is_null() {
            dealloc(z, first);
        }
    }
    stop();
    if !RUST.matches(4093 + 8219 + 4093, 3) {
        return -1;
    }
    // The platform probe is optional. A missing or busy logger, or a libc
    // bypassing a hook, must never turn into a plausible zero.
    if !platform::install() {
        return 0;
    }
    start(this);
    unsafe {
        let p = black_box(malloc(4001));
        let q = black_box(realloc(p, 8123));
        free(if q.is_null() { p } else { q });
        free(black_box(calloc(5, 631)));
        let mut aligned = std::ptr::null_mut();
        if posix_memalign(&mut aligned, 64, 4096) == 0 {
            free(black_box(aligned));
        }
    }
    stop();
    if LIBC.matches(4001 + 8123 + 5 * 631 + 4096, 4) {
        1
    } else {
        2
    }
}

// One controller, the main thread in the allocation-only app. Reads occur
// after the interval, so JNI, string formatting and reporting stay outside it.
fn command(op: i32) -> i64 {
    match op {
        0 => calibrate(),
        1 => {
            start(ALL);
            0
        }
        2 => {
            stop();
            0
        }
        3 => RUST.bytes.load(Relaxed) as i64,
        4 => RUST.calls.load(Relaxed) as i64,
        5 => LIBC.bytes.load(Relaxed) as i64,
        6 => LIBC.calls.load(Relaxed) as i64,
        7 => {
            stop();
            platform::restore();
            0
        }
        _ => -1,
    }
}

#[cfg(target_os = "ios")]
#[unsafe(no_mangle)]
pub extern "C" fn counter514(op: i32) -> i64 {
    command(op)
}

#[cfg(target_os = "android")]
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_Allocation514Kt_counter514(
    _env: *mut c_void,
    _class: *mut c_void,
    op: i32,
) -> i64 {
    command(op)
}

#[cfg(target_os = "android")]
mod platform {
    use super::*;
    use std::sync::atomic::AtomicPtr;
    // Bionic malloc.h (API 28+). The wrapper enables libc's dispatch layer.
    // Save all three original functions before publishing any replacement.
    unsafe extern "C" {
        static __malloc_hook: AtomicPtr<c_void>;
        static __realloc_hook: AtomicPtr<c_void>;
        static __memalign_hook: AtomicPtr<c_void>;
    }
    static M: AtomicPtr<c_void> = AtomicPtr::new(std::ptr::null_mut());
    static R: AtomicPtr<c_void> = AtomicPtr::new(std::ptr::null_mut());
    static A: AtomicPtr<c_void> = AtomicPtr::new(std::ptr::null_mut());

    fn counted(p: *mut c_void, size: usize) -> *mut c_void {
        if !p.is_null() {
            LIBC.add(size);
        }
        p
    }

    unsafe extern "C" fn allocate(size: usize, caller: *const c_void) -> *mut c_void {
        let original: unsafe extern "C" fn(usize, *const c_void) -> *mut c_void =
            unsafe { std::mem::transmute(M.load(SeqCst)) };
        counted(unsafe { original(size, caller) }, size)
    }

    unsafe extern "C" fn resize(
        ptr: *mut c_void,
        size: usize,
        caller: *const c_void,
    ) -> *mut c_void {
        let original: unsafe extern "C" fn(*mut c_void, usize, *const c_void) -> *mut c_void =
            unsafe { std::mem::transmute(R.load(SeqCst)) };
        counted(unsafe { original(ptr, size, caller) }, size)
    }

    unsafe extern "C" fn aligned(align: usize, size: usize, caller: *const c_void) -> *mut c_void {
        let original: unsafe extern "C" fn(usize, usize, *const c_void) -> *mut c_void =
            unsafe { std::mem::transmute(A.load(SeqCst)) };
        counted(unsafe { original(align, size, caller) }, size)
    }

    type Hook = (
        &'static AtomicPtr<c_void>,
        &'static AtomicPtr<c_void>,
        *mut c_void,
    );
    fn hooks() -> [Hook; 3] {
        unsafe {
            [
                (&__malloc_hook, &M, allocate as *mut c_void),
                (&__realloc_hook, &R, resize as *mut c_void),
                (&__memalign_hook, &A, aligned as *mut c_void),
            ]
        }
    }

    pub(super) fn install() -> bool {
        for (slot, saved, replacement) in hooks() {
            let original = slot.load(SeqCst);
            if original.is_null() || original == replacement {
                return false;
            }
            saved.store(original, SeqCst);
        }
        for (slot, saved, replacement) in hooks() {
            if slot
                .compare_exchange(saved.load(SeqCst), replacement, SeqCst, SeqCst)
                .is_err()
            {
                restore();
                return false;
            }
        }
        true
    }

    pub(super) fn restore() {
        for (slot, saved, replacement) in hooks() {
            let _ = slot.compare_exchange(replacement, saved.load(SeqCst), SeqCst, SeqCst);
        }
    }
}

#[cfg(target_os = "ios")]
mod platform {
    use super::*;
    use std::sync::atomic::AtomicPtr;
    unsafe extern "C" {
        fn dlsym(handle: *mut c_void, name: *const std::ffi::c_char) -> *mut c_void;
    }
    static SLOT: AtomicPtr<AtomicPtr<c_void>> = AtomicPtr::new(std::ptr::null_mut());

    // Darwin libmalloc's zone events carry size in arg2 for malloc/calloc,
    // arg3 for realloc. Ignore free, VM mapping events and failed requests.
    extern "C" fn logger(
        kind: u32,
        _zone: usize,
        arg2: usize,
        arg3: usize,
        result: usize,
        _skip: u32,
    ) {
        const ALLOC: u32 = 2;
        const DEALLOC: u32 = 4;
        if result != 0 && kind & ALLOC != 0 {
            LIBC.add(if kind & DEALLOC == 0 { arg2 } else { arg3 });
        }
    }

    pub(super) fn install() -> bool {
        // Optional simulator-only diagnostic. Leave another logger untouched.
        let ptr = unsafe { dlsym(-2isize as *mut c_void, c"malloc_logger".as_ptr()) };
        let Some(slot) = (unsafe { ptr.cast::<AtomicPtr<c_void>>().as_ref() }) else {
            return false;
        };
        if slot
            .compare_exchange(std::ptr::null_mut(), logger as *mut c_void, SeqCst, SeqCst)
            .is_err()
        {
            return false;
        }
        SLOT.store(ptr.cast(), SeqCst);
        true
    }

    pub(super) fn restore() {
        if let Some(slot) = unsafe { SLOT.swap(std::ptr::null_mut(), SeqCst).as_ref() } {
            let _ =
                slot.compare_exchange(logger as *mut c_void, std::ptr::null_mut(), SeqCst, SeqCst);
        }
    }
}
