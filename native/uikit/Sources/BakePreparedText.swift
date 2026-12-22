#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import UIKit

/// Prototype C. Keep the lines produced by measurement, including the empty
/// ones. The snapped position and clipping rectangle never select line ends.
@MainActor
final class BakePreparedText {
  static let shared = BakePreparedText()
  struct Key: Hashable {
    let text: String
    let face: String
    let size: CGFloat
    let scale: Double
    let numeric: UInt8

    init(_ text: String, _ font: CTFont, _ scale: Double, _ numeric: UInt8) {
      self.text = text
      face = CTFontCopyPostScriptName(font) as String
      size = CTFontGetSize(font)
      self.scale = scale
      self.numeric = numeric
    }
  }

  struct Entry {
    let key: Key
    let limit: Float
    let width: Float
    let lines: [CTLine]
  }
  private var recent: [Entry] = []
  private var next = 0
  private(set) var generation = 0

  func reset() {
    recent.removeAll(keepingCapacity: true)
    next = 0
    generation &+= 1
  }

  func record(_ key: Key, limit: Float, width: Float, lines: [CTLine]) {
    guard !lines.isEmpty else { return }
    let entry = Entry(key: key, limit: limit, width: width, lines: lines)
    if next == recent.count { recent.append(entry) } else { recent[next] = entry }
    next = (next + 1) % 128
    Probe514.measured += 1
  }

  func accept(_ key: Key, width: Float) -> [CTLine]? {
    var intrinsic: [CTLine]?
    var measured = false
    for i in recent.indices {
      let entry = recent[(next - i - 1 + recent.count) % recent.count]
      guard entry.key == key else { continue }
      measured = true
      if entry.limit == width { return entry.lines }
      if entry.width == width {
        if intrinsic == nil { intrinsic = entry.lines }
      }
    }
    if let intrinsic { return intrinsic }
    Probe514.finalPrepare += 1
    if measured { Probe514.afterMeasure += 1 }
    return nil
  }
}

@MainActor
extension BakeText {
  func acceptPreparedText(width: Float) {
    pickPreparedLines(width: width)
    overflowTextView?.setNeedsDisplay()
    refreshInkPadding()
  }

  /// While drawing, only the lines may change. The layer tree waits for the next layout.
  func acceptPreparedTextWhileDrawing() {
    pickPreparedLines(width: preparedWidth)
    inkIsStale = true
    DispatchQueue.main.async { [weak self] in self?.setNeedsLayout() }
  }

  private func pickPreparedLines(width: Float) {
    preparedWidth = width
    preparedLines = nil
    preparedFont = nil
    pendingRows = nil
    let cache = BakePreparedText.shared
    preparedGeneration = cache.generation
    guard width > 0, !hasInlinePaint, !hasStyledRuns, !rawText.isEmpty,
          let meta = lastMeta, meta.max_lines == 0, meta.letter_spacing == 0,
          let font, textAlignment != .justified else { return }
    let attrs: [NSAttributedString.Key: Any] = [.font: font]
    let built = makeCoreTextAttributedString(rawText, meta: meta, fallbackFont: font, baseAttrs: attrs)
    preparedFont = built.primaryFont
    let key = BakePreparedText.Key(rawText, built.primaryFont, textScale, fontVariantNumeric)
    if let picked = cache.accept(key, width: width) {
      preparedLines = picked
    } else {
      // Taffy can skip measurement when both axes are fixed.
      var lines: [CTLine] = []
      for part in rawText.split(separator: "\n", omittingEmptySubsequences: false) {
        let value = makeCoreTextAttributedString(String(part), meta: meta, fallbackFont: font, baseAttrs: attrs).attr
        let p = BakeTextLines.shared.paragraph(value, scale: textScale)
        if value.length == 0 { lines.append(p.line); continue }
        var start = 0
        while start < value.length {
          let count = CTTypesetterSuggestLineBreak(p.typesetter, start, Double(width))
          guard count > 0 else { break }
          lines.append(CTTypesetterCreateLine(p.typesetter, CFRange(location: start, length: count)))
          start += count
        }
      }
      preparedLines = lines
    }
    setNeedsDisplay()
  }
}
#endif
