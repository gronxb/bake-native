import XCTest
@testable import BakeNativeKit

final class SwiftUIContextMenuTests: XCTestCase {
  func testExtractsExplicitTriggerItemsAndPreview() {
    let trigger = SUINode(id: 2, kind: "contextmenutrigger", children: [
      SUINode(id: 3, kind: "text", text: "Post card"),
    ])
    let items = SUINode(id: 4, kind: "contextmenuitems", children: [
      SUINode(id: 5, kind: "button", props: ["label": .string("Share"), "systemImage": .string("square.and.arrow.up")]),
      SUINode(id: 6, kind: "divider"),
      SUINode(id: 7, kind: "menu", props: ["label": .string("@maria_rcks")], children: [
        SUINode(id: 8, kind: "button", props: ["label": .string("Mute"), "role": .string("destructive")]),
      ]),
    ])
    let preview = SUINode(id: 9, kind: "contextmenupreview", children: [
      SUINode(id: 10, kind: "vstack", children: [
        SUINode(id: 11, kind: "text", text: "Expanded post preview"),
      ]),
    ])
    let root = SUINode(id: 1, kind: "contextmenu", children: [items, preview, trigger])

    let slots = SUIContextMenuSlots.extract(from: root)
    XCTAssertEqual(slots.trigger, trigger)
    XCTAssertTrue(slots.fallbackTriggers.isEmpty)
    XCTAssertTrue(slots.hasTrigger)
    XCTAssertTrue(slots.hasItems)
    XCTAssertEqual(slots.items.map(\.id), [5, 6, 7])
    XCTAssertTrue(slots.hasPreview)
    XCTAssertEqual(slots.preview, preview)
  }

  func testFallsBackToDirectNonSlotChildrenWhenTriggerIsOmitted() {
    let card = SUINode(id: 2, kind: "text", text: "Direct trigger")
    let items = SUINode(id: 3, kind: "contextmenuitems", children: [
      SUINode(id: 4, kind: "button", props: ["label": .string("Copy")]),
    ])
    let root = SUINode(id: 1, kind: "contextmenu", children: [card, items])

    let slots = SUIContextMenuSlots.extract(from: root)
    XCTAssertNil(slots.trigger)
    XCTAssertEqual(slots.fallbackTriggers, [card])
    XCTAssertTrue(slots.hasTrigger)
    XCTAssertTrue(slots.hasItems)
    XCTAssertFalse(slots.hasPreview)
  }

  func testIgnoresEmptyPreviewAndHandlesMissingOrEmptyItems() {
    let trigger = SUINode(id: 2, kind: "contextmenutrigger", children: [
      SUINode(id: 3, kind: "text", text: "Card"),
    ])
    let emptyPreview = SUINode(id: 4, kind: "contextmenupreview", children: [])
    let emptyItems = SUINode(id: 5, kind: "contextmenuitems", children: [])
    let root = SUINode(id: 1, kind: "contextmenu", children: [trigger, emptyItems, emptyPreview])

    let slots = SUIContextMenuSlots.extract(from: root)
    XCTAssertTrue(slots.hasTrigger)
    XCTAssertFalse(slots.hasItems)
    XCTAssertFalse(slots.hasPreview)
    XCTAssertNil(slots.preview)
  }

  func testFlattensMultipleItemGroupsInOrder() {
    let trigger = SUINode(id: 2, kind: "contextmenutrigger", children: [
      SUINode(id: 3, kind: "text", text: "Row"),
    ])
    let first = SUINode(id: 4, kind: "contextmenuitems", children: [
      SUINode(id: 5, kind: "button", props: ["label": .string("Pin")]),
    ])
    let second = SUINode(id: 6, kind: "contextmenuitems", children: [
      SUINode(id: 7, kind: "button", props: ["label": .string("Delete"), "role": .string("destructive")]),
    ])
    let root = SUINode(id: 1, kind: "contextmenu", children: [trigger, first, second])

    let slots = SUIContextMenuSlots.extract(from: root)
    XCTAssertEqual(slots.items.map(\.id), [5, 7])
  }

