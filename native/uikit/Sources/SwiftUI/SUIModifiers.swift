import SwiftUI
#if canImport(UIKit)
import UIKit
#else
import AppKit
#endif

/// Applies a node's `modifiers` (JSON from `@bake-native/core/swift-ui/modifiers.js`) in order, as
/// SwiftUI would chain them. Unknown modifiers are skipped (a newer JS package on an older
/// runtime still renders). `tag` is applied by the Picker / TabView that reads it.
@MainActor enum SUIModifiers {
  static func apply(_ mods: [SUIValue], to view: AnyView, node: SUINode, model: SUIModel) -> AnyView {
    var v = view
    for m in mods {
      guard let type = m["$type"]?.string else { continue }
      v = one(type, m, v, node: node, model: model)
    }
    return v
  }

  private static func cg(_ v: SUIValue?) -> CGFloat? { v?.number.map { CGFloat($0) } }

  private static func one(_ type: String, _ m: SUIValue, _ v: AnyView, node: SUINode, model: SUIModel) -> AnyView {
    switch type {
    case "padding":
      if let all = cg(m["all"]) { return AnyView(v.padding(all)) }
      if m["horizontal"] != nil || m["vertical"] != nil {
        return AnyView(v.padding(.horizontal, cg(m["horizontal"]) ?? 0).padding(.vertical, cg(m["vertical"]) ?? 0))
      }
      if m["top"] != nil || m["bottom"] != nil || m["leading"] != nil || m["trailing"] != nil {
        return AnyView(v.padding(EdgeInsets(top: cg(m["top"]) ?? 0, leading: cg(m["leading"]) ?? 0,
                                            bottom: cg(m["bottom"]) ?? 0, trailing: cg(m["trailing"]) ?? 0)))
      }
      return AnyView(v.padding())
    case "frame":
      func dim(_ k: String) -> CGFloat? { m[k]?.string == "infinity" ? .infinity : cg(m[k]) }
      let a = SUIEnums.alignment(m["alignment"]?.string)
      if m["minWidth"] != nil || m["maxWidth"] != nil || m["minHeight"] != nil || m["maxHeight"] != nil {
        return AnyView(v.frame(minWidth: dim("minWidth"), idealWidth: dim("width"), maxWidth: dim("maxWidth"),
                               minHeight: dim("minHeight"), idealHeight: dim("height"), maxHeight: dim("maxHeight"), alignment: a))
      }
      return AnyView(v.frame(width: dim("width"), height: dim("height"), alignment: a))
    case "background":
      guard let c = m["color"]?.string.flatMap(SUIColor.parse) else { return v }
      switch m["shape"] {
      case .string("capsule")?: return AnyView(v.background(c, in: Capsule()))
      case .string("circle")?: return AnyView(v.background(c, in: Circle()))
      case let s? where s["roundedRectangle"] != nil:
        return AnyView(v.background(c, in: RoundedRectangle(cornerRadius: cg(s["roundedRectangle"]) ?? 0, style: .continuous)))
      default: return AnyView(v.background(c))
      }
    case "foregroundStyle":
      if m["color"]?.string == "secondary" { return AnyView(v.foregroundStyle(.secondary)) }
      guard let c = m["color"]?.string.flatMap(SUIColor.parse) else { return v }
      return AnyView(v.foregroundStyle(c))
    case "listRowBackground":
      guard let c = m["color"]?.string.flatMap(SUIColor.parse) else { return v }
      return AnyView(v.listRowBackground(c))
    case "tint":
      guard let c = m["color"]?.string.flatMap(SUIColor.parse) else { return v }
      return AnyView(v.tint(c))
    case "font":
      if let style = m["textStyle"]?.string { return AnyView(v.font(textStyle(style))) }
      if let family = m["family"]?.string {
        let size = cg(m["size"]) ?? defaultFontSize
        let own = SUIBundleFont(fonts: model.fonts, family: family, weight: traitWeight(m["weight"]?.string), size: size)
        if own.face != nil { return AnyView(v.modifier(own)) }
        return AnyView(v.font(.custom(family, size: size)).fontWeight(weight(m["weight"]?.string)))
      }
      if let size = cg(m["size"]) {
        return AnyView(v.font(.system(size: size, weight: weight(m["weight"]?.string), design: design(m["design"]?.string))))
      }
      if let w = m["weight"]?.string { return AnyView(v.fontWeight(weight(w))) }
      if let d = m["design"]?.string, #available(iOS 16.1, macOS 13.0, *) { return AnyView(v.fontDesign(design(d))) }
      return v
    case "bold": return AnyView(v.bold())
    case "italic": return AnyView(v.italic())
    case "monospacedDigit": return AnyView(v.monospacedDigit())
    case "buttonStyle":
      return buttonStyle(m["style"]?.string, v)
    case "buttonBorderShape":
      let shape: ButtonBorderShape
      switch m["shape"]?.string {
      case "circle":
        if #available(iOS 17.0, macOS 14.0, *) { shape = .circle } else { shape = .automatic }
      case "capsule": shape = .capsule
      case "roundedRectangle": shape = .roundedRectangle
      default: shape = .automatic
      }
      return AnyView(v.buttonBorderShape(shape))
    case "controlSize":
      let size: ControlSize = switch m["size"]?.string {
      case "mini": .mini
      case "small": .small
      case "large": .large
      case "extraLarge": if #available(iOS 17.0, macOS 14.0, *) { .extraLarge } else { .large }
      default: .regular
      }
      return AnyView(v.controlSize(size))
    case "glassEffect":
      return glass(m, v)
    case "cornerRadius":
      return AnyView(v.clipShape(RoundedRectangle(cornerRadius: cg(m["radius"]) ?? 0, style: .continuous)))
    case "clipShape":
      switch m["shape"] {
      case .string("capsule")?: return AnyView(v.clipShape(Capsule()))
      case .string("circle")?: return AnyView(v.clipShape(Circle()))
      case .string("rectangle")?: return AnyView(v.clipShape(Rectangle()))
      case let s? where s["roundedRectangle"] != nil:
        return AnyView(v.clipShape(RoundedRectangle(cornerRadius: cg(s["roundedRectangle"]) ?? 0, style: .continuous)))
      default: return v
      }
    case "contentShape":
      return m["shape"]?.string == "rectangle" ? AnyView(v.contentShape(Rectangle())) : v
    case "opacity": return AnyView(v.opacity(m["value"]?.number ?? 1))
    case "shadow":
      let c = m["color"]?.string.flatMap(SUIColor.parse) ?? Color(.sRGB, white: 0, opacity: 0.33)
      return AnyView(v.shadow(color: c, radius: cg(m["radius"]) ?? 0, x: cg(m["x"]) ?? 0, y: cg(m["y"]) ?? 0))
    case "disabled": return AnyView(v.disabled(m["value"]?.bool ?? true))
    case "pickerStyle":
      switch m["style"]?.string {
      case "segmented": return AnyView(v.pickerStyle(.segmented))
      case "menu": return AnyView(v.pickerStyle(.menu))
      case "inline": return AnyView(v.pickerStyle(.inline))
      #if os(iOS)
      case "wheel": return AnyView(v.pickerStyle(.wheel))
      #endif
      case "palette": if #available(iOS 17.0, macOS 14.0, *) { return AnyView(v.pickerStyle(.palette)) }; return v
      default: return v
      }
    case "toggleStyle":
      switch m["style"]?.string {
      case "switch": return AnyView(v.toggleStyle(.switch))
      case "button": return AnyView(v.toggleStyle(.button))
      #if os(macOS)
      case "checkbox": return AnyView(v.toggleStyle(.checkbox))
      #endif
      default: return v
      }
    case "labelsHidden": return AnyView(v.labelsHidden())
    case "labelStyle":
      return m["style"]?.string == "iconOnly" ? AnyView(v.labelStyle(.iconOnly)) : v
    case "multilineTextAlignment":
      let a: TextAlignment = switch m["alignment"]?.string { case "center": .center; case "trailing": .trailing; default: .leading }
      return AnyView(v.multilineTextAlignment(a))
    case "lineLimit":
      let n = m["value"]?.number.map { Int($0) }
      if let n, m["reservesSpace"]?.bool == true { return AnyView(v.lineLimit(n, reservesSpace: true)) }
      return AnyView(v.lineLimit(n))
    case "accessibilityIdentifier": return AnyView(v.accessibilityIdentifier(m["value"]?.string ?? ""))
    case "accessibilityLabel":
      let label = m["value"]?.string ?? ""
      if node.groupsAccessibilityChildren {
        return AnyView(v.accessibilityElement(children: .contain).accessibilityLabel(label))
      }
      return AnyView(v.accessibilityLabel(label))
    case "kerning":
      guard let k = cg(m["value"]) else { return v }
      return AnyView(v.kerning(k))
    case "lineHeight":
      // CSS line-height: the extra space beyond the font's own line height (`fontSize` * 1.2)
      // between lines and, split, above and below the text.
      guard let h = cg(m["height"]) else { return v }
      let extra = max(0, h - (cg(m["fontSize"]) ?? 17) * 1.2)
      return AnyView(v.lineSpacing(extra).padding(.vertical, extra / 2))
    case "textFieldStyle":
      switch m["style"]?.string {
      case "roundedBorder": return AnyView(v.textFieldStyle(.roundedBorder))
      case "plain": return AnyView(v.textFieldStyle(.plain))
      default: return v
      }
    case "tag": return v
    case "presentationDetents":
      var set: Set<PresentationDetent> = []
      for d in m["detents"]?.array ?? [] {
        switch d {
        case .string("medium"): set.insert(.medium)
        case .string("large"): set.insert(.large)
        default:
          if let f = d["fraction"]?.number { set.insert(.fraction(f)) }
          if let h = cg(d["height"]) { set.insert(.height(h)) }
        }
      }
      return set.isEmpty ? v : AnyView(v.presentationDetents(set))
    case "presentationDragIndicator":
      let vis: Visibility = switch m["visibility"]?.string { case "visible": .visible; case "hidden": .hidden; default: .automatic }
      return AnyView(v.presentationDragIndicator(vis))
    case "presentationBackgroundInteraction":
      guard #available(iOS 16.4, macOS 13.3, *) else { return v }
      switch m["value"] {
      case .string("enabled")?: return AnyView(v.presentationBackgroundInteraction(.enabled))
      case .string("disabled")?: return AnyView(v.presentationBackgroundInteraction(.disabled))
      case let x? where x["upThrough"] != nil:
        let d: PresentationDetent = x["upThrough"]?.string == "large" ? .large : .medium
        return AnyView(v.presentationBackgroundInteraction(.enabled(upThrough: d)))
      default: return v
      }
    case "interactiveDismissDisabled": return AnyView(v.interactiveDismissDisabled(m["value"]?.bool ?? true))
    case "navigationTitle": return AnyView(v.navigationTitle(m["title"]?.string ?? ""))
    case "navigationBarTitleDisplayMode":
      #if os(iOS)
      let mode: NavigationBarItem.TitleDisplayMode = switch m["mode"]?.string { case "inline": .inline; case "large": .large; default: .automatic }
      return AnyView(v.navigationBarTitleDisplayMode(mode))
      #else
      return v
      #endif
    case "listStyle":
      switch m["style"]?.string {
      case "plain": return AnyView(v.listStyle(.plain))
      case "inset": return AnyView(v.listStyle(.inset))
      case "sidebar": return AnyView(v.listStyle(.sidebar))
      #if os(iOS)
      case "insetGrouped": return AnyView(v.listStyle(.insetGrouped))
      case "grouped": return AnyView(v.listStyle(.grouped))
      #endif
      default: return v
      }
    case "toolbarBackground":
      let bar = placement(m["bar"]?.string)
      switch m["value"]?.string {
      case "hidden": return AnyView(v.toolbarBackground(.hidden, for: bar))
      case "visible": return AnyView(v.toolbarBackground(.visible, for: bar))
      case "automatic", nil: return AnyView(v.toolbarBackground(.automatic, for: bar))
      case let c?:
        guard let color = SUIColor.parse(c) else { return v }
        return AnyView(v.toolbarBackground(color, for: bar).toolbarBackground(.visible, for: bar))
      }
    case "toolbarColorScheme":
      let scheme: ColorScheme? = switch m["scheme"]?.string { case "dark": .dark; case "light": .light; default: nil }
      return AnyView(v.toolbarColorScheme(scheme, for: placement(m["bar"]?.string)))
    case "toolbarVisibility":
      let vis: Visibility = switch m["visibility"]?.string { case "hidden": .hidden; case "visible": .visible; default: .automatic }
      return AnyView(v.toolbar(vis, for: placement(m["bar"]?.string)))
    case "environment":
      switch (m["key"]?.string, m["value"]?.string) {
      case ("colorScheme", "dark"): return AnyView(v.environment(\.colorScheme, .dark))
      case ("colorScheme", "light"): return AnyView(v.environment(\.colorScheme, .light))
      default: return v
      }
    case "ignoresSafeArea":
      let edges: Edge.Set = switch m["edges"]?.string { case "top": .top; case "bottom": .bottom; case "horizontal": .horizontal; case "vertical": .vertical; default: .all }
      return AnyView(v.ignoresSafeArea(.container, edges: edges))
    case "scrollContentBackground":
      let vis: Visibility = switch m["visibility"]?.string { case "visible": .visible; case "hidden": .hidden; default: .automatic }
      return AnyView(v.scrollContentBackground(vis))
    default:
      return v
    }
  }

