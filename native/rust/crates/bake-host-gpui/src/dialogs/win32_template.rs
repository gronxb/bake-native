//! Encode a Win32 DLGTEMPLATE with DWORD-aligned controls.

pub(super) const IDOK: i32 = 1;
pub(super) const IDCANCEL: i32 = 2;

const WS_POPUP: u32 = 0x8000_0000;
const WS_CHILD: u32 = 0x4000_0000;
const WS_VISIBLE: u32 = 0x1000_0000;
const WS_CAPTION: u32 = 0x00C0_0000;
const WS_BORDER: u32 = 0x0080_0000;
const WS_SYSMENU: u32 = 0x0008_0000;
const WS_TABSTOP: u32 = 0x0001_0000;
const WS_EX_CLIENTEDGE: u32 = 0x0000_0200;

const DS_SETFONT: u32 = 0x0040;
const DS_MODALFRAME: u32 = 0x0080;
const DS_CENTER: u32 = 0x0800;

const SS_LEFT: u32 = 0x0000;
const SS_NOPREFIX: u32 = 0x0080;
const ES_AUTOHSCROLL: u32 = 0x0080;
const BS_PUSHBUTTON: u32 = 0x0000;
const BS_DEFPUSHBUTTON: u32 = 0x0001;

const CTRL_LABEL: u16 = 101;
pub(super) const CTRL_EDIT: u16 = 102;

fn push_u16(buf: &mut Vec<u16>, v: u16) {
    buf.push(v);
}

fn push_i16(buf: &mut Vec<u16>, v: i16) {
    buf.push(v as u16);
}

fn push_u32(buf: &mut Vec<u16>, v: u32) {
    buf.push((v & 0xFFFF) as u16);
    buf.push(((v >> 16) & 0xFFFF) as u16);
}

fn push_wstr(buf: &mut Vec<u16>, s: &str) {
    for cu in s.encode_utf16() {
        buf.push(cu);
    }
    buf.push(0);
}

fn align_dword(buf: &mut Vec<u16>) {
    if buf.len() % 2 != 0 {
        buf.push(0);
    }
}

fn push_dlg_item(
    buf: &mut Vec<u16>,
    style: u32,
    ex_style: u32,
    x: i16,
    y: i16,
    cx: i16,
    cy: i16,
    id: u16,
    class_atom: u16,
    title: &str,
) {
    align_dword(buf);
    push_u32(buf, style);
    push_u32(buf, ex_style);
    push_i16(buf, x);
    push_i16(buf, y);
    push_i16(buf, cx);
    push_i16(buf, cy);
    push_u16(buf, id);
    push_u16(buf, 0xFFFF);
    push_u16(buf, class_atom);
    push_wstr(buf, title);
    push_u16(buf, 0); // creationData length = 0
}

pub(super) fn build_prompt_template(
    title: &str,
    message: &str,
    pt_size: u16,
    font_face: &str,
) -> Vec<u16> {
    let mut buf: Vec<u16> = Vec::with_capacity(256);

    let dlg_style = WS_POPUP | WS_CAPTION | WS_SYSMENU | DS_MODALFRAME | DS_CENTER | DS_SETFONT;
    push_u32(&mut buf, dlg_style);
    push_u32(&mut buf, 0); // dwExtendedStyle
    push_u16(&mut buf, 4); // cdit (label, edit, OK, Cancel)
    push_i16(&mut buf, 0);
    push_i16(&mut buf, 0);
    push_i16(&mut buf, 232); // cx (DLUs)
    push_i16(&mut buf, 86); // cy (DLUs)
    push_u16(&mut buf, 0); // no menu
    push_u16(&mut buf, 0); // default dialog class
    push_wstr(&mut buf, title);
    push_u16(&mut buf, pt_size);
    push_wstr(&mut buf, font_face);

    // 1. Static message label (class atom 0x0082 = Static)
    push_dlg_item(
        &mut buf,
        WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX,
        0,
        10,
        10,
        212,
        26,
        CTRL_LABEL,
        0x0082,
        message,
    );
    // 2. Single-line EDIT box (class atom 0x0081 = Edit)
    push_dlg_item(
        &mut buf,
        WS_CHILD | WS_VISIBLE | WS_BORDER | WS_TABSTOP | ES_AUTOHSCROLL,
        WS_EX_CLIENTEDGE,
        10,
        40,
        212,
        14,
        CTRL_EDIT,
        0x0081,
        "",
    );
    // 3. Default OK button (class atom 0x0080 = Button)
    push_dlg_item(
        &mut buf,
        WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_DEFPUSHBUTTON,
        0,
        116,
        62,
        50,
        14,
        IDOK as u16,
        0x0080,
        "OK",
    );
    // 4. Cancel button (class atom 0x0080 = Button)
    push_dlg_item(
        &mut buf,
        WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON,
        0,
        172,
        62,
        50,
        14,
        IDCANCEL as u16,
        0x0080,
        "Cancel",
    );

    buf
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompt_encodes_utf16_font_and_aligned_controls() {
        let buf = build_prompt_template("🌙", "Name", 11, "Font");
        assert_eq!(buf[4], 4);
        assert_eq!(&buf[11..15], &[0xd83c, 0xdf19, 0, 11]);
        assert_eq!(&buf[15..20], &[70, 111, 110, 116, 0]);
        let mut cursor = 20;
        for (id, class, label) in [
            (101, 130, "Name"),
            (102, 129, ""),
            (1, 128, "OK"),
            (2, 128, "Cancel"),
        ] {
            cursor += cursor % 2;
            assert_eq!(&buf[cursor + 8..cursor + 11], &[id, 0xffff, class]);
            cursor += 11;
            for unit in label.encode_utf16().chain([0, 0]) {
                assert_eq!(buf[cursor], unit);
                cursor += 1;
            }
        }
        assert_eq!(cursor, buf.len());
    }
}
