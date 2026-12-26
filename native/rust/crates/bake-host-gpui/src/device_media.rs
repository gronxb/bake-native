//! What the system says about motion and pointers, for `@media` and `matchMedia`. It is read before the bundle runs, so
//! the `.baked` file sees it. The tick of the window then asks for motion once a second. A mouse
//! plugged in later counts after a restart.

use bake_css::{DeviceMedia, Pointing};

/// As Chromium's `touch_device_win.cc`: a tablet without its keyboard is touched, whatever mouse it reports. Else a
/// mouse comes first, also beside a touch screen.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn windows_media(reduced_motion: bool, mouse: bool, touch: bool, tablet: bool) -> DeviceMedia {
    if tablet {
        return DeviceMedia { reduced_motion, primary: Pointing::TOUCH, any: Pointing::TOUCH };
    }
    let primary = match (mouse, touch) {
        (true, _) => Pointing::MOUSE,
        (false, true) => Pointing::TOUCH,
        (false, false) => Pointing::default(),
    };
    DeviceMedia { reduced_motion, primary, any: Pointing { hover: mouse, fine: mouse, coarse: touch } }
}

#[cfg(target_os = "windows")]
pub(crate) fn reduces_motion() -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{
        SPI_GETCLIENTAREAANIMATION, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, SystemParametersInfoW,
    };
    use windows::core::BOOL;

    let mut animates = BOOL(1);
    let read = unsafe {
        SystemParametersInfoW(
            SPI_GETCLIENTAREAANIMATION,
            0,
            Some((&mut animates as *mut BOOL).cast()),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
    };
    read.is_ok() && !animates.as_bool()
}

#[cfg(target_os = "windows")]
pub(crate) fn read() -> DeviceMedia {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CONVERTIBLESLATEMODE, SM_DIGITIZER, SM_MOUSEPRESENT, SM_SYSTEMDOCKED,
    };
    use windows::core::BOOL;

    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetAutoRotationState(state: *mut u32) -> BOOL;
    }
    // Digitizer: integrated or external touch, and ready.
    const TOUCH: i32 = 0x01 | 0x02;
    const READY: i32 = 0x80;
    // Not supported, a laptop, docked. A desktop PC reports slate mode too, and one of these tells it apart.
    const DOES_NOT_ROTATE: u32 = 0x20 | 0x80 | 0x40;

    unsafe {
        let digitizer = GetSystemMetrics(SM_DIGITIZER);
        let touch = digitizer & READY != 0 && digitizer & TOUCH != 0;
        let mut rotation = 0;
        let tablet = touch
            && GetSystemMetrics(SM_SYSTEMDOCKED) == 0
            && GetSystemMetrics(SM_CONVERTIBLESLATEMODE) == 0
            && GetAutoRotationState(&mut rotation).as_bool()
            && rotation & DOES_NOT_ROTATE == 0;
        windows_media(reduces_motion(), GetSystemMetrics(SM_MOUSEPRESENT) != 0, touch, tablet)
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn reduces_motion() -> bool {
    use objc::{class, msg_send, runtime::{Object, YES, BOOL}, sel, sel_impl};

    let reduced: BOOL = unsafe {
        let workspace: *mut Object = msg_send![class!(NSWorkspace), sharedWorkspace];
        msg_send![workspace, accessibilityDisplayShouldReduceMotion]
    };
    reduced == YES
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub(crate) fn reduces_motion() -> bool {
    false
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn read() -> DeviceMedia {
    DeviceMedia { reduced_motion: reduces_motion(), ..DeviceMedia::default() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mouse_comes_first_beside_a_touch_screen_but_not_on_a_tablet() {
        let both = Pointing { hover: true, fine: true, coarse: true };
        for (mouse, touch, tablet, primary, any) in [
            (true, false, false, Pointing::MOUSE, Pointing::MOUSE),
            (true, true, false, Pointing::MOUSE, both),
            (true, true, true, Pointing::TOUCH, Pointing::TOUCH),
            (false, true, false, Pointing::TOUCH, Pointing::TOUCH),
            (false, false, false, Pointing::default(), Pointing::default()),
        ] {
            let got = windows_media(true, mouse, touch, tablet);
            assert_eq!(got, DeviceMedia { reduced_motion: true, primary, any }, "mouse {mouse}, touch {touch}, tablet {tablet}");
        }
    }
}