  /// The bar a toolbar modifier targets.
  private static func placement(_ s: String?) -> ToolbarPlacement {
    #if os(iOS)
    switch s {
    case "tabBar": return .tabBar
    case "bottomBar": return .bottomBar
    case "automatic": return .automatic
    default: return .navigationBar
    }
    #else
    switch s {
    case "automatic": return .automatic
    default: return .windowToolbar
    }
    #endif
  }

  #if canImport(UIKit)
  private static var defaultFontSize: CGFloat { UIFont.preferredFont(forTextStyle: .body).pointSize }
  #else
  private static var defaultFontSize: CGFloat { NSFont.systemFontSize }
  #endif

  private static func textStyle(_ s: String) -> Font {
    switch s {
    case "largeTitle": .largeTitle
    case "title": .title
    case "title2": .title2
    case "title3": .title3
    case "headline": .headline
    case "subheadline": .subheadline
    case "callout": .callout
    case "footnote": .footnote
    case "caption": .caption
    case "caption2": .caption2
    default: .body
    }
  }

  private static func weight(_ s: String?) -> Font.Weight {
    switch s {
    case "ultraLight": .ultraLight
    case "thin": .thin
    case "light": .light
    case "medium": .medium
    case "semibold": .semibold
    case "bold": .bold
    case "heavy": .heavy
    case "black": .black
    default: .regular
    }
  }

