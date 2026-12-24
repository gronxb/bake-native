#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import QuartzCore
import UIKit
import XCTest

/// What 1,000 plain boxes cost: created and painted, and then painted in another color. No box has a
/// border with a color per side. It prints times and judges nothing: compare two commits with it.
@MainActor
final class BakePlainBoxTimeTests: XCTestCase {
  private static let boxes = 1000
  private static let rounds = 40
  /// The first rounds fill caches and are not counted.
  private static let warmUp = 5

  private func item(_ tag: UInt32, _ flags: UInt32, _ payload: [UInt32]) -> [UInt32] {
    [tag, flags, 0, 0, 0, 0, Float(30).bitPattern, Float(20).bitPattern] + payload
  }

  /// A background and rounded corners.
  private func background(_ color: UInt32) -> [UInt32] {
    item(3, 0, [UInt32](repeating: Float(4).bitPattern, count: 8))
      + item(1, 0, [color, 0, 0, 0, 0, 0, 0, 0])
  }

  /// The same with one border color for all four sides.
  private func bordered(_ color: UInt32) -> [UInt32] {
    item(3, 0, [UInt32](repeating: Float(4).bitPattern, count: 8))
      + item(1, 0, [color, 0, 0, 0, 0, 0, 0, Float(1).bitPattern])
      + item(2, 0, [UInt32](repeating: 0xff00_0000, count: 4) + [UInt32](repeating: Float(1).bitPattern, count: 4))
  }

  private func milliseconds(_ work: () throws -> Void) rethrows -> Double {
    let start = CACurrentMediaTime()
    try work()
    CATransaction.flush()
    return (CACurrentMediaTime() - start) * 1000
  }

  private func time(_ name: String, count: Int, _ paint: (UInt32) -> [UInt32]) throws {
    let services = BakeUIKitHost()
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 400, height: 800))
    window.isHidden = false
    defer { window.isHidden = true }
    var properties = BakePaintProperties()
    properties.opacity = 1
    func apply(_ color: UInt32, to views: [BakeView]) throws {
      try paint(color).withUnsafeBytes {
        let span = try XCTUnwrap(BakePaintSpan($0, count: count))
        for view in views { services.nativeHost.applyPaint(span, to: view, properties: properties, index: 0) }
      }
    }

    var created: [Double] = []
    var recolored: [Double] = []
    for round in 0..<Self.rounds {
      try autoreleasepool {
        let page = UIView(frame: window.bounds)
        window.addSubview(page)
        CATransaction.flush()
        var views: [BakeView] = []
        let create = try milliseconds {
          views = (0..<Self.boxes).map { i in
            let view = BakeView(frame: CGRect(x: (i % 10) * 40, y: i / 10 * 24, width: 30, height: 20))
            page.addSubview(view)
            return view
          }
          try apply(0xffff_0000, to: views)
        }
        let recolor = try milliseconds { try apply(0xff00_00ff, to: views) }
        XCTAssertEqual(views[0].layer.sublayers?.isEmpty ?? true, true, "a plain box has no layer of its own")
        page.removeFromSuperview()
        CATransaction.flush()
        if round >= Self.warmUp {
          created.append(create)
          recolored.append(recolor)
        }
      }
    }
    func line(_ step: String, _ all: [Double]) {
      let sorted = all.sorted()
      print(String(format: "BAKE_PLAIN_BOXES %@ %@ median %.3f ms min %.3f max %.3f",
                   name, step, sorted[sorted.count / 2], sorted[0], sorted[sorted.count - 1]))
    }
    line("create", created)
    line("recolor", recolored)
  }

  func testPlainBoxes() throws {
    try time("background", count: 2, background)
  }

  func testPlainBoxesWithABorderOfOneColor() throws {
    try time("border", count: 3, bordered)
  }
}
#endif
