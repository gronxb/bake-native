#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The color around the page (under the status bar, and while it is pulled past its end) is the one
/// the bar's text was chosen for: both come from the same box.
@MainActor
final class RootBackgroundTests: PageAppearanceTestCase {
  private static let fill = ".page { position: absolute; top: 0; left: 0; width: 390px; height: 760px } "

  private func argb(_ view: UIView) throws -> UInt32 { bakeArgb(try XCTUnwrap(view.backgroundColor)) }

  func testAPagePaintedOnAWrapperPaintsTheRootAndColorsTheTitle() async throws {
    for (body, page, isDark) in [("#ffffff", "#000000", true), ("#000000", "#ffffff", false)] {
      let css = Self.fill + "body { background-color: \(body) } .own { background-color: \(page) }"
      let screen = try makeScreen(css, systemDark: false, header: "")
      _ = try screen.addPage(className: "page own")
      await screen.settle()
      let color: UInt32 = isDark ? 0xff00_0000 : 0xffff_ffff
      XCTAssertEqual(try argb(screen.root), color, "\(page) on \(body)")
      XCTAssertEqual(try argb(screen.root.pageScrollView), color, "\(page) on \(body)")
      try assertTitle("Page", in: screen, isDark: !isDark, "\(page) on \(body)")
      screen.close()
    }
  }

  /// The page shows through it or it is on its way out, so it is not the page's color.
  func testAPartlyTransparentWrapperPaintsNothing() async throws {
    for own in ["background-color: rgba(0, 0, 0, 0.6)", "background-color: #000000; opacity: 0.9"] {
      let screen = try makeScreen(Self.fill + ".own { \(own) }", systemDark: false, header: "")
      _ = try screen.addPage(className: "page own")
      await screen.settle()
      XCTAssertEqual(try argb(screen.root), 0xffff_ffff, own)
      try assertTitle("Page", in: screen, isDark: true, own)
      screen.close()
    }
  }

  /// The window paints the canvas that the text of the bars was chosen for, also after the page had a color.
  func testAPageWithoutAColorPaintsItsCanvas() async throws {
    let scheme = ":root { color-scheme: light dark } "
    let screen = try makeScreen(Self.fill + scheme + ".own { background-color: #ff0000 }", systemDark: true, header: "")
    await screen.settle()
    let canvas = bake_native_doc_canvas_argb(screen.root.core)
    XCTAssertNotEqual(canvas, 0xffff_ffff, "calibration: the canvas is dark")
    XCTAssertEqual(try argb(screen.root), canvas)
    try assertTitle("Page", in: screen, isDark: false, "the dark canvas")
    let page = try screen.addPage(className: "page own")
    await screen.settle()
    XCTAssertEqual(try argb(screen.root), 0xffff_0000, "calibration: the page's color")
    let node = try XCTUnwrap(screen.root.host.findNode(for: page))
    bake_native_node_set_attr(node, "class", 5, "page", 4)
    await screen.settle()
    XCTAssertEqual(try argb(screen.root), canvas)
    XCTAssertEqual(try argb(screen.root.pageScrollView), canvas)
  }

  func testTheColorUnderAPictureStaysAroundThePage() async throws {
    let css = "body { background: #0b0e14 linear-gradient(#0b0e14, #000000); color-scheme: dark }"
    let screen = try makeScreen(css, systemDark: false, header: "")
    await screen.settle()
    XCTAssertEqual(try argb(screen.root), 0xff0b_0e14)
  }
}
#endif
