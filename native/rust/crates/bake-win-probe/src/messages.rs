//! The parameters of the window messages the probe posts, apart from Win32 so every OS tests
//! them. Message numbers are written out: `windows` is not a dependency off Windows.

pub const WM_MOUSEMOVE: u32 = 0x0200;
pub const WM_MOUSEWHEEL: u32 = 0x020A;
pub const WM_MOUSEHWHEEL: u32 = 0x020E;
pub const WM_NULL: u32 = 0x0000;
pub const WM_KEYDOWN: u32 = 0x0100;
pub const WM_KEYUP: u32 = 0x0101;
pub const WM_CHAR: u32 = 0x0102;
pub const WM_SYSKEYDOWN: u32 = 0x0104;
pub const WM_SYSKEYUP: u32 = 0x0105;

/// `MAKELPARAM(x, y)`: a point in a mouse message (client pixels) or a wheel message (screen
/// pixels, which are negative left of or above the primary monitor).
pub fn point_lparam(x: i32, y: i32) -> isize {
    ((u32::from(y as u16) << 16) | u32::from(x as u16)) as isize
}

/// The `wParam` of a wheel message: `delta` (120 is one notch) in the high word.
pub fn wheel_wparam(delta: i32) -> usize {
    let delta = delta.clamp(i32::from(i16::MIN), i32::from(i16::MAX)) as i16;
    usize::from(delta as u16) << 16
}

/// The `lParam` of a key message: repeat count 1, the scan code, and the extended, previous-state
/// and transition bits of a key going down for the first time or coming up. `alt` sets the
/// context code of a `WM_SYSKEY*` message.
pub fn key_lparam(scan: u32, extended: bool, released: bool, alt: bool) -> isize {
    let mut bits = 1 | ((scan & 0xff) << 16);
    if extended {
        bits |= 1 << 24;
    }
    if alt {
        bits |= 1 << 29;
    }
    if released {
        bits |= (1 << 30) | (1 << 31);
    }
    bits as isize
}

/// Keys of the navigation cluster (arrows, Home, End, PageUp, PageDown, Insert, Delete) carry the
/// extended bit, which tells them from the numeric keypad's.
pub fn is_extended_key(vk: u16) -> bool {
    matches!(vk, 0x21..=0x28 | 0x2d | 0x2e)
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Button {
    Left,
    Right,
}

impl Button {
    pub fn parse(name: Option<&str>) -> Result<Self, String> {
        match name {
            None | Some("left") => Ok(Self::Left),
            Some("right") => Ok(Self::Right),
            Some(other) => Err(format!("`button`: {other:?} is not left or right")),
        }
    }

    /// `WM_LBUTTONDOWN` / `WM_RBUTTONDOWN`.
    pub fn down(self) -> u32 {
        match self {
            Self::Left => 0x0201,
            Self::Right => 0x0204,
        }
    }

    /// `WM_LBUTTONUP` / `WM_RBUTTONUP`.
    pub fn up(self) -> u32 {
        self.down() + 1
    }

    /// `MK_LBUTTON` / `MK_RBUTTON`: the `wParam` of a mouse message while the button is down.
    pub fn held(self) -> usize {
        match self {
            Self::Left => 0x0001,
            Self::Right => 0x0002,
        }
    }
}

/// The modifier keys held during a key press.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub struct Modifiers {
    pub shift: bool,
    pub control: bool,
    pub alt: bool,
}

impl Modifiers {
    pub fn parse(names: &[&str]) -> Result<Self, String> {
        let mut held = Self::default();
        for name in names {
            match *name {
                "Shift" => held.shift = true,
                "Control" => held.control = true,
                "Alt" => held.alt = true,
                other => return Err(format!("`modifiers`: {other:?} is not Shift, Control or Alt")),
            }
        }
        Ok(held)
    }

    /// Send shortcuts and nonprinting keys under an explicit keyboard state. Leave plain
    /// printable keys on the window's queue for normal character translation.
    pub fn needs_keyboard_state(self, vk: u16) -> bool {
        // Backspace, Tab, Enter, Escape, navigation, Insert/Delete and F1-F24.
        self.shift || self.control || self.alt || matches!(vk, 0x08 | 0x09 | 0x0D | 0x1B | 0x70..=0x87) || is_extended_key(vk)
    }

    /// Replace only the down bits. Keep toggle bits and unrelated keys as the window saw them.
    pub fn keyboard_state(self, mut state: [u8; 256]) -> [u8; 256] {
        // Neither Windows key is a supported probe modifier.
        state[0x5B] &= 0x7F;
        state[0x5C] &= 0x7F;
        for (held, generic, left) in [(self.shift, 0x10, 0xA0), (self.control, 0x11, 0xA2), (self.alt, 0x12, 0xA4)] {
            // Report the generic and left keys together, never an inherited right key (AltGr).
            let down = if held { 0x80 } else { 0 };
            state[generic] = (state[generic] & 0x7F) | down;
            state[left] = (state[left] & 0x7F) | down;
            state[left + 1] &= 0x7F;
        }
        state
    }

