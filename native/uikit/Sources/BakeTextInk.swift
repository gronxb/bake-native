#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import UIKit

/// The ink of shaped lines. A glyph's box is read once for each font, so a new text costs one
/// lookup a glyph.
@MainActor
final class BakeTextInk {
  static let shared = BakeTextInk()

  private final class Face {
    var boxes: [CGGlyph: CGRect] = [:]
  }

  private var faces: [UIFont: Face] = [:]
  private var last: (font: CTFont, face: Face)?

  /// Bounds of the ink from the line's origin, y up. Null when the line has none.
  func bounds(of line: CTLine, letterSpacing: CGFloat) -> CGRect {
    var ink = CGRect.null
    let runs = CTLineGetGlyphRuns(line)
    var index = 0
    for r in 0..<CFArrayGetCount(runs) {
      guard let pointer = CFArrayGetValueAtIndex(runs, r) else { continue }
      let run = Unmanaged<CTRun>.fromOpaque(pointer).takeUnretainedValue()
      let count = CTRunGetGlyphCount(run)
      defer { index += count }
      let key = Unmanaged.passUnretained(kCTFontAttributeName).toOpaque()
      guard count > 0, let value = CFDictionaryGetValue(CTRunGetAttributes(run), key) else { continue }
      let font = Unmanaged<CTFont>.fromOpaque(value).takeUnretainedValue()
      let face = table(for: font)
      func add(_ glyphs: UnsafePointer<CGGlyph>, _ positions: UnsafePointer<CGPoint>) {
        for i in 0..<count {
          let box = inkBox(glyphs[i], font, face)
          guard !box.isEmpty else { continue }
          ink = ink.union(box.offsetBy(dx: positions[i].x + CGFloat(index + i) * letterSpacing, dy: positions[i].y))
        }
      }
      if let glyphs = CTRunGetGlyphsPtr(run), let positions = CTRunGetPositionsPtr(run) {
        add(glyphs, positions)
      } else {
        var glyphs = [CGGlyph](repeating: 0, count: count)
        var positions = [CGPoint](repeating: .zero, count: count)
        CTRunGetGlyphs(run, CFRange(location: 0, length: count), &glyphs)
        CTRunGetPositions(run, CFRange(location: 0, length: count), &positions)
        add(glyphs, positions)
      }
    }
    return ink
  }

  private func table(for font: CTFont) -> Face {
    if let last, last.font === font { return last.face }
    let key = font as UIFont
    if faces[key] == nil {
      if faces.count >= 64 { faces.removeAll(keepingCapacity: true) }
      faces[key] = Face()
    }
    let face = faces[key]!
    last = (font, face)
    return face
  }

  private func inkBox(_ glyph: CGGlyph, _ font: CTFont, _ face: Face) -> CGRect {
    if let known = face.boxes[glyph] { return known }
    if face.boxes.count >= 4096 { face.boxes.removeAll(keepingCapacity: true) }
    var glyph = glyph
    var box = CGRect.zero
    CTFontGetBoundingRectsForGlyphs(font, .horizontal, &glyph, &box, 1)
    face.boxes[glyph] = box
    return box
  }
}

/// The lines of a label without measured ones, as they are drawn. Finding their ink needs them
/// before the draw, which then takes them over.
struct BakeTextRows {
  let font: CTFont
  let isCustom: Bool
  /// The text is one line that does not wrap.
  let isSingle: Bool
  let lines: [CTLine]
  let size: CGSize
  let scale: Double
}

@MainActor
extension BakeText {
  /// Without `overflow: hidden` a browser draws ink outside the box: a line up to one device pixel
  /// wider than its snapped box, a letter wider than its advance, an accent or a descender under a
  /// small line height. Only a label with such ink gets the larger `overflowTextView`.
  func refreshInkPadding() {
    // A clipped label needs no room. Look again when it stops clipping.
    inkIsStale = clipsToBounds
    let ink = clipsToBounds ? BakeViewEdgeInsets.zero : measureInkPadding()
    guard ink != inkPadding else { return }
    inkPadding = ink
    updateOverflowTextLayer()
  }

  private func measureInkPadding() -> BakeViewEdgeInsets {
    guard !hasInlinePaint, !hasStyledRuns, !rawText.isEmpty, clampedPrefix == nil,
          bounds.width > 0.5, bounds.height > 0.5, let font, let meta = lastMeta,
          textAlignment != .justified || underlineOffset != nil || fontVariantNumeric != 0
    else { return .zero }
    let face: CTFont
    let lines: [CTLine]
    let isSingle: Bool
    if let preparedLines, let preparedFont {
      face = preparedFont
      lines = preparedLines
      isSingle = false
    } else {
      guard let rows = makeTextRows(bounds.size, font: font, meta: meta) else { return .zero }
      pendingRows = rows
      face = rows.font
      lines = rows.lines
      isSingle = rows.isSingle
    }
    let scale = textScale
    let metrics = lineMetrics(face, meta: meta, scale: scale)
    let spacing = abs(meta.letter_spacing) > 0.01 ? CGFloat(meta.letter_spacing) : 0
    let available = max(0, bounds.width - contentInsets.left - contentInsets.right)
    var ink = CGRect.null
    for (i, line) in lines.enumerated() {
      let box = BakeTextInk.shared.bounds(of: line, letterSpacing: spacing)
      guard !box.isNull else { continue }
      let x = linePlacement(line, isSingle: isSingle, availWidth: available, meta: meta).x
      let baseline = metrics.baselineY + CGFloat(Double(i) * metrics.lineHeight)
      ink = ink.union(CGRect(x: x + box.minX, y: baseline - box.maxY, width: box.width, height: box.height))
    }
    return BakeTextLayoutLogic.inkOutsets(ink: ink, box: bounds.size, scale: CGFloat(scale))
  }

  /// Where a line starts and how wide it is. Spaces at the end of a wrapped line do not count.
  func linePlacement(
    _ line: CTLine, isSingle: Bool, availWidth: CGFloat, meta: bake_text_meta
  ) -> (x: CGFloat, width: CGFloat) {
    let full = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
    let trailing = isSingle ? 0 : CGFloat(CTLineGetTrailingWhitespaceWidth(line))
    let spacing = abs(meta.letter_spacing) > 0.01
      ? CGFloat(CTLineGetGlyphCount(line)) * CGFloat(meta.letter_spacing) : 0
    let width = max(0, full - trailing + spacing)
    let overflows = isSingle && lastMaxLines == 1 && width > availWidth
    let x = BakeTextLayoutLogic.alignedLineX(
      alignment: overflows ? (meta.direction == 1 ? .right : .left) : BakeTextAlignmentKind(textAlignment),
      insetLeft: contentInsets.left, availWidth: availWidth, lineWidth: width
    )
    return (x, width)
  }
}
#endif
