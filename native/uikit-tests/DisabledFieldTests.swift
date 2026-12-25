#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// The core gives a disabled field its colors, so UIKit must not dim the field again (#1161): with the same
/// colors, a disabled field is drawn like an enabled one.
@MainActor
final class DisabledFieldTests: XCTestCase {
  private static let size = CGSize(width: 160, height: 40)

  private func meta(_ argb: UInt32) -> bake_text_meta {
    var meta = bake_text_meta()
    meta.font_size = 24
    meta.weight = 700
    meta.line_height = 30
    meta.argb = argb
    return meta
  }

  /// The background and the border of a disabled field, from the core.
  private func box() -> bake_applied_visual {
    var visual = bake_applied_visual()
    visual.bg_argb = 0x4DEF_EFEF
    visual.opacity = 1
    visual.border_width = 2
    visual.border_widths = (2, 2, 2, 2)
    visual.border_argb = 0x4D76_7676
    visual.border_style = 0x0F << 4
    return visual
  }

  private func input(value: String, disabled: Bool, text: UInt32, boxed: Bool) -> UIView {
    let field = BakeTextInput(frame: CGRect(origin: .zero, size: Self.size))
    if boxed { field.applyVisual(box()) }
    field.applyTextStyle(meta(text))
    field.applyPlaceholderColor(0xFF75_7575)
    field.applyControl(value: value, disabled: disabled, placeholderText: "MMMM")
    XCTAssertEqual(field.isEnabled, !disabled)
    return field
  }

  private func area(value: String, disabled: Bool, text: UInt32, boxed: Bool) -> UIView {
    let field = BakeTextArea(frame: CGRect(origin: .zero, size: Self.size))
    if boxed { field.applyVisual(box()) }
    field.applyTextStyle(meta(text))
    field.applyPlaceholderColor(0xFF75_7575)
    field.applyControl(value: value, disabled: disabled, placeholderText: "MMMM")
    XCTAssertEqual(field.isEditable, !disabled)
    return field
  }

  /// The pixels of a field in a window, over white.
  private func pixels(_ field: UIView) throws -> Data {
    let window = UIWindow(frame: CGRect(origin: .zero, size: Self.size))
    window.backgroundColor = .white
    window.addSubview(field)
    window.isHidden = false
    window.layoutIfNeeded()
    defer { window.isHidden = true }
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let image = UIGraphicsImageRenderer(size: Self.size, format: format).image { window.layer.render(in: $0.cgContext) }
    return try XCTUnwrap(image.cgImage?.dataProvider?.data as Data?)
  }

  func testUIKitDrawsADisabledFieldInTheColorsOfTheCore() throws {
    for (name, make) in [("input", input), ("area", area)] {
      for value in ["MMMM", ""] {
        let enabled = try pixels(make(value, false, 0xFF54_5454, true))
        XCTAssertEqual(try pixels(make(value, true, 0xFF54_5454, true)), enabled, "\(name), value \"\(value)\"")
      }
    }
  }

  /// Calibration: the pictures hold the letters, so another color or an empty field is another picture.
  func testThePicturesShowTheText() throws {
    for (name, make) in [("input", input), ("area", area)] {
      let gray = try pixels(make("MMMM", false, 0xFF54_5454, true))
      XCTAssertNotEqual(try pixels(make("MMMM", false, 0xFF00_0000, true)), gray, "\(name): another color")
      XCTAssertNotEqual(try pixels(make("", false, 0xFF54_5454, true)), gray, "\(name): the placeholder")
      XCTAssertNotEqual(try pixels(make("MMMM", false, 0xFF54_5454, false)), gray, "\(name): background and border")
    }
  }
}
#endif