  /// The same names on the scale of `kCTFontWeightTrait`.
  private static func traitWeight(_ s: String?) -> Double {
    switch s {
    case "ultraLight": -0.8
    case "thin": -0.6
    case "light": -0.4
    case "medium": 0.23
    case "semibold": 0.3
    case "bold": 0.4
    case "heavy": 0.56
    case "black": 0.62
    default: 0
    }
  }

  private static func design(_ s: String?) -> Font.Design {
    switch s { case "rounded": .rounded; case "monospaced": .monospaced; case "serif": .serif; default: .default }
  }

  private static func buttonStyle(_ s: String?, _ v: AnyView) -> AnyView {
    switch s {
    case "bordered": return AnyView(v.buttonStyle(.bordered))
    case "borderedProminent": return AnyView(v.buttonStyle(.borderedProminent))
    case "borderless": return AnyView(v.buttonStyle(.borderless))
    case "plain": return AnyView(v.buttonStyle(.plain))
    case "glass":
      if #available(iOS 26.0, macOS 26.0, *) { return AnyView(v.buttonStyle(.glass)) }
      return AnyView(v.buttonStyle(.bordered))
    case "glassProminent":
      if #available(iOS 26.0, macOS 26.0, *) { return AnyView(v.buttonStyle(.glassProminent)) }
      return AnyView(v.buttonStyle(.borderedProminent))
    default: return v
    }
  }

