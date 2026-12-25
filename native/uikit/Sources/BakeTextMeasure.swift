import CoreText
import Foundation

/// The size Chromium gives a run of text, so a measured box matches the reference.
///
/// Chromium on a high-DPI screen lays out in device px (zoom-for-DSF): it shapes at the zoomed
/// font size, keeps an inline size as a LayoutUnit (1/64 device px, rounded up) and rounds each
/// font metric to a whole device px (SimpleFontData: round(ascent) + round(descent) +
/// round(lineGap)). bake-text does the same (`ceil_px`, `round_device`); this is that rule for the
/// host's `measure_text` callback, which has no bake-text paragraph.
///
/// Checked against Chromium (`--force-device-scale-factor`): Bake Parity Sans 14px is 53.75 x 20
/// for "Enabled" at scale 1 and 161.21875 / 3 x 61 / 3 at scale 3.
enum BakeTextMeasure {
  /// An advance `advance` (CSS px, unrounded) as Chromium's inline size at `scale`.
  static func width(advance: Double, scale: Double) -> Double {
    guard advance > 0 else { return 0 }
    let s = scale > 0 && scale.isFinite ? scale : 1
    return cssPx(device: (advance * s * 64).rounded(.up) / 64, scale: s)
  }

  /// `line-height: normal` of `font` at `scale` (CSS px).
  static func lineHeight(_ font: CTFont, scale: Double) -> Double {
    metrics(font, scale: scale).normalLineHeight
  }

  /// `font`'s ascent, descent and `line-height: normal` at `scale` (CSS px), each metric rounded
  /// to a whole device px as Blink's SimpleFontData rounds them: the core's `font_metrics`.
  static func metrics(_ font: CTFont, scale: Double) -> (ascent: Double, descent: Double, normalLineHeight: Double) {
    let s = scale > 0 && scale.isFinite ? scale : 1
    func device(_ v: CGFloat) -> Double { (Double(v) * s).rounded() }
    #if os(iOS)
    // Chromium's Apple system-ui face (SF NS) and UIKit's SF UI share glyphs but
    // have different hhea metrics. Use the former's design units for CSS line boxes.
    if (CTFontCopyPostScriptName(font) as String).hasPrefix(".SFUI-") {
      let unit = CTFontGetSize(font) / 2048
      let a = device(1980 * unit)
      let d = device(432 * unit)
      return (cssPx(device: a, scale: s), cssPx(device: d, scale: s), cssPx(device: a + d, scale: s))
    }
    #endif
    let a = device(CTFontGetAscent(font))
    let d = device(CTFontGetDescent(font))
    return (cssPx(device: a, scale: s), cssPx(device: d, scale: s), cssPx(device: a + d + device(CTFontGetLeading(font)), scale: s))
  }

  /// Device px back to CSS px as Blink unzooms them: in float, times the reciprocal of the zoom
  /// (161.21875 device px at 3x is 53.7395858…, not the nearer float to 161.21875 / 3).
  private static func cssPx(device v: Double, scale: Double) -> Double {
    scale == 1 ? v : Double(Float(v) * (1 / Float(scale)))
  }

  /// The typographic advance of `line` (CSS px, unrounded).
  static func advance(_ line: CTLine) -> Double {
    CTLineGetTypographicBounds(line, nil, nil, nil)
  }

  /// Adds the advance of each glyph of `line` to the first UTF-16 unit it stands for. The other units of a
  /// ligature or a surrogate pair keep 0.
  static func addAdvances(of line: CTLine, to units: UnsafeMutableBufferPointer<Float>) {
    for run in CTLineGetGlyphRuns(line) as! [CTRun] {
      let count = CTRunGetGlyphCount(run)
      let all = CFRange(location: 0, length: count)
      withUnsafeTemporaryAllocation(of: CGSize.self, capacity: count) { advances in
        withUnsafeTemporaryAllocation(of: CFIndex.self, capacity: count) { indices in
          guard let advance = advances.baseAddress, let index = indices.baseAddress else { return }
          CTRunGetAdvances(run, all, advance)
          CTRunGetStringIndices(run, all, index)
          for glyph in 0..<count where units.indices.contains(index[glyph]) {
            units[index[glyph]] += Float(advance[glyph].width)
          }
        }
      }
    }
  }
}