    /// With the shift state `VkKeyScanW` reports for a character (bit 0 Shift, 1 Control, 2 Alt).
    pub fn with_shift_state(self, state: u8) -> Self {
        Self {
            shift: self.shift || state & 1 != 0,
            control: self.control || state & 2 != 0,
            alt: self.alt || state & 4 != 0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_point_packs_into_two_words_with_negative_screen_coordinates() {
        assert_eq!(point_lparam(10, 20), (20 << 16) | 10);
        assert_eq!(point_lparam(0x1234, 0x0567), 0x0567_1234);
        // (-1, -2) on a monitor left of and above the primary one.
        assert_eq!(point_lparam(-1, -2), 0xFFFE_FFFF_u32 as isize);
        assert!(point_lparam(-1, -2) > 0 || isize::BITS == 32);
    }

    #[test]
    fn a_wheel_delta_is_the_signed_high_word() {
        assert_eq!(wheel_wparam(120), 120 << 16);
        assert_eq!(wheel_wparam(-120), 0xFF88 << 16);
        assert_eq!(wheel_wparam(0), 0);
        assert_eq!(wheel_wparam(1_000_000), 0x7FFF << 16);
        assert_eq!(wheel_wparam(-1_000_000), 0x8000 << 16);
    }

    #[test]
    fn a_key_lparam_carries_scan_code_and_transition() {
        assert_eq!(key_lparam(0x1C, false, false, false), 0x001C_0001);
        assert_eq!(key_lparam(0x1C, false, true, false), 0xC01C_0001_u32 as isize);
        assert_eq!(key_lparam(0x4B, true, false, false), 0x014B_0001);
        assert_eq!(key_lparam(0x1E, false, false, true), 0x201E_0001);
        assert!(is_extended_key(0x25) && is_extended_key(0x2E) && is_extended_key(0x21));
        assert!(!is_extended_key(0x0D) && !is_extended_key(0x41));
    }

    #[test]
    fn buttons_name_their_messages() {
        assert_eq!(Button::parse(None), Ok(Button::Left));
        assert_eq!(Button::parse(Some("left")), Ok(Button::Left));
        assert_eq!(Button::parse(Some("right")), Ok(Button::Right));
        assert!(Button::parse(Some("middle")).unwrap_err().contains("middle"));
        assert_eq!((Button::Left.down(), Button::Left.up(), Button::Left.held()), (0x0201, 0x0202, 1));
        assert_eq!((Button::Right.down(), Button::Right.up(), Button::Right.held()), (0x0204, 0x0205, 2));
    }

    #[test]
    fn modifiers_parse_merge_and_list_their_keys() {
        assert_eq!(Modifiers::parse(&[]), Ok(Modifiers::default()));
        let held = Modifiers::parse(&["Shift", "Control"]).unwrap();
        assert_eq!(held, Modifiers { shift: true, control: true, alt: false });
        let down = |mods: Modifiers| {
            let state = mods.keyboard_state([0; 256]);
            (0..256).filter(|&vk| state[vk] != 0).collect::<Vec<_>>()
        };
        assert_eq!(down(held), vec![0x10, 0x11, 0xA0, 0xA2]);
        assert_eq!(down(Modifiers::parse(&["Alt"]).unwrap()), vec![0x12, 0xA4]);
        assert!(Modifiers::parse(&["Meta"]).unwrap_err().contains("Meta"));
        // `VkKeyScanW('A')` reports Shift; `VkKeyScanW('@')` on a German layout reports Control+Alt.
        assert_eq!(Modifiers::default().with_shift_state(1), Modifiers { shift: true, ..Modifiers::default() });
        assert_eq!(Modifiers::default().with_shift_state(6), Modifiers { shift: false, control: true, alt: true });
        assert_eq!(held.with_shift_state(0), held);
    }

    #[test]
    fn plain_enter_overrides_both_windows_keys_and_other_held_modifiers() {
        let plain = Modifiers::default();
        assert!(plain.needs_keyboard_state(0x0D));
        let mut expected = [0x81; 256];
        let actual = plain.keyboard_state(expected);
        for vk in [0x10, 0x11, 0x12, 0x5B, 0x5C, 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5] {
            expected[vk] = 1;
        }
        assert_eq!(actual, expected);
    }

    #[test]
    fn shortcuts_hold_only_requested_modifiers_and_plain_printables_stay_posted() {
        for vk in [0x20, 0x30, 0x41, 0x60, 0xBA] {
            assert!(!Modifiers::default().needs_keyboard_state(vk));
        }
        let chord = Modifiers::parse(&["Control", "Alt"]).unwrap().with_shift_state(1);
        assert!(chord.needs_keyboard_state(0x41));
        let mut before = [0; 256];
        for vk in [0x5B, 0x5C, 0xA1, 0xA3, 0xA5] {
            before[vk] = 0x80;
        }
        let mut expected = [0; 256];
        for vk in [0x10, 0x11, 0x12, 0xA0, 0xA2, 0xA4] {
            expected[vk] = 0x80;
        }
        assert_eq!(chord.keyboard_state(before), expected);
    }
}
