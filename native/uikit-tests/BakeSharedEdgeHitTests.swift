#if canImport(UIKit)
@testable import BakeNativeKit
import UIKit
import XCTest

/// #769: boxes are half-open, as in the core. The first device pixel at or after a shared edge is
/// drawn by the right or lower box, so a touch there belongs to that box, also when the other one
/// paints last. Expected owners come from whole numbers (1/12 pt), never from the frames.
@MainActor
final class BakeSharedEdgeHitTests: XCTestCase {
  private static let phoneWidth = 440
  private static let phoneHeight = 956
  /// Container offsets in 1/12 pt: none, a snapped row (98 2/3 pt), a card at 16.25 pt.
  private static let none = 0
  private static let snappedRow = 1184
  private static let card = 195

  /// The frames and the touch of the failing E2E run, iPhone 16 at scale 3.
  func testTheTouchOfTheFailingRun() {
    let boxes = Boxes(vertical: false)
    boxes.place(offset: Self.snappedRow, edge: 96 * 12, gap: 0)
    XCTAssertEqual(boxes.owner(at: 584 * 4), "second")
  }

  func testEveryPixelEdgeAtScale2() {
    checkEveryEdge(scale: 2, offset: Self.none)
  }

  func testEveryPixelEdgeAtScale3() {
    checkEveryEdge(scale: 3, offset: Self.none)
    checkEveryEdge(scale: 3, offset: Self.snappedRow)
  }

  func testACardThatIsNotOnAWholePixel() {
    checkEveryEdge(scale: 2, offset: Self.card)
    checkEveryEdge(scale: 3, offset: Self.card)
  }

  func testThePointInTheMiddleOfAGapHitsNeither() {
    checkEveryGap(insideGap: { $0 / 2 })
  }

  func testTheFirstPixelOfAGapHitsNeither() {
    checkEveryGap(insideGap: { _ in 0 })
  }

  /// The last pixel before each edge belongs to the first box, the next one to the second.
  private func checkEveryEdge(scale: Int, offset: Int, line: UInt = #line) {
    let pixel = 12 / scale
    for vertical in [false, true] {
      let boxes = Boxes(vertical: vertical)
      var wrong: [String] = []
      var checked = 0
      for edge in stride(from: pixel, to: (vertical ? Self.phoneHeight : Self.phoneWidth) * 12 - offset, by: pixel) {
        boxes.place(offset: offset, edge: edge, gap: 0)
        let firstOfSecond = (offset + edge + pixel - 1) / pixel * pixel
        for (point, want) in [(firstOfSecond - pixel, "first"), (firstOfSecond, "second")] where point >= offset {
          checked += 1
          let got = boxes.owner(at: point)
          if got != want { wrong.append("edge \(offset + edge)/12, touch \(point)/12: \(got)") }
        }
      }
      XCTAssertTrue(
        wrong.isEmpty,
        "scale \(scale), offset \(offset)/12, vertical \(vertical): \(wrong.count) of \(checked) wrong, \(wrong.prefix(3))",
        line: line)
    }
  }

  private func checkEveryGap(insideGap: (Int) -> Int, line: UInt = #line) {
    for scale in [2, 3] {
      let pixel = 12 / scale
      let boxes = Boxes(vertical: false)
      var wrong: [String] = []
      for edge in stride(from: pixel, to: Self.phoneWidth * 12 - pixel, by: pixel) {
        boxes.place(offset: 0, edge: edge, gap: pixel)
        let point = edge + insideGap(pixel)
        let got = boxes.owner(at: point)
        if got != "neither" { wrong.append("touch \(point)/12: \(got)") }
      }
      XCTAssertTrue(wrong.isEmpty, "scale \(scale): \(wrong.count) wrong, \(wrong.prefix(3))", line: line)
    }
  }

  /// Two boxes in a container; the first one paints last. Lengths are in 1/12 pt. Frames are 32-bit
  /// as the core sends them, touches 64-bit as UIKit does.
  @MainActor
  private final class Boxes {
    private let vertical: Bool
    private let root = BakeView(frame: CGRect(x: 0, y: 0, width: 2000, height: 2000))
    private let container = BakeView()
    private let first = BakeView()
    private let second = BakeView()

    init(vertical: Bool) {
      self.vertical = vertical
      root.addSubview(container)
      container.addSubview(second)
      container.addSubview(first)
    }

    func place(offset: Int, edge: Int, gap: Int) {
      let start = Float(offset) / 12
      let firstEnd = Float(offset + edge) / 12
      let secondStart = Float(offset + edge + gap) / 12
      container.frame = rect(from: CGFloat(start), length: 1500)
      first.frame = rect(from: 0, length: CGFloat(firstEnd - start))
      second.frame = rect(from: CGFloat(secondStart - start), length: 96)
    }

    func owner(at point: Int) -> String {
      let along = CGFloat(point) / 12
      let hit = root.hitTest(vertical ? CGPoint(x: 20, y: along) : CGPoint(x: along, y: 20), with: nil)
      return hit === second ? "second" : hit === first ? "first" : "neither"
    }

    private func rect(from start: CGFloat, length: CGFloat) -> CGRect {
      vertical
        ? CGRect(x: 0, y: start, width: 400, height: length) : CGRect(x: start, y: 0, width: length, height: 400)
    }
  }
}
#endif
