#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A probe, not for a merge: what makes UIKit draw a placeholder that is too wide smaller? One thing of the app at a
/// time, then all of them. Prints the ink and a picture (PNG in base64, 2,000 letters a line).
@MainActor
final class PlaceholderShrinkProbeTests: XCTestCase {
  private enum Difference: String, CaseIterable {
    case largeText = "large-text", cascade, frameLast = "frame-last", scene, weight500 = "weight-500", turn
  }

  private static let size: CGFloat = 31.0588, text = "name@acme.dev"

  private func font(_ on: Set<Difference>) -> UIFont {
    let base = bakeFont(size: Self.size, weight: on.contains(.weight500) ? 500 : 400, italic: false)
    guard on.contains(.cascade) else { return base }
    let others = [CTFontCopyFontDescriptor(base as CTFont)]
    let named = CTFontCreateWithName("Helvetica Neue" as CFString, Self.size, nil)
    let descriptor = CTFontDescriptorCreateCopyWithAttributes(
      CTFontCopyFontDescriptor(named), [kCTFontCascadeListAttribute: others] as CFDictionary
    )
    return CTFontCreateWithFontDescriptor(descriptor, Self.size, nil) as UIFont
  }

  private func window(_ on: Set<Difference>, _ frame: CGRect) -> UIWindow {
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    let window: UIWindow
    if on.contains(.scene), let scene { window = UIWindow(windowScene: scene) } else { window = UIWindow(frame: frame) }
    window.frame = frame
    window.backgroundColor = .white
    if on.contains(.largeText), #available(iOS 17.0, *) {
      window.traitOverrides.preferredContentSizeCategory = .accessibilityLarge
    }
    return window
  }

  private func look(_ name: String, _ on: Set<Difference>) throws {
    let font = font(on)
    let natural = NSAttributedString(string: Self.text, attributes: [.font: font]).size().width
    let frame = CGRect(x: 0, y: 0, width: (natural * 0.93).rounded(.down) + 26, height: 62)
    let window = window(on, frame)
    let field = BakeTextInput(frame: on.contains(.frameLast) ? .zero : frame)
    window.addSubview(field)
    window.isHidden = false
    var meta = bake_text_meta()
    meta.argb = 0xFF00_00FF
    meta.font_size = Float(Self.size)
    meta.weight = on.contains(.weight500) ? 500 : 400
    meta.max_lines = 1
    meta.inset_left = 13
    meta.inset_right = 13
    field.applyTextStyle(meta)
    field.applyPlaceholderColor(0xFF00_0000)
    field.applyControl(value: "", disabled: false, placeholderText: Self.text)
    if on.contains(.cascade) {
      field.font = font
      field.attributedPlaceholder = NSAttributedString(
        string: Self.text, attributes: [.font: font, .foregroundColor: UIColor.black]
      )
    }
    if on.contains(.frameLast) {
      window.layoutIfNeeded()
      field.applyFrame(frame)
    }
    window.layoutIfNeeded()
    // The app draws in a later turn of the run loop, not in the call that made the field.
    if on.contains(.turn) { RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.3)) }
    let format = UIGraphicsImageRendererFormat()
    format.scale = UIScreen.main.scale
    let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image {
      window.layer.render(in: $0.cgContext)
    }
    let labels = field.subviews.compactMap { $0 as? UILabel }.map {
      "\($0.frame) fit \($0.adjustsFontSizeToFitWidth) scale \($0.minimumScaleFactor)"
    }
    print("PROBE-SHRINK \(name): text \(natural), field \(frame.width), font \(font.fontName), scene",
          window.windowScene != nil, "size", field.traitCollection.preferredContentSizeCategory.rawValue, labels)
    window.isHidden = true
    let letters = Array(try XCTUnwrap(image.pngData()).base64EncodedString())
    let lines = stride(from: 0, to: letters.count, by: 2_000).map {
      String(letters[$0..<min($0 + 2_000, letters.count)])
    }
    for (index, line) in lines.enumerated() {
      print("PROBE-PNG iOS-\(UIDevice.current.systemVersion) \(name) 0.93 \(index + 1)/\(lines.count) \(line)")
    }
  }

  func testPrintWhatMakesThePlaceholderSmaller() throws {
    try look("nothing", [])
    for one in Difference.allCases { try look(one.rawValue, [one]) }
    try look("all", Set(Difference.allCases))
  }
}
#endif
