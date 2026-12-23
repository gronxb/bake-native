#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import UIKit
import XCTest

/// A `<select>` whose box is the author's (`appearance: none`, as shadcn's NativeSelect): the core
/// sends its payload with BAKE_CUSTOM_TYPE_AUTHOR_CONTROL (7) and its selected option's label with
/// set_text. The host draws no platform chrome, draws that label as text with the given font and
/// insets, and keeps the menu button, unseen, so a tap still opens the picker. A select the
/// platform draws (BAKE_CUSTOM_TYPE_CONTROL, 4) shows the platform button and no label.
@MainActor
final class AuthorSelectTests: XCTestCase {
  private let payload = #"{"options":[{"value":"a","label":"Apple"},{"value":"b","label":"Banana"}],"value":"b"}"#

  private func send(_ cb: BakeCHostVTable, _ ptr: UnsafeMutableRawPointer, payload: String, type: UInt32) {
    var bytes = Array(payload.utf8)
    bytes.withUnsafeMutableBufferPointer { buf in
      var value = BakeCustomPayload()
      value.custom_type_id = type
      value.utf8_ptr = buf.baseAddress.map { UnsafePointer($0) }
      value.utf8_len = buf.count
      cb.set_custom?(cb.ctx, ptr, &value)
    }
  }

  private func sendText(_ cb: BakeCHostVTable, _ ptr: UnsafeMutableRawPointer, _ text: String) {
    var meta = BakeResolvedTextRun()
    var runs = BakeResolvedTextRuns()
    meta.argb = 0xFF0A_0A0A
    meta.font_size = 14
    meta.weight = 400
    runs.max_lines = 1
    meta.line_height = 20
    // shadcn `h-8 py-1 pl-2.5 pr-8 border` at 14px, as the core measures it (tests/select.rs).
    runs.insets.0 = 6
    runs.insets.1 = 33
    runs.insets.2 = 6
    runs.insets.3 = 11
    var bytes = Array(text.utf8)
    bytes.withUnsafeMutableBufferPointer { buf in
      meta.text_ptr = buf.baseAddress.map { UnsafePointer($0) }
      meta.text_len = buf.count
      withUnsafePointer(to: &meta) { m in
        runs.runs_ptr = m
        runs.runs_len = 1
        cb.set_text?(cb.ctx, ptr, &runs)
      }
    }
  }

  private func labels(in view: UIView) -> [BakeText] {
    view.subviews.flatMap { sub -> [BakeText] in
      (sub as? BakeText).map { [$0] } ?? labels(in: sub)
    }
  }

  private func button(in view: UIView) -> UIButton? {
    view.subviews.compactMap { $0 as? UIButton }.first
  }

  private func makeSelect() -> (BakeUIKitHost, BakeCHostVTable, BakeControlContainer, UnsafeMutableRawPointer) {
    let host = BakeUIKitHost()
    let cb = host.nativeHost.makeVTable()
    let ctrl = host.adoptForTesting(BakeControlContainer())
    let ptr = Unmanaged.passUnretained(ctrl).toOpaque()
    cb.set_frame?(cb.ctx, ptr, 0, 0, 160, 32)
    return (host, cb, ctrl, ptr)
  }

