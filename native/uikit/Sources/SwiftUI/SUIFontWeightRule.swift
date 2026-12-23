/// Which weight wins when `.bold()` and a numeric weight stand around the same text. SwiftUI answers this
/// differently for each kind of font, so the kind is only asked for where the font is known.
struct SUIFontWeightRule: Equatable {
  enum Kind: CaseIterable {
    case system
    /// Found by its name among the fonts that iOS has or the app registered.
    case installed
    /// From a file of the root's bundle.
    case bundle
  }

  /// The innermost numeric weight, on the CSS scale.
  private(set) var number: Int?
  /// `.bold()` stands inside `number`, or there is no number. A `.bold()` around a number never counts.
  private(set) var bold = false

  /// These two are called from the outermost modifier inwards.
  mutating func addNumber(_ css: Int) {
    number = css
    bold = false
  }

  mutating func addBold() { bold = true }

  /// What a font of this kind draws. If `bold` is still set, it is applied after `number`.
  func resolved(for kind: Kind) -> SUIFontWeightRule {
    switch kind {
    case .system:
      // A number always wins.
      return SUIFontWeightRule(number: number, bold: bold && number == nil)
    case .installed:
      // Bold wins unless the face for the number is bold already. Only SwiftUI knows that face.
      return self
    case .bundle:
      // The same, on the CSS scale: from 600 a face counts as bold.
      return SUIFontWeightRule(number: bold && (number ?? 0) < 600 ? 700 : number)
    }
  }
}
