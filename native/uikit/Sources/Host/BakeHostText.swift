#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import UIKit

/// Rust owns line breaking hints, casing, and the measurement cache. Both paths
/// here resolve the same family, weight, and italic face before UIKit shapes glyphs.
@MainActor
enum BakeHostText {
  private static func font(_ ptr: UnsafePointer<UInt8>?, _ len: Int, _ size: Float,
                           _ weight: UInt16, _ italic: UInt8) -> UIFont {
    let fallback = bakeFont(size: CGFloat(size), weight: weight, italic: italic != 0)
    guard len > 0, let face = BakeFontFaceRegistry.shared.firstAvailableFont(
      familiesCSV: BakeHostPayloads.string(ptr, len), size: CGFloat(size),
      weight: weight, italic: italic != 0, synthesis: bakeFontSynthesisAll, fallbackFont: fallback as CTFont
    ) else { return fallback }
    return face.font as UIFont
  }

  private static func attributes(_ font: UIFont, _ spacing: Float, _ height: Float) -> [NSAttributedString.Key: Any] {
    let paragraph = NSMutableParagraphStyle()
    if height > 0 {
      paragraph.minimumLineHeight = CGFloat(height)
      paragraph.maximumLineHeight = CGFloat(height)
    }
    return [.font: font, .tracking: CGFloat(spacing), .paragraphStyle: paragraph]
  }

  static func measure(_ req: BakeTextMeasureReq) -> BakeHostSize {
    let text = BakeHostPayloads.string(req.text_ptr, req.text_len)
    let face = font(req.font_family_ptr, req.font_family_len, req.font_size, req.weight, req.italic)
    let attrs = attributes(face, req.letter_spacing, req.line_height)
    let width = req.max_width.isFinite ? max(0, CGFloat(req.max_width)) : CGFloat.greatestFiniteMagnitude
    let line = req.line_height > 0 ? CGFloat(req.line_height) : face.lineHeight
    if text.isEmpty { return BakeHostSize(width: 0, height: Float(line)) }
    let limit = req.max_lines == 0 ? CGFloat.greatestFiniteMagnitude : CGFloat(req.max_lines) * line
    let rect = (text as NSString).boundingRect(
      with: CGSize(width: width, height: .greatestFiniteMagnitude),
      options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: attrs, context: nil
    )
    return BakeHostSize(width: Float(min(width, rect.width)), height: Float(min(limit, rect.height)))
  }

  static func apply(_ runs: BakeResolvedTextRuns, to view: UIView) {
    guard let ptr = runs.runs_ptr, runs.runs_len > 0 else { return }
    if view is BakeHostLeaf || view is BakeText || view is BakeTextInput || view is BakeTextArea || view is BakeControlContainer {
      let buffer = UnsafeBufferPointer(start: ptr, count: runs.runs_len)
      let run = buffer[0]
      var meta = bake_text_meta()
      meta.argb = run.argb
      meta.font_size = run.font_size
      meta.weight = run.weight
      meta.italic = run.italic
      meta.text_decoration = run.text_decoration
      meta.letter_spacing = run.letter_spacing
      meta.line_height = run.line_height
      meta.max_lines = runs.max_lines
      meta.text_align = runs.text_align
      meta.text_overflow = runs.text_overflow
      meta.direction = runs.direction
      meta.text_transform = runs.text_transform
      (meta.inset_top, meta.inset_right, meta.inset_bottom, meta.inset_left) = runs.insets
      if let leaf = view as? BakeHostLeaf { leaf.textStyle = meta }
      else if let field = view as? BakeTextInput { field.applyTextStyle(meta) }
      else if let area = view as? BakeTextArea { area.applyTextStyle(meta) }
      else if let label = (view as? BakeControlContainer)?.authorLabel ?? view as? BakeText {
        if buffer.count == 1 {
          label.applyText(BakeHostPayloads.string(run.text_ptr, run.text_len), meta: meta)
          if label.hasInlinePaint {
            label.applyInlineRuns([BakeInlineRun(
              text: BakeHostPayloads.string(run.text_ptr, run.text_len),
              fontFamily: BakeHostPayloads.string(run.font_family_ptr, run.font_family_len),
              argb: run.argb,
              fontSize: run.font_size,
              weight: run.weight,
              italic: run.italic != 0,
              textDecoration: run.text_decoration,
              letterSpacing: run.letter_spacing,
              lineHeight: run.line_height
            )])
          }
        } else {
          let value = NSMutableAttributedString()
          var inlineRuns: [BakeInlineRun] = []
          inlineRuns.reserveCapacity(buffer.count)
          for part in buffer {
            let textStr = BakeHostPayloads.string(part.text_ptr, part.text_len)
            let familyStr = BakeHostPayloads.string(part.font_family_ptr, part.font_family_len)
            inlineRuns.append(BakeInlineRun(
              text: textStr,
              fontFamily: familyStr,
              argb: part.argb,
              fontSize: part.font_size,
              weight: part.weight,
              italic: part.italic != 0,
              textDecoration: part.text_decoration,
              letterSpacing: part.letter_spacing,
              lineHeight: part.line_height
            ))
            let face = font(part.font_family_ptr, part.font_family_len, part.font_size, part.weight, part.italic)
            var attrs = attributes(face, part.letter_spacing, part.line_height)
            if let paragraph = attrs[.paragraphStyle] as? NSMutableParagraphStyle {
              paragraph.alignment = BakeTextLayoutLogic.labelAlignment(
                textAlign: runs.text_align, direction: runs.direction
              ).nsTextAlignment
              paragraph.baseWritingDirection = runs.direction == 1 ? .rightToLeft : .leftToRight
              paragraph.lineBreakMode = runs.text_overflow == 1 ? .byTruncatingTail : .byWordWrapping
            }
            attrs[.foregroundColor] = bakeColor(part.argb)
            if part.text_decoration & 1 != 0 { attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue }
            if part.text_decoration & 2 != 0 { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            if !textStr.isEmpty {
              value.append(NSAttributedString(string: textStr, attributes: attrs))
            }
          }
          label.applyInlineRuns(inlineRuns)
          label.applyParagraph(value, meta: meta)
        }
      } else { (view as? BakeControlContainer)?.applySpinnerColor(meta.argb) }
      return
    }
    if let spinner = view as? UIActivityIndicatorView {
      spinner.color = bakeColor(ptr.pointee.argb)
      return
    }
  }
}
#endif
