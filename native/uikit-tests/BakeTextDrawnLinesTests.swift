#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

#if BAKE_DRAWN_LINES
/// The count a parity build reports is the one of the last draw, and only while it is still true.
@MainActor
final class BakeTextDrawnLinesTests: XCTestCase {
  private func label(_ text: String, width: CGFloat, height: CGFloat, maxLines: UInt8 = 0) -> BakeText {
    let label = BakeText(frame: CGRect(x: 0, y: 0, width: width, height: height))
    var meta = bake_text_meta()
    meta.font_size = 16
    meta.weight = 400
    meta.line_height = 20
    meta.max_lines = maxLines
    meta.argb = 0xFF12_3456
    label.applyText(text, meta: meta)
    return label
  }

  private func draw(_ label: BakeText) {
    _ = UIGraphicsImageRenderer(size: label.bounds.size).image { _ in label.draw(label.bounds) }
  }

  func testCountsTheLinesItDrew() {
    for (text, width, maxLines, want) in [
      ("one", 200, 0, 1),
      ("one\ntwo\nthree", 200, 0, 3),
      ("one\ntwo\nthree", 200, 2, 2),
      ("wwwwww wwwwww wwwwww", 90, 0, 3),
    ] as [(String, CGFloat, UInt8, Int)] {
      let label = label(text, width: width, height: 60, maxLines: maxLines)
      XCTAssertNil(label.drawnLines, "not drawn yet")
      draw(label)
      XCTAssertEqual(label.drawnLines, want, text)
    }
  }

  /// A text a little too wide for a box one line high stays on one line here, where the core counts
  /// two. The dump has to show that.
  func testShowsOneLineWhereTheToleranceKeepsIt() {
    let text = "office hours"
    let width = (text as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: 16)]).width
    let label = label(text, width: width - 1, height: 20)
    draw(label)
    XCTAssertEqual(label.drawnLines, 1)
  }

  func testAChangeDropsTheOldCount() {
    let changes: [(String, (BakeText) -> Void)] = [
      ("text", { $0.rawText = "other" }),
      ("width", { $0.frame.size.width = 50 }),
      ("line limit", { $0.lastMaxLines = 1 }),
      ("font", { $0.font = .systemFont(ofSize: 30) }),
    ]
    for (name, change) in changes {
      let label = label("one\ntwo", width: 200, height: 40)
      draw(label)
      XCTAssertEqual(label.drawnLines, 2)
      change(label)
      XCTAssertNil(label.drawnLines, name)
    }
  }

  /// `UILabel` paints justified text. Its lines are unknown, not the ones of an earlier draw.
  func testTextThatUILabelPaintsHasNoCount() {
    let label = label("one\ntwo", width: 200, height: 40)
    draw(label)
    label.textAlignment = .justified
    draw(label)
    XCTAssertNil(label.drawnLines)
  }

  func testTheDumpGetsTheCountOfTheNodeThatHasTheText() throws {
    let raw = """
      { "nodes": [
        { "path": "0", "lines": null, "node_ptr": 1 },
        { "path": "0/0", "lines": 2, "node_ptr": 2, "text_node_ptr": 3 },
        { "path": "0/1", "lines": 1, "node_ptr": 4 }
      ] }
      """
    let out = BakeLayoutDumpLogic.addDrawnLines(jsonString: raw) { [1: 9, 2: 9, 3: 1][$0] }
    let obj = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(out.utf8)) as? [String: Any])
    let nodes = try XCTUnwrap(obj["nodes"] as? [[String: Any]])
    XCTAssertEqual(nodes.map { $0["drawnLines"] as? Int }, [nil, 1, nil])
  }
}
#else
final class BakeTextDrawnLinesTests: XCTestCase {
  func testANormalBuildRecordsNothing() {
    let names = Mirror(reflecting: BakeText(frame: .zero)).children.compactMap(\.label)
    XCTAssertTrue(names.contains("rawText"))
    XCTAssertFalse(names.contains("drawnLinesRecord"))
  }
}
#endif
#endif
