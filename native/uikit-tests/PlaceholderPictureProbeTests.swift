#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A probe, not for a merge: prints pictures of a placeholder that is too wide, as PNG in base64, 2,000 letters a line.
@MainActor
final class PlaceholderPictureProbeTests: XCTestCase {
  private func field(_ text: String, rtl: Bool, width: CGFloat) -> BakeTextInput {
    var meta = bake_text_meta()
    meta.argb = 0xFF00_00FF
    meta.font_size = 31.0588
    meta.weight = 400
    meta.max_lines = 1
    meta.direction = rtl ? 1 : 0
    meta.inset_left = 13
    meta.inset_right = 13
    let field = BakeTextInput(frame: CGRect(x: 0, y: 0, width: width, height: 60))
    field.applyTextStyle(meta)
    field.applyPlaceholderColor(0xFF00_0000)
    field.applyControl(value: "", disabled: false, placeholderText: text)
    return field
  }

  func testPrintPicturesOfAPlaceholder() throws {
    let system = UIDevice.current.systemVersion
    for (name, text, rtl) in [("ltr", "name@acme.dev", false), ("rtl", "שלום עולם שלום", true)] {
      let font = bakeFont(size: CGFloat(Float(31.0588)), weight: 400, italic: false)
      let natural = NSAttributedString(string: text, attributes: [.font: font]).size().width.rounded(.up)
      for part: CGFloat in [1.1, 0.93, 0.5] {
        let shown = field(text, rtl: rtl, width: (natural * part).rounded(.down) + 26)
        let window = UIWindow(frame: shown.bounds)
        window.backgroundColor = .white
        window.addSubview(shown)
        window.isHidden = false
        window.layoutIfNeeded()
        let format = UIGraphicsImageRendererFormat()
        format.scale = UIScreen.main.scale
        let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image {
          window.layer.render(in: $0.cgContext)
        }
        window.isHidden = true
        let letters = Array(try XCTUnwrap(image.pngData()).base64EncodedString())
        let lines = stride(from: 0, to: letters.count, by: 2_000).map {
          String(letters[$0..<min($0 + 2_000, letters.count)])
        }
        for (index, line) in lines.enumerated() {
          print("PROBE-PNG iOS-\(system) \(name) \(part) \(index + 1)/\(lines.count) \(line)")
        }
      }
    }
  }
}
#endif
