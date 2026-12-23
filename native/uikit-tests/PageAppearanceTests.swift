#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Text and bars over a page are light or dark because the page is, not because the system is.
/// In order: the app's own header colours, the opaque colour behind the text, `color-scheme`.
///
/// The colours are read from the labels UIKit draws in the navigation bar, resolved with the
/// label's own traits, so a test does not depend on how the host sets them.
@MainActor
final class PageAppearanceTests: XCTestCase {
  private static let lightPage = "body { background-color: #f3f7f7 }"
  private static let darkPage = "body { background-color: #0b0e14 }"
  private static let saveButton = #","rightItems":[{"id":"save","title":"Save"}]"#

  // MARK: - <Header>

  func testAHeaderOverALightPageHasDarkTextInEitherSystemMode() async throws {
    for systemDark in [false, true] {
      for options in ["", #","largeTitle":true"#, #","transparent":true"#, #","shadowVisible":false"#] {
        let screen = try makeScreen(Self.lightPage, systemDark: systemDark, header: options)
        await screen.settle()
        try assertTitle("Page", in: screen, isDark: true, "header {\(options)}, system dark: \(systemDark)")
        screen.close()
      }
    }
  }

  /// Calibration: these are right today, so a red test beside them is not the probe's fault.
  func testAHeaderOverADarkPageHasLightTextInEitherSystemMode() async throws {
    for systemDark in [false, true] {
      for options in ["", #","largeTitle":true"#, #","transparent":true"#, #","shadowVisible":false"#] {
        let screen = try makeScreen(Self.darkPage, systemDark: systemDark, header: options)
        await screen.settle()
        try assertTitle("Page", in: screen, isDark: false, "header {\(options)}, system dark: \(systemDark)")
        screen.close()
      }
    }
  }

  func testColorSchemeDecidesForAPageWithoutABackground() async throws {
    for (scheme, inLight, inDark) in Self.schemes {
      for systemDark in [false, true] {
        let screen = try makeScreen(":root { \(scheme) }", systemDark: systemDark, header: "")
        await screen.settle()
        let pageIsDark = systemDark ? inDark : inLight
        let what = "\"\(scheme)\", system dark: \(systemDark)"
        try assertTitle("Page", in: screen, isDark: !pageIsDark, what)
        XCTAssertEqual(screen.root.preferredStatusBarStyle, pageIsDark ? .lightContent : .darkContent, what)
        screen.close()
      }
    }
  }

  /// A gradient is not a known surface, whatever its colours are.
  func testColorSchemeDecidesOverAGradient() async throws {
    let backgrounds = [
      "background-image: linear-gradient(#000000, #000000)",
      "background-image: linear-gradient(#ffffff, #ffffff)",
    ]
    for background in backgrounds {
      for pageIsDark in [false, true] {
        let css = ":root { color-scheme: \(pageIsDark ? "dark" : "light") } body { \(background) }"
        let screen = try makeScreen(css, systemDark: !pageIsDark, header: "")
        await screen.settle()
        try assertTitle("Page", in: screen, isDark: !pageIsDark, css)
        screen.close()
      }
    }
  }

  /// The page is painted with the mixed colour, so that colour decides and not `color-scheme`.
  func testAPartlyTransparentPageIsJudgedOnTheMixedColor() async throws {
    for (background, titleIsDark) in [("rgba(0, 0, 0, 0.6)", false), ("rgba(255, 255, 255, 0.6)", true)] {
      for scheme in ["light", "dark"] {
        let css = ":root { color-scheme: \(scheme) } body { background-color: \(background) }"
        let screen = try makeScreen(css, systemDark: titleIsDark, header: "")
        await screen.settle()
        try assertTitle("Page", in: screen, isDark: titleIsDark, css)
        screen.close()
      }
    }
  }

