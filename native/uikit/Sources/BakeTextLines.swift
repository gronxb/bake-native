import CoreText
import Foundation

/// The number of lines of a text, with everything that it depends on.
struct BakeCountedLines {
  struct Text: Equatable {
    let value: NSAttributedString
    let letterSpacing: Float
    let width: CGFloat
    let scale: Double
    /// Where the count ends.
    let most: Int
  }

  let text: Text
  let count: Int
}

/// Reuse only the immutable paragraph. Each box still fits, clamps and aligns it at its own size.
@MainActor
final class BakeTextLines {
  static let shared = BakeTextLines()

  @MainActor
  final class Paragraph {
    let typesetter: CTTypesetter
    private let length: Int
    private(set) lazy var line = CTTypesetterCreateLine(typesetter, CFRange(location: 0, length: length))

    init(_ value: NSAttributedString) {
      let source = NSMutableAttributedString(attributedString: value)
      let count = source.length
      length = count
      source.addAttribute(
        NSAttributedString.Key(kCTForegroundColorFromContextAttributeName as String),
        value: true, range: NSRange(location: 0, length: count)
      )
      typesetter = CTTypesetterCreateWithAttributedString(source)
    }
  }

  private struct Key: Hashable {
    let value: NSAttributedString
    let scale: Double

    func hash(into hasher: inout Hasher) {
      hasher.combine(value.string)
      hasher.combine(scale)
    }
  }

  private var entries: [Key: Paragraph] = [:]
  private(set) var shapeCount = 0
  /// How often the lines of a text were counted for the room below its box.
  var countedTexts = 0

  func clear() {
    entries.removeAll(keepingCapacity: true)
  }

  func paragraph(_ value: NSAttributedString, scale: Double) -> Paragraph {
    // The face registry may hand us a mutable attributed string. Snapshot it before storing.
    let key = Key(value: value, scale: scale)
    if let hit = entries[key] { return hit }
    let paragraph = Paragraph(value)
    shapeCount &+= 1
    if value.length <= 1024 {
      if entries.count >= 128 { clear() }
      entries[Key(value: NSAttributedString(attributedString: value), scale: scale)] = paragraph
    }
    return paragraph
  }
}
