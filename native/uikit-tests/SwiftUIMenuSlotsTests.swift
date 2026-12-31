@testable import BakeNativeKit
import XCTest

final class SwiftUIMenuSlotsTests: XCTestCase {
  func testTheFirstLabelWithContentCountsAndTheRestAreItems() {
    let text = { (id: Int) in SUINode(id: id, kind: "text", text: "Chat") }
    let button = SUINode(id: 9, kind: "button", props: ["label": .string("Mute")])
    let menu = SUINode(id: 2, kind: "menu", children: [
      SUINode(id: 3, kind: "menulabel"),
      button,
      SUINode(id: 4, kind: "menulabel", children: [text(5)]),
      SUINode(id: 6, kind: "menulabel", children: [text(7)]),
    ])
    let slots = SUIMenuSlots.extract(from: menu)
    XCTAssertEqual(slots.label?.id, 4)
    XCTAssertEqual(slots.items, [button])
    XCTAssertNil(SUIMenuSlots.extract(from: SUINode(id: 2, kind: "menu", children: [button])).label)
  }
}