  func testAnAuthorSelectDrawsItsLabelAsTextAndKeepsTheMenu() throws {
    let (host, cb, ctrl, ptr) = makeSelect()
    defer { withExtendedLifetime(host) {} }
    send(cb, ptr, payload: payload, type: BAKE_CUSTOM_TYPE_AUTHOR_CONTROL)
    sendText(cb, ptr, "Banana")
    ctrl.layoutIfNeeded()

    let label = try XCTUnwrap(labels(in: ctrl).first, "an author select draws its label as text")
    XCTAssertEqual(labels(in: ctrl).count, 1)
    XCTAssertEqual(label.text, "Banana")
    XCTAssertEqual(label.frame, ctrl.bounds, "the label's insets are the core's, from the select's box")
    XCTAssertEqual(label.font.pointSize, 14)

    // No platform chrome: no title, no chevron, no fill.
    let btn = try XCTUnwrap(button(in: ctrl))
    XCTAssertNil(btn.configuration?.title)
    XCTAssertNil(btn.configuration?.image)
    XCTAssertNil(btn.currentImage)
    let bg = btn.configuration?.background.backgroundColor ?? .clear
    var alpha: CGFloat = 0
    bg.getWhite(nil, alpha: &alpha)
    XCTAssertEqual(alpha, 0, "the author's box shows, not the platform's fill")

    // A tap anywhere on the box still reaches the menu button.
    XCTAssertNotNil(btn.menu)
    XCTAssertTrue(btn.showsMenuAsPrimaryAction)
    XCTAssertTrue(ctrl.hitTest(CGPoint(x: 20, y: 16), with: nil) === btn)
    XCTAssertTrue(ctrl.hitTest(CGPoint(x: 150, y: 16), with: nil) === btn)
    XCTAssertEqual(btn.accessibilityValue, "Banana", "VoiceOver reads the selected label")
    XCTAssertTrue(label.accessibilityElementsHidden, "the label is not a second element beside the select")

    // The select becomes the platform's: the label goes and the button shows its title and chevron.
    send(cb, ptr, payload: payload, type: BAKE_CUSTOM_TYPE_CONTROL)
    ctrl.layoutIfNeeded()
    XCTAssertTrue(labels(in: ctrl).isEmpty)
    let platformBtn = try XCTUnwrap(button(in: ctrl))
    XCTAssertEqual(platformBtn.configuration?.title, "Banana")
    XCTAssertNotNil(platformBtn.configuration?.image)
    XCTAssertNotNil(platformBtn.menu)

    // And back again.
    send(cb, ptr, payload: payload, type: BAKE_CUSTOM_TYPE_AUTHOR_CONTROL)
    sendText(cb, ptr, "Banana")
    XCTAssertEqual(labels(in: ctrl).map(\.text), ["Banana"])
    XCTAssertNil(button(in: ctrl)?.configuration?.title)
  }

  func testAPlatformSelectDrawsNoTextLabel() throws {
    let (host, cb, ctrl, ptr) = makeSelect()
    defer { withExtendedLifetime(host) {} }
    send(cb, ptr, payload: payload, type: BAKE_CUSTOM_TYPE_CONTROL)
    sendText(cb, ptr, "Banana")
    XCTAssertTrue(labels(in: ctrl).isEmpty)
    XCTAssertEqual(button(in: ctrl)?.configuration?.title, "Banana")
  }

  /// The label is drawn as BakeText draws any text: the same glyphs at the same place as a text
  /// view given the same string, meta and box.
  func testTheLabelDrawsAsTextElsewhere() throws {
    let (host, cb, ctrl, ptr) = makeSelect()
    defer { withExtendedLifetime(host) {} }
    send(cb, ptr, payload: payload, type: BAKE_CUSTOM_TYPE_AUTHOR_CONTROL)
    sendText(cb, ptr, "Banana")

    let text = host.adoptForTesting(BakeText())
    let textPtr = Unmanaged.passUnretained(text).toOpaque()
    cb.set_frame?(cb.ctx, textPtr, 0, 0, 160, 32)
    sendText(cb, textPtr, "Banana")

    let select = try render(ctrl)
    let plain = try render(text)
    XCTAssertEqual(zip(select, plain).filter { $0 != $1 }.count, 0, "channels that differ from text drawn elsewhere")
    XCTAssertFalse(select.allSatisfy { $0 == 255 }, "the label is drawn")
  }

  private func render(_ view: UIView) throws -> [UInt8] {
    view.layoutIfNeeded()
    let w = Int(view.bounds.width)
    let h = Int(view.bounds.height)
    var pixels = [UInt8](repeating: 0, count: w * h * 4)
    let ctx = try XCTUnwrap(
      CGContext(
        data: &pixels, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      )
    )
    ctx.setFillColor(UIColor.white.cgColor)
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.translateBy(x: 0, y: CGFloat(h))
    ctx.scaleBy(x: 1, y: -1)
    view.layer.render(in: ctx)
    return pixels
  }
}
#endif
