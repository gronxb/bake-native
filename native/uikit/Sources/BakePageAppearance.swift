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

  init(pageIsDark: Bool, systemIsDark: Bool) {
    self = pageIsDark ? .dark : systemIsDark ? .light : .system
  }

  /// Over a background the header sets itself. The bar's own traits may be others than the page's
  /// when the host fixed a style on one controller, so its defaults are never relied on here.
  init(headerIsDark: Bool) { self = headerIsDark ? .dark : .light }

  var foreground: UIColor? {
    switch self {
    case .system: nil
    case .light: .black
    case .dark: .white
    }
  }

  /// `style` as this bar draws it. UIKit resolves an adaptive material with the bar's traits, which
  /// are the system's.
  func material(_ style: UIBlurEffect.Style) -> UIBlurEffect.Style {
    guard self != .system else { return style }
    let isDark = self == .dark
    switch style {
    case .systemUltraThinMaterial: return isDark ? .systemUltraThinMaterialDark : .systemUltraThinMaterialLight
    case .systemThinMaterial: return isDark ? .systemThinMaterialDark : .systemThinMaterialLight
    case .systemMaterial: return isDark ? .systemMaterialDark : .systemMaterialLight
    case .systemThickMaterial: return isDark ? .systemThickMaterialDark : .systemThickMaterialLight
    case .systemChromeMaterial, .regular, .prominent:
      return isDark ? .systemChromeMaterialDark : .systemChromeMaterialLight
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
    guard self != .system else { return }
    appearance.backgroundEffect = UIBlurEffect(style: material(.systemChromeMaterial))
    let traits = UITraitCollection(userInterfaceStyle: self == .dark ? .dark : .light)
    appearance.shadowColor = UIColor.separator.resolvedColor(with: traits)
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

/// The core's answers about the pages on screen, each kept until the document says that it may have
/// changed. A commit that changes nothing here costs a comparison of two numbers.
struct BakePageLooks {
  private struct Kept {
    let page: OpaquePointer?
    let bar: UInt32
    let window: UInt32
    let look: bake_page_look
  }

  private var version: UInt64 = 0
  private var kept: [Kept] = []

  /// `bar` nil: only the page matters, so an answer for any bar over it will do. `window`: the color behind it.
  mutating func look(
    of page: OpaquePointer?, bar: UInt32?, window: UInt32, version now: UInt64, ask: (UInt32) -> bake_page_look
  ) -> bake_page_look {
    if version != now {
      version = now
      kept.removeAll(keepingCapacity: true)
    }
    if let known = kept.first(where: { $0.page == page && $0.window == window && (bar == nil || $0.bar == bar) }) {
      return known.look
    }
    let look = ask(bar ?? 0)
    kept.append(Kept(page: page, bar: bar ?? 0, window: window, look: look))
    return look
  }
}

/// Whose color the root view's background is: this view's, which paints its page's color or the
/// canvas there, or the host app's. The host's is kept while a painted one is over it.
struct BakeRootBackground {
  private var painted: UIColor?
  private var isPainted = false
  /// `.some(nil)`: the host took the color away.
  private var covered: UIColor??

  init() {}

  /// A new view, which paints `color` before the host gave one.
  init(painted color: UIColor?) {
    painted = color
    isPainted = true
  }

  /// The color the host gave, while the view has `now`. `.none`: it gave none. `.some(nil)`: it took it away.
  func hosts(_ now: UIColor?) -> UIColor?? {
    isPainted && now == painted ? covered : .some(now)
  }

  /// The view paints `color` in place of `before`.
  mutating func painted(_ color: UIColor?, over before: UIColor?) {
    covered = hosts(before)
    painted = color
    isPainted = true
  }

  /// The host's color shows again. The answer is the color for the view, `now` where the host gave none.
  mutating func uncovered(from now: UIColor?) -> UIColor? {
    guard let given = hosts(now) else { return now }
    self = BakeRootBackground()
    return given
  }
}

/// How the bars over one page look.
struct BakeBarLook {
  var style: BakeBarStyle
  var pageIsDark: Bool
  /// The opaque color behind the page. 0: the one the host app gave the root view.
  var pageArgb: UInt32
  /// The status bar lies over the header's own background, or over an opaque bar the host styled, or
  /// over the page. A bar lower in the window is not behind it.
  var statusBarIsDark: Bool
}

extension BakeNativeRootView {
  /// What the core says about `page` (nil: the root's own page) and a bar of this color over it.
  func pageLook(_ page: UIView?, bar: UIColor?) -> bake_page_look {
    guard let doc else { return bake_page_look() }
    let node = page.flatMap { host.findNode(for: $0) }
    let window = hostsArgb
    return pageLooks.look(of: node, bar: bar.map(bakeArgb), window: window, version: doc.pageLookVersion) { bar in
      pageLookCalls += 1
      return doc.use { core in bake_native_doc_page_look(core, node, bar, window) }
    }
  }

  /// The color the host app gave this view, which shows where a page has none. 0: it gave none, and the canvas does.
  private var hostsArgb: UInt32 {
    guard let hosts = hostsBackground else { return 0 }
    // In the host's mode: a dark page gives this view dark traits of its own.
    let traits = UITraitCollection(userInterfaceStyle: systemIsDark ? .dark : .light)
    return bakeArgb(hosts.resolvedColor(with: traits))
  }

  /// The color the host app gave this view, also while the page's own is painted over it. nil: it gave
  /// none. One that took it away gets the system's: without any, the page below shows through in a push.
  var hostsBackground: UIColor? {
    background.hosts(backgroundColor).map { $0 ?? .systemBackground }
  }

  /// Whether text over `page` (nil: the root's own page) needs light colors. Core decides; `bar` is
  /// the background of the bar the text is in.
  func pageIsDark(_ page: UIView? = nil, bar: UIColor? = nil) -> Bool {
    let look = pageLook(page, bar: bar)
    return bar == nil ? look.page_is_dark : look.bar_is_dark
  }

  /// The mode the page was told, without a walk to the window on every commit.
  private var systemIsDark: Bool { lastEnvDark.map { $0 == 1 } ?? (environmentUserInterfaceStyle() == .dark) }

  /// What this view presents over its page looks like the page in front, not like the system.
  var presentedStyle: UIUserInterfaceStyle { pageIsDark(screenStack?.frontPage?.pageView) ? .dark : .light }

  func barStyle(over page: UIView? = nil, spec: BakeHeaderSpec? = nil) -> BakeBarStyle {
    if let own = spec?.ownBackground { return BakeBarStyle(headerIsDark: pageIsDark(page, bar: own)) }
    return BakeBarStyle(pageIsDark: pageIsDark(page), systemIsDark: systemIsDark)
  }

  /// `page` got a screen of its own: it no longer answers for the root's page.
  func setOnOwnScreen(_ page: UIView) {
    if let node = host.findNode(for: page) { bake_native_node_set_on_own_screen(node) }
  }

  /// The bars over `page` on `screen`. Only for a caller whose inputs changed (`BakeBarInputs`): it
  /// reads the host's bar. `pushBar` is the bar a page gets before it is pushed.
  func barLook(
    over page: UIView?, spec: BakeHeaderSpec?, on screen: UIViewController?, in pushBar: UINavigationBar?
  ) -> BakeBarLook {
    barLookCalls += 1
    let nav = screen?.navigationController
    let shown = spec?.hidden == true ? nil : pushBar ?? (nav?.isNavigationBarHidden == false ? nav?.navigationBar : nil)
    let bar = shown.flatMap { BakeHostBar.reachesWindowTop($0) ? $0 : nil }
    let own = spec?.ownBackground
    var hosts: UIColor?
    if own == nil, spec?.stylesBar != true, let bar, let screen {
      hosts = BakeHostBar.opaqueColor(screen.navigationItem, in: bar)
    }
    let look = pageLook(page, bar: own ?? hosts)
    let style = own == nil
      ? BakeBarStyle(pageIsDark: look.page_is_dark, systemIsDark: systemIsDark) : BakeBarStyle(headerIsDark: look.bar_is_dark)
    // Also for a host that opted in: a page that needs no look of its own leaves the host's bar.
    let barIsSeen = bar != nil && (own != nil || !syncsHostSystemChrome || style == .system)
    return BakeBarLook(
      style: style, pageIsDark: look.page_is_dark, pageArgb: argbBehind(look),
      statusBarIsDark: barIsSeen ? look.bar_is_dark : look.page_is_dark
    )
  }

  /// The page's own color. A page without one shows the document's canvas, never the root's page.
  func argbBehind(_ look: bake_page_look) -> UInt32 {
    if look.page_argb != 0 { return look.page_argb }
    guard hostsBackground == nil, let doc else { return 0 }
    return doc.use { core in bake_native_doc_canvas_argb(core) }
  }

  /// The buttons' color the host app chose. A dark page has its own on a host that opted in.
  func hostTint(of bar: UINavigationBar?, over style: BakeBarStyle) -> UIColor? {
    syncsHostSystemChrome && style == .dark ? nil : BakeHostBar.hostTint(of: bar)
  }

  /// The tint a host that opted in gets on its shared bar.
  func syncedTint(_ style: BakeBarStyle, barVisible: Bool = true) -> UIColor? {
    syncsHostSystemChrome && style == .dark && barVisible ? .white : nil
  }

  /// The parts all pages share follow the page in front. `ownScreen` is the host's controller when
  /// this root is its screen.
  func syncSharedBars(front: BakePageController?, ownScreen: UIViewController?) {
    let page = front?.pageView
    let isDark: Bool
    if let front {
      // The page worked it out for its own bar already.
      isDark = front.look?.statusBarIsDark ?? pageIsDark(page)
    } else {
      let header = isHostingExternalHeader ? observedHeaderView?.spec : nil
      isDark = barLook(over: nil, spec: header, on: ownScreen, in: nil).statusBarIsDark
    }
    if let tabBar = pinnedTabBar { tabBar.follow(pageIsDark: pageIsDark(page, bar: tabBar.barColor)) }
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

  /// The title's color where this kit draws the header itself. UIKit's bar gets the same through its appearance.
  func titleColor(over style: BakeBarStyle) -> UIColor { titleColor ?? style.foreground ?? .label }

  func subtitleColor(over style: BakeBarStyle) -> UIColor {
    (titleColor ?? style.foreground)?.withAlphaComponent(0.75) ?? .secondaryLabel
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
