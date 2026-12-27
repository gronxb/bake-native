#if canImport(UIKit)
import CBakeNativeRust
import CoreFoundation
import CoreText
import Foundation
import UIKit

extension BakeUIKitHost {

  // MARK: - Styled Text

  /// Rust caches layout results, including numeric features and device scale.
  func measureDefaultFontText(
    _ s: String,
    fontSize: Float,
    weight: UInt16,
    italic: Bool,
    maxLines: UInt8,
    maxW: Float,
    fontVariantNumeric: UInt8
  ) -> (Float, Float) {
    let numericBits = fontVariantNumeric & BakeFontVariantNumeric.supportedMask
    let isBoundedW = maxW.isFinite && maxW >= 0
    let (font, ctAttrs) = bakeCTFontAttrs(
      size: CGFloat(fontSize),
      weight: weight,
      italic: italic,
      fontVariantNumeric: numericBits
    )
    let scale = Double(textScale)
    let lineH = CGFloat(BakeTextMeasure.lineHeight(font as CTFont, scale: scale))
    let limitW: Float? = isBoundedW ? maxW : nil

    @MainActor func paragraph(_ p: String, lineBudget: Int) -> (w: CGFloat, lines: Int, wrapped: Bool) {
      if p.isEmpty { return (0, 1, false) }
      let a = CFAttributedStringCreate(nil, p as CFString, ctAttrs)!
      let shaped = BakeTextLines.shared.paragraph(a as NSAttributedString, scale: scale)
      let advance = BakeTextMeasure.advance(shaped.line)
      let singleW = CGFloat(BakeTextMeasure.width(advance: advance, scale: scale))
      guard let limitW, Float(singleW) > limitW else { return (singleW, 1, false) }
      if lineBudget == 1 { return (CGFloat(limitW), 1, false) }
      let ts = shaped.typesetter
      let total = (p as NSString).length
      var start = 0
      var count = 0
      while start < total {
        let n = BakeTextLayoutLogic.lineLength(ts, of: p as NSString, from: start, width: Double(limitW))
        count += 1
        if lineBudget > 0 && count >= lineBudget { break }
        start += n
      }
      count = max(1, count)
      return (count > 1 ? CGFloat(limitW) : min(singleW, CGFloat(limitW)), count, count > 1)
    }

    var measuredW: CGFloat = 0
    var lineCount = 0
    if s.isEmpty {
      lineCount = 1
    } else if !s.utf8.contains(0x0A) && !s.utf8.contains(0x0D) {
      let r = paragraph(s, lineBudget: Int(maxLines))
      measuredW = r.w
      lineCount = r.lines
    } else {
      let paragraphs = s.replacingOccurrences(of: "\r\n", with: "\n")
        .split(separator: "\n", omittingEmptySubsequences: false)
        .flatMap { $0.split(separator: "\r", omittingEmptySubsequences: false) }
      var wrapped = false
      for p in paragraphs {
        let budget = maxLines > 0 ? Int(maxLines) - lineCount : 0
        if maxLines > 0 && budget <= 0 { break }
        let r = paragraph(String(p), lineBudget: budget)
        measuredW = max(measuredW, r.w)
        lineCount += r.lines
        wrapped = wrapped || r.wrapped
      }
      if wrapped, let limitW { measuredW = CGFloat(limitW) }
    }
    let clampedH = lineH * CGFloat(max(1, lineCount))
    return (Float(measuredW), Float(clampedH))
  }

  /// The advances of 'x' and '0'. Unrounded, unlike a measured line's (`BakeTextMeasure.width`):
  /// a text field multiplies them by its `size`.
  func charAdvances(familiesCSV: String, fontSize: Float, weight: UInt16, italic: Bool) -> (Float, Float) {
    let (font, attrs) = bakeCTFontAttrs(size: CGFloat(fontSize), weight: weight, italic: italic)
    @MainActor func advance(_ ch: String) -> Float {
      let styled = BakeBundleFonts.current.buildAttributedString(
        text: ch, familiesCSV: "", size: CGFloat(fontSize), weight: weight, italic: italic,
        synthesis: 0, fallbackFont: font as CTFont
      )
      let text = styled.map { $0.attributed as CFAttributedString }
        ?? CFAttributedStringCreate(nil, ch as CFString, attrs)!
      return Float(BakeTextMeasure.advance(CTLineCreateWithAttributedString(text)))
    }
    return (advance("x"), advance("0"))
  }