  func testSkipsEmptyLeadingTriggerInFavorOfNonEmptyTriggerOrFallback() {
    let emptyTrigger = SUINode(id: 2, kind: "contextmenutrigger", children: [])
    let realTrigger = SUINode(id: 3, kind: "contextmenutrigger", children: [
      SUINode(id: 4, kind: "text", text: "Visible trigger"),
    ])
    let items = SUINode(id: 5, kind: "contextmenuitems", children: [
      SUINode(id: 6, kind: "button", props: ["label": .string("Copy")]),
    ])
    let withSecond = SUINode(id: 1, kind: "contextmenu", children: [emptyTrigger, realTrigger, items])
    let slotsWithSecond = SUIContextMenuSlots.extract(from: withSecond)
    XCTAssertEqual(slotsWithSecond.trigger, realTrigger)
    XCTAssertTrue(slotsWithSecond.hasTrigger)

    let fallback = SUINode(id: 7, kind: "text", text: "Fallback card")
    let withFallback = SUINode(id: 1, kind: "contextmenu", children: [emptyTrigger, fallback, items])
    let slotsWithFallback = SUIContextMenuSlots.extract(from: withFallback)
    XCTAssertNil(slotsWithFallback.trigger)
    XCTAssertEqual(slotsWithFallback.fallbackTriggers, [fallback])
    XCTAssertTrue(slotsWithFallback.hasTrigger)
  }

  func testSupportsDirectTextChildrenInTriggerPreviewAndRootFallback() {
    let textTrigger = SUINode(id: 2, kind: "contextmenutrigger", text: "Hold me")
    let textPreview = SUINode(id: 3, kind: "contextmenupreview", text: "Expanded text")
    let items = SUINode(id: 4, kind: "contextmenuitems", children: [
      SUINode(id: 5, kind: "button", props: ["label": .string("Share")]),
    ])
    let root = SUINode(id: 1, kind: "contextmenu", children: [textTrigger, items, textPreview])

    let slots = SUIContextMenuSlots.extract(from: root)
    XCTAssertEqual(slots.trigger, textTrigger)
    XCTAssertTrue(slots.hasTrigger)
    XCTAssertEqual(slots.preview, textPreview)
    XCTAssertTrue(slots.hasPreview)

    let directTextRoot = SUINode(id: 10, kind: "contextmenu", text: "Direct label", children: [items])
    let directSlots = SUIContextMenuSlots.extract(from: directTextRoot)
    XCTAssertEqual(directSlots.fallbackText, "Direct label")
    XCTAssertTrue(directSlots.hasTrigger)
  }

  func testContextMenuContainersGroupAccessibilityChildren() {
    XCTAssertTrue(SUINode(id: 1, kind: "contextmenu").groupsAccessibilityChildren)
    XCTAssertTrue(SUINode(id: 2, kind: "contextmenutrigger").groupsAccessibilityChildren)
    XCTAssertTrue(SUINode(id: 3, kind: "contextmenupreview").groupsAccessibilityChildren)
    XCTAssertFalse(SUINode(id: 4, kind: "contextmenuitems").groupsAccessibilityChildren)
  }

  @MainActor
  func testMeasureRendersDirectTextTriggerWithNonZeroSize() {
    let host = SUINode(id: 1, kind: "host", children: [
      SUINode(id: 2, kind: "contextmenu", children: [
        SUINode(id: 3, kind: "contextmenutrigger", text: "Hold me"),
        SUINode(id: 4, kind: "contextmenuitems", children: [
          SUINode(id: 5, kind: "button", props: ["label": .string("Copy")]),
        ]),
      ]),
    ])
    let size = SUIMeasure.size(of: host, width: 320)
    XCTAssertGreaterThan(size.width, 10)
    XCTAssertGreaterThan(size.height, 10)
  }

