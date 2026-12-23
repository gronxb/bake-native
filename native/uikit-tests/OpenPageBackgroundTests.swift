#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Every open page shows what the document paints behind it now: the page's own background, else
/// html's or body's, else the `Canvas` color of the document's `color-scheme`. That includes pages
/// under another one, pages in other tabs, and what stands around a modal or a sheet.
@MainActor
final class OpenPageBackgroundTests: XCTestCase {
  private static let white: UInt32 = 0xffff_ffff
  private static let darkCanvas: UInt32 = 0xff12_1212
  private static let adaptive = "body { background-color: #f3f7f7 } "
    + "@media (prefers-color-scheme: dark) { body { background-color: #7a1f3d } }"

  private static func adaptiveBody(_ systemDark: Bool) -> UInt32 { systemDark ? 0xff7a_1f3d : 0xfff3_f7f7 }

  // MARK: - The first page

  /// The text of such a page is white, so the page must not stay white.
  func testColorSchemeWithoutABackgroundPaintsItsCanvas() async throws {
    for (scheme, inLight, inDark) in [
      ("dark", Self.darkCanvas, Self.darkCanvas), ("light dark", Self.white, Self.darkCanvas),
      ("light", Self.white, Self.white), ("normal", Self.white, Self.white),
    ] {
      let screen = try makeScreen(":root { color-scheme: \(scheme) }")
      for systemDark in [false, true, false] {
        await screen.switchSystem(dark: systemDark)
        let want = systemDark ? inDark : inLight
        let what = "color-scheme: \(scheme), system dark: \(systemDark)"
        XCTAssertEqual(argb(screen.root.backgroundColor), want, what)
        XCTAssertEqual(argb(screen.root.pageScrollView.backgroundColor), want, what)
        let style: UIStatusBarStyle = want == Self.darkCanvas ? .lightContent : .darkContent
        XCTAssertEqual(screen.root.preferredStatusBarStyle, style, what)
      }
      screen.close()
    }
  }

  func testABackgroundOnlyInTheDarkRuleGoesWithIt() async throws {
    let screen = try makeScreen("@media (prefers-color-scheme: dark) { body { background-color: #7a1f3d } }")
    for systemDark in [true, false, true, false] {
      await screen.switchSystem(dark: systemDark)
      let want: UInt32 = systemDark ? 0xff7a_1f3d : Self.white
      XCTAssertEqual(argb(screen.root.backgroundColor), want, "system dark: \(systemDark)")
    }
  }

  func testAPartlyTransparentBackgroundLiesOverTheCanvas() async throws {
    let screen = try makeScreen("body { background-color: rgba(255, 0, 0, 0.2) }")
    await screen.settle()
    XCTAssertEqual(argb(screen.root.backgroundColor), 0xffff_cccc)
  }

  /// A host may show its own content through a page that paints nothing.
  func testAColorTheHostGaveTheRootStandsUntilThePagePaints() async throws {
    let screen = try makeScreen("", frame: CGRect(x: 16, y: 300, width: 358, height: 240)) { root in
      root.backgroundColor = .clear
    }
    await screen.switchSystem(dark: true)
    XCTAssertEqual(screen.root.backgroundColor, .clear)
    try screen.setStylesheet("body { background-color: #0b0e14 }")
    await screen.settle()
    XCTAssertEqual(argb(screen.root.backgroundColor), 0xff0b_0e14)
    XCTAssertEqual(screen.vc.view.backgroundColor, .systemBackground, "the host's view is the host's")
  }

  /// The root is opaque, so nothing the host has behind it changes the page's colors.
  func testAColorOfTheHostBehindTheRootDoesNotShowThrough() async throws {
    let card = CGRect(x: 16, y: 300, width: 358, height: 240)
    for (css, want) in [("", Self.white), ("body { background-color: rgba(0, 0, 0, 0.5) }", 0xff7f_7f7f)] {
      let screen = try makeScreen(css, frame: card)
      screen.vc.view.backgroundColor = .magenta
      for systemDark in [false, true] {
        await screen.switchSystem(dark: systemDark)
        await screen.settle()
        let painted = try XCTUnwrap(argb(screen.root.backgroundColor))
        // 50% rounds to 7f or 80, depending on how the alpha was rounded.
        XCTAssertLessThanOrEqual(abs(Int(painted & 0xff) - Int(want & 0xff)), 1, "\(css), system dark: \(systemDark)")
        XCTAssertEqual(painted >> 24, 0xff, css)
        XCTAssertEqual(screen.vc.view.backgroundColor, .magenta, "the host's view is the host's")
      }
      screen.close()
    }
  }

