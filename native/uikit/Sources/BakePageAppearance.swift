#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// The text and material of a navigation bar over a page. The bar is the host's and keeps the
/// system's traits, so a page that differs from them gets its colors as values.
enum BakeBarStyle {
  /// A light page in a light system: UIKit's defaults are right.
  case system
  case light
  case dark

  /// `screenIsDark`: the traits the bar gets from its screen.
  init(pageIsDark: Bool, screenIsDark: Bool) {
    self = pageIsDark ? .dark : screenIsDark ? .light : .system
  }

  var foreground: UIColor? {
    switch self {
    case .system: nil
    case .light: .black
    case .dark: .white
    }
  }

  var userInterfaceStyle: UIUserInterfaceStyle {
    switch self {
    case .system: .unspecified
    case .light: .light
    case .dark: .dark
    }
  }

  /// `style` as this bar draws it. UIKit resolves an adaptive material with the bar's traits, which
  /// are dark under a light page in a dark system.
  func material(_ style: UIBlurEffect.Style) -> UIBlurEffect.Style {
    guard self == .light else { return style }
    switch style {
    case .systemUltraThinMaterial: return .systemUltraThinMaterialLight
    case .systemThinMaterial: return .systemThinMaterialLight
    case .systemMaterial: return .systemMaterialLight
    case .systemThickMaterial: return .systemThickMaterialLight
    case .systemChromeMaterial, .regular, .prominent: return .systemChromeMaterialLight
    default: return style
    }
  }
}

extension BakeBarStyle {
  /// At scroll top no bar is drawn: the page's own background (including frame 0 from `.baked`)
  /// shows edge to edge, and an interactive swipe back slides without a seam.
  @MainActor
  func scrollEdgeAppearance(tint: UIColor? = nil) -> UINavigationBarAppearance {
    let appearance = UINavigationBarAppearance()
    appearance.configureWithTransparentBackground()
    appearance.shadowColor = .clear
    configureTextAndButtons(on: appearance, tint: tint)
    return appearance
  }

  /// UIKit's translucent material once the page is scrolled, never a flat color.
  @MainActor
  func standardAppearance(tint: UIColor? = nil) -> UINavigationBarAppearance {
    let appearance = UINavigationBarAppearance()
    appearance.configureWithDefaultBackground()
    configureMaterial(on: appearance)
    configureTextAndButtons(on: appearance, tint: tint)
    return appearance
  }

  @MainActor
  func configureMaterial(on appearance: UINavigationBarAppearance) {
    guard self == .light else { return }
    appearance.backgroundEffect = UIBlurEffect(style: material(.systemChromeMaterial))
    appearance.shadowColor = UIColor.separator.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light))
  }

  /// `tint` is the app's own color for the buttons and wins over the style's.
  @MainActor
  func configureTextAndButtons(on appearance: UINavigationBarAppearance, tint: UIColor? = nil) {
    guard let foreground else { return }
    appearance.titleTextAttributes[.foregroundColor] = foreground
    appearance.largeTitleTextAttributes[.foregroundColor] = foreground
    if self == .light, tint == nil {
      // Before iOS 26 a button has the bar's tint, which is readable on a light page.
      guard #available(iOS 26.0, *) else { return }
    }
    let color = tint ?? foreground
    let button = UIBarButtonItemAppearance()
    button.normal.titleTextAttributes = [.foregroundColor: color]
    appearance.buttonAppearance = button
    appearance.backButtonAppearance = button
    appearance.doneButtonAppearance = button
    // The back chevron takes the shared bar's tint, which stays the host's.
    if let chevron = UIImage(systemName: "chevron.backward")?.withTintColor(color, renderingMode: .alwaysOriginal) {
      appearance.setBackIndicatorImage(chevron, transitionMaskImage: chevron)
    }
  }
}

extension BakeNativeRootView {
  /// Whether text over `page` (nil: the root's own page) needs light colors. Core decides; `bar` is
  /// the app's own background of the bar the text is in.
  func pageIsDark(_ page: UIView? = nil, bar: UIColor? = nil) -> Bool {
    guard let doc else { return false }
    return bake_native_doc_page_is_dark(doc, page.flatMap { host.findNode(for: $0) }, bar.map(bakeArgb) ?? 0) != 0
  }

  /// The color (ARGB) behind `page` (nil: the root's own page). Core decides; a page without a
  /// background shows the document's canvas. Nil: the host app gave this view a color of its own,
  /// which stands as long as the page paints none.
  func pageBackground(of page: UIView? = nil, in doc: OpaquePointer) -> UInt32? {
    let argb = bake_native_doc_page_background_argb(doc, page.flatMap { host.findNode(for: $0) })
    if argb != 0 { return argb }
    return backgroundColor == paintedBackground ? bake_native_doc_canvas_argb(doc) : nil
  }

