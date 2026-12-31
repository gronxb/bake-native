@testable import BakeNativeKit
import XCTest

/// The rule of plain SwiftUI, measured on iOS with `View` modifiers (#564).
final class SUIFontWeightRuleTests: XCTestCase {
  private enum Step {
    case bold
    case number(Int)
  }

  /// `outerFirst` lists the modifiers from the outermost inwards.
  private func rule(_ outerFirst: [Step]) -> SUIFontWeightRule {
    outerFirst.reduce(into: SUIFontWeightRule()) { rule, step in
      switch step {
      case .bold: rule.addBold()
      case let .number(css): rule.addNumber(css)
      }
    }
  }

  private func check(
    _ outerFirst: [Step], _ kind: SUIFontWeightRule.Kind, _ number: Int?, bold: Bool, line: UInt = #line
  ) {
    let resolved = rule(outerFirst).resolved(for: kind)
    XCTAssertEqual(resolved.number, number, "\(kind) \(outerFirst)", line: line)
    XCTAssertEqual(resolved.bold, bold, "\(kind) \(outerFirst)", line: line)
  }

  func testWithoutANumber() {
    for kind in SUIFontWeightRule.Kind.allCases { check([], kind, nil, bold: false) }
    check([.bold], .system, nil, bold: true)
    check([.bold], .installed, nil, bold: true)
    check([.bold], .bundle, 700, bold: false)
  }

  func testANumberWinsOverBoldAroundIt() {
    for kind in SUIFontWeightRule.Kind.allCases {
      for css in stride(from: 100, through: 900, by: 100) {
        check([.number(css)], kind, css, bold: false)
        check([.bold, .number(css)], kind, css, bold: false)
      }
    }
  }

  func testBoldInsideANumber() {
    for (css, bundle) in [
      (100, 700), (200, 700), (300, 700), (400, 700), (500, 700), (600, 600), (700, 700), (800, 800), (900, 900),
    ] {
      check([.number(css), .bold], .system, css, bold: false)
      // SwiftUI looks at the face it finds for the number and makes it bold if it is not.
      check([.number(css), .bold], .installed, css, bold: true)
      check([.number(css), .bold], .bundle, bundle, bold: false)
    }
  }

  func testTheInnermostNumberCounts() {
    check([.number(700), .bold, .number(300)], .bundle, 300, bold: false)
    check([.number(300), .number(600), .bold], .bundle, 600, bold: false)
    check([.bold, .number(300), .bold], .bundle, 700, bold: false)
    check([.bold, .number(300), .bold], .system, 300, bold: false)
  }
}