  func testJsonRoundTripPreservesContextMenuTree() {
    let tree = SUINode(id: 1, kind: "host", children: [
      SUINode(id: 2, kind: "contextmenu", children: [
        SUINode(id: 3, kind: "contextmenutrigger", children: [
          SUINode(id: 4, kind: "text", text: "Hold me"),
        ]),
        SUINode(id: 5, kind: "contextmenuitems", children: [
          SUINode(id: 6, kind: "button", props: ["label": .string("Copy"), "systemImage": .string("doc.on.doc")]),
        ]),
        SUINode(id: 7, kind: "contextmenupreview", children: [
          SUINode(id: 8, kind: "text", text: "Preview"),
        ]),
      ]),
    ])

    let decoded = SUINode.from(json: tree.json)
    XCTAssertEqual(decoded, tree)
  }

  @MainActor
  func testMeasureOnlyMeasuresTriggerNotHiddenItemsOrPreview() {
    let triggerOnly = SUINode(id: 1, kind: "host", children: [
      SUINode(id: 2, kind: "text", text: "Compact trigger"),
    ])
    let withContextMenu = SUINode(id: 1, kind: "host", children: [
      SUINode(id: 2, kind: "contextmenu", children: [
        SUINode(id: 3, kind: "contextmenutrigger", children: [
          SUINode(id: 4, kind: "text", text: "Compact trigger"),
        ]),
        SUINode(id: 5, kind: "contextmenuitems", children: [
          SUINode(id: 6, kind: "button", props: ["label": .string("Action 1")]),
          SUINode(id: 7, kind: "button", props: ["label": .string("Action 2")]),
          SUINode(id: 8, kind: "button", props: ["label": .string("Action 3")]),
        ]),
        SUINode(id: 9, kind: "contextmenupreview", children: [
          SUINode(id: 10, kind: "vstack", props: [
            "modifiers": .array([.object(["$type": .string("frame"), "width": .number(320), "height": .number(400)])]),
          ], children: [
            SUINode(id: 11, kind: "text", text: "Tall preview card"),
          ]),
        ]),
      ]),
    ])

    let plainSize = SUIMeasure.size(of: triggerOnly, width: 320)
    let menuSize = SUIMeasure.size(of: withContextMenu, width: 320)
    XCTAssertGreaterThan(menuSize.height, 0)
    XCTAssertEqual(menuSize.height, plainSize.height, accuracy: 2.0)
  }

  @MainActor
  func testMeasureUsesPortalProviderSizeWithoutTouchingLivePortalViews() {
    @MainActor final class MockPortals: SUIPortalProvider {
      var viewRequests: [Int] = []
      var sizeRequests: [(Int, CGFloat)] = []
      func portalView(_ id: Int) -> SUIPlatformView? {
        viewRequests.append(id)
        return nil
      }
      func portalSize(_ id: Int, width: CGFloat) -> CGSize? {
        sizeRequests.append((id, width))
        return id == 4 ? CGSize(width: 280, height: 96) : nil
      }
    }

    let portals = MockPortals()
    let host = SUINode(id: 1, kind: "host", children: [
      SUINode(id: 2, kind: "contextmenu", children: [
        SUINode(id: 3, kind: "contextmenutrigger", children: [
          SUINode(id: 4, kind: "bakeview"),
        ]),
        SUINode(id: 5, kind: "contextmenuitems", children: [
          SUINode(id: 6, kind: "button", props: ["label": .string("Bookmark")]),
        ]),
        SUINode(id: 7, kind: "contextmenupreview", children: [
          SUINode(id: 8, kind: "bakeview"),
        ]),
      ]),
    ])

    let measured = SUIMeasure.size(of: host, width: 360, portals: portals)
    XCTAssertTrue(portals.viewRequests.isEmpty, "SUIMeasure must not reparent live portal views")
    XCTAssertFalse(portals.sizeRequests.isEmpty, "SUIMeasure should query portalSize for BakeView trigger")
    XCTAssertGreaterThanOrEqual(measured.height, 96)
    XCTAssertLessThan(measured.height, 140)
  }
}
