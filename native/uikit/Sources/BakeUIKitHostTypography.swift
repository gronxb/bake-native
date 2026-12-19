#if canImport(UIKit)
import CBakeNativeRust
import CoreFoundation
import CoreText
import Foundation
import UIKit

extension BakeUIKitHost {

  // MARK: - Styled Text & CSS Extras

  /// Measures text in the default UIKit font (with optional `italic` and `font-variant-numeric`),
  /// caching both full-text and single-line advance results keyed by `fontVariantNumeric`.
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
    let cacheKey = TextMeasureKey(
      text: s,
      sizeBits: fontSize.bitPattern,
      weight: weight,
      italic: italic,
      maxLines: maxLines,
      maxWBits: isBoundedW ? maxW.bitPattern : 0xFFFF_FFFF,
      fontVariantNumeric: numericBits
    )
    if let cached = textMeasureCache[cacheKey] {
      return (cached.w, cached.h)
    }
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
      let slKey = SingleLineMeasureKey(
        text: p,
        sizeBits: fontSize.bitPattern,
        weight: weight,
        italic: italic,
        fontVariantNumeric: numericBits
      )
      var attr: CFAttributedString?
      let singleW: CGFloat
      if let cached = singleLineWidthCache[slKey] {
        singleW = cached
      } else {
        let a = CFAttributedStringCreate(nil, p as CFString, ctAttrs)!
        attr = a
        let advance = BakeTextMeasure.advance(CTLineCreateWithAttributedString(a))
        singleW = CGFloat(BakeTextMeasure.width(advance: advance, scale: scale))
        if singleLineWidthCache.count >= 4096 {
          singleLineWidthCache.removeAll(keepingCapacity: true)
        }
        singleLineWidthCache[slKey] = singleW
      }
      guard let limitW, Float(singleW) > limitW else { return (singleW, 1, false) }
      if limitW <= 0.5 { return (0, 1, false) }
      if lineBudget == 1 { return (CGFloat(limitW), 1, false) }
      let a = attr ?? CFAttributedStringCreate(nil, p as CFString, ctAttrs)!
      let ts = CTTypesetterCreateWithAttributedString(a)
      let total = (p as NSString).length
      var start = 0
      var count = 0
      while start < total {
        let n = CTTypesetterSuggestLineBreak(ts, start, Double(limitW))
        if n <= 0 { break }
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
    let fw = Float(measuredW)
    let fh = Float(clampedH)
    if textMeasureCache.count >= 4096 {
      textMeasureCache.removeAll(keepingCapacity: true)
    }
    textMeasureCache[cacheKey] = TextMeasureVal(w: fw, h: fh)
    return (fw, fh)
  }

  func installDocumentHooks(doc: OpaquePointer) {
    let metrics: BakeNativeFontMetrics = { ctx, size, weight, ascent, descent, height in
      MainActor.assumeIsolated {
        guard let ctx, let ascent, let descent, let height else { return 0 }
        let services = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let font = bakeFont(size: CGFloat(size), weight: weight)
        let m = BakeTextMeasure.metrics(font as CTFont, scale: Double(services.textScale))
        ascent.pointee = Float(m.ascent)
        descent.pointee = Float(m.descent)
        height.pointee = Float(m.normalLineHeight)
        return 1
      }
    }
    let motion: BakeNativeMotionEnd = { ctx, node, animation, name, count, elapsed in
      MainActor.assumeIsolated {
        guard let ctx, let node else { return }
        let services = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        guard let binding = services.handlerBinding(node) else { return }
        let event = animation != 0 ? "animationend" : "transitionend"
        services.pendingMotionEnds.append((binding, event, elapsed, BakeHostPayloads.string(name, count)))
      }
    }
    bake_native_doc_set_hooks(doc, Unmanaged.passUnretained(self).toOpaque(), metrics, motion, Self.backgroundImageHook)
    installStyledTextCallbacks(doc: doc)
  }

  private func installStyledTextCallbacks(doc: OpaquePointer) {
    let measureCb: bake_apple_styled_measure_fn = { ctx, famPtr, famLen, textPtr, textLen, fontSize, weight, italic, maxLines, maxW, fontVariantNumeric, outW, outH in
      MainActor.assumeIsolated {
        let famCSV = BakeCStringWriter.decodeUTF8(famPtr, length: famLen)
        let numericBits = fontVariantNumeric & BakeFontVariantNumeric.supportedMask
        guard !famCSV.isEmpty || numericBits != 0 else { return false }
        let text = BakeCStringWriter.decodeUTF8(textPtr, length: textLen)
        let host = ctx.map { Unmanaged<BakeUIKitHost>.fromOpaque($0).takeUnretainedValue() }
        let scale = Double(host?.textScale ?? UIScreen.main.scale)
        let fallback = bakeFont(
          size: CGFloat(fontSize),
          weight: weight,
          italic: italic != 0,
          fontVariantNumeric: numericBits
        ) as CTFont
        if !famCSV.isEmpty,
           let (w, h) = BakeFontFaceRegistry.shared.measureStyledText(
             familiesCSV: famCSV,
             text: text,
             fontSize: CGFloat(fontSize),
             weight: weight,
             italic: italic != 0,
             maxLines: Int(maxLines),
             maxW: maxW,
             scale: scale,
             defaultFamily: BakeFontRegistry.defaultFamily,
             fallbackFont: fallback,
             fontVariantNumeric: numericBits
           ) {
          outW?.pointee = w
          outH?.pointee = h
          return true
        }
        if numericBits != 0, let host {
          let (w, h) = host.measureDefaultFontText(
            text,
            fontSize: fontSize,
            weight: weight,
            italic: italic != 0,
            maxLines: maxLines,
            maxW: maxW,
            fontVariantNumeric: numericBits
          )
          outW?.pointee = w
          outH?.pointee = h
          return true
        }
        return false
      }
    }

    let metricsCb: bake_apple_styled_metrics_fn = { ctx, famPtr, famLen, fontSize, weight, italic, outAscent, outDescent, outNormalLH in
      MainActor.assumeIsolated {
        guard let famPtr, famLen > 0, let outAscent, let outDescent, let outNormalLH else { return false }
        let famCSV = BakeCStringWriter.decodeUTF8(famPtr, length: famLen)
        guard BakeFontFaceRegistry.shared.hasCustomMatch(
          familiesCSV: famCSV,
          defaultFamily: BakeFontRegistry.defaultFamily,
          text: nil
        ) else { return false }
        let host = ctx.map { Unmanaged<BakeUIKitHost>.fromOpaque($0).takeUnretainedValue() }
        let scale = Double(host?.textScale ?? UIScreen.main.scale)
        let fallback = bakeFont(size: CGFloat(fontSize), weight: weight, italic: italic != 0) as CTFont
        guard let first = BakeFontFaceRegistry.shared.firstAvailableFont(
          familiesCSV: famCSV,
          size: CGFloat(fontSize),
          weight: weight,
          italic: italic != 0,
          synthesis: 0,
          fallbackFont: fallback
        ) else { return false }
        let m = BakeTextMeasure.metrics(first.font, scale: scale)
        outAscent.pointee = Float(m.ascent)
        outDescent.pointee = Float(m.descent)
        outNormalLH.pointee = Float(m.normalLineHeight)
        return true
      }
    }

    bake_native_doc_install_styled_text(doc, measureCb, metricsCb)
  }
}
#endif