  private static func glass(_ m: SUIValue, _ v: AnyView) -> AnyView {
    guard #available(iOS 26.0, macOS 26.0, *) else {
      return AnyView(v.background(.ultraThinMaterial, in: Capsule()))
    }
    var g: Glass = m["glass"]?["variant"]?.string == "clear" ? .clear : .regular
    if let t = m["glass"]?["tint"]?.string.flatMap(SUIColor.parse) { g = g.tint(t) }
    if m["glass"]?["interactive"]?.bool == true { g = g.interactive() }
    switch m["shape"] {
    case .string("circle")?: return AnyView(v.glassEffect(g, in: Circle()))
    case .string("rectangle")?: return AnyView(v.glassEffect(g, in: Rectangle()))
    case let s? where s["roundedRectangle"] != nil:
      return AnyView(v.glassEffect(g, in: RoundedRectangle(cornerRadius: CGFloat(s["roundedRectangle"]?.number ?? 0), style: .continuous)))
    default: return AnyView(v.glassEffect(g, in: Capsule()))
    }
  }
}

/// A font of the root's bundle. `Font.custom` finds only fonts that the whole app can see. It grows with the
/// user's text size as `Font.custom(_:size:)` does.
private struct SUIBundleFont: ViewModifier {
  let fonts: BakeRootFonts
  let family: String
  let weight: Double
  @ScaledMetric private var size: CGFloat

  init(fonts: BakeRootFonts, family: String, weight: Double, size: CGFloat) {
    self.fonts = fonts
    self.family = family
    self.weight = weight
    _size = ScaledMetric(wrappedValue: size, relativeTo: .body)
  }

  @MainActor var face: BakeBundleFontFiles.Face? {
    let files = fonts.current.files
    return files.face(family: family, weight: weight) ?? files.face(named: family)
  }

  func body(content: Content) -> some View {
    content.font(face.flatMap { fonts.current.files.font($0, size: size) }.map { Font($0) })
  }
}
