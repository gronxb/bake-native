#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import UIKit

/// Rust owns line breaking hints, casing, and the measurement cache. Both paths
/// here resolve the same family, weight, and italic face before UIKit shapes glyphs.
@MainActor
enum BakeHostText {
  private static func font(_ ptr: UnsafePointer<UInt8>?, _ len: Int, _ size: Float,
                           _ weight: UInt16, _ italic: UInt8, _ fonts: BakeRootFonts) -> UIFont {
    let fallback = fonts.font(size: CGFloat(size), weight: weight, italic: italic != 0)
    guard len > 0, let face = fonts.current.firstAvailableFont(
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

  /// Nil for a view that draws no text itself. A view that no host made has `BakeRootFonts.unopened`.
  static func fonts(of view: UIView) -> BakeRootFonts? {
    switch view {
    case let text as BakeText: text.fonts
    case let field as BakeTextInput: field.fonts
    case let area as BakeTextArea: area.fonts
    case let control as BakeControlContainer: control.fonts
    case let header as BakeHeaderView: header.fonts
    default: nil
    }
  }

  static func measure(_ req: BakeTextMeasureReq, fonts: BakeRootFonts) -> BakeHostSize {
    let text = BakeHostPayloads.string(req.text_ptr, req.text_len)
    let face = font(req.font_family_ptr, req.font_family_len, req.font_size, req.weight, req.italic, fonts)
    let attrs = attributes(face, req.letter_spacing, req.line_height)
    // `boundingRect` takes 0 for "no limit". Only an infinite width means that.
    let width = req.max_width.isFinite ? max(0.001, CGFloat(req.max_width)) : CGFloat.greatestFiniteMagnitude
    let line = req.line_height > 0 ? CGFloat(req.line_height) : face.lineHeight
    if text.isEmpty { return BakeHostSize(width: 0, height: Float(line)) }
    let limit = req.max_lines == 0 ? CGFloat.greatestFiniteMagnitude : CGFloat(req.max_lines) * line
    let rect = (text as NSString).boundingRect(
      with: CGSize(width: width, height: .greatestFiniteMagnitude),
      options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: attrs, context: nil
    )
    return BakeHostSize(width: Float(min(width, rect.width)), height: Float(min(limit, rect.height)))
  }

  /// The text itself stays as the last `apply` gave it.
  static func applyInsets(_ insets: (top: Float, right: Float, bottom: Float, left: Float), to view: UIView) {
    ((view as? BakeControlContainer)?.authorLabel ?? view as? BakeText)?.applyTextInsets(insets)
  }

  static func apply(_ runs: BakeResolvedTextRuns, to view: UIView, fonts: BakeRootFonts) {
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
          if label.hasInlinePaint { label.applyInlineRuns(buffer.map { BakeInlineRun($0) }) }
        } else {
          let value = NSMutableAttributedString()
          for part in buffer {
            let textStr = BakeHostPayloads.string(part.text_ptr, part.text_len)
            let face = font(part.font_family_ptr, part.font_family_len, part.font_size, part.weight, part.italic, fonts)
            var attrs = attributes(face, part.letter_spacing, part.line_height)
            if let paragraph = attrs[.paragraphStyle] as? NSMutableParagraphStyle {
              paragraph.alignment = BakeTextLayoutLogic.labelAlignment(
                textAlign: runs.text_align, direction: runs.direction
              ).nsTextAlignment
              paragraph.baseWritingDirection = runs.direction == 1 ? .rightToLeft : .leftToRight
              paragraph.lineBreakMode = runs.text_overflow != 0 ? .byTruncatingTail : .byWordWrapping
            }
            attrs[.foregroundColor] = bakeColor(part.argb)
            if part.text_decoration & 1 != 0 { attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue }
            if part.text_decoration & 2 != 0 { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            if !textStr.isEmpty {
              value.append(NSAttributedString(string: textStr, attributes: attrs))
            }
          }
          // The core paints before it sends text, and sends the runs again when inline paint appears.
          if label.hasInlinePaint { label.applyInlineRuns(buffer.map { BakeInlineRun($0) }) }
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
