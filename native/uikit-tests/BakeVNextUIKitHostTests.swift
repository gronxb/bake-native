@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import XCTest
#if canImport(UIKit)
import UIKit
#endif

final class BakeVNextUIKitHostTests: XCTestCase {
  func testImportedHostLayoutMatchesRustOn64BitAppleTargets() {
    XCTAssertEqual(MemoryLayout<BakeHostNodeKind>.stride, 1)
    XCTAssertEqual(MemoryLayout<BakeTransform2D>.stride, 24)
    XCTAssertEqual(MemoryLayout<BakeShadowSpec>.stride, 24)
    XCTAssertEqual(MemoryLayout<BakeGradientSpec>.stride, 40)
    XCTAssertEqual(MemoryLayout<BakeStickyConstraint>.stride, 52)
    XCTAssertEqual(MemoryLayout<BakeResolvedVisual>.stride, 156)
    XCTAssertEqual(MemoryLayout<BakeResolvedTextRun>.stride, 56)
    XCTAssertEqual(MemoryLayout<BakeResolvedTextRuns>.stride, 40)
    XCTAssertEqual(MemoryLayout<BakeResolvedImage>.stride, 56)
    XCTAssertEqual(MemoryLayout<BakeControlPatch>.stride, 88)
    XCTAssertEqual(MemoryLayout<BakeCustomPayload>.stride, 48)
    XCTAssertEqual(MemoryLayout<BakeListConfig>.stride, 16)
    XCTAssertEqual(MemoryLayout<BakeResolvedA11y>.stride, 72)
    XCTAssertEqual(MemoryLayout<BakeTextMeasureReq>.stride, 56)
    XCTAssertEqual(MemoryLayout<BakeHttpReq>.stride, 80)
    XCTAssertEqual(MemoryLayout<BakeModuleCall>.stride, 56)
    XCTAssertEqual(MemoryLayout<BakeCHostVTable>.stride, 208)
    XCTAssertEqual(MemoryLayout<BakePrefetchRequest>.stride, 120)
    XCTAssertEqual(MemoryLayout<BakePrefetchHead>.stride, 48)
    XCTAssertEqual(MemoryLayout<BakePrefetchCallbacks>.stride, 48)
  }

  func testServiceInputsOutliveBorrowedSlices() {
    var bytes: [UInt8] = [255, 0, 42]
    let request = bytes.withUnsafeBufferPointer { buffer in
      var req = BakeHttpReq()
      req.request_id = UInt64.max
      req.body_ptr = buffer.baseAddress
      req.body_len = buffer.count
      req.timeout_ms = 500
      return BakeVNextPayloads.HTTP(req)
    }
    bytes[2] = 0
    XCTAssertEqual(request.body, Data([255, 0, 42]))
    XCTAssertEqual(request.id, UInt64.max)
    XCTAssertEqual(request.timeoutMilliseconds, 500)
    XCTAssertFalse(request.allowHTTP)
    let name = "a\u{0}한"
    let module = Array(name.utf8).withUnsafeBufferPointer { buffer in
      var call = BakeModuleCall()
      call.module_ptr = buffer.baseAddress
      call.module_len = buffer.count
      return BakeVNextPayloads.Module(call)
    }
    XCTAssertEqual(module.module, name)
    XCTAssertEqual(module.method, "")
  }

  func testResolvedPaintAndImageUseClockwiseEdges() {
    var visual = BakeResolvedVisual()
    visual.radius = (1, 2, 3, 4)
    visual.border_widths = (5, 6, 7, 8)
    visual.opacity = 0.375
    visual.overflow_clip = true
    visual.shadow.color_argb = 0xff010203
    visual.gradient.stop_count = 2
    let result = BakeVNextPayloads.visual(visual)
    XCTAssertEqual([result.radius_tl, result.radius_tr, result.radius_br, result.radius_bl], [1, 2, 3, 4])
    XCTAssertEqual(result.border_widths.3, 8)
    XCTAssertEqual(result.opacity, 0.375)
    XCTAssertEqual(result.overflow_clip, 1)
    XCTAssertEqual(result.shadow.color_argb, 0xff010203)
    XCTAssertEqual(result.gradient.stop_count, 2)
    var image = BakeResolvedImage()
    image.insets = (8, 7, 6, 5)
    image.pos_x_pct = 0.75
    let spec = BakeVNextPayloads.image(image)
    XCTAssertEqual([spec.inset_top, spec.inset_right, spec.inset_bottom, spec.inset_left], [8, 7, 6, 5])
    XCTAssertEqual(spec.pos_x_pct, 0.75)
  }

