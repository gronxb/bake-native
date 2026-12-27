//! C ABI trampoline functions wiring [`crate::mock::MockHostConfig`] into [`CHostVTable`].

use std::cell::{Cell, RefCell};
use std::ffi::c_void;
use std::sync::atomic::{AtomicUsize, Ordering};

use crate::c_vtable::CHostVTable;
use crate::config::NativeHostConfig;
use crate::mock::{MockHostConfig, MockViewId};
use crate::types::{
    ControlPatch, CustomPayload, FocusChange, HostNodeKind, HttpReq, ListConfig, ModuleCall, NodeId,
    ResolvedA11y, ResolvedImage, ResolvedTextRuns, ResolvedVisual, Size, StickyConstraint,
    TextMeasureReq, Transform2D,
};

// A closure alone cannot scope a Copy table: callers can return *table or
// replace its public ctx. Scoped callbacks therefore accept only live tokens,
// never interpreting a supplied context as a host address. Raw callbacks keep
// the direct pointer path under MockHostConfig::as_c_vtable's safety contract.
struct Scope {
    token: usize,
    host: RefCell<*mut MockHostConfig>,
    parent: *const Scope,
}

thread_local! {
    static ACTIVE: Cell<*const Scope> = const { Cell::new(std::ptr::null()) };
}

struct Restore(*const Scope);

impl Drop for Restore {
    fn drop(&mut self) {
        ACTIVE.set(self.0);
    }
}

pub(crate) fn with_c_vtable<R>(
    host: &mut MockHostConfig,
    f: impl FnOnce(&mut CHostVTable) -> R,
) -> R {
    static NEXT: AtomicUsize = AtomicUsize::new(1);
    let token = NEXT
        .try_update(Ordering::Relaxed, Ordering::Relaxed, |id| id.checked_add(1))
        .expect("mock scope tokens exhausted");
    let scope = Scope {
        token,
        host: RefCell::new(host),
        parent: ACTIVE.get(),
    };
    let _restore = Restore(scope.parent);
    ACTIVE.set(&scope);
    f(&mut build_c_vtable::<true>(
        std::ptr::without_provenance_mut(token),
    ))
}

/// # Safety
/// The caller must uphold the lifetime and exclusivity requirements of
/// [`MockHostConfig::as_c_vtable`] for the returned table.
pub(crate) unsafe fn raw_c_vtable(host: &mut MockHostConfig) -> CHostVTable {
    build_c_vtable::<false>(std::ptr::from_mut(host).cast())
}

fn build_c_vtable<const SCOPED: bool>(ctx: *mut c_void) -> CHostVTable {
    CHostVTable {
        ctx,
        apply_paint: None,
        create_view: Some(Callbacks::<SCOPED>::create_view),
        release_view: Some(Callbacks::<SCOPED>::release_view),
        insert_child: Some(Callbacks::<SCOPED>::insert_child),
        remove_child: Some(Callbacks::<SCOPED>::remove_child),
        set_frame: Some(Callbacks::<SCOPED>::set_frame),
        set_visual: Some(Callbacks::<SCOPED>::set_visual),
        set_transform: Some(Callbacks::<SCOPED>::set_transform),
        set_text: Some(Callbacks::<SCOPED>::set_text),
        set_text_insets: Some(Callbacks::<SCOPED>::set_text_insets),
        set_image: Some(Callbacks::<SCOPED>::set_image),
        set_control: Some(Callbacks::<SCOPED>::set_control),
        set_custom: Some(Callbacks::<SCOPED>::set_custom),
        set_sticky: Some(Callbacks::<SCOPED>::set_sticky),
        set_scroll_to: Some(Callbacks::<SCOPED>::set_scroll_to),
        set_scroll_range: Some(Callbacks::<SCOPED>::set_scroll_range),
        set_transform_direct: Some(Callbacks::<SCOPED>::set_transform_direct),
        set_opacity_direct: Some(Callbacks::<SCOPED>::set_opacity_direct),
        set_list_config: Some(Callbacks::<SCOPED>::set_list_config),
        list_scroll_to: Some(Callbacks::<SCOPED>::list_scroll_to),
        set_handlers: Some(Callbacks::<SCOPED>::set_handlers),
        set_a11y: Some(Callbacks::<SCOPED>::set_a11y),
        set_focus: Some(Callbacks::<SCOPED>::set_focus),
        on_commit_end: Some(Callbacks::<SCOPED>::on_commit_end),
        measure_text: Some(Callbacks::<SCOPED>::measure_text),
        request_frame: Some(Callbacks::<SCOPED>::request_frame),
        start_http: Some(Callbacks::<SCOPED>::start_http),
        invoke_module: Some(Callbacks::<SCOPED>::invoke_module),
        set_refresh_color: Some(Callbacks::<SCOPED>::set_refresh_color),
        set_on_refresh: Some(Callbacks::<SCOPED>::set_on_refresh),
        set_refreshing: Some(Callbacks::<SCOPED>::set_refreshing),
    }
}

