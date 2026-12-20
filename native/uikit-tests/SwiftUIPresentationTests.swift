@testable import BakeNativeKit
import SwiftUI
import XCTest

final class SwiftUIPresentationTests: XCTestCase {
  func testClosingSheetKeepsItsChildrenUntilDismissal() {
    let original = [SUINode(id: 1, kind: "text", text: "Original")]
    let next = [SUINode(id: 2, kind: "text", text: "Next")]
    var sheet = SUINode(id: 3, kind: "bottomsheet", props: ["isPresented": .bool(true)])
    XCTAssertEqual(sheet.sheetChildren(frozen: original), original)
    sheet.children = next
    XCTAssertEqual(sheet.sheetChildren(frozen: original), next)
    sheet.props["isPresented"] = .bool(false)
    XCTAssertEqual(sheet.sheetChildren(frozen: original), original)
    XCTAssertEqual(sheet.sheetChildren(frozen: []), next)
  }

  func testSheetSchemePrefersExplicitValueThenEnvironmentThenRoot() {
    var sheet = SUINode(id: 1, kind: "bottomsheet")
    XCTAssertEqual(sheet.sheetColorScheme(inheriting: "dark"), "dark")
    sheet.props["modifiers"] = .array([.object([
      "$type": .string("environment"), "key": .string("colorScheme"), "value": .string("light"),
    ])])
    XCTAssertEqual(sheet.sheetColorScheme(inheriting: "dark"), "light")
    sheet.props["colorScheme"] = .string("dark")
    XCTAssertEqual(sheet.sheetColorScheme(inheriting: "light"), "dark")
  }

  func testCSSComponentsAndSemanticColors() {
    XCTAssertEqual(SUICSSColor.parse("#0f08"), SUICSSColor.RGBA(r: 0, g: 1, b: 0, a: 136.0 / 255))
    XCTAssertEqual(SUICSSColor.parse("rgb(120% 0 -1 / 25%)"), SUICSSColor.RGBA(r: 1, g: 0, b: 0, a: 0.25))
    XCTAssertEqual(SUICSSColor.parse("hsl(-120deg, 100%, 50%)"), SUICSSColor.RGBA(r: 0, g: 0, b: 1, a: 1))
    XCTAssertEqual(SUICSSColor.parse(" RebeccaPurple "), SUICSSColor.RGBA(r: 0.4, g: 0.2, b: 0.6, a: 1))
    XCTAssertNil(SUICSSColor.parse("#12345"))
    XCTAssertNil(SUICSSColor.parse("rgb(x 2 3)"))
    XCTAssertEqual(SUIColor.parse("primary"), Color.primary)
    XCTAssertEqual(SUIColor.parse("accent"), Color.accentColor)
    XCTAssertEqual(SUIColor.parse("#ff0000"), Color(.sRGB, red: 1, green: 0, blue: 0))
    XCTAssertEqual(SUIEnums.horizontal("trailing"), .trailing)
    XCTAssertEqual(SUIEnums.vertical("firstTextBaseline"), .firstTextBaseline)
    XCTAssertEqual(SUIEnums.alignment("bottomLeading"), .bottomLeading)
    XCTAssertEqual(SUIEnums.alignment(nil), .center)
  }
}