  // MARK: - Pushed pages

  /// The page in front, the one under it and the root's own, through several switches.
  func testOpenPagesFollowASystemSwitch() async throws {
    let css = Self.adaptive + " .next { position: absolute; top: 0; left: 0; width: 390px; height: 700px } "
      + ".own { background-color: #102030 }"
    for startDark in [false, true] {
      let screen = try makeScreen(css, systemDark: startDark)
      let under = try screen.push(className: "next")
      await screen.settle()
      let own = try screen.push(className: "next own")
      await screen.settle()
      let front = try screen.push(className: "next")
      await screen.settle()
      for systemDark in [startDark, !startDark, startDark] {
        await screen.switchSystem(dark: systemDark)
        let what = "started dark: \(startDark), system dark: \(systemDark)"
        let want = Self.adaptiveBody(systemDark)
        XCTAssertEqual(argb(front.view.backgroundColor), want, "front, \(what)")
        XCTAssertEqual(argb(under.view.backgroundColor), want, "covered, \(what)")
        XCTAssertEqual(argb(screen.root.backgroundColor), want, "the root's page, \(what)")
        XCTAssertEqual(argb(own.view.backgroundColor), 0xff10_2030, "its own color, \(what)")
      }
      screen.nav.popToRootViewController(animated: false)
      await screen.settle()
      XCTAssertEqual(argb(screen.root.backgroundColor), Self.adaptiveBody(startDark), "after the pops")
      screen.close()
    }
  }

  /// The first page's own color is not what a second page without one shows.
  func testAPushedPageDoesNotTakeTheFirstPagesColor() async throws {
    let page = "position: absolute; top: 0; left: 0; width: 390px; height: 700px"
    let screen = try makeScreen(
      "body { background-color: #f3f7f7 } .first { \(page); background-color: #000000 } .next { \(page) }"
    )
    _ = try screen.addPage(className: "first")
    await screen.settle()
    XCTAssertEqual(argb(screen.root.backgroundColor), 0xff00_0000)
    let next = try screen.push(className: "next")
    await screen.settle()
    XCTAssertEqual(argb(next.view.backgroundColor), 0xfff3_f7f7)
  }

  func testPagesInOtherTabsFollowASystemSwitch() async throws {
    let js = """
      for (const id of ["home", "inbox"]) {
        const container = __bn.create(0);
        __bn.attr(container, "id", "bn-tab-" + id);
        const page = __bn.create(0);
        __bn.attr(page, "id", "bn-root-" + id);
        __bn.insert(container, page, null);
        __bn.insert(__bn.root(), container, null);
        __bn.commit();
        __bn.invokeModule("BakeNativeScreen", "stack", [id, "activate", {}]);
      }
      __bn.invokeModule("BakeNativeScreen", "stack", ["home", "activate", {}]);
      __bn.commit();
    """
    let screen = try makeScreen(Self.adaptive, js: js)
    await screen.settle()
    let tabs = screen.vc.children.compactMap { $0 as? UINavigationController }
    XCTAssertEqual(tabs.count, 2)
    for systemDark in [true, false] {
      await screen.switchSystem(dark: systemDark)
      for (index, tab) in tabs.enumerated() {
        let color = argb(tab.viewControllers.first?.view.backgroundColor)
        XCTAssertEqual(color, Self.adaptiveBody(systemDark), "tab \(index), system dark: \(systemDark)")
      }
    }
  }

  // MARK: - Modals and sheets

  /// Native controls and the keyboard in a modal take its style, so it is the page's.
  func testAnOpenModalFollowsThePage() async throws {
    let layer = " bake-modal { position: fixed; inset: 0; width: 100vw; height: 100dvh }"
    let js = """
      const modal = __bn.create(9);
      __bn.attr(modal, 'open', 'true');
      __bn.attr(modal, 'aria-modal', 'true');
      __bn.insert(__bn.root(), modal, null);
      __bn.showModal(modal);
      __bn.commit();
    """
    for (css, inLight, inDark) in [
      ("body { background-color: #f3f7f7 }", UIUserInterfaceStyle.light, UIUserInterfaceStyle.light),
      (":root { color-scheme: dark }", .dark, .dark), (Self.adaptive, .light, .dark),
    ] {
      let screen = try makeScreen(css + layer, js: js)
      screen.root.syncOverlayBackdrop()
      for systemDark in [false, true, false] {
        await screen.switchSystem(dark: systemDark)
        let modal = try XCTUnwrap(screen.root.presentedModalVC, css)
        XCTAssertEqual(
          modal.overrideUserInterfaceStyle, systemDark ? inDark : inLight, "\(css), system dark: \(systemDark)"
        )
      }
      screen.close()
    }
  }