#[inline(always)]
fn ptr_to_view(ptr: *mut c_void) -> MockViewId {
    MockViewId(ptr as usize)
}

#[inline(always)]
fn view_to_ptr(view: MockViewId) -> *mut c_void {
    std::ptr::without_provenance_mut(view.0)
}

struct Callbacks<const SCOPED: bool>;

impl<const SCOPED: bool> Callbacks<SCOPED> {
    #[inline]
    unsafe fn dispatch<R: Default>(
        ctx: *mut c_void,
        call: impl FnOnce(&mut MockHostConfig) -> R,
    ) -> R {
        if ctx.is_null() {
            return R::default();
        }
        if !SCOPED {
            // SAFETY: raw tables require a live, exclusively accessible mock.
            return call(unsafe { &mut *ctx.cast::<MockHostConfig>() });
        }

        let mut current = ACTIVE.get();
        // SAFETY: each entry lives on this thread's stack until Restore unlinks
        // it, including on unwind. Nested scopes keep outer tables usable.
        while let Some(scope) = unsafe { current.as_ref() } {
            if scope.token == ctx.addr() {
                let Ok(mut host) = scope.host.try_borrow_mut() else {
                    return R::default();
                };
                // SAFETY: with_c_vtable holds the exclusive borrow for this
                // scope, and the RefMut above prevents overlapping callbacks.
                return call(unsafe { &mut **host });
            }
            current = scope.parent;
        }
        R::default()
    }

    #[inline]
    unsafe fn payload<T, R: Default>(
        ctx: *mut c_void,
        ptr: *const T,
        call: impl FnOnce(&mut MockHostConfig, &T) -> R,
    ) -> R {
        unsafe {
            Self::dispatch(ctx, |host| match ptr.as_ref() {
                Some(value) => call(host, value),
                None => R::default(),
            })
        }
    }

    unsafe extern "C" fn create_view(
        ctx: *mut c_void,
        kind: HostNodeKind,
        custom_type: u32,
    ) -> *mut c_void {
        unsafe { Self::dispatch(ctx, |host| view_to_ptr(host.create_view(kind, custom_type))) }
    }

    unsafe extern "C" fn release_view(ctx: *mut c_void, view: *mut c_void) {
        unsafe { Self::dispatch(ctx, |host| host.release_view(ptr_to_view(view))) }
    }

    unsafe extern "C" fn insert_child(
        ctx: *mut c_void,
        parent: *mut c_void,
        child: *mut c_void,
        index: u32,
    ) {
        unsafe {
            Self::dispatch(ctx, |host| {
                host.insert_child(ptr_to_view(parent), ptr_to_view(child), index)
            })
        }
    }

    unsafe extern "C" fn remove_child(ctx: *mut c_void, parent: *mut c_void, child: *mut c_void) {
        unsafe {
            Self::dispatch(ctx, |host| {
                host.remove_child(ptr_to_view(parent), ptr_to_view(child))
            })
        }
    }

    unsafe extern "C" fn set_frame(
        ctx: *mut c_void,
        view: *mut c_void,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
    ) {
        unsafe { Self::dispatch(ctx, |host| host.set_frame(ptr_to_view(view), x, y, w, h)) }
    }

    unsafe extern "C" fn set_visual(
        ctx: *mut c_void,
        view: *mut c_void,
        visual: *const ResolvedVisual,
    ) {
        unsafe {
            Self::payload(ctx, visual, |host, visual| {
                host.set_visual(ptr_to_view(view), visual)
            })
        }
    }

    unsafe extern "C" fn set_transform(
        ctx: *mut c_void,
        view: *mut c_void,
        t: *const Transform2D,
        ox: f32,
        oy: f32,
    ) {
        unsafe {
            Self::payload(ctx, t, |host, t| {
                host.set_transform(ptr_to_view(view), t, ox, oy)
            })
        }
    }

    unsafe extern "C" fn set_text(
        ctx: *mut c_void,
        view: *mut c_void,
        runs: *const ResolvedTextRuns,
    ) {
        unsafe {
            Self::payload(ctx, runs, |host, runs| {
                host.set_text(ptr_to_view(view), runs)
            })
        }
    }

    unsafe extern "C" fn set_text_insets(
        ctx: *mut c_void,
        view: *mut c_void,
        top: f32,
        right: f32,
        bottom: f32,
        left: f32,
    ) {
        unsafe {
            Self::dispatch(ctx, |host| {
                host.set_text_insets(ptr_to_view(view), [top, right, bottom, left], false);
            })
        }
    }

    unsafe extern "C" fn set_refresh_color(ctx: *mut c_void, view: *mut c_void, argb: u32) {
        unsafe { Self::dispatch(ctx, |host| host.set_refresh_color(ptr_to_view(view), argb)) }
    }

    unsafe extern "C" fn set_on_refresh(ctx: *mut c_void, view: *mut c_void, on: u8) {
        unsafe { Self::dispatch(ctx, |host| host.set_on_refresh(ptr_to_view(view), on != 0)) }
    }

