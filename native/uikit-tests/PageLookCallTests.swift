#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The core is asked about a page once after a change that can matter, and not on other commits.
@MainActor
final class PageLookCallTests: PageAppearanceTestCase {
  private static let css = "body { background-color: #f3f7f7 } "
    + ".page { position: absolute; top: 0; left: 0; width: 390px; height: 760px } "
    + ".black { background-color: #000000 } .is-dark { color-scheme: dark }"

  private func calls(_ screen: Screen, _ change: () throws -> Void) async throws -> Int {
    let before = screen.root.pageLookCalls
    try change()
    await screen.settle()
    await screen.settle()
    return screen.root.pageLookCalls - before
  }

  private func setClass(_ node: OpaquePointer, _ name: String) {
    bake_native_node_set_attr(node, "class", 5, name, name.utf8.count)
  }

  private func makePage(_ screen: Screen) throws -> OpaquePointer {
    let view = try screen.addPage(className: "page")
    return try XCTUnwrap(screen.root.host.findNode(for: view))
  }

  func testACommitThatChangesOnlyTextOrLayoutAsksNothing() async throws {
    for header in [nil, "", ##","backgroundColor":"#112233""##] {
      let screen = try makeScreen(Self.css, systemDark: true, header: header)
      let doc = try XCTUnwrap(screen.root.core)
      let page = try makePage(screen)
      let text = try XCTUnwrap(bake_native_node_create(doc, 1 /* Tag::Text */))
      bake_native_node_insert(page, text, nil)
      await screen.settle()
      XCTAssertGreaterThan(screen.root.pageLookCalls, 0, "calibration: the page was asked about")
      let count = try await calls(screen) {
        for index in 0..<100 {
          let label = "\(index)"
          bake_native_node_set_text(text, label, label.utf8.count)
          screen.root.simulateCommitForTesting()
          let row = try XCTUnwrap(bake_native_node_create(doc, BAKE_VIEW_KIND_VIEW))
          bake_native_node_insert(page, row, nil)
          screen.root.simulateCommitForTesting()
        }
      }
      XCTAssertEqual(count, 0, header ?? "no header")
      screen.close()
    }
  }

  func testEachChangeThatCanMatterAsksOnce() async throws {
    let screen = try makeScreen(Self.css, systemDark: false, header: "")
    let page = try makePage(screen)
    await screen.settle()
    await screen.settle()

    let background = try await calls(screen) { setClass(page, "page black") }
    XCTAssertEqual(background, 1, "the page's background")
    try assertTitle("Page", in: screen, isDark: false, "black page")

    let scheme = try await calls(screen) { setClass(page, "page is-dark") }
    XCTAssertEqual(scheme, 1, "color-scheme")

    let header = try XCTUnwrap(screen.root.findHeaderView(in: screen.root.pageContentView))
    let bar = try await calls(screen) {
      header.applyPayload(##"{"title":"Page","backgroundColor":"#112233"}"##)
    }
    XCTAssertEqual(bar, 1, "the header's own background")

    let system = try await calls(screen) { screen.window.overrideUserInterfaceStyle = .dark }
    XCTAssertEqual(system, 1, "the system's mode")
  }

  func testAHostBarThatIsShownAsksOnce() async throws {
    let white = hostAppearance(background: .white)
    let screen = try makeScreen(Self.darkPage, systemDark: false, header: nil) { vc, nav in
      vc.navigationItem.standardAppearance = white
      vc.navigationItem.scrollEdgeAppearance = white
      nav.isNavigationBarHidden = true
    }
    await screen.settle()
    await screen.settle()
    XCTAssertEqual(screen.root.preferredStatusBarStyle, .lightContent)
    let shown = try await calls(screen) { screen.nav.isNavigationBarHidden = false }
    XCTAssertEqual(shown, 1)
    XCTAssertEqual(screen.root.preferredStatusBarStyle, .darkContent)
  }

  func testAnotherPageOnTopAsksOnce() async throws {
    let screen = try makeScreen(Self.css, systemDark: false, header: nil)
    // Without it the root takes the page it shows for the one in front.
    screen.root.installScreenStack(in: screen.vc)
    let next = try screen.addPage(className: "page black")
    await screen.settle()
    await screen.settle()
    let destination = BakePageController()
    let pushed = try await calls(screen) {
      next.removeFromSuperview()
      destination.install(next, from: screen.root, in: screen.nav)
      screen.nav.pushViewController(destination, animated: false)
    }
    XCTAssertEqual(pushed, 1, "push")
    XCTAssertEqual(destination.preferredStatusBarStyle, .lightContent)
    let popped = try await calls(screen) { screen.nav.popViewController(animated: false) }
    XCTAssertEqual(popped, 1, "pop")
    XCTAssertEqual(screen.root.preferredStatusBarStyle, .darkContent)
  }
}
#endif