  /// The advances of the units of `word`, from the line that its measure has just shaped: the attributes are
  /// the ones of `measureStyledText` and `measureDefaultFontText`, so `BakeTextLines` still has it.
  func addWordAdvances(
    _ word: String, familiesCSV: String, fontSize: Float, weight: UInt16, italic: Bool, fontVariantNumeric: UInt8,
    to units: UnsafeMutableBufferPointer<Float>
  ) {
    let (font, attrs) = bakeCTFontAttrs(
      size: CGFloat(fontSize), weight: weight, italic: italic, fontVariantNumeric: fontVariantNumeric
    )
    let styled = familiesCSV.isEmpty ? nil : BakeBundleFonts.current.buildAttributedString(
      text: word, familiesCSV: familiesCSV, size: CGFloat(fontSize), weight: weight, italic: italic,
      synthesis: 0, fallbackFont: font as CTFont, fontVariantNumeric: fontVariantNumeric
    )?.attributed
    let text: NSAttributedString = styled ?? CFAttributedStringCreate(nil, word as CFString, attrs)! as NSAttributedString
    BakeTextMeasure.addAdvances(of: BakeTextLines.shared.paragraph(text, scale: Double(textScale)).line, to: units)
  }

  /// The "…" a cut line ends in, as `BakeText` draws it: the font's own glyph. As text, Core Text
  /// can take another one for the script, with another width.
  func measureInsertedEllipsis(
    familiesCSV: String, fontSize: Float, weight: UInt16, italic: Bool, fontVariantNumeric: UInt8
  ) -> Float {
    let font = inlineEllipsisFont(
      familiesCSV: familiesCSV, size: CGFloat(fontSize), weight: weight, italic: italic,
      synthesis: 0, fontVariantNumeric: fontVariantNumeric
    )
    guard let ellipsis = BakeTextLayoutLogic.cmapEllipsisGlyph(for: font) else {
      return measureDefaultFontText(
        "…", fontSize: fontSize, weight: weight, italic: italic,
        maxLines: 1, maxW: .infinity, fontVariantNumeric: fontVariantNumeric
      ).0
    }
    return Float(BakeTextMeasure.width(advance: Double(ellipsis.advance), scale: Double(textScale)))
  }

