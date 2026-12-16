//! Where this process runs: reading and driving a window needs its desktop.

use serde_json::json;
use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::RemoteDesktop::{ProcessIdToSessionId, WTSGetActiveConsoleSessionId};
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, DESKTOP_ACCESS_FLAGS, DESKTOP_CONTROL_FLAGS, GetProcessWindowStation, GetThreadDesktop,
    GetUserObjectInformationW, HDESK, OpenInputDesktop, UOI_NAME,
};
use windows::Win32::System::Threading::{GetCurrentProcessId, GetCurrentThreadId};
use windows::Win32::UI::WindowsAndMessaging::{
    SPI_GETWHEELSCROLLCHARS, SPI_GETWHEELSCROLLLINES, SYSTEM_PARAMETERS_INFO_ACTION, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, SystemParametersInfoW,
};

use crate::protocol::Reply;

const DESKTOP_READOBJECTS: u32 = 0x0001;

/// The name of a desktop or, passed as an `HDESK`, of a window station.
fn name_of(object: HDESK) -> String {
    let mut buffer = [0u16; 128];
    let named = unsafe {
        GetUserObjectInformationW(HANDLE(object.0), UOI_NAME, Some(buffer.as_mut_ptr().cast()), (buffer.len() * 2) as u32, None)
    };
    if named.is_err() {
        return String::new();
    }
    let length = buffer.iter().position(|&unit| unit == 0).unwrap_or(buffer.len());
    String::from_utf16_lossy(&buffer[..length])
}

/// A wheel setting of this user: how many lines or characters one notch scrolls.
fn wheel_setting(setting: SYSTEM_PARAMETERS_INFO_ACTION) -> u32 {
    let mut value = 3u32;
    unsafe {
        let _ = SystemParametersInfoW(setting, 0, Some((&raw mut value).cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0));
    }
    value
}

/// `session`: this process's session, window station and desktop, and the user's wheel settings.
///
/// Captures, posted input and UI Automation work on any desktop of an interactive window station,
/// so only the session and the station decide `interactive`. The desktop that gets input is
/// `Winlogon` while the screen is locked: `shown` says whether this process's desktop is that one.
pub fn describe() -> Reply {
    let mut session = 0u32;
    unsafe {
        let _ = ProcessIdToSessionId(GetCurrentProcessId(), &mut session);
    }
    let console_session = unsafe { WTSGetActiveConsoleSessionId() };
    let input_desktop =
        unsafe { OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_ACCESS_FLAGS(DESKTOP_READOBJECTS)) }.ok().map(|desktop| {
            let name = name_of(desktop);
            unsafe {
                let _ = CloseDesktop(desktop);
            }
            name
        });
    let desktop = unsafe { GetThreadDesktop(GetCurrentThreadId()) }.map(name_of).unwrap_or_default();
    let station = unsafe { GetProcessWindowStation() }.map(|station| name_of(HDESK(station.0))).unwrap_or_default();
    Ok(json!({
        "session": session,
        "consoleSession": console_session,
        "windowStation": station,
        "desktop": desktop,
        "inputDesktop": input_desktop,
        "interactive": session != 0 && station.eq_ignore_ascii_case("WinSta0"),
        "shown": input_desktop.as_deref() == Some(desktop.as_str()),
        "wheelLines": wheel_setting(SPI_GETWHEELSCROLLLINES),
        "wheelChars": wheel_setting(SPI_GETWHEELSCROLLCHARS),
    }))
}
