@testable import BakeNativeKit
import CBakeNativeRust
import XCTest

final class ClipBorderLogicTests: XCTestCase {
  private func box(_ argb: UInt32, _ widths: (Float, Float, Float, Float) = (4, 4, 4, 4)) -> bake_applied_visual {
    var v = bake_applied_visual()
    v.opacity = 1
    v.border_argb = argb
    v.border_widths = widths
    v.border_width = max(max(widths.0, widths.1), max(widths.2, widths.3))
    return v
  }

  private func way(
    _ v: bake_applied_visual, clips: Bool = true, colors: SIMD4<UInt32>? = nil, drawsBehind: Bool = true
  ) -> BakeClipBorder {
    .resolve(v, clips: clips, colors: colors, drawsBehind: drawsBehind)
  }

  func testOnlyAClippingBoxWithABorderIsDrawnAnotherWay() {
    XCTAssertEqual(way(box(0xFF00_00FF), clips: false), .plain)
    XCTAssertEqual(way(box(0x8000_00FF), clips: false), .plain)
    XCTAssertEqual(way(box(0x8000_00FF, (0, 0, 0, 0))), .plain)
    var ring = box(0x8000_00FF)
    ring.border_curve = 2
    XCTAssertEqual(way(ring), .plain, "a ring around the box")
  }

  func testTheBorderIsAboveTheChildrenWhenEachSideIsOpaque() {
    XCTAssertEqual(way(box(0xFF00_00FF)), .above)
    XCTAssertEqual(way(box(0xFF00_00FF, (0, 0, 8, 0))), .above)
    XCTAssertEqual(way(box(0xFE00_00FF)), .behind)
    XCTAssertEqual(way(box(0x0000_0000)), .behind, "a transparent border")
    let mixed = SIMD4<UInt32>(0xFF00_00FF, 0xFF00_FF00, 0x8000_00FF, 0xFF00_00FF)
    XCTAssertEqual(way(box(0xFF00_00FF), colors: mixed), .behind, "one side is see-through")
    XCTAssertEqual(way(box(0xFF00_00FF, (4, 4, 0, 4)), colors: mixed), .above, "that side has no width")
  }

  func testAFadedBoxAndABackgroundImageKeepTheirSeeThroughBorder() {
    var faded = box(0x8000_00FF)
    faded.opacity = 0.5
    XCTAssertEqual(way(faded), .plain)
    XCTAssertEqual(way(box(0x8000_00FF), drawsBehind: false), .plain)
    faded.border_argb = 0xFF00_00FF
    XCTAssertEqual(way(faded, drawsBehind: false), .above)
  }
}