  func testTheHeadersOwnColorsWinOverThePage() async throws {
    let red = UIColor(red: 1, green: 0, blue: 0, alpha: 1)
    for (page, systemDark) in [(Self.lightPage, true), (Self.darkPage, false)] {
      let titled = try makeScreen(page, systemDark: systemDark, header: ##","titleColor":"#ff0000""##)
      await titled.settle()
      for color in try titleColors("Page", in: titled) { XCTAssertEqual(color, red, page) }
      titled.close()

      // With only a background set, the default text follows that background.
      for (background, textIsDark) in [("#112233", false), ("#ffffff", true)] {
        let filled = try makeScreen(page, systemDark: systemDark, header: ##","backgroundColor":"\##(background)""##)
        await filled.settle()
        try assertTitle("Page", in: filled, isDark: textIsDark, "header \(background) over \(page)")
        filled.close()
      }
    }
  }

  func testAHeaderButtonKeepsItsTintOverADarkPage() async throws {
    let red = UIColor(red: 1, green: 0, blue: 0, alpha: 1)
    let screen = try makeScreen(Self.darkPage, systemDark: false,
                          header: ##","rightItems":[{"id":"save","title":"Save","tintColor":"#ff0000"}]"##)
    await screen.settle()
    XCTAssertEqual(screen.vc.navigationItem.rightBarButtonItems?.first?.tintColor, red)
    for color in try titleColors("Save", in: screen) { XCTAssertEqual(color, red) }
  }

  /// The bar's material is drawn with the bar's traits, not the page's: under dark text it is light.
  func testTheMaterialUnderDarkTextIsLight() async throws {
    let screen = try makeScreen(Self.lightPage, systemDark: true, header: "")
    await screen.settle()
    try assertLightMaterial(screen.vc.navigationItem, in: screen.nav.navigationBar)
  }

  func testAnOpenHeaderFollowsASystemSwitch() async throws {
    let css = "body { background-color: #ffffff } "
      + "@media (prefers-color-scheme: dark) { body { background-color: #000000 } }"
    let adaptive = try makeScreen(css, systemDark: false, header: "")
    let fixed = try makeScreen(Self.lightPage, systemDark: false, header: "")
    for systemDark in [false, true, false, true] {
      for screen in [adaptive, fixed] {
        screen.window.overrideUserInterfaceStyle = systemDark ? .dark : .light
        await screen.settle()
      }
      try assertTitle("Page", in: adaptive, isDark: !systemDark, "adaptive page, system dark: \(systemDark)")
      try assertTitle("Page", in: fixed, isDark: true, "light page, system dark: \(systemDark)")
    }
  }

  /// Two pages of one stack that differ: each has the text its own background needs.
  func testAPushedPageUsesItsOwnBackground() async throws {
    for pushedIsDark in [false, true] {
      let css = "body { background-color: \(pushedIsDark ? "#ffffff" : "#000000") } "
        + ".next { position: absolute; top: 0; left: 0; width: 390px; height: 700px; "
        + "background-color: \(pushedIsDark ? "#000000" : "#ffffff") }"
      for systemDark in [false, true] {
        let screen = try makeScreen(css, systemDark: systemDark, header: "")
        let page = try screen.addPage(className: "next")
        await screen.settle()
        let header = BakeHeaderView(frame: .zero)
        header.applyPayload(#"{"title":"Next"}"#)
        page.addSubview(header)
        page.removeFromSuperview()
        let destination = BakePageController()
        destination.install(page, from: screen.root, in: screen.nav)
        screen.nav.pushViewController(destination, animated: false)
        await screen.settle()
        let what = "pushed page dark: \(pushedIsDark), system dark: \(systemDark)"
        try assertTitle("Next", in: screen, isDark: !pushedIsDark, what)

        screen.nav.popViewController(animated: false)
        await screen.settle()
        try assertTitle("Page", in: screen, isDark: pushedIsDark, "after the pop, \(what)")
        screen.close()
      }
    }
  }

  // MARK: - The host screen's own bar (no <Header>)

  func testTheHostScreensBarOverALightPageHasDarkTextAndIsRestored() async throws {
    let screen = try makeScreen(Self.lightPage, systemDark: true, header: nil)
    await screen.settle()
    try assertTitle("Host", in: screen, isDark: true, "light page, system dark")
    try assertLightMaterial(screen.vc.navigationItem, in: screen.nav.navigationBar)

    screen.root.removeFromSuperview()
    await screen.settle()
    try assertTitle("Host", in: screen, isDark: false, "the page is gone, system dark")
    assertUntouched(screen.vc)
  }

  func testANativeScreenPushedOverALightPageKeepsTheSystemsBar() async throws {
    let screen = try makeScreen(Self.lightPage, systemDark: true, header: nil)
    await screen.settle()
    let native = UIViewController()
    native.title = "Native"
    screen.nav.pushViewController(native, animated: false)
    await screen.settle()
    try assertTitle("Native", in: screen, isDark: false, "native screen, system dark")
    assertUntouched(native)

    screen.nav.popViewController(animated: false)
    await screen.settle()
    try assertTitle("Host", in: screen, isDark: true, "back on the light page, system dark")
  }

  func testTheHostScreensBarFollowsASystemSwitchAndIsRestored() async throws {
    let screen = try makeScreen(Self.lightPage, systemDark: false, header: nil)
    for systemDark in [true, false, true] {
      screen.window.overrideUserInterfaceStyle = systemDark ? .dark : .light
      await screen.settle()
      try assertTitle("Host", in: screen, isDark: true, "light page, system dark: \(systemDark)")
    }
    screen.root.removeFromSuperview()
    await screen.settle()
    try assertTitle("Host", in: screen, isDark: false, "the page is gone, system dark")
    assertUntouched(screen.vc)
  }

  /// In a light system a light page needs nothing from the host's screen, so nothing is set.
  func testALightPageInALightSystemLeavesTheHostsScreenAlone() async throws {
    let screen = try makeScreen(Self.lightPage, systemDark: false, header: nil)
    await screen.settle()
    try assertTitle("Host", in: screen, isDark: true, "light page, light system")
    assertUntouched(screen.vc)
  }

  /// On the screen's item or on the bar, over a light and a dark page, and under a `<Header>` that
  /// sets no colors: background, title color and button tint stay the host's.
  func testAHostThatSetItsBarsAppearanceKeepsIt() async throws {
    let own = hostAppearance()
    for (page, systemDark) in [(Self.lightPage, true), (Self.darkPage, false)] {
      for header in [nil, ""] {
        let title = header == nil ? "Host" : "Page"
        let what = "\(title) over \(page)"
        let onItem = try makeScreen(page, systemDark: systemDark, header: header) { vc, nav in
          nav.navigationBar.tintColor = .green
          vc.navigationItem.standardAppearance = own
          vc.navigationItem.scrollEdgeAppearance = own
        }
        await onItem.settle()
        XCTAssertEqual(onItem.vc.navigationItem.standardAppearance, own, what)
        XCTAssertEqual(onItem.vc.navigationItem.scrollEdgeAppearance, own, what)
        XCTAssertNil(onItem.vc.navigationItem.compactAppearance, what)
        XCTAssertEqual(onItem.nav.navigationBar.tintColor, .green, what)
        for color in try titleColors(title, in: onItem) { XCTAssertEqual(color, .yellow, what) }
        onItem.close()

        let onBar = try makeScreen(page, systemDark: systemDark, header: header) { _, nav in
          nav.navigationBar.standardAppearance = own
          nav.navigationBar.scrollEdgeAppearance = own
        }
        await onBar.settle()
        for color in try titleColors(title, in: onBar) { XCTAssertEqual(color, .yellow, what) }
        onBar.close()
      }
    }
  }

  /// A style the host fixed for its screen comes back when the page is gone.
  func testAHostsFixedStyleIsRestored() async throws {
    let screen = try makeScreen(Self.lightPage, systemDark: true, header: nil) { vc, _ in
      vc.overrideUserInterfaceStyle = .dark
    }
    await screen.settle()
    XCTAssertEqual(screen.vc.overrideUserInterfaceStyle, .dark, "a light page leaves it")
    screen.root.removeFromSuperview()
    await screen.settle()
    XCTAssertEqual(screen.vc.overrideUserInterfaceStyle, .dark)
  }

  /// A light page needs no style on the host's controller, whose other views would turn light.
  func testALightPageLeavesTheHostsOtherViewsDark() async throws {
    let screen = try makeScreen(Self.lightPage, systemDark: true, header: nil)
    let sibling = UIView()
    screen.vc.view.addSubview(sibling)
    await screen.settle()
    XCTAssertEqual(screen.vc.overrideUserInterfaceStyle, .unspecified)
    XCTAssertEqual(sibling.traitCollection.userInterfaceStyle, .dark)
  }

  /// A tint alone colors the buttons and nothing else: the title still follows the page.
  func testAHostThatOnlySetATintKeepsItsButtons() async throws {
    let green = UIColor(red: 0, green: 1, blue: 0, alpha: 1)
    for (page, systemDark, titleIsDark) in [(Self.darkPage, false, false), (Self.lightPage, true, true)] {
      let screen = try makeScreen(page, systemDark: systemDark, header: Self.saveButton) { _, nav in
        nav.navigationBar.tintColor = green
      }
      await screen.settle()
      try assertTitle("Page", in: screen, isDark: titleIsDark, page)
      for color in try titleColors("Save", in: screen) { XCTAssertEqual(color, green, page) }
      let back = screen.vc.navigationItem.standardAppearance?.backButtonAppearance.normal.titleTextAttributes
      XCTAssertEqual(back?[.foregroundColor] as? UIColor, green, page)
      XCTAssertEqual(screen.nav.navigationBar.tintColor, green, page)
      screen.close()
    }
  }

  func testEveryWayAHostStylesItsBarIsKept() async throws {
    let own = hostAppearance()
    let yellow: [NSAttributedString.Key: Any] = [.foregroundColor: UIColor.yellow]
    let ways: [(String, (UIViewController, UINavigationController) -> Void)] = [
      ("titleTextAttributes", { $1.navigationBar.titleTextAttributes = yellow }),
      ("largeTitleTextAttributes", { $1.navigationBar.largeTitleTextAttributes = yellow }),
      ("barStyle", { $1.navigationBar.barStyle = .black }),
      ("barTintColor", { $1.navigationBar.barTintColor = .purple }),
      ("isTranslucent", { $1.navigationBar.isTranslucent = false }),
      ("backgroundImage", { $1.navigationBar.setBackgroundImage(UIImage(), for: .default) }),
      ("the bar's standard", { $1.navigationBar.standardAppearance = own }),
      ("the bar's scrollEdge", { $1.navigationBar.scrollEdgeAppearance = own }),
      ("the bar's compact", { $1.navigationBar.compactAppearance = own }),
      ("the item's compact", { vc, _ in vc.navigationItem.compactAppearance = own }),
      ("the bar's compactScrollEdge", { $1.navigationBar.compactScrollEdgeAppearance = UINavigationBarAppearance() }),
      ("the item's compactScrollEdge", { vc, _ in
        vc.navigationItem.compactScrollEdgeAppearance = UINavigationBarAppearance()
      }),
    ]
    for (page, systemDark) in [(Self.darkPage, false), (Self.lightPage, true)] {
      for (name, style) in ways {
        let screen = try makeScreen(page, systemDark: systemDark, header: nil, prepare: style)
        await screen.settle()
        XCTAssertNil(screen.vc.navigationItem.standardAppearance, "\(name) over \(page)")
        XCTAssertNil(screen.vc.navigationItem.scrollEdgeAppearance, "\(name) over \(page)")
        screen.close()
      }
    }
  }

  /// A host may style the bar while the page is open, for example when its own theme changes.
  func testALookTheHostSetsWhileThePageIsOpenIsKept() async throws {
    let css = "body { background-color: #000000 } "
      + "@media (prefers-color-scheme: dark) { body { background-color: #ffffff } }"
    let own = hostAppearance()
    let screen = try makeScreen(css, systemDark: false, header: nil)
    await screen.settle()
    try assertTitle("Host", in: screen, isDark: false, "dark page")
    screen.vc.navigationItem.standardAppearance = own
    for systemDark in [true, false] {
      screen.window.overrideUserInterfaceStyle = systemDark ? .dark : .light
      await screen.settle()
      XCTAssertEqual(screen.vc.navigationItem.standardAppearance, own, "system dark: \(systemDark)")
      XCTAssertNil(screen.vc.navigationItem.scrollEdgeAppearance, "ours goes, system dark: \(systemDark)")
    }
    screen.root.removeFromSuperview()
    await screen.settle()
    XCTAssertEqual(screen.vc.navigationItem.standardAppearance, own)
  }

  /// A look set on the bar itself is read on a system switch, also when the page stays dark in both.
  func testALookTheHostSetsOnTheBarIsReadOnASystemSwitch() async throws {
    let own = hostAppearance()
    for header in [nil, ""] {
      let title = header == nil ? "Host" : "Page"
      let screen = try makeScreen(Self.darkPage, systemDark: false, header: header)
      await screen.settle()
      try assertTitle(title, in: screen, isDark: false, "dark page")
      screen.nav.navigationBar.standardAppearance = own
      screen.nav.navigationBar.scrollEdgeAppearance = own
      screen.window.overrideUserInterfaceStyle = .dark
      await screen.settle()
      XCTAssertNil(screen.vc.navigationItem.standardAppearance, title)
      for color in try titleColors(title, in: screen) { XCTAssertEqual(color, .yellow, title) }
      screen.close()
    }
  }

  /// `syncsHostSystemChrome` asks for our styling, with and without a `<Header>`.
  func testAHostThatOptedInGetsThePagesBar() async throws {
    let own = hostAppearance()
    for header in [nil, ""] {
      let screen = try makeScreen(Self.darkPage, systemDark: false, header: header) { vc, nav in
        nav.navigationBar.tintColor = .green
        vc.navigationItem.standardAppearance = own
        vc.navigationItem.scrollEdgeAppearance = own
      }
      screen.root.syncsHostSystemChrome = true
      await screen.settle()
      let title = header == nil ? "Host" : "Page"
      try assertTitle(title, in: screen, isDark: false, "\(title), opted in")
      XCTAssertNotEqual(screen.vc.navigationItem.standardAppearance, own, title)
      XCTAssertEqual(screen.nav.navigationBar.tintColor, .white, title)
      screen.root.removeFromSuperview()
      await screen.settle()
      XCTAssertEqual(screen.vc.navigationItem.standardAppearance, own, title)
      XCTAssertEqual(screen.nav.navigationBar.tintColor, .green, title)
      screen.close()
    }
  }

  /// What the page set earlier is not the host's: the bar goes on following the page after a
  /// `<Header>` is gone, after a system switch and under the next root, and is empty at the end.
  func testAnAppearanceThePageSetIsNotTakenForTheHosts() async throws {
    let css = "body { background-color: #000000 } "
      + "@media (prefers-color-scheme: dark) { body { background-color: #ffffff } }"
    let screen = try makeScreen(css, systemDark: false, header: "")
    await screen.settle()
    try assertTitle("Page", in: screen, isDark: false, "dark page, light system")
    screen.root.findHeaderView(in: screen.root.pageContentView)?.removeFromSuperview()
    screen.root.syncHeaderChrome()
    for systemDark in [false, true, false, true] {
      screen.window.overrideUserInterfaceStyle = systemDark ? .dark : .light
      await screen.settle()
      try assertTitle("Host", in: screen, isDark: systemDark, "after the header, system dark: \(systemDark)")
    }

    try screen.replaceRoot(css: Self.lightPage)
    await screen.settle()
    try assertTitle("Host", in: screen, isDark: true, "the next root, system dark")
    screen.root.removeFromSuperview()
    await screen.settle()
    try assertTitle("Host", in: screen, isDark: false, "no page, system dark")
    assertUntouched(screen.vc)
  }

  /// The colors a `<Header>` sets go on the host's item for as long as it is there.
  func testAHostsAppearanceComesBackAfterAHeaderWithColors() async throws {
    let own = hostAppearance()
    let screen = try makeScreen(Self.lightPage, systemDark: true, header: ##","backgroundColor":"#112233""##) { vc, _ in
      vc.navigationItem.standardAppearance = own
      vc.navigationItem.scrollEdgeAppearance = own
    }
    await screen.settle()
    try assertTitle("Page", in: screen, isDark: false, "header #112233")
    screen.root.findHeaderView(in: screen.root.pageContentView)?.removeFromSuperview()
    screen.root.syncHeaderChrome()
    await screen.settle()
    XCTAssertEqual(screen.vc.navigationItem.standardAppearance, own)
    for color in try titleColors("Host", in: screen) { XCTAssertEqual(color, .yellow) }
  }

  /// The second header must not take the first one's look for the host's, with or without a moment
  /// between them when no header is there.
  func testTheHostsLookComesBackAfterTwoHeaders() async throws {
    let own = hostAppearance()
    let first = ##","backgroundColor":"#112233","tintColor":"#ff0000""##
    let second = ##"{"title":"Second","backgroundColor":"#ddeeff","tintColor":"#0000ff"}"##
    for hasGap in [false, true] {
      let screen = try makeScreen(Self.lightPage, systemDark: true, header: first) { vc, nav in
        nav.navigationBar.tintColor = .green
        vc.navigationItem.standardAppearance = own
        vc.navigationItem.scrollEdgeAppearance = own
      }
      await screen.settle()
      let page = screen.root.pageContentView
      screen.root.findHeaderView(in: page)?.removeFromSuperview()
      if hasGap {
        screen.root.syncHeaderChrome()
        await screen.settle()
      }
      let next = BakeHeaderView(frame: .zero)
      next.applyPayload(second)
      page.addSubview(next)
      screen.root.syncHeaderChrome()
      await screen.settle()
      let what = "a moment without a header: \(hasGap)"
      try assertTitle("Second", in: screen, isDark: true, what)
      XCTAssertNotEqual(screen.vc.navigationItem.standardAppearance, own, what)

      next.removeFromSuperview()
      screen.root.syncHeaderChrome()
      await screen.settle()
      XCTAssertEqual(screen.vc.navigationItem.standardAppearance, own, what)
      XCTAssertEqual(screen.vc.navigationItem.scrollEdgeAppearance, own, what)
      XCTAssertNil(screen.vc.navigationItem.compactAppearance, what)
      XCTAssertEqual(screen.nav.navigationBar.tintColor, .green, what)
      for color in try titleColors("Host", in: screen) { XCTAssertEqual(color, .yellow, what) }
      screen.close()
    }
  }

  /// A root below the bar and smaller than the window is not the screen: the host's bar is the host's.
  func testAnOffsetCardLeavesTheHostsBarAlone() async throws {
    for page in [Self.lightPage, Self.darkPage] {
      let card = CGRect(x: 16, y: 300, width: 358, height: 240)
      let screen = try makeScreen(page, systemDark: true, header: nil, frame: card)
      await screen.settle()
      try assertTitle("Host", in: screen, isDark: false, "card with \(page), system dark")
      assertUntouched(screen.vc)
      screen.close()
    }
  }

  // MARK: - Status bar, tab bar, keyboard

  func testTheStatusBarTextFollowsThePage() async throws {
    for (css, pageIsDark) in [(Self.lightPage, false), (Self.darkPage, true), ("body { margin: 0 }", false)] {
      let screen = try makeScreen(css, systemDark: true, header: nil)
      await screen.settle()
      XCTAssertEqual(screen.root.preferredStatusBarStyle, pageIsDark ? .lightContent : .darkContent, css)
      screen.close()
    }
  }

  /// The status bar lies over the bar: an opaque one decides, one the page shows through does not.
  func testTheStatusBarTextFollowsAnOpaqueBarBehindIt() async throws {
    let white = hostAppearance(background: .white)
    for (page, barIsOpaque, style) in [
      (Self.darkPage, true, UIStatusBarStyle.darkContent), (Self.darkPage, false, .lightContent),
      (Self.lightPage, true, .darkContent),
    ] {
      let screen = try makeScreen(page, systemDark: false, header: nil) { vc, _ in
        vc.navigationItem.standardAppearance = white
        if barIsOpaque { vc.navigationItem.scrollEdgeAppearance = white }
      }
      await screen.settle()
      XCTAssertEqual(screen.root.preferredStatusBarStyle, style, "\(page), opaque at the top: \(barIsOpaque)")
      screen.close()
    }
    let header = try makeScreen(Self.darkPage, systemDark: false, header: ##","backgroundColor":"#ffffff""##)
    await header.settle()
    XCTAssertEqual(header.root.preferredStatusBarStyle, .darkContent, "a white header")
  }

  /// A bar that is hidden, or that belongs to a screen the root is only a card in, is not behind it.
  func testABarThatIsNotBehindTheStatusBarChangesNothing() async throws {
    let white = hostAppearance(background: .white)
    let card = CGRect(x: 16, y: 300, width: 358, height: 240)
    for (what, hidden, frame) in [("hidden", true, nil), ("card", false, card)] as [(String, Bool, CGRect?)] {
      let screen = try makeScreen(Self.darkPage, systemDark: false, header: nil, frame: frame) { vc, nav in
        vc.navigationItem.standardAppearance = white
        vc.navigationItem.scrollEdgeAppearance = white
        nav.isNavigationBarHidden = hidden
      }
      await screen.settle()
      XCTAssertEqual(screen.root.preferredStatusBarStyle, .lightContent, what)
      screen.close()
    }
  }

  /// A navigation controller lower in the window, as in a split screen, has a bar the status bar is not over.
  func testABarBelowTheTopOfTheWindowIsNotBehindTheStatusBar() async throws {
    let white = hostAppearance(background: .white)
    for header in [nil, ##","backgroundColor":"#ffffff""##] {
      let screen = try makeScreen(Self.darkPage, systemDark: false, header: header) { vc, _ in
        vc.navigationItem.standardAppearance = white
        vc.navigationItem.scrollEdgeAppearance = white
      }
      let parent = UIViewController()
      screen.window.rootViewController = parent
      parent.addChild(screen.nav)
      screen.nav.view.frame = CGRect(x: 0, y: 200, width: 390, height: 644)
      parent.view.addSubview(screen.nav.view)
      screen.nav.didMove(toParent: parent)
      await screen.settle()
      XCTAssertEqual(screen.root.preferredStatusBarStyle, .lightContent, header ?? "the host's bar")
      screen.close()
    }
  }

  /// Opting in changes nothing while the page needs no look of its own: the host's bar is still there.
  func testTheStatusBarTextFollowsADarkHostBarOverALightPage() async throws {
    let black = hostAppearance(background: .black)
    for optsIn in [false, true] {
      let screen = try makeScreen(Self.lightPage, systemDark: false, header: nil) { vc, _ in
        vc.navigationItem.standardAppearance = black
        vc.navigationItem.scrollEdgeAppearance = black
      }
      screen.root.syncsHostSystemChrome = optsIn
      await screen.settle()
      XCTAssertEqual(screen.vc.navigationItem.standardAppearance, black, "opted in: \(optsIn)")
      XCTAssertEqual(screen.root.preferredStatusBarStyle, .lightContent, "opted in: \(optsIn)")
      screen.close()
    }
  }

  func testTheTabBarFollowsThePage() async throws {
    for (css, pageIsDark) in [(Self.lightPage, false), (Self.darkPage, true)] {
      let screen = try makeScreen(css, systemDark: !pageIsDark, header: nil)
      let tabs = BakeTabBarView(frame: CGRect(x: 0, y: 600, width: 390, height: 83))
      tabs.applyPayload(#"{"selected":"a","items":[{"id":"a","title":"A"},{"id":"b","title":"B"}]}"#)
      screen.root.pageContentView.addSubview(tabs)
      screen.root.pinnedTabBar = tabs
      await screen.settle()
      let bar = try XCTUnwrap(tabs.subviews.compactMap { $0 as? UITabBar }.first)
      XCTAssertEqual(bar.traitCollection.userInterfaceStyle, pageIsDark ? .dark : .light, css)
      screen.close()
    }
  }

  func testTheKeyboardFollowsThePage() async throws {
    for (css, pageIsDark) in [(Self.lightPage, false), (Self.darkPage, true)] {
      let screen = try makeScreen(css, systemDark: !pageIsDark, header: nil)
      let frame = CGRect(x: 20, y: 40, width: 200, height: 40)
      let field = BakeTextInput(frame: frame)
      let area = BakeTextArea(frame: frame.offsetBy(dx: 0, dy: 60))
      screen.root.pageContentView.addSubview(field)
      screen.root.pageContentView.addSubview(area)
      await screen.settle()
      let expected: UIKeyboardAppearance = pageIsDark ? .dark : .light
      XCTAssertTrue(field.becomeFirstResponder())
      XCTAssertEqual(field.keyboardAppearance, expected, "text field, \(css)")
      XCTAssertTrue(area.becomeFirstResponder())
      XCTAssertEqual(area.keyboardAppearance, expected, "text area, \(css)")
      area.resignFirstResponder()
      screen.close()
    }
  }

  // MARK: - Support

  /// `color-scheme` declaration, dark page in a light system, dark page in a dark system.
  private static let schemes: [(String, Bool, Bool)] = [
    ("", false, false),
    ("color-scheme: normal", false, false),
    ("color-scheme: light", false, false),
    ("color-scheme: dark", true, true),
    ("color-scheme: light dark", false, true),
  ]

  @MainActor
  private final class Screen {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let nav: UINavigationController
    let vc = UIViewController()
    private(set) var root: BakeNativeRootView
    private var isOpen = true

    init(systemDark: Bool, frame: CGRect?, prepare: (UIViewController, UINavigationController) -> Void) {
      nav = UINavigationController(rootViewController: vc)
      vc.navigationItem.title = "Host"
      prepare(vc, nav)
      window.overrideUserInterfaceStyle = systemDark ? .dark : .light
      window.rootViewController = nav
      window.makeKeyAndVisible()
      window.layoutIfNeeded()
      root = BakeNativeRootView(frame: frame ?? vc.view.bounds)
      if frame == nil { root.autoresizingMask = [.flexibleWidth, .flexibleHeight] }
      vc.view.addSubview(root)
      window.layoutIfNeeded()
      root.syncEnvironment()
    }

    /// Another root on the same screen after the first one.
    func replaceRoot(css: String) throws {
      let old = root
      root = BakeNativeRootView(frame: vc.view.bounds)
      root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      old.removeFromSuperview()
      old.destroy()
      vc.view.addSubview(root)
      window.layoutIfNeeded()
      root.syncEnvironment()
      let doc = try XCTUnwrap(root.doc)
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    }

    /// A page of the renderer: a node of the document, with its view.
    func addPage(className: String) throws -> UIView {
      let doc = try XCTUnwrap(root.doc)
      let node = try XCTUnwrap(bake_native_node_create(doc, BAKE_VIEW_KIND_VIEW))
      bake_native_node_set_attr(node, "class", 5, className, className.utf8.count)
      bake_native_node_insert(bake_native_doc_root(doc), node, nil)
      root.simulateCommitForTesting()
      return bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
    }

    func settle() async {
      window.layoutIfNeeded()
      if root.window != nil || nav.topViewController is BakePageController { root.simulateCommitForTesting() }
      await drainMainQueue()
      window.layoutIfNeeded()
      nav.navigationBar.layoutIfNeeded()
      await drainMainQueue()
    }

    func close() {
      guard isOpen else { return }
      isOpen = false
      root.destroy()
      window.isHidden = true
      window.rootViewController = nil
    }
  }

  /// A host screen titled "Host" whose page has `css`. `header` adds a `<Header title="Page">` with
  /// those further options.
  private func makeScreen(
    _ css: String, systemDark: Bool, header: String?, frame: CGRect? = nil,
    prepare: (UIViewController, UINavigationController) -> Void = { _, _ in }
  ) throws -> Screen {
    let screen = Screen(systemDark: systemDark, frame: frame, prepare: prepare)
    addTeardownBlock { @MainActor in screen.close() }
    let doc = try XCTUnwrap(screen.root.doc)
    XCTAssertGreaterThan(screen.root.viewportSize.height, 0, "the page needs a viewport to commit")
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    if let header {
      let view = BakeHeaderView(frame: .zero)
      view.applyPayload("{\"title\":\"Page\"\(header)}")
      XCTAssertNotNil(view.spec, "header options must be valid JSON: \(header)")
      screen.root.pageContentView.addSubview(view)
      screen.root.syncHeaderChrome()
    }
    return screen
  }

  private func hostAppearance(background: UIColor = .purple) -> UINavigationBarAppearance {
    let own = UINavigationBarAppearance()
    own.configureWithOpaqueBackground()
    own.backgroundColor = background
    own.titleTextAttributes = [.foregroundColor: UIColor.yellow]
    return own
  }

  /// The colours UIKit draws `title` with in the bar (a large title has two labels).
  private func titleColors(_ title: String, in screen: Screen, line: UInt = #line) throws -> [UIColor] {
    func labels(in view: UIView) -> [UILabel] {
      if let label = view as? UILabel { return label.text == title ? [label] : [] }
      return view.subviews.flatMap { labels(in: $0) }
    }
    let found = labels(in: screen.nav.navigationBar)
    XCTAssertFalse(found.isEmpty, "no label \"\(title)\" in the navigation bar", line: line)
    return found.map { $0.textColor.resolvedColor(with: $0.traitCollection) }
  }

  private func assertTitle(
    _ title: String, in screen: Screen, isDark: Bool, _ what: String, line: UInt = #line
  ) throws {
    for color in try titleColors(title, in: screen, line: line) {
      var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
      XCTAssertTrue(color.getRed(&r, green: &g, blue: &b, alpha: &a), line: line)
      let drawnDark = 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5
      XCTAssertEqual(drawnDark, isDark, "\"\(title)\" is drawn \(color): \(what)", line: line)
    }
  }

  private func assertLightMaterial(_ item: UINavigationItem, in bar: UINavigationBar, line: UInt = #line) throws {
    if bar.traitCollection.userInterfaceStyle == .light { return }
    let standard = try XCTUnwrap(item.standardAppearance, "dark bar without an appearance of the page's", line: line)
    let light: [UIBlurEffect.Style] = [
      .systemUltraThinMaterialLight, .systemThinMaterialLight, .systemMaterialLight,
      .systemThickMaterialLight, .systemChromeMaterialLight,
    ]
    XCTAssertTrue(
      light.contains { UIBlurEffect(style: $0) == standard.backgroundEffect },
      "the bar's material is \(String(describing: standard.backgroundEffect))", line: line
    )
  }

  private func assertUntouched(_ vc: UIViewController, line: UInt = #line) {
    XCTAssertEqual(vc.overrideUserInterfaceStyle, .unspecified, line: line)
    XCTAssertNil(vc.navigationItem.standardAppearance, line: line)
    XCTAssertNil(vc.navigationItem.scrollEdgeAppearance, line: line)
    XCTAssertNil(vc.navigationItem.compactAppearance, line: line)
  }
}
#endif
