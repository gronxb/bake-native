import SwiftUI

enum SUIEnums {
  static func horizontal(_ s: String?) -> HorizontalAlignment {
    switch s { case "leading": .leading; case "trailing": .trailing; default: .center }
  }
  static func vertical(_ s: String?) -> VerticalAlignment {
    switch s { case "top": .top; case "bottom": .bottom; case "firstTextBaseline": .firstTextBaseline; case "lastTextBaseline": .lastTextBaseline; default: .center }
  }
  static func alignment(_ s: String?) -> Alignment {
    switch s {
    case "topLeading": .topLeading; case "top": .top; case "topTrailing": .topTrailing
    case "leading": .leading; case "trailing": .trailing
    case "bottomLeading": .bottomLeading; case "bottom": .bottom; case "bottomTrailing": .bottomTrailing
    default: .center
    }
  }
}

enum SUIColor {
  /// SwiftUI's semantic and system colors by name, else any CSS color.
  static func parse(_ s: String) -> Color? {
    switch s {
    case "primary": return .primary
    case "secondary": return .secondary
    case "accentColor", "accent": return .accentColor
    case "red": return .red
    case "orange": return .orange
    case "yellow": return .yellow
    case "green": return .green
    case "mint": return .mint
    case "teal": return .teal
    case "cyan": return .cyan
    case "blue": return .blue
    case "indigo": return .indigo
    case "purple": return .purple
    case "pink": return .pink
    case "brown": return .brown
    case "white": return .white
    case "black": return .black
    case "gray", "grey": return .gray
    case "clear", "transparent": return .clear
    default:
      guard let c = SUICSSColor.parse(s) else { return nil }
      return Color(.sRGB, red: c.r, green: c.g, blue: c.b, opacity: c.a)
    }
  }
}
