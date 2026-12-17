//! The text analysis source and sink handed to `IDWriteTextAnalyzer` and
//! `IDWriteFontFallback::MapCharacters`: the paragraph text with one locale and no number
//! substitution, collecting script runs, resolved bidi levels and line breakpoints.

use std::cell::RefCell;

use windows::Win32::Graphics::DirectWrite::*;
use windows::core::{OutRef, Ref, Result, implement};

/// The locale used for analysis and shaping (CSS content without `lang`).
pub const LOCALE: &[u16] = &[b'e' as u16, b'n' as u16, b'-' as u16, b'u' as u16, b's' as u16, 0];

#[implement(IDWriteTextAnalysisSource, IDWriteTextAnalysisSink)]
pub struct Analysis {
    pub text: Vec<u16>,
    pub rtl: bool,
    pub scripts: RefCell<Vec<(u32, u32, DWRITE_SCRIPT_ANALYSIS)>>,
    pub levels: RefCell<Vec<u8>>,
    pub breakpoints: RefCell<Vec<DWRITE_LINE_BREAKPOINT>>,
}

impl Analysis {
    pub fn new(text: &[u16], rtl: bool) -> Self {
        let base = crate::bidi::base_level(rtl);
        Analysis {
            text: text.to_vec(),
            rtl,
            scripts: RefCell::new(Vec::new()),
            levels: RefCell::new(vec![base; text.len()]),
            breakpoints: RefCell::new(vec![DWRITE_LINE_BREAKPOINT::default(); text.len()]),
        }
    }
}

impl IDWriteTextAnalysisSource_Impl for Analysis_Impl {
    fn GetTextAtPosition(&self, position: u32, text: *mut *mut u16, length: *mut u32) -> Result<()> {
        let p = position as usize;
        unsafe {
            if p >= self.text.len() {
                *text = std::ptr::null_mut();
                *length = 0;
            } else {
                *text = self.text.as_ptr().add(p) as *mut u16;
                *length = (self.text.len() - p) as u32;
            }
        }
        Ok(())
    }

    fn GetTextBeforePosition(&self, position: u32, text: *mut *mut u16, length: *mut u32) -> Result<()> {
        let p = position as usize;
        unsafe {
            if p == 0 || p > self.text.len() {
                *text = std::ptr::null_mut();
                *length = 0;
            } else {
                *text = self.text.as_ptr() as *mut u16;
                *length = position;
            }
        }
        Ok(())
    }

    fn GetParagraphReadingDirection(&self) -> DWRITE_READING_DIRECTION {
        if self.rtl {
            DWRITE_READING_DIRECTION_RIGHT_TO_LEFT
        } else {
            DWRITE_READING_DIRECTION_LEFT_TO_RIGHT
        }
    }

    fn GetLocaleName(&self, position: u32, length: *mut u32, locale: *mut *mut u16) -> Result<()> {
        unsafe {
            *length = (self.text.len() as u32).saturating_sub(position);
            *locale = LOCALE.as_ptr() as *mut u16;
        }
        Ok(())
    }

    fn GetNumberSubstitution(&self, position: u32, length: *mut u32, substitution: OutRef<IDWriteNumberSubstitution>) -> Result<()> {
        unsafe { *length = (self.text.len() as u32).saturating_sub(position) };
        substitution.write(None)
    }
}

impl IDWriteTextAnalysisSink_Impl for Analysis_Impl {
    fn SetScriptAnalysis(&self, position: u32, length: u32, script: *const DWRITE_SCRIPT_ANALYSIS) -> Result<()> {
        self.scripts.borrow_mut().push((position, length, unsafe { *script }));
        Ok(())
    }

    fn SetLineBreakpoints(&self, position: u32, length: u32, breakpoints: *const DWRITE_LINE_BREAKPOINT) -> Result<()> {
        let source = unsafe { std::slice::from_raw_parts(breakpoints, length as usize) };
        let p = position as usize;
        self.breakpoints.borrow_mut()[p..p + source.len()].copy_from_slice(source);
        Ok(())
    }

    fn SetBidiLevel(&self, position: u32, length: u32, _explicit: u8, resolved: u8) -> Result<()> {
        let p = position as usize;
        self.levels.borrow_mut()[p..p + length as usize].fill(resolved);
        Ok(())
    }

    fn SetNumberSubstitution(&self, _: u32, _: u32, _: Ref<IDWriteNumberSubstitution>) -> Result<()> {
        Ok(())
    }
}
