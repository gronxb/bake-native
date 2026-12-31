#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Only the page's own view is dark over a dark page. The host's controller, its other views and
/// its bar keep the system's traits, and what the page presents gets the page's.
@MainActor
final class PageTraitsTests: PageAppearanceTestCase {
  private static let green = UIColor(red: 0, green: 1, blue: 0, alpha: 1)
  private static let orange = UIColor(red: 1, green: 0.5, blue: 0, alpha: 1)

  private func style(_ isDark: Bool) -> UIUserInterfaceStyle { isDark ? .dark : .light }

  func testADarkPageLeavesTheHostsControllerAlone() async throws {
    let screen = try makeScreen(Self.darkPage, systemDark: false, header: nil)
    let sibling = UIView()
    screen.vc.view.addSubview(sibling)
    await screen.settle()
    XCTAssertEqual(screen.root.traitCollection.userInterfaceStyle, .dark, "native parts in the page")
    XCTAssertEqual(screen.vc.overrideUserInterfaceStyle, .unspecified)
    XCTAssertEqual(sibling.traitCollection.userInterfaceStyle, .light, "another view of the host")
    XCTAssertEqual(screen.nav.navigationBar.traitCollection.userInterfaceStyle, .light, "the host's bar")

    screen.root.removeFromSuperview()
    await screen.settle()
    XCTAssertEqual(screen.root.overrideUserInterfaceStyle, .unspecified)
    assertUntouched(screen.vc)
  }

  /// A bar in `systemBackground` goes on being the system's: white with black text in a light one.
  func testAHostBarInSystemColorsKeepsThemOverADarkPage() async throws {
    let own = UINavigationBarAppearance()
    own.configureWithOpaqueBackground()
    own.backgroundColor = .systemBackground
    for header in [nil, ""] {
      let title = header == nil ? "Host" : "Page"
      let screen = try makeScreen(Self.darkPage, systemDark: false, header: header) { vc, _ in
        vc.navigationItem.standardAppearance = own
        vc.navigationItem.scrollEdgeAppearance = own
      }
      for systemDark in [false, true, false] {
        screen.window.overrideUserInterfaceStyle = style(systemDark)
        await screen.settle()
        let what = "\(title), system dark: \(systemDark)"
        XCTAssertEqual(screen.nav.navigationBar.traitCollection.userInterfaceStyle, style(systemDark), what)
        try assertTitle(title, in: screen, isDark: !systemDark, what)
        XCTAssertEqual(screen.root.preferredStatusBarStyle, systemDark ? .lightContent : .darkContent, what)
      }
      screen.close()
    }
  }

  func testAHostsAdaptiveTintKeepsTheSystemsColorOverADarkPage() async throws {
    let adaptive = UIColor { $0.userInterfaceStyle == .dark ? Self.orange : Self.green }
    let button = #","rightItems":[{"id":"save","title":"Save"}]"#
    for (systemDark, expected) in [(false, Self.green), (true, Self.orange)] {
      let screen = try makeScreen(Self.darkPage, systemDark: systemDark, header: button) { _, nav in
        nav.navigationBar.tintColor = adaptive
      }
      await screen.settle()
      // UIKit may update the bar's items later than the bar.
      for step in 0..<4 {
        for color in try titleColors("Save", in: screen) {
          XCTAssertEqual(color, expected, "system dark: \(systemDark), step \(step)")
        }
        try await Task.sleep(nanoseconds: 100_000_000)
      }
      screen.close()
    }
  }

  /// UIKit takes the traits of what is in the bar from the screen's content scroll view, so ours has
  /// the host's mode. The page in it is dark, with light scroll indicators, and is reset with it.
  func testOurScrollViewKeepsTheHostsModeOverADarkPage() async throws {
    let screen = try makeScreen(Self.darkPage, systemDark: false, header: nil)
    XCTAssertTrue(screen.root.usesPageScrollView, "calibration: the page is in the scroll view")
    for systemDark in [false, true, false] {
      screen.window.overrideUserInterfaceStyle = style(systemDark)
      await screen.settle()
      let what = "system dark: \(systemDark)"
      XCTAssertTrue(screen.vc.contentScrollView(for: .top) === screen.root.pageScrollView, what)
      XCTAssertEqual(screen.root.pageScrollView.traitCollection.userInterfaceStyle, style(systemDark), what)
      XCTAssertEqual(screen.root.pageContentView.traitCollection.userInterfaceStyle, .dark, what)
      XCTAssertEqual(screen.root.pageScrollView.indicatorStyle, .white, what)
    }
    screen.root.removeFromSuperview()
    await screen.settle()
    XCTAssertEqual(screen.root.pageScrollView.overrideUserInterfaceStyle, .unspecified)
    XCTAssertEqual(screen.root.pageContentView.overrideUserInterfaceStyle, .unspecified)
    XCTAssertEqual(screen.root.pageScrollView.indicatorStyle, .default)
  }

  /// The bar has the system's traits, so a light system needs the dark material by name.
  func testTheMaterialUnderLightTextIsDark() async throws {
    for header in [nil, "", #","blurEffect":"thin""#] {
      let screen = try makeScreen(Self.darkPage, systemDark: false, header: header)
      await screen.settle()
      let standard = try XCTUnwrap(screen.vc.navigationItem.standardAppearance)
      let dark: [UIBlurEffect.Style] = [.systemChromeMaterialDark, .systemThinMaterialDark]
      XCTAssertTrue(
        dark.contains { UIBlurEffect(style: $0) == standard.backgroundEffect },
        "\(String(describing: standard.backgroundEffect))"
      )
      screen.close()
    }
  }

