#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// Not for `main`: the time to draw 10 lines with one `text-shadow` (#965), for information, without a limit.
/// It uses only what exists before and after the fix, so the same file runs at both commits.
@MainActor
final class BakeTextShadowDrawTimeTests: XCTestCase {
  private let size = CGSize(width: 320, height: 240)

  private func label(shadow: String) -> BakeText {
    let label = BakeText(frame: CGRect(origin: .zero, size: size))
    var meta = bake_text_meta()
    meta.font_size = 17
    meta.weight = 400
    meta.line_height = 24
    meta.argb = 0xff00_0000
    label.applyText((0..<10).map { "Line \($0) of a text with shadow" }.joined(separator: "\n"), meta: meta)
    label.applyTextExtras(fontFamilyCSV: "", fontSynthesis: bakeFontSynthesisAll, textShadowSpec: shadow)
    return label
  }

  /// Milliseconds for each of `count` draws into one bitmap, after 30 that do not count.
  private func times(_ label: BakeText, count: Int = 300) throws -> [Double] {
    let format = UIGraphicsImageRendererFormat()
    format.scale = CGFloat(label.textScale)
    format.preferredRange = .standard
    var out: [Double] = []
    var drawn = true
    _ = UIGraphicsImageRenderer(size: size, format: format).image { renderer in
      let ctx = renderer.cgContext
      for i in 0..<(count + 30) {
        ctx.clear(CGRect(origin: .zero, size: size))
        let time = ContinuousClock().measure {
          autoreleasepool { drawn = label.drawCoreText(in: label.bounds, ctx: ctx) && drawn }
        }
        if i >= 30 { out.append(Double(time.components.attoseconds) / 1e15 + Double(time.components.seconds) * 1000) }
      }
    }
    XCTAssertTrue(drawn, "the text was not drawn")
    return out.sorted()
  }

  func testDrawTimeOfTenLines() throws {
    let shadows = [("no shadow", ""), ("blur 0", "1,1,0,4294901760"), ("blur 4", "1,1,4,4294901760")]
    var all = [String: [Double]]()
    // Three rounds in turn, so that a change of the machine's speed reaches every case.
    for _ in 0..<3 {
      for (name, shadow) in shadows { all[name, default: []] += try times(label(shadow: shadow)) }
    }
    for (name, _) in shadows {
      let sorted = try XCTUnwrap(all[name]).sorted()
      XCTAssertEqual(sorted.count, 900)
      print(String(
        format: "draw-time | %@ | 10 lines | scale %.0f | median %.3f ms | p95 %.3f ms | %d draws",
        name, label(shadow: "").textScale, sorted[sorted.count / 2], sorted[sorted.count * 95 / 100], sorted.count
      ))
    }
  }
}
#endif
