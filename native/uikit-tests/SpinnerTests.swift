#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import UIKit
import XCTest

/// A spinner (RN ActivityIndicator, control kind 6) draws in its CSS `color`, which the core sends
/// as a text meta with no text, and is UIKit's large style in a box of 36 points or more (RN's
/// 'large'), else medium (RN's 'small', 20 points).
@MainActor
final class SpinnerTests: XCTestCase {
  private func sendColor(_ cb: bake_host, _ ptr: UnsafeMutableRawPointer, _ argb: UInt32) {
    var meta = bake_text_meta()
    meta.argb = argb
    withUnsafePointer(to: &meta) { m in cb.set_text?(cb.ctx, ptr, nil, 0, m) }
  }

  private func spinner(in view: UIView) -> UIActivityIndicatorView? {
    view.subviews.compactMap { $0 as? UIActivityIndicatorView }.first
  }

  private func make(side: CGFloat) -> (BakeUIKitHost, bake_host, BakeControlContainer, UnsafeMutableRawPointer) {
    let host = BakeUIKitHost()
    let cb = host.makeHostCallbacks()
    let ctrl = BakeControlContainer()
    let ptr = Unmanaged.passUnretained(ctrl).toOpaque()
    cb.set_frame?(cb.ctx, ptr, 0, 0, Float(side), Float(side))
    return (host, cb, ctrl, ptr)
  }

  func testASpinnerTakesItsColorBeforeAndAfterItExists() throws {
    let (host, cb, ctrl, ptr) = make(side: 20)
    _ = host
    // The color can come first: the core sends it once.
    sendColor(cb, ptr, 0xFFDC_2626)
    cb.set_control?(cb.ctx, ptr, 6, nil, 0, 0, 0, 0)
    ctrl.layoutIfNeeded()
    let ai = try XCTUnwrap(spinner(in: ctrl))
    XCTAssertEqual(ai.color, bakeColor(0xFFDC_2626))
    sendColor(cb, ptr, 0xFF25_63EB)
    XCTAssertEqual(ai.color, bakeColor(0xFF25_63EB))
  }

  func testASpinnerIsLargeInA36PointBoxAndMediumInA20PointOne() throws {
    for (side, style) in [(CGFloat(20), UIActivityIndicatorView.Style.medium), (36, .large)] {
      let (host, cb, ctrl, ptr) = make(side: side)
      _ = host
      cb.set_control?(cb.ctx, ptr, 6, nil, 0, 0, 0, 0)
      ctrl.layoutIfNeeded()
      XCTAssertEqual(try XCTUnwrap(spinner(in: ctrl)).style, style, "box \(side)")
    }
  }
}
#endif