  func installDocumentHooks(doc: BakeDocument) {
    let metrics: BakeNativeFontMetrics = { ctx, size, weight, ascent, descent, height in
      guard let host = BakeUIKitHost.documentHost(ctx), let ascent, let descent, let height else { return 0 }
      let m = MainActor.assumeIsolated {
        let font = bakeFont(size: CGFloat(size), weight: weight)
        return BakeTextMeasure.metrics(font as CTFont, scale: Double(host.textScale))
      }
      ascent.pointee = Float(m.ascent)
      descent.pointee = Float(m.descent)
      height.pointee = Float(m.normalLineHeight)
      return 1
    }
    let motion: BakeNativeMotionEnd = { ctx, node, animation, name, count, elapsed in
      guard let host = BakeUIKitHost.documentHost(ctx), let node else { return }
      let address = UInt(bitPattern: node)
      let property = BakeHostPayloads.string(name, count)
      MainActor.assumeIsolated {
        guard let node = OpaquePointer(bitPattern: address), let binding = host.handlerBinding(node) else { return }
        let event = animation != 0 ? "animationend" : "transitionend"
        host.pendingMotionEnds.append((binding, event, elapsed, property))
      }
    }
    doc.use { core in bake_native_doc_set_hooks(core, Unmanaged.passUnretained(self).toOpaque(), metrics, motion, Self.backgroundImageHook) }

    let measure: BakeNativeStyledMeasure = { ctx, family, count, bytes, len, size, weight, italic, lines, width, numeric, w, h in
      guard let ctx, let w, let h else { return false }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let names = BakeCStringWriter.decodeUTF8(family, length: count)
      let text = BakeCStringWriter.decodeUTF8(bytes, length: len)
      let bits = numeric & BakeFontVariantNumeric.supportedMask
      let result = MainActor.assumeIsolated { () -> (Float, Float) in
        if !names.isEmpty, let measured = BakeBundleFonts.current.measureStyledText(
          familiesCSV: names, text: text, fontSize: CGFloat(size), weight: weight,
          italic: italic != 0, maxLines: Int(lines), maxW: width, scale: Double(host.textScale),
          defaultFamily: BakeFontRegistry.defaultFamily,
          fallbackFont: bakeFont(size: CGFloat(size), weight: weight, italic: italic != 0, fontVariantNumeric: bits) as CTFont,
          fontVariantNumeric: bits
        ) { return measured }
        // A stack without a matching CSS face draws with the default font.
        // Shape it here too, so a declined styled request does not retry just
        // the first family through NSString.boundingRect.
        return host.measureDefaultFontText(
          text, fontSize: BakeFontRegistry.defaultFamily == nil ? size : size + 1, weight: weight, italic: italic != 0,
          maxLines: lines, maxW: width, fontVariantNumeric: bits
        )
      }
      (w.pointee, h.pointee) = result
      return true
    }
    let styledMetrics: BakeNativeStyledMetrics = { ctx, family, count, size, weight, italic, ascent, descent, height in
      guard let ctx, let ascent, let descent, let height else { return false }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let names = BakeCStringWriter.decodeUTF8(family, length: count)
      let result = MainActor.assumeIsolated { () -> (Float, Float, Float)? in
        let registry = BakeBundleFonts.current
        guard registry.hasCustomMatch(familiesCSV: names, defaultFamily: BakeFontRegistry.defaultFamily, text: nil),
              let first = registry.firstAvailableFont(
                familiesCSV: names, size: CGFloat(size), weight: weight, italic: italic != 0, synthesis: 0,
                fallbackFont: bakeFont(size: CGFloat(size), weight: weight, italic: italic != 0) as CTFont
              ) else { return nil }
        let m = BakeTextMeasure.metrics(first.font, scale: Double(host.textScale))
        return (Float(m.ascent), Float(m.descent), Float(m.normalLineHeight))
      }
      guard let result else { return false }
      (ascent.pointee, descent.pointee, height.pointee) = result
      return true
    }
    let advances: BakeNativeCharAdvances = { ctx, family, count, size, weight, italic, x, zero in
      guard let ctx, let x, let zero else { return false }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let names = BakeCStringWriter.decodeUTF8(family, length: count)
      let result = MainActor.assumeIsolated {
        host.charAdvances(familiesCSV: names, fontSize: size, weight: weight, italic: italic != 0)
      }
      (x.pointee, zero.pointee) = result
      return true
    }
    let ellipsisWidth: BakeNativeEllipsisWidth = { ctx, family, count, _, _, size, weight, italic, numeric, w in
      guard let ctx, let w else { return false }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let names = BakeCStringWriter.decodeUTF8(family, length: count)
      w.pointee = MainActor.assumeIsolated {
        host.measureInsertedEllipsis(
          familiesCSV: names, fontSize: size, weight: weight, italic: italic != 0,
          fontVariantNumeric: numeric & BakeFontVariantNumeric.supportedMask
        )
      }
      return true
    }
    styleContext = doc.use { core in bake_native_doc_set_styled_text_hooks(core, measure, styledMetrics, ellipsisWidth) }
    doc.use { core in bake_native_doc_set_char_advances_hook(core, styleContext, advances) }
    let wordAdvances: BakeNativeWordAdvances = { ctx, family, count, bytes, len, size, weight, italic, numeric, out, units in
      guard let ctx, let out else { return false }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let names = BakeCStringWriter.decodeUTF8(family, length: count)
      let word = BakeCStringWriter.decodeUTF8(bytes, length: len)
      let address = UInt(bitPattern: out)
      MainActor.assumeIsolated {
        host.addWordAdvances(
          word, familiesCSV: names, fontSize: size, weight: weight, italic: italic != 0,
          fontVariantNumeric: numeric & BakeFontVariantNumeric.supportedMask,
          to: UnsafeMutableBufferPointer(start: UnsafeMutablePointer(bitPattern: address), count: units)
        )
      }
      return true
    }
    doc.use { core in bake_native_doc_set_word_advances_hook(core, styleContext, wordAdvances) }
    let switchSize: BakeNativeSwitchSize = { width, height in
      guard let width, let height else { return false }
      let size = MainActor.assumeIsolated { BakeControlContainer.platformSwitchSize }
      width.pointee = Float(size.width)
      height.pointee = Float(size.height)
      return true
    }
    doc.use { core in bake_native_doc_set_switch_size_hook(core, switchSize) }
  }

  /// The document is gone, and with it the last reader of what it registered here.
  func documentWasFreed() {
    bake_native_style_free(styleContext)
    styleContext = nil
    fonts.close()
    pendingCommands.removeAll()
    pendingBindings.removeAll()
    handlerBindings.removeAll()
    viewToNode.removeAll()
  }
}
#endif
