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
  func testDeclarativeOpacityRestoresBoxAndClippedOuterRing() throws {
    let owner = BakeVNextUIKitHost()
    let parent = UIView()
    let box = BakeView(frame: CGRect(x: 0, y: 0, width: 40, height: 40))
    parent.addSubview(box)
    defer { withExtendedLifetime((parent, owner)) {} }
    let table = owner.makeVTable()
    let ptr = Unmanaged.passUnretained(box).toOpaque()
    var visual = BakeResolvedVisual()
    visual.opacity = 1
    visual.overflow_clip = true
    visual.border_curve = 0x02
    visual.border_width = 2
    visual.border_argb = 0xff0000ff
    table.set_visual?(table.ctx, ptr, &visual)
    let ring = try XCTUnwrap(bakeAuxState(for: box, create: false)?.outerRingLayer)
    XCTAssertTrue(ring.superlayer === parent.layer)
    table.set_opacity_direct?(table.ctx, ptr, 0.25)
    XCTAssertEqual(box.layer.opacity, 0.25)
    XCTAssertEqual(ring.opacity, 0.25)
    table.set_visual?(table.ctx, ptr, &visual)
    XCTAssertEqual(box.layer.opacity, 1)
    XCTAssertEqual(ring.opacity, 1)
  }

  @MainActor
  func testDirectWritesAddNoAnimationsInsideUIKitAnimation() {
    let owner = BakeVNextUIKitHost()
    defer { withExtendedLifetime(owner) {} }
    let table = owner.makeVTable()
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    window.isHidden = false
    defer { window.isHidden = true }
    for view in [BakeView(), UIView()] {
      window.addSubview(view)
      view.frame = CGRect(x: 0, y: 0, width: 80, height: 40)
      view.layer.removeAllAnimations()
      CATransaction.begin()
      CATransaction.setDisableActions(false)
      UIView.animate(withDuration: 1) {
        let ptr = Unmanaged.passUnretained(view).toOpaque()
        var t = BakeTransform2D(a: 2, b: 0, c: 0, d: 2, tx: 6, ty: 3)
        table.set_transform_direct?(table.ctx, ptr, &t, 20, 80)
        table.set_opacity_direct?(table.ctx, ptr, 0.4)
      }
      XCTAssertFalse(CATransaction.disableActions())
      CATransaction.commit()
      XCTAssertEqual(view.layer.opacity, 0.4)
      XCTAssertEqual(view.layer.transform.m11, 2)
      XCTAssertEqual(view.layer.animationKeys() ?? [], [])
    }
  }

  @MainActor
  func testSwitchInputOnlyAndOrderedInputChange() {
    let owner = BakeVNextUIKitHost()
    let toggle = UISwitch()
    let input = UInt32(BAKE_HANDLER_INPUT)
    let change = UInt32(BAKE_HANDLER_CHANGE)
    var events: [String] = []
    owner.onEvent = { id, name, value, payload in
      XCTAssertEqual(id, 12)
      XCTAssertEqual(value, 1)
      XCTAssertEqual(payload as? String, "true")
      events.append(name)
    }
    toggle.isOn = true
    owner.bind(toggle, id: 12, mask: input)
    toggle.sendActions(for: .valueChanged)
    XCTAssertEqual(events, ["input"])
    events.removeAll()
    owner.bind(toggle, id: 12, mask: input | change)
    toggle.sendActions(for: .valueChanged)
    XCTAssertEqual(events, ["input", "change"])
  }

  @MainActor
  func testSliderCommitsOncePerEndAndRebindingRemovesOldActions() {
    let owner = BakeVNextUIKitHost()
    let slider = BakeVNextSlider()
    slider.maximumValue = 10
    slider.step = 2
    let input = UInt32(BAKE_HANDLER_INPUT)
    let change = UInt32(BAKE_HANDLER_CHANGE)
    var events: [String] = []
    owner.onEvent = { _, name, value, _ in events.append("\(name) \(Int(value))") }
    let endings: [UIControl.Event] = [.touchUpInside, .touchUpOutside, .touchCancel]
    for end in endings {
      owner.bind(slider, id: 9, mask: input | change)
      events.removeAll()
      slider.value = 3.8
      slider.sendActions(for: .valueChanged)
      slider.value = 6.2
      slider.sendActions(for: .valueChanged)
      XCTAssertEqual(events, ["input 4", "input 6"])
      slider.sendActions(for: end)
      XCTAssertEqual(events, ["input 4", "input 6", "change 6"])
    }
    owner.bind(slider, id: 9, mask: input)
    events.removeAll()
    slider.sendActions(for: .valueChanged)
    for end in endings { slider.sendActions(for: end) }
    XCTAssertEqual(events, ["input 6"])
  }

  @MainActor
  func testStickySubtreeMovesBetweenScrollOwnersAndClears() {
    let owner = BakeVNextUIKitHost()
    let outer = BakeScrollView()
    let inner = BakeScrollView()
    let other = BakeScrollView()
    for scroll in [outer, inner, other] {
      scroll.frame = CGRect(x: 0, y: 0, width: 200, height: 100)
      scroll.contentSize = CGSize(width: 200, height: 900)
    }
    let wrapper = BakeView()
    let sticky = BakeView()
    let fixed = BakeView()
    var top = BakeStickyConstraint()
    top.edge_mask = 1
    top.limit_h = 900
    var pin = BakeStickyConstraint()
    pin.edge_mask = 16
    owner.sticky(sticky, top)
    owner.sticky(fixed, pin)
    owner.insert(sticky, into: wrapper, at: 0)
    owner.insert(fixed, into: wrapper, at: 1)
    inner.contentOffset.y = 30
    outer.contentOffset.y = 60
    other.contentOffset.y = 90
    owner.insert(wrapper, into: inner, at: 0)
    owner.insert(inner, into: outer, at: 0)
    XCTAssertEqual(sticky.bakeStickyOffset.y, 30)
    XCTAssertEqual(fixed.bakeStickyOffset.y, 60)
    inner.applyStickyOffsets()
    XCTAssertEqual(fixed.bakeStickyOffset.y, 60)
    owner.remove(wrapper, from: inner)
    XCTAssertEqual(sticky.bakeStickyOffset, .zero)
    XCTAssertEqual(fixed.bakeStickyOffset, .zero)
    owner.insert(wrapper, into: other, at: 0)
    outer.applyStickyOffsets()
    inner.applyStickyOffsets()
    XCTAssertEqual(sticky.bakeStickyOffset.y, 90)
    XCTAssertEqual(fixed.bakeStickyOffset.y, 90)
    owner.insert(wrapper, into: inner, at: 0)
    other.applyStickyOffsets()
    XCTAssertEqual(sticky.bakeStickyOffset.y, 30)
    XCTAssertEqual(fixed.bakeStickyOffset.y, 60)
    owner.sticky(fixed, top)
    outer.applyStickyOffsets()
    XCTAssertEqual(fixed.bakeStickyOffset.y, 30)
    owner.sticky(sticky, nil)
    owner.sticky(fixed, nil)
    owner.insert(wrapper, into: other, at: 0)
    inner.applyStickyOffsets()
    XCTAssertFalse(sticky.bakeHasStickyConstraint)
    XCTAssertEqual(sticky.bakeStickyOffset, .zero)
    XCTAssertEqual(fixed.bakeStickyOffset, .zero)
  }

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
  func testLiveHostResolvesEditorsWithoutChangingTheRetainedHandle() throws {
    let services = BakeUIKitHost()
    defer { withExtendedLifetime(services) {} }
    let table = services.nativeHost.makeVTable()
    for multiline: UInt8 in [0, 1] {
      let ptr = try XCTUnwrap(table.create_view?(table.ctx, UInt8(BAKE_HOST_TEXT_INPUT), 0) ?? nil)
      defer { table.release_view?(table.ctx, ptr) }
      table.set_frame?(table.ctx, ptr, 10, 20, 120, 80)
      var patch = BakeControlPatch()
      patch.multiline = multiline
      table.set_control?(table.ctx, ptr, &patch)
      let editor = bakeMountedView(ptr)
      XCTAssertEqual(editor is BakeTextArea, multiline == 1)
      XCTAssertEqual(editor is BakeTextInput, multiline == 0)
      XCTAssertEqual(editor.bakeLayoutFrame, CGRect(x: 10, y: 20, width: 120, height: 80))
      table.set_control?(table.ctx, ptr, &patch)
      XCTAssertTrue(bakeMountedView(ptr) === editor)
    }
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