  /// A sheet whose content paints nothing shows the page's color, on which its text is readable.
  func testAnOpenSheetFollowsThePage() async throws {
    let js = """
      const sheet = __bn.create(9);
      __bn.attr(sheet, 'open', 'true');
      __bn.style(sheet, 4, 200, 0);
      __bn.insert(__bn.root(), sheet, null);
      __bn.commit();
    """
    for (css, inLight, inDark) in [
      ("body { margin: 0 }", Self.white, Self.white), (":root { color-scheme: dark }", Self.darkCanvas, Self.darkCanvas),
      (Self.adaptive, Self.adaptiveBody(false), Self.adaptiveBody(true)),
    ] {
      let screen = try makeScreen(css, js: js)
      screen.root.syncOverlayBackdrop()
      for systemDark in [false, true, false] {
        await screen.switchSystem(dark: systemDark)
        let sheet = try XCTUnwrap(screen.root.presentedSheetVC, css)
        let want = systemDark ? inDark : inLight
        let what = "\(css), system dark: \(systemDark)"
        XCTAssertEqual(argb(sheet.view.backgroundColor), want, what)
        let isLight = want == Self.white || want == Self.adaptiveBody(false)
        XCTAssertEqual(sheet.overrideUserInterfaceStyle, isLight ? .light : .dark, what)
      }
      screen.close()
    }
  }

  // MARK: - Support

  private func argb(_ color: UIColor?) -> UInt32? {
    color.map(bakeArgb)
  }

  @MainActor
  private final class Screen {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let nav: UINavigationController
    let vc = UIViewController()
    let root: BakeNativeRootView
    private var isOpen = true

    init(systemDark: Bool, frame: CGRect?, prepare: (BakeNativeRootView) -> Void) {
      nav = UINavigationController(rootViewController: vc)
      vc.view.backgroundColor = .systemBackground
      window.overrideUserInterfaceStyle = systemDark ? .dark : .light
      window.rootViewController = nav
      window.makeKeyAndVisible()
      window.layoutIfNeeded()
      root = BakeNativeRootView(frame: frame ?? vc.view.bounds)
      prepare(root)
      vc.view.addSubview(root)
      root.installScreenStack(in: vc)
      window.layoutIfNeeded()
      root.syncEnvironment()
    }

    func setStylesheet(_ css: String) throws {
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

    func push(className: String) throws -> BakePageController {
      let page = try addPage(className: className)
      page.removeFromSuperview()
      let destination = BakePageController()
      destination.install(page, from: root, in: nav)
      nav.pushViewController(destination, animated: false)
      return destination
    }

    /// Only the window's style changes here, as when the user switches the system. Nothing tells the
    /// root: a root under a pushed page has to learn it by itself.
    func switchSystem(dark: Bool) async {
      window.overrideUserInterfaceStyle = dark ? .dark : .light
      window.layoutIfNeeded()
      await drainMainQueue()
      window.layoutIfNeeded()
      await drainMainQueue()
    }

    func settle() async {
      window.layoutIfNeeded()
      root.simulateCommitForTesting()
      await drainMainQueue()
      window.layoutIfNeeded()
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

  private func makeScreen(
    _ css: String, js: String? = nil, systemDark: Bool = false, frame: CGRect? = nil,
    prepare: (BakeNativeRootView) -> Void = { _ in }
  ) throws -> Screen {
    let screen = Screen(systemDark: systemDark, frame: frame, prepare: prepare)
    addTeardownBlock { @MainActor in screen.close() }
    XCTAssertGreaterThan(screen.root.viewportSize.height, 0, "the page needs a viewport to commit")
    if let js {
      let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      addTeardownBlock { try? FileManager.default.removeItem(at: dir) }
      try css.write(to: dir.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
      try js.write(to: dir.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
      screen.root.loadBundle(at: dir, initialSize: screen.root.bounds.size, deferHermes: false)
    } else {
      try screen.setStylesheet(css)
    }
    return screen
  }
}
#endif