  func testAccessibilityAndListAxes() {
    let descriptor = Array("Play".utf8).withUnsafeBufferPointer { bytes in
      var props = BakeResolvedA11y()
      props.role = 1
      props.label_ptr = bytes.baseAddress
      props.label_len = bytes.count
      props.flags = UInt32(BAKE_A11Y_DISABLED)
      return BakeVNextPayloads.accessibility(props)
    }
    XCTAssertEqual(descriptor.label, "Play")
    XCTAssertTrue(descriptor.traits.contains(.button))
    XCTAssertTrue(descriptor.isDisabled)
    XCTAssertEqual(BakeVNextPayloads.listOffset(42, horizontal: true), CGPoint(x: 42, y: 0))
    XCTAssertEqual(BakeVNextPayloads.listOffset(42, horizontal: false), CGPoint(x: 0, y: 42))
  }

  #if canImport(UIKit)
  @MainActor
  func testListRecyclesSlotsAndDirectUpdatesReachLayer() throws {
    let owner = BakeVNextUIKitHost()
    defer { withExtendedLifetime(owner) {} }
    let table = owner.makeVTable()
    let listPtr = try XCTUnwrap(table.create_view?(table.ctx, UInt8(BAKE_HOST_LIST), 0) ?? nil)
    defer { table.release_view?(table.ctx, listPtr) }
    let list = try XCTUnwrap(Unmanaged<UIView>.fromOpaque(listPtr).takeUnretainedValue() as? BakeCollectionList)
    var lastOffset: CGPoint?
    owner.onScrollOffset = { id, offset in
      XCTAssertEqual(id, 123)
      lastOffset = offset
    }
    table.set_handlers?(table.ctx, listPtr, 123, 0)
    let slot = try XCTUnwrap(table.create_view?(table.ctx, UInt8(BAKE_HOST_VIEW), 0) ?? nil)
    defer { table.release_view?(table.ctx, slot) }
    table.set_frame?(table.ctx, listPtr, 0, 0, 200, 80)
    var config = BakeListConfig(item_count: 10, item_height: 50, horizontal: 1, flags: 0)
    table.set_list_config?(table.ctx, listPtr, &config)
    table.insert_child?(table.ctx, listPtr, slot, 0)
    XCTAssertEqual(list.registeredSlotCount, 1)
    XCTAssertTrue(list.isHorizontal)
    table.list_scroll_to?(table.ctx, listPtr, 75, 0)
    XCTAssertEqual(lastOffset, CGPoint(x: 75, y: 0))
    XCTAssertEqual(list.contentOffset.x, 75, accuracy: 0.01)
    table.remove_child?(table.ctx, listPtr, slot)
    XCTAssertEqual(list.registeredSlotCount, 0)
    let v = Unmanaged<UIView>.fromOpaque(slot).takeUnretainedValue()
    table.set_frame?(table.ctx, slot, 10, 20, 50, 60)
    var transform = BakeTransform2D(a: 2, b: 0, c: 0, d: 3, tx: 11, ty: 7)
    table.set_transform_direct?(table.ctx, slot, &transform, 25, 75)
    table.set_opacity_direct?(table.ctx, slot, 0.25)
    XCTAssertEqual(v.layer.anchorPoint, CGPoint(x: 0.25, y: 0.75))
    XCTAssertEqual(v.layer.transform.m11, 2)
    XCTAssertEqual(v.layer.transform.m42, 7)
    XCTAssertEqual(v.layer.opacity, 0.25)
    XCTAssertEqual(v.bounds.size, CGSize(width: 50, height: 60))
  }

  @MainActor
  func testDocumentUsesCopiedCallbacksAndBorrowsRoot() throws {
    let owner = BakeVNextUIKitHost()
    let root = UIView()
    defer { withExtendedLifetime((owner, root)) {} }
    var commits = 0
    owner.onCommitEnd = { commits += 1 }
    var table = owner.makeVTable()
    let doc = try XCTUnwrap(bake_vnext_doc_new(&table, Unmanaged.passUnretained(root).toOpaque()))
    defer { bake_vnext_doc_free(doc) }
    table.on_commit_end = nil
    XCTAssertNotNil(bake_vnext_doc_root(doc))
    _ = bake_vnext_doc_commit(doc, 320, 480)
    XCTAssertEqual(commits, 1)
    XCTAssertEqual(bake_vnext_doc_commit(doc, 320, 480).nodes_visited, 0)
  }
  #endif
}
