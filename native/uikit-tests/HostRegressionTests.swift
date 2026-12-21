#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

@MainActor
final class HostRegressionTests: XCTestCase {
  func testScrollViewExposesPopoverOutsideEmptyAnchor() {
    let scroll = BakeScrollView(frame: CGRect(x: 0, y: 0, width: 390, height: 400))
    let anchor = BakeView(frame: CGRect(x: 16, y: 52, width: 358, height: 0))
    anchor.layer.zPosition = 1
    let popover = BakeView(frame: CGRect(x: 238, y: 8, width: 120, height: 32))
    popover.isAccessibilityElement = true
    anchor.addSubview(popover)
    scroll.addSubview(UIView(frame: CGRect(x: 16, y: 64, width: 358, height: 36)))
    scroll.addSubview(anchor)
    XCTAssertTrue((scroll.accessibilityElements?.first as? UIView) === popover)
    XCTAssertTrue(scroll.hitTest(CGPoint(x: 300, y: 80), with: nil) === popover)
    anchor.clipsToBounds = true
    XCTAssertNil(scroll.accessibilityElements)
  }

  func testCanvasUsesProportionalMetricsForInstalledFamily() {
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    var values: [String] = []
    root.onJsLog = { _, message in values.append(message) }
    let js = """
      const font = '15px "Helvetica Neue", Helvetica, Arial, sans-serif';
      console.log(__bakeMeasureText(font, "WWW") > __bakeMeasureText(font, "iii") ? "proportional" : "fixed");
    """
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)
    XCTAssertEqual(values, ["proportional"])
  }
}
#endif
