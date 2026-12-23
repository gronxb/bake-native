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
  private func sendColor(_ cb: BakeCHostVTable, _ ptr: UnsafeMutableRawPointer, _ argb: UInt32) {
    var meta = BakeResolvedTextRun()
    var runs = BakeResolvedTextRuns()
    meta.argb = argb
    withUnsafePointer(to: &meta) { m in
      runs.runs_ptr = m
      runs.runs_len = 1
      cb.set_text?(cb.ctx, ptr, &runs)
    }
  }

  private func spinner(in view: UIView) -> UIActivityIndicatorView? {
    view.subviews.compactMap { $0 as? UIActivityIndicatorView }.first
  }

  private func make(side: CGFloat) -> (BakeUIKitHost, BakeCHostVTable, BakeControlContainer, UnsafeMutableRawPointer) {
    let host = BakeUIKitHost()
    let cb = host.nativeHost.makeVTable()
    let ctrl = host.adoptForTesting(BakeControlContainer())
    let ptr = Unmanaged.passUnretained(ctrl).toOpaque()
    cb.set_frame?(cb.ctx, ptr, 0, 0, Float(side), Float(side))
    return (host, cb, ctrl, ptr)
  }

  func testASpinnerTakesItsColorBeforeAndAfterItExists() throws {
    let (host, cb, ctrl, ptr) = make(side: 20)
    defer { withExtendedLifetime(host) {} }
    // The color can come first: the core sends it once.
    sendColor(cb, ptr, 0xFFDC_2626)
    var patch = BakeControlPatch()
    patch.kind = UInt8(BAKE_HOST_CONTROL_ACTIVITY_INDICATOR)
    cb.set_control?(cb.ctx, ptr, &patch)
    ctrl.layoutIfNeeded()
    let ai = try XCTUnwrap(spinner(in: ctrl))
    XCTAssertEqual(ai.color, bakeColor(0xFFDC_2626))
    sendColor(cb, ptr, 0xFF25_63EB)
    XCTAssertEqual(ai.color, bakeColor(0xFF25_63EB))
  }

  func testASpinnerIsLargeInA36PointBoxAndMediumInA20PointOne() throws {
    for (side, style) in [(CGFloat(20), UIActivityIndicatorView.Style.medium), (36, .large)] {
      let (host, cb, ctrl, ptr) = make(side: side)
      defer { withExtendedLifetime(host) {} }
      var patch = BakeControlPatch()
      patch.kind = UInt8(BAKE_HOST_CONTROL_ACTIVITY_INDICATOR)
      cb.set_control?(cb.ctx, ptr, &patch)
      ctrl.layoutIfNeeded()
      XCTAssertEqual(try XCTUnwrap(spinner(in: ctrl)).style, style, "box \(side)")
    }
  }
}
#endif