    unsafe extern "C" fn set_refreshing(ctx: *mut c_void, view: *mut c_void, refreshing: u8) {
        unsafe { Self::dispatch(ctx, |host| host.set_refreshing(ptr_to_view(view), refreshing != 0)) }
    }

    unsafe extern "C" fn set_image(ctx: *mut c_void, view: *mut c_void, img: *const ResolvedImage) {
        unsafe { Self::payload(ctx, img, |host, img| host.set_image(ptr_to_view(view), img)) }
    }

    unsafe extern "C" fn set_control(
        ctx: *mut c_void,
        view: *mut c_void,
        patch: *const ControlPatch,
    ) {
        unsafe {
            Self::payload(ctx, patch, |host, patch| {
                host.set_control(ptr_to_view(view), patch)
            })
        }
    }

    unsafe extern "C" fn set_custom(
        ctx: *mut c_void,
        view: *mut c_void,
        payload: *const CustomPayload,
    ) {
        unsafe {
            Self::payload(ctx, payload, |host, payload| {
                host.set_custom(ptr_to_view(view), payload)
            })
        }
    }

    unsafe extern "C" fn set_sticky(
        ctx: *mut c_void,
        view: *mut c_void,
        sticky: *const StickyConstraint,
    ) {
        unsafe {
            Self::dispatch(ctx, |host| {
                host.set_sticky(ptr_to_view(view), sticky.as_ref())
            })
        }
    }

    unsafe extern "C" fn set_scroll_to(
        ctx: *mut c_void,
        view: *mut c_void,
        x: f32,
        y: f32,
        animated: u8,
    ) {
        unsafe {
            Self::dispatch(ctx, |host| {
                host.set_scroll_to(ptr_to_view(view), x, y, animated != 0)
            })
        }
    }

    unsafe extern "C" fn set_scroll_range(ctx: *mut c_void, view: *mut c_void, x: f32, y: f32) {
        unsafe { Self::dispatch(ctx, |host| host.set_scroll_range(ptr_to_view(view), x, y)) }
    }

    unsafe extern "C" fn set_transform_direct(
        ctx: *mut c_void,
        view: *mut c_void,
        t: *const Transform2D,
        ox: f32,
        oy: f32,
    ) {
        unsafe {
            Self::payload(ctx, t, |host, t| {
                host.set_transform_direct(ptr_to_view(view), t, ox, oy)
            })
        }
    }

    unsafe extern "C" fn set_opacity_direct(ctx: *mut c_void, view: *mut c_void, opacity: f32) {
        unsafe {
            Self::dispatch(ctx, |host| {
                host.set_opacity_direct(ptr_to_view(view), opacity)
            })
        }
    }

    unsafe extern "C" fn set_list_config(
        ctx: *mut c_void,
        view: *mut c_void,
        cfg: *const ListConfig,
    ) {
        unsafe {
            Self::payload(ctx, cfg, |host, cfg| {
                host.set_list_config(ptr_to_view(view), cfg)
            })
        }
    }

    unsafe extern "C" fn list_scroll_to(
        ctx: *mut c_void,
        view: *mut c_void,
        offset: f32,
        animated: u8,
    ) {
        unsafe {
            Self::dispatch(ctx, |host| {
                host.list_scroll_to(ptr_to_view(view), offset, animated != 0)
            })
        }
    }

    unsafe extern "C" fn set_handlers(
        ctx: *mut c_void,
        view: *mut c_void,
        node_id: NodeId,
        mask: u32,
    ) {
        unsafe {
            Self::dispatch(ctx, |host| {
                host.set_handlers(ptr_to_view(view), node_id, mask)
            })
        }
    }

    unsafe extern "C" fn set_a11y(ctx: *mut c_void, view: *mut c_void, a11y: *const ResolvedA11y) {
        unsafe {
            Self::payload(ctx, a11y, |host, a11y| {
                host.set_a11y(ptr_to_view(view), a11y)
            })
        }
    }

    unsafe extern "C" fn set_focus(ctx: *mut c_void, view: *mut c_void, focused: u8) {
        unsafe { Self::dispatch(ctx, |host| host.set_focus(ptr_to_view(view), FocusChange::from_u8(focused))) }
    }

    unsafe extern "C" fn on_commit_end(ctx: *mut c_void) {
        unsafe { Self::dispatch(ctx, |host| host.on_commit_end()) }
    }

    unsafe extern "C" fn measure_text(ctx: *mut c_void, req: *const TextMeasureReq) -> Size {
        unsafe { Self::payload(ctx, req, |host, req| host.measure_text(req)) }
    }

    unsafe extern "C" fn request_frame(ctx: *mut c_void) {
        unsafe { Self::dispatch(ctx, |host| host.request_frame()) }
    }

    unsafe extern "C" fn start_http(ctx: *mut c_void, req: *const HttpReq) {
        unsafe { Self::payload(ctx, req, |host, req| host.start_http(req)) }
    }

    unsafe extern "C" fn invoke_module(ctx: *mut c_void, call: *const ModuleCall) {
        unsafe { Self::payload(ctx, call, |host, call| host.invoke_module(call)) }
    }
}
