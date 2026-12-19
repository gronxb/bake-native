#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import UIKit

/// Rust owns line breaking hints, casing, and the measurement cache. Both paths
/// here resolve the same family, weight, and italic face before UIKit shapes glyphs.
@MainActor
final class BakeVNextText: BakeView {
  private let label = UILabel()
  private var insets = UIEdgeInsets.zero

  override init(frame: CGRect) {
    super.init(frame: frame)
    label.isAccessibilityElement = false
    addSubview(label)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  override func layoutSubviews() {
    super.layoutSubviews()
    label.frame = bounds.inset(by: insets)
  }

  private static func font(_ ptr: UnsafePointer<UInt8>?, _ len: Int, _ size: Float,
                           _ weight: UInt16, _ italic: UInt8) -> UIFont {
    let fallback = bakeFont(size: CGFloat(size), weight: weight, italic: italic != 0)
    guard len > 0, let face = BakeFontFaceRegistry.shared.firstAvailableFont(
      familiesCSV: BakeVNextPayloads.string(ptr, len), size: CGFloat(size),
      weight: weight, italic: italic != 0, synthesis: bakeFontSynthesisAll, fallbackFont: fallback as CTFont
    ) else { return fallback }
    return face.font as UIFont
  }

  private static func attributes(_ font: UIFont, _ spacing: Float, _ height: Float,
                                 alignment: NSTextAlignment = .natural,
                                 direction: NSWritingDirection = .natural) -> [NSAttributedString.Key: Any] {
    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = alignment
    paragraph.baseWritingDirection = direction
    if height > 0 {
      paragraph.minimumLineHeight = CGFloat(height)
      paragraph.maximumLineHeight = CGFloat(height)
    }
    return [.font: font, .tracking: CGFloat(spacing), .paragraphStyle: paragraph]
  }

  static func measure(_ req: BakeTextMeasureReq) -> BakeHostSize {
    let text = BakeVNextPayloads.string(req.text_ptr, req.text_len)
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
    guard let ptr = runs.runs_ptr, runs.runs_len > 0 else {
      (view as? BakeVNextText)?.label.attributedText = nil
      return
    }
    if view is BakeVNextLeaf || view is BakeText || view is BakeTextInput || view is BakeTextArea || view is BakeControlContainer {
      let run = ptr.pointee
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
      if let leaf = view as? BakeVNextLeaf { leaf.textStyle = meta }
      else if let field = view as? BakeTextInput { field.applyTextStyle(meta) }
      else if let area = view as? BakeTextArea { area.applyTextStyle(meta) }
      else if let label = (view as? BakeControlContainer)?.authorLabel ?? view as? BakeText {
        label.applyText(BakeVNextPayloads.string(run.text_ptr, run.text_len), meta: meta)
      } else { (view as? BakeControlContainer)?.applySpinnerColor(meta.argb) }
      return
    }
    let padding = UIEdgeInsets(top: CGFloat(runs.insets.0), left: CGFloat(runs.insets.3),
                               bottom: CGFloat(runs.insets.2), right: CGFloat(runs.insets.1))
    if let input = view as? BakeVNextInput {
      let run = ptr.pointee
      input.font = font(run.font_family_ptr, run.font_family_len, run.font_size, run.weight, run.italic)
      input.color = bakeColor(run.argb)
      input.alignment = BakeTextLayoutLogic.fieldAlignment(
        textAlign: runs.text_align, direction: runs.direction
      ).nsTextAlignment
      input.insets = padding
      return
    }
    if let spinner = view as? UIActivityIndicatorView {
      spinner.color = bakeColor(ptr.pointee.argb)
      return
    }
    guard let box = view as? BakeVNextText else { return }
    let alignment = BakeTextLayoutLogic.labelAlignment(
      textAlign: runs.text_align, direction: runs.direction
    ).nsTextAlignment
    let output = NSMutableAttributedString(string: "")
    for run in UnsafeBufferPointer(start: ptr, count: runs.runs_len) {
      let face = font(run.font_family_ptr, run.font_family_len, run.font_size, run.weight, run.italic)
      var attrs = attributes(face, run.letter_spacing, run.line_height, alignment: alignment,
                             direction: runs.direction == 1 ? .rightToLeft : .leftToRight)
      attrs[.foregroundColor] = bakeColor(run.argb)
      if run.text_decoration & 1 != 0 { attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue }
      if run.text_decoration & 2 != 0 { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
      output.append(NSAttributedString(
        string: BakeVNextPayloads.string(run.text_ptr, run.text_len), attributes: attrs
      ))
    }
    box.insets = padding
    box.label.numberOfLines = Int(runs.max_lines)
    box.label.lineBreakMode = runs.text_overflow == 1 ? .byTruncatingTail : .byWordWrapping
    box.label.attributedText = output
    box.setNeedsLayout()
  }
}
#endif
