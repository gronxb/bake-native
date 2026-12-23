import CoreText
import SwiftUI

// `Font.custom` finds only fonts that the whole app can see, and SwiftUI looks for a bold or italic face by name
// among them. So a font of the root's bundle is chosen here, with the weight and style that `.bold()`,
// `.italic()` and `.fontWeight()` ask for anywhere around or inside it. The environment carries both.

/// The weight and style that modifiers around a view ask for. The innermost one counts.
struct SUIFontTraits: Equatable {
  /// SwiftUI can draw the system font differently for `.bold()` and `.fontWeight(.bold)`.
  enum Weight: Equatable {
    case bold
    case css(Int)
  }

  var weight: Weight?
  var italic = false

  /// For a bundle font, where bold is 700 as in CSS.
  var cssWeight: Int? {
    switch weight {
    case .bold: 700
    case let .css(value): value
    case nil: nil
    }
  }

  /// For a font that SwiftUI finds itself.
  func apply(to font: Font) -> Font {
    let weighted = switch weight {
    case .bold: font.bold()
    case let .css(value): font.weight(Self.weight(css: value))
    case nil: font
    }
    return italic ? weighted.italic() : weighted
  }

  static func cssWeight(_ name: String) -> Int {
    switch name {
    case "ultraLight": 100
    case "thin": 200
    case "light": 300
    case "medium": 500
    case "semibold": 600
    case "bold": 700
    case "heavy": 800
    case "black": 900
    default: 400
    }
  }

  static func weight(_ name: String?) -> Font.Weight { weight(css: name.map(cssWeight) ?? 400) }

  static func weight(css: Int) -> Font.Weight {
    switch css {
    case 100: .ultraLight
    case 200: .thin
    case 300: .light
    case 500: .medium
    case 600: .semibold
    case 700: .bold
    case 800: .heavy
    case 900: .black
    default: .regular
    }
  }
}

/// The font around a view, from the outermost bundle font inwards.
enum SUIFontRequest {
  /// At the user's text size.
  case bundle(BakeRootFonts, family: String, weight: Int?, size: CGFloat)
  /// A font that SwiftUI finds itself, inside a bundle font.
  case other(Font)

  @MainActor func font(_ traits: SUIFontTraits) -> Font? {
    switch self {
    case let .bundle(fonts, family, weight, size):
      return fonts.current
        .bundleFont(named: family, size: size, weight: traits.cssWeight ?? weight, italic: traits.italic)
        .map { Font($0) }
    case let .other(font):
      return traits.apply(to: font)
    }
  }
}

private struct SUIFontTraitsKey: EnvironmentKey {
  static let defaultValue = SUIFontTraits()
}

private struct SUIFontRequestKey: EnvironmentKey {
  static let defaultValue: SUIFontRequest? = nil
}

private extension EnvironmentValues {
  var suiFontTraits: SUIFontTraits {
    get { self[SUIFontTraitsKey.self] }
    set { self[SUIFontTraitsKey.self] = newValue }
  }

  var suiFontRequest: SUIFontRequest? {
    get { self[SUIFontRequestKey.self] }
    set { self[SUIFontRequestKey.self] = newValue }
  }
}

private extension View {
  /// The font has the weight and style already, so SwiftUI must not add them to it. There is one chain for all
  /// traits: with a branch per weight, a view inside would lose its state when the weight changes.
  @MainActor func requestedFont(_ request: SUIFontRequest, _ traits: SUIFontTraits) -> some View {
    font(request.font(traits)).bold(false).italic(false).fontWeight(nil)
  }
}

/// `font({ family })` with a font of the root's bundle. It grows with the user's text size as
/// `Font.custom(_:size:)` does.
struct SUIBundleFont: ViewModifier {
  let fonts: BakeRootFonts
  let family: String
  let weight: Int?
  @ScaledMetric private var size: CGFloat
  @Environment(\.suiFontTraits) private var traits

  init(fonts: BakeRootFonts, family: String, weight: Int?, size: CGFloat) {
    self.fonts = fonts
    self.family = family
    self.weight = weight
    _size = ScaledMetric(wrappedValue: size, relativeTo: .body)
  }

  func body(content: Content) -> some View {
    let request = SUIFontRequest.bundle(fonts, family: family, weight: weight, size: size)
    content.environment(\.suiFontRequest, request).requestedFont(request, traits)
  }
}

/// `.bold()`, `.italic()` and `font({ weight })`.
struct SUIFontTrait: ViewModifier {
  enum Trait {
    case bold, italic
    case weight(String)
  }

  let trait: Trait
  @Environment(\.suiFontTraits) private var outer
  @Environment(\.suiFontRequest) private var request

  private var traits: SUIFontTraits {
    var traits = outer
    switch trait {
    case .bold: traits.weight = .bold
    case .italic: traits.italic = true
    case let .weight(name): traits.weight = .css(SUIFontTraits.cssWeight(name))
    }
    return traits
  }

  @ViewBuilder func body(content: Content) -> some View {
    let inner = content.environment(\.suiFontTraits, traits)
    if let request {
      inner.requestedFont(request, traits)
    } else {
      switch trait {
      case .bold: inner.bold()
      case .italic: inner.italic()
      case let .weight(name): inner.fontWeight(SUIFontTraits.weight(name))
      }
    }
  }
}

/// A font that SwiftUI finds itself. Inside a bundle font it gets the weight and style that were taken away there.
struct SUIOtherFont: ViewModifier {
  let font: Font
  /// A CSS weight that comes with the font and counts before those around it.
  var weight: Int?
  @Environment(\.suiFontTraits) private var outer
  @Environment(\.suiFontRequest) private var request

  private var traits: SUIFontTraits {
    var traits = outer
    if let weight { traits.weight = .css(weight) }
    return traits
  }

  @ViewBuilder func body(content: Content) -> some View {
    if request == nil {
      content.font(font)
    } else {
      let request = SUIFontRequest.other(font)
      content.environment(\.suiFontTraits, traits)
        .environment(\.suiFontRequest, request)
        .requestedFont(request, traits)
    }
  }
}