  /// A pushed page has no dark screen under its bar either.
  func testTheMaterialOverADarkPushedPageIsDark() async throws {
    let css = "body { background-color: #ffffff } "
      + ".next { position: absolute; top: 0; left: 0; width: 390px; height: 700px; background-color: #000000 }"
    let screen = try makeScreen(css, systemDark: false, header: nil)
    let page = try screen.addPage(className: "next")
    page.removeFromSuperview()
    let destination = BakePageController()
    destination.install(page, from: screen.root, in: screen.nav, barWithoutHeader: BakeBarState(of: screen.nav))
    screen.nav.pushViewController(destination, animated: false)
    await screen.settle()
    XCTAssertEqual(
      destination.navigationItem.standardAppearance?.backgroundEffect,
      UIBlurEffect(style: .systemChromeMaterialDark)
    )
  }

  func testAStyleTheHostGaveOurViewComesBack() async throws {
    let css = "body { background-color: #000000 } "
      + "@media (prefers-color-scheme: dark) { body { background-color: #ffffff } }"
    let screen = try makeScreen(css, systemDark: true, header: nil)
    screen.root.overrideUserInterfaceStyle = .light
    await screen.settle()
    XCTAssertEqual(screen.root.traitCollection.userInterfaceStyle, .dark, "a dark page")
    XCTAssertEqual(screen.root.environmentUserInterfaceStyle(), .light, "what the page is told")
    try assertTitle("Host", in: screen, isDark: false, "dark page, dark bar")

    let doc = try XCTUnwrap(screen.root.core)
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, Self.lightPage, Self.lightPage.utf8.count), 0)
    await screen.settle()
    XCTAssertEqual(screen.root.overrideUserInterfaceStyle, .light)
  }

  /// `prefers-color-scheme` is what the host gives this place, wherever between the page and the
  /// window it fixes it, and never our own dark view.
  func testAStyleTheHostFixedAroundAPageIsWhatThePageIsTold() async throws {
    let css = "body { background-color: #000000 } "
      + "@media (prefers-color-scheme: dark) { body { background-color: #ffffff } }"
    let places: [(String, (UIViewController, UINavigationController, UIUserInterfaceStyle) -> Void)] = [
      ("the controller", { vc, _, fixed in vc.overrideUserInterfaceStyle = fixed }),
      ("its view", { vc, _, fixed in vc.view.overrideUserInterfaceStyle = fixed }),
      ("the navigation controller", { _, nav, fixed in nav.overrideUserInterfaceStyle = fixed }),
    ]
    for (place, fix) in places {
      for fixed in [UIUserInterfaceStyle.light, .dark] {
        let screen = try makeScreen(css, systemDark: true, header: nil) { vc, nav in fix(vc, nav, fixed) }
        for systemDark in [true, false, true] {
          screen.window.overrideUserInterfaceStyle = style(systemDark)
          await screen.settle()
          let what = "\(fixed == .dark ? "dark" : "light") fixed on \(place), system dark: \(systemDark)"
          XCTAssertEqual(screen.root.environmentUserInterfaceStyle(), fixed, what)
          // Black in light, white in dark: our dark view in the first, the host's own style in the second.
          XCTAssertEqual(screen.root.traitCollection.userInterfaceStyle, .dark, what)
        }
        screen.close()
      }
    }
  }

  // MARK: - What is presented from the page

  func testAnAlertAndASheetFollowThePage() async throws {
    for pageIsDark in [false, true] {
      let css = pageIsDark ? Self.darkPage : Self.lightPage
      let screen = try makeScreen(css, systemDark: !pageIsDark, header: nil)
      await screen.settle()
      _ = screen.root.host.presentDialog(reqId: 1, method: "alert", args: ["Saved"])
      let alert = try XCTUnwrap(screen.root.host.dialogs[1]?.controller)
      XCTAssertEqual(alert.overrideUserInterfaceStyle, style(pageIsDark), css)
      screen.root.host.dismissDialogs()

      let doc = try XCTUnwrap(screen.root.core)
      let sheet = try XCTUnwrap(bake_native_node_create(doc, 9 /* Tag::Modal */))
      bake_native_node_set_attr(sheet, "open", 4, "", 0)
      bake_native_node_insert(bake_native_doc_root(doc), sheet, nil)
      await screen.settle()
      let sheetVC = try XCTUnwrap(screen.root.presentedSheetVC)
      XCTAssertEqual(sheetVC.overrideUserInterfaceStyle, style(pageIsDark), css)

      screen.root.removeFromSuperview()
      await screen.settle()
      assertUntouched(screen.vc)
      XCTAssertEqual(screen.window.overrideUserInterfaceStyle, style(!pageIsDark))
      screen.close()
    }
  }

  /// The full-screen modal and the share sheet take this one too.
  func testThePresentedStyleIsThePagesAndNotTheSystems() async throws {
    for pageIsDark in [false, true] {
      let css = pageIsDark ? Self.darkPage : Self.lightPage
      let screen = try makeScreen(css, systemDark: !pageIsDark, header: nil)
      await screen.settle()
      XCTAssertEqual(screen.root.presentedStyle, style(pageIsDark), css)
      screen.close()
    }
  }
}
#endif