  func barStyle(over page: UIView? = nil, spec: BakeHeaderSpec? = nil) -> BakeBarStyle {
    let background = spec?.ownBackground
    let isDark = pageIsDark(page, bar: background)
    // A dark page makes its screen dark, and with it the default text of a light header.
    let screenIsDark = environmentUserInterfaceStyle() == .dark || (background != nil && !isDark && pageIsDark(page))
    return BakeBarStyle(pageIsDark: isDark, screenIsDark: screenIsDark)
  }

  /// `page` got a screen of its own: it no longer answers for the root's page.
  func setOnOwnScreen(_ page: UIView) {
    if let node = host.findNode(for: page) { bake_native_node_set_on_own_screen(node) }
  }

  /// Whether the status bar needs light text. It lies over the header's own background, or over an
  /// opaque bar the host styled, or over the page. A bar lower in the window is not behind it.
  func statusBarIsDark(
    over page: UIView?, spec: BakeHeaderSpec?, on screen: UIViewController?, in pushBar: UINavigationBar?
  ) -> Bool {
    let nav = screen?.navigationController
    guard spec?.hidden != true, let bar = pushBar ?? (nav?.isNavigationBarHidden == false ? nav?.navigationBar : nil),
          BakeHostBar.reachesWindowTop(bar)
    else { return pageIsDark(page) }
    var color = spec?.ownBackground
    // Also for a host that opted in: a page that needs no look of its own leaves the host's bar.
    if color == nil, let screen, spec?.stylesBar != true,
       !syncsHostSystemChrome || barStyle(over: page, spec: spec) == .system
    {
      color = BakeHostBar.opaqueColor(screen.navigationItem, in: bar)
    }
    return pageIsDark(page, bar: color)
  }

  /// The buttons' color the host app chose, unless it opted in to ours.
  func hostTint(of bar: UINavigationBar?) -> UIColor? {
    syncsHostSystemChrome ? nil : BakeHostBar.hostTint(of: bar)
  }

  /// The tint a host that opted in gets on its shared bar.
  func syncedTint(_ style: BakeBarStyle, barVisible: Bool = true) -> UIColor? {
    syncsHostSystemChrome && style == .dark && barVisible ? .white : nil
  }

  /// The parts all pages share follow the page in front.
  func syncSharedBarsToFrontPage() {
    let front = screenStack?.frontPage
    let page = front?.pageView
    if let tabBar = pinnedTabBar {
      tabBar.follow(pageIsDark: pageIsDark(page, bar: tabBar.barColor))
    }
    let ownScreen = isContainerMounted ? nil : hostViewController().flatMap { isScreenOf($0) ? $0 : nil }
    let header = front.map { $0.appliedSpec } ?? (isHostingExternalHeader ? observedHeaderView?.spec : nil)
    let isDark = statusBarIsDark(over: page, spec: header, on: front ?? ownScreen, in: nil)
    let style: UIStatusBarStyle = isDark ? .lightContent : .darkContent
    if preferredStatusBarStyle != style {
      preferredStatusBarStyle = style
      onPreferredChromeStyleChanged?()
    }
  }
}

extension BakeHeaderSpec {
  /// The background the app gave the bar; a transparent or hidden header draws none.
  var ownBackground: UIColor? { transparent || hidden ? nil : backgroundColor }

  /// Whether the header sets how the bar looks. One that does not leaves a bar the host styled alone.
  var stylesBar: Bool {
    transparent || backgroundColor != nil || blurEffect != nil || !shadowVisible || titleColor != nil
  }
}

/// The keyboard of a text field follows the page the field is in.
@MainActor
func bakeKeyboardAppearance(for field: UIView) -> UIKeyboardAppearance {
  var responder = field.next
  while let current = responder {
    if let page = current as? BakePageController, let isDark = page.pageIsDark { return isDark ? .dark : .light }
    if let root = current as? BakeNativeRootView { return root.pageIsDark() ? .dark : .light }
    responder = current.next
  }
  return .default
}

func bakeArgb(_ color: UIColor) -> UInt32 {
  var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
  guard color.getRed(&r, green: &g, blue: &b, alpha: &a) else { return 0 }
  let byte = { (value: CGFloat) in UInt32((min(max(value, 0), 1) * 255).rounded()) }
  return byte(a) << 24 | byte(r) << 16 | byte(g) << 8 | byte(b)
}
#endif
