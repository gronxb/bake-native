#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A root with `fitsContent` is as high as its page. The page's own `height` follows the window, so there it must not
/// count: the core has to hear from the host that the root wraps its content.
final class RootWrapsContentTests: XCTestCase {
  /// A header of 30, a middle that takes the rest and needs 40, a footer of 20, and the 8 that `body` has around it.
  private static let css = """
    html, body, #root { height: 100% }
    #root { display: flex; flex-direction: column }
    .header { height: 30px; flex-shrink: 0 }
    .middle { flex: 1; min-height: 40px }
    .footer { height: 20px; flex-shrink: 0 }
    """
  private static let js = """
    for (var name of ["header", "middle", "footer"]) {
      var box = __bn.create(0);
      __bn.className(box, name);
      __bn.insert(__bn.root(), box, null);
    }
    __bn.commit();
    """

  @MainActor
  private func load(into root: BakeNativeRootView) throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
    try Self.css.write(to: folder.appendingPathComponent("app.css"), atomically: true, encoding: .utf8)
    try Self.js.write(to: folder.appendingPathComponent("app.js"), atomically: true, encoding: .utf8)
    root.loadBundle(at: folder, initialSize: root.bounds.size, deferHermes: false)
  }

  @MainActor
  private func footerBottom(_ root: BakeNativeRootView) throws -> CGFloat {
    try XCTUnwrap(root.pageContentView.subviews.map(\.frame.maxY).max())
  }

  @MainActor
  func testAPageHeightDoesNotCountInARootThatWrapsItsContent() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 1))
    defer { root.destroy() }
    root.fitsContent = true
    try load(into: root)
    XCTAssertEqual(root.intrinsicContentSize.height, 106, accuracy: 0.5)
    XCTAssertEqual(try footerBottom(root), 98, accuracy: 0.5)
    // The host gives the height back.
    root.frame.size.height = 106
    root.layoutIfNeeded()
    XCTAssertEqual(root.intrinsicContentSize.height, 106, accuracy: 0.5)
    XCTAssertEqual(try footerBottom(root), 98, accuracy: 0.5)
  }

  @MainActor
  func testARootCanStartAndStopWrappingItsContent() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 600))
    defer { root.destroy() }
    try load(into: root)
    let full = try footerBottom(root)
    XCTAssertGreaterThan(full, 500)
    for _ in 0..<2 {
      root.fitsContent = true
      XCTAssertEqual(root.intrinsicContentSize.height, 106, accuracy: 0.5)
      XCTAssertEqual(try footerBottom(root), 98, accuracy: 0.5)
      root.fitsContent = false
      XCTAssertEqual(try footerBottom(root), full, accuracy: 0.5)
    }
  }

  /// SwiftUI sets the value again on each update. JavaScript has put a box in and has not committed it: it stays out.
  @MainActor
  func testTheSameValueAgainCommitsNothing() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 600))
    defer { root.destroy() }
    root.fitsContent = true
    try load(into: root)
    XCTAssertEqual(root.pageContentView.subviews.count, 3)
    let runtime = try XCTUnwrap(root.runtime)
    let source = Array("""
      var late = __bn.create(0);
      __bn.className(late, "footer");
      __bn.insert(__bn.root(), late, null);
      """.utf8)
    "late.js".withCString { url in
      source.withUnsafeBufferPointer { code in
        _ = runtime.use { js in bake_jsi_eval_bundle(js, code.baseAddress, code.count, url, nil, 0) }
      }
    }
    root.fitsContent = true
    XCTAssertEqual(root.pageContentView.subviews.count, 3)
    // Another value commits, so the box was really waiting.
    root.fitsContent = false
    XCTAssertEqual(root.pageContentView.subviews.count, 4)
  }

  /// The app can set the value from code that the core calls. The core is not entered again; the page follows after it.
  @MainActor
  func testAValueSetWhileTheCoreWorksWaitsForIt() throws {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 600))
    defer { root.destroy() }
    try load(into: root)
    let full = try footerBottom(root)
    let doc = try XCTUnwrap(root.doc)
    try doc.use { _ in
      root.fitsContent = true
      XCTAssertEqual(try footerBottom(root), full, accuracy: 0.5)
    }
    RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    XCTAssertEqual(root.intrinsicContentSize.height, 106, accuracy: 0.5)
    XCTAssertEqual(try footerBottom(root), 98, accuracy: 0.5)
  }
}
#endif
