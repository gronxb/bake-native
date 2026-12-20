//! An AppKit pop-up exposes the current label and, while tracking, its menu.
//! The control's value belongs to the input/change events, not the AX title.
use bake_core::controls::SelectOptions;
use objc::declare::ClassDecl;
use objc::runtime::{BOOL, NO, Object, Sel, YES};
use objc::{class, msg_send, sel, sel_impl};

use super::element::get_data;
use super::objc_ffi::{
    AxElementData, dispatch_a11y_action, ns_string, ns_string_text, select_payload,
    view_rect_to_screen,
};

pub(super) fn options(d: &AxElementData) -> Option<SelectOptions> {
    SelectOptions::parse(&select_payload(d)?)
}

pub(super) unsafe fn open(this: &Object, d: &AxElementData) -> bool {
    if d.role != "combobox" || d.disabled || select_payload(d).is_none() {
        return false;
    }
    // Return AXPress before entering AppKit's modal menu tracking loop.
    let _: () = msg_send![this, performSelector: sel!(bakeShowOptions:) withObject: std::ptr::null_mut::<Object>() afterDelay: 0.0f64];
    true
}

pub(super) unsafe fn register(decl: &mut ClassDecl) {
    decl.add_ivar::<*mut Object>("_menu");

    extern "C" fn show(this: &Object, _: Sel, _: *mut Object) {
        unsafe {
            let Some(d) = get_data(this).filter(|d| !d.disabled) else {
                return;
            };
            let Some(payload) = select_payload(d) else {
                return;
            };
            let Some(all) = SelectOptions::parse(&payload) else {
                return;
            };
            let Some(enabled) = SelectOptions::parse_enabled(&payload) else {
                return;
            };
            let location = view_rect_to_screen(d.ns_view as *mut Object, d.frame).origin;
            let menu: *mut Object = msg_send![class!(NSMenu), new];
            let _: () = msg_send![menu, setAutoenablesItems: NO];
            let mut selected = std::ptr::null_mut::<Object>();
            for option in &all.options {
                let (value, title) = option;
                let item: *mut Object = msg_send![menu, addItemWithTitle: ns_string(title)
                    action: sel!(bakeChooseOption:) keyEquivalent: ns_string("")];
                let _: () = msg_send![item, setTarget: this];
                let _: () = msg_send![item, setRepresentedObject: ns_string(value)];
                let _: () = msg_send![item, setEnabled: if enabled.options.contains(option) { YES } else { NO }];
                if value == &d.value {
                    selected = item;
                    let _: () = msg_send![item, setState: 1isize];
                }
            }
            let element = this as *const Object as *mut Object;
            (*element).set_ivar("_menu", menu);
            let _: BOOL = msg_send![menu, popUpMenuPositioningItem: selected atLocation: location inView: std::ptr::null_mut::<Object>()];
            (*element).set_ivar("_menu", std::ptr::null_mut::<Object>());
            let _: () = msg_send![menu, release];
        }
    }

    extern "C" fn choose(this: &Object, _: Sel, item: *mut Object) {
        unsafe {
            let Some(value) = ns_string_text(msg_send![item, representedObject]) else {
                return;
            };
            if let Some(d) = get_data(this) {
                dispatch_a11y_action(
                    d.ns_view,
                    &d.host_handle.clone(),
                    d.node_key,
                    "setValue",
                    Some(value),
                );
            }
        }
    }

    decl.add_method(
        sel!(bakeShowOptions:),
        show as extern "C" fn(&Object, Sel, *mut Object),
    );
    decl.add_method(
        sel!(bakeChooseOption:),
        choose as extern "C" fn(&Object, Sel, *mut Object),
    );
}
