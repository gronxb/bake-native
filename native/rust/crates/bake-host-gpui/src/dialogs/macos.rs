//! AppKit presentation on the main queue.
// objc 0.2 expands selectors with its own cargo-clippy feature check.
#![allow(unexpected_cfgs)]

use std::ffi::{CStr, CString, c_char, c_void};

use block::ConcreteBlock;
use objc::runtime::Object;
use objc::{Encode, Encoding, class, msg_send, rc::autoreleasepool, sel, sel_impl};

use super::DialogKind;
use crate::host::{DesktopHostHandle, DesktopModuleResult};

#[repr(C)]
#[derive(Clone, Copy)]
struct NSPoint {
    x: f64,
    y: f64,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct NSSize {
    width: f64,
    height: f64,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct NSRect {
    origin: NSPoint,
    size: NSSize,
}

unsafe impl Encode for NSPoint {
    fn encode() -> Encoding {
        unsafe { Encoding::from_str("{CGPoint=dd}") }
    }
}

unsafe impl Encode for NSSize {
    fn encode() -> Encoding {
        unsafe { Encoding::from_str("{CGSize=dd}") }
    }
}

unsafe impl Encode for NSRect {
    fn encode() -> Encoding {
        unsafe { Encoding::from_str("{CGRect={CGPoint=dd}{CGSize=dd}}") }
    }
}

#[repr(C)]
struct DispatchQueueS {
    _private: [u8; 0],
}

unsafe extern "C" {
    static mut _dispatch_main_q: DispatchQueueS;
    fn dispatch_async_f(
        queue: *mut DispatchQueueS,
        context: *mut c_void,
        work: extern "C" fn(*mut c_void),
    );
}

struct DialogRequest {
    req_id: u32,
    kind: DialogKind,
    message: String,
    default_value: String,
    ticket: std::sync::Arc<super::owner::Presentation>,
    handle: DesktopHostHandle,
    present: fn(DialogRequest, Option<usize>),
}

unsafe fn nsstring(s: &str) -> *mut Object {
    let cstr = CString::new(s.replace('\0', "")).unwrap_or_else(|_| CString::new("").unwrap());
    msg_send![class!(NSString), stringWithUTF8String: cstr.as_ptr()]
}

unsafe fn nsstring_to_rust(ns: *mut Object) -> String {
    if ns.is_null() {
        return String::new();
    }
    let utf8: *const c_char = msg_send![ns, UTF8String];
    if utf8.is_null() {
        return String::new();
    }
    CStr::from_ptr(utf8).to_string_lossy().into_owned()
}

extern "C" fn present_on_main_queue(ctx: *mut c_void) {
    let req = unsafe { Box::from_raw(ctx as *mut DialogRequest) };
    let window = req.ticket.pending().then_some(req.ticket.window);
    (req.present)(*req, window);
}

fn present_sheet(req: DialogRequest, window: Option<usize>) {
    let Some(window) = window else {
        req.handle
            .settle_promise(req.req_id, Ok(bake_jsi::JsiValue::Number(-1.0)));
        return;
    };
    autoreleasepool(|| unsafe {
        let win = window as *mut Object;

        let alert: *mut Object = msg_send![class!(NSAlert), new];
        let mut show_alert_button_count: usize = 0;
        if let DialogKind::ShowAlert(ref spec) = req.kind {
            let primary = if !spec.title.is_empty() {
                spec.title.as_str()
            } else {
                spec.message.as_str()
            };
            let msg_ns = nsstring(primary);
            let _: () = msg_send![alert, setMessageText: msg_ns];
            if !spec.title.is_empty() && !spec.message.is_empty() {
                let info_ns = nsstring(&spec.message);
                let _: () = msg_send![alert, setInformativeText: info_ns];
            }
            if spec.buttons.is_empty() {
                let ok_ns = nsstring("OK");
                let _: *mut Object = msg_send![alert, addButtonWithTitle: ok_ns];
                show_alert_button_count = 1;
            } else {
                show_alert_button_count = spec.buttons.len();
                for b in &spec.buttons {
                    let label_ns = nsstring(&b.text);
                    let btn: *mut Object = msg_send![alert, addButtonWithTitle: label_ns];
                    if !btn.is_null() {
                        if b.style == "cancel" {
                            let esc_ns = nsstring("\x1b");
                            let _: () = msg_send![btn, setKeyEquivalent: esc_ns];
                        } else if b.style == "destructive" {
                            let responds: bool =
                                msg_send![btn, respondsToSelector: sel!(setHasDestructiveAction:)];
                            if responds {
                                let _: () = msg_send![btn, setHasDestructiveAction: true];
                            }
                        }
                    }
                }
            }
        } else {
            let msg_ns = nsstring(&req.message);
            let _: () = msg_send![alert, setMessageText: msg_ns];

            let ok_ns = nsstring("OK");
            let _: *mut Object = msg_send![alert, addButtonWithTitle: ok_ns];

            if matches!(req.kind, DialogKind::Confirm | DialogKind::Prompt) {
                let cancel_ns = nsstring("Cancel");
                let cancel_btn: *mut Object = msg_send![alert, addButtonWithTitle: cancel_ns];
                if !cancel_btn.is_null() {
                    let esc_ns = nsstring("\x1b");
                    let _: () = msg_send![cancel_btn, setKeyEquivalent: esc_ns];
                }
            }
        }

        let mut field_ptr: usize = 0;
        if req.kind == DialogKind::Prompt {
            let frame = NSRect {
                origin: NSPoint { x: 0.0, y: 0.0 },
                size: NSSize {
                    width: 260.0,
                    height: 24.0,
                },
            };
            let field_alloc: *mut Object = msg_send![class!(NSTextField), alloc];
            let field: *mut Object = msg_send![field_alloc, initWithFrame: frame];
            let def_ns = nsstring(&req.default_value);
            let _: () = msg_send![field, setStringValue: def_ns];
            let _: () = msg_send![alert, setAccessoryView: field];
            let alert_win: *mut Object = msg_send![alert, window];
            if !alert_win.is_null() {
                let _: () = msg_send![alert_win, setInitialFirstResponder: field];
            }
            field_ptr = field as usize;
        }

        let _: () = msg_send![alert, layout];

        const NS_ALERT_FIRST_BUTTON_RETURN: isize = 1000;
        let alert_ptr = alert as usize;
        let req_id = req.req_id;
        let kind = req.kind;
        let handle = req.handle;
        let ticket = req.ticket;
        let keep_alive = ticket.clone();
        let completion = ConcreteBlock::new(move |response: isize| {
            let _hold = &keep_alive;
            let ok = response == NS_ALERT_FIRST_BUTTON_RETURN;
            let result_val = match &kind {
                DialogKind::Alert => bake_jsi::JsiValue::Null,
                DialogKind::Confirm => bake_jsi::JsiValue::Bool(ok),
                DialogKind::Prompt => {
                    if ok && field_ptr != 0 {
                        let f = field_ptr as *mut Object;
                        let ns_str: *mut Object = msg_send![f, stringValue];
                        let s = nsstring_to_rust(ns_str);
                        bake_jsi::JsiValue::String(s)
                    } else {
                        bake_jsi::JsiValue::Null
                    }
                }
                DialogKind::ShowAlert(_) => {
                    let idx = response - NS_ALERT_FIRST_BUTTON_RETURN;
                    if idx >= 0 && (idx as usize) < show_alert_button_count {
                        bake_jsi::JsiValue::Number(idx as f64)
                    } else {
                        bake_jsi::JsiValue::Number(-1.0)
                    }
                }
            };
            if field_ptr != 0 {
                let _: () = msg_send![field_ptr as *mut Object, release];
            }
            let _: () = msg_send![alert_ptr as *mut Object, release];
            handle.settle_promise(req_id, Ok(result_val));
        })
        .copy();

        // AppKit's endSheet must receive this exact sheet, even if another
        // window has become key since the request was made.
        let sheet: *mut Object = msg_send![alert, window];
        let sheet = sheet as usize;
        let parent = ticket.window;
        let completion_ptr = &*completion as *const _ as *mut Object;
        let _: () = msg_send![
            alert,
            beginSheetModalForWindow: win
            completionHandler: completion_ptr
        ];
        ticket.attach(move || {
            let _: () = msg_send![parent as *mut Object, endSheet: sheet as *mut Object returnCode: 0_isize];
        });
    });
}

pub fn present_dialog(
    req_id: u32,
    kind: DialogKind,
    message: String,
    default_value: String,
    ticket: std::sync::Arc<super::owner::Presentation>,
    handle: DesktopHostHandle,
) -> DesktopModuleResult {
    let boxed = Box::new(DialogRequest {
        req_id,
        kind,
        message,
        default_value,
        ticket,
        handle,
        present: present_sheet,
    });
    unsafe {
        dispatch_async_f(
            &raw mut _dispatch_main_q,
            Box::into_raw(boxed) as *mut c_void,
            present_on_main_queue,
        );
    }
    DesktopModuleResult::AsyncPending
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{dialogs::Dialogs, host::HostCommand};

    #[test]
    fn macos_dialogs_use_the_captured_window_when_b_is_frontmost() {
        let a = Dialogs::default();
        let b = Dialogs::default();
        let _front = b.reserve(22, "B".into());
        for closed in [false, true] {
            let (handle, rx) = DesktopHostHandle::new_for_test();
            let request = Box::new(DialogRequest {
                req_id: 5,
                kind: DialogKind::Alert,
                message: String::new(),
                default_value: String::new(),
                ticket: a.reserve(11, "A".into()),
                handle,
                present: if closed {
                    present_sheet
                } else {
                    |req, window| {
                        req.handle.settle_promise(
                            req.req_id,
                            Ok(bake_jsi::JsiValue::Number(window.unwrap() as f64)),
                        );
                    }
                },
            });
            if closed {
                a.dismiss(None);
            }
            present_on_main_queue(Box::into_raw(request).cast());
            let HostCommand::SettlePromise { result, .. } = rx.try_recv().unwrap() else {
                panic!()
            };
            assert_eq!(
                result.unwrap(),
                bake_jsi::JsiValue::Number(if closed { -1.0 } else { 11.0 })
            );
        }
    }
}
