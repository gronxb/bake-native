use std::sync::OnceLock;

use objc::declare::ClassDecl;
use objc::runtime::{Class, Object, Sel};
use objc::{sel, sel_impl};

use super::element::{bake_a11y_element_class, get_data};
use super::mapping::{AxTextField, selection_action_value};
use super::objc_ffi::{NSRange, dispatch_a11y_action, ns_string, ns_string_text};

/// The element of a text field: a `BakeA11yElement` that also answers AppKit's text attributes
/// (`AXNumberOfCharacters`, `AXSelectedTextRange`, `AXSelectedText`, ...), which a client reads
/// to know the field takes typing and where it goes. AppKit lists an attribute for each method
/// an element implements, so only a text field's element has them.
pub(super) fn bake_a11y_text_element_class() -> &'static Class {
    static CLS: OnceLock<&'static Class> = OnceLock::new();
    CLS.get_or_init(|| unsafe {
        let mut decl = ClassDecl::new("BakeA11yTextElement", bake_a11y_element_class())
            .expect("register BakeA11yTextElement");

        unsafe fn text_field(this: &Object) -> Option<&AxTextField> {
            get_data(this)?.text_field.as_ref()
        }

        extern "C" fn ax_number_of_characters(this: &Object, _sel: Sel) -> isize {
            unsafe { text_field(this).map_or(0, |t| t.length() as isize) }
        }

        extern "C" fn ax_selected_text_range(this: &Object, _sel: Sel) -> NSRange {
            unsafe {
                text_field(this).map_or(NSRange::default(), |t| {
                    let (location, length) = t.selected_range();
                    NSRange { location, length }
                })
            }
        }

        extern "C" fn ax_visible_character_range(this: &Object, _sel: Sel) -> NSRange {
            unsafe {
                NSRange {
                    location: 0,
                    length: text_field(this).map_or(0, AxTextField::length),
                }
            }
        }

        extern "C" fn ax_selected_text(this: &Object, _sel: Sel) -> *mut Object {
            unsafe {
                match text_field(this) {
                    Some(t) => ns_string(&t.selected_text()),
                    None => std::ptr::null_mut(),
                }
            }
        }

        extern "C" fn ax_insertion_point_line_number(this: &Object, _sel: Sel) -> isize {
            unsafe { text_field(this).map_or(0, |t| t.insertion_line() as isize) }
        }

        extern "C" fn ax_set_selected_text_range(this: &Object, _sel: Sel, range: NSRange) {
            unsafe {
                let Some((ns_view, host_handle, node_key)) = get_data(this)
                    .filter(|d| !d.disabled && d.text_field.is_some())
                    .map(|d| (d.ns_view, d.host_handle.clone(), d.node_key))
                else {
                    return;
                };
                dispatch_a11y_action(
                    ns_view,
                    &host_handle,
                    node_key,
                    "setSelection",
                    Some(selection_action_value(range.location, range.length)),
                );
            }
        }

        extern "C" fn ax_set_selected_text(this: &Object, _sel: Sel, text: *mut Object) {
            unsafe {
                let Some((ns_view, host_handle, node_key)) = get_data(this)
                    .filter(|d| !d.disabled && d.text_field.is_some())
                    .map(|d| (d.ns_view, d.host_handle.clone(), d.node_key))
                else {
                    return;
                };
                if let Some(text) = ns_string_text(text) {
                    dispatch_a11y_action(
                        ns_view,
                        &host_handle,
                        node_key,
                        "replaceSelection",
                        Some(text),
                    );
                }
            }
        }

        decl.add_method(
            sel!(accessibilityNumberOfCharacters),
            ax_number_of_characters as extern "C" fn(&Object, Sel) -> isize,
        );
        decl.add_method(
            sel!(accessibilitySelectedTextRange),
            ax_selected_text_range as extern "C" fn(&Object, Sel) -> NSRange,
        );
        decl.add_method(
            sel!(setAccessibilitySelectedTextRange:),
            ax_set_selected_text_range as extern "C" fn(&Object, Sel, NSRange),
        );
        decl.add_method(
            sel!(accessibilityVisibleCharacterRange),
            ax_visible_character_range as extern "C" fn(&Object, Sel) -> NSRange,
        );
        decl.add_method(
            sel!(accessibilitySelectedText),
            ax_selected_text as extern "C" fn(&Object, Sel) -> *mut Object,
        );
        decl.add_method(
            sel!(setAccessibilitySelectedText:),
            ax_set_selected_text as extern "C" fn(&Object, Sel, *mut Object),
        );
        decl.add_method(
            sel!(accessibilityInsertionPointLineNumber),
            ax_insertion_point_line_number as extern "C" fn(&Object, Sel) -> isize,
        );
        decl.register()
    })
}
