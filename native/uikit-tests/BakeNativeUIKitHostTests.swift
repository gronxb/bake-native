@testable import BakeNativeKit
import CBakeNativeRust
import Foundation
import XCTest
#if canImport(UIKit)
import UIKit
#endif

final class BakeNativeUIKitHostTests: XCTestCase {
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
    XCTAssertEqual(MemoryLayout<BakeListConfig>.stride, 24)
    XCTAssertEqual(MemoryLayout<BakeResolvedA11y>.stride, 72)
    XCTAssertEqual(MemoryLayout<BakeTextMeasureReq>.stride, 56)
    XCTAssertEqual(MemoryLayout<BakeHttpReq>.stride, 80)
    XCTAssertEqual(MemoryLayout<BakeModuleCall>.stride, 56)
    XCTAssertEqual(MemoryLayout<BakeCHostVTable>.stride, 256)
    XCTAssertEqual(MemoryLayout<BakeCHostVTable>.offset(of: \.apply_paint), 208)
    XCTAssertEqual(MemoryLayout<BakeCHostVTable>.offset(of: \.set_text_insets), 216)
    XCTAssertEqual(MemoryLayout<BakeCHostVTable>.offset(of: \.set_scroll_range), 224)
    XCTAssertEqual(MemoryLayout<BakeCHostVTable>.offset(of: \.set_refresh_color), 232)
    XCTAssertEqual(MemoryLayout<BakeCHostVTable>.offset(of: \.set_on_refresh), 240)
    XCTAssertEqual(MemoryLayout<BakeCHostVTable>.offset(of: \.set_refreshing), 248)
    XCTAssertEqual(MemoryLayout<BakeCHostVTable>.offset(of: \.request_frame), 184)
    XCTAssertEqual(MemoryLayout<BakeCHostVTable>.offset(of: \.start_http), 192)
    XCTAssertEqual(MemoryLayout<BakeCHostVTable>.offset(of: \.invoke_module), 200)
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
      return (body: BakeHostPayloads.data(req.body_ptr, req.body_len), id: req.request_id,
              timeoutMilliseconds: req.timeout_ms, allowHTTP: req.allow_http != 0)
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
      return (module: BakeHostPayloads.string(call.module_ptr, call.module_len),
              method: BakeHostPayloads.string(call.method_ptr, call.method_len))
    }
    XCTAssertEqual(module.module, name)
    XCTAssertEqual(module.method, "")
  }

  func testResolvedImageUsesClockwiseEdges() {
    var image = BakeResolvedImage()
    image.insets = (8, 7, 6, 5)
    image.pos_x_pct = 0.75
    let spec = BakeHostPayloads.image(image)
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
      return BakeHostPayloads.accessibility(props)
    }
    XCTAssertEqual(descriptor.label, "Play")
    XCTAssertTrue(descriptor.traits.contains(.button))
    XCTAssertTrue(descriptor.isDisabled)
    XCTAssertEqual(BakeHostPayloads.listOffset(42, horizontal: true), CGPoint(x: 42, y: 0))
    XCTAssertEqual(BakeHostPayloads.listOffset(42, horizontal: false), CGPoint(x: 0, y: 42))
  }

  #if canImport(UIKit)
  @MainActor
  func testDeclarativeOpacityRestoresBoxAndClippedOuterRing() throws {
    let services = BakeUIKitHost()
    defer { withExtendedLifetime(services) {} }
    let owner = services.nativeHost
    let parent = UIView()
    let box = BakeView(frame: CGRect(x: 0, y: 0, width: 40, height: 40))
    parent.addSubview(box)
    defer { withExtendedLifetime(parent) {} }
    let table = owner.makeVTable()
    let ptr = Unmanaged.passUnretained(box).toOpaque()
    var properties = BakePaintProperties()
    properties.opacity = 1
    properties.overflow_clip = 1
    properties.border_curve = 0x02
    var border = BakePaintItem()
    border.tag = 2
    let width = Float(2).bitPattern
    border.payload = (0xff0000ff, 0xff0000ff, 0xff0000ff, 0xff0000ff, width, width, width, width)
    var fill = BakePaintItem()
    fill.tag = 1
    fill.flags = 0xf000
    fill.payload.7 = width
    let paint = try XCTUnwrap(table.apply_paint)
    XCTAssertNil(table.set_visual)
    [fill, border].withUnsafeBufferPointer {
      paint(table.ctx, ptr, &properties, $0.baseAddress, 2, 2 * MemoryLayout<BakePaintItem>.stride, 0)
    }
    XCTAssertTrue(box.clipsToBounds)
    let ring = try XCTUnwrap(bakeAuxState(for: box, create: false)?.outerRingLayer)
    XCTAssertTrue(ring.superlayer === parent.layer)
    table.set_opacity_direct?(table.ctx, ptr, 0.25)
    XCTAssertEqual(box.layer.opacity, 0.25)
    XCTAssertEqual(ring.opacity, 0.25)
    [fill, border].withUnsafeBufferPointer {
      paint(table.ctx, ptr, &properties, $0.baseAddress, 2, 2 * MemoryLayout<BakePaintItem>.stride, 0)
    }
    XCTAssertEqual(box.layer.opacity, 1)
    XCTAssertEqual(ring.opacity, 1)
  }

  @MainActor
  func testDirectWritesAddNoAnimationsInsideUIKitAnimation() {
    let services = BakeUIKitHost()
    defer { withExtendedLifetime(services) {} }
    let owner = services.nativeHost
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
    let services = BakeUIKitHost()
    defer { withExtendedLifetime(services) {} }
    let owner = services.nativeHost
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
  private func mount(_ tag: UInt32, in root: BakeNativeRootView, mask: UInt32) throws
    -> (node: OpaquePointer, handle: UnsafeMutableRawPointer, id: UInt64) {
    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, tag))
    bake_native_node_set_handlers(node, mask)
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    _ = bake_native_doc_commit(doc, 320, 480)
    let handle = try XCTUnwrap(bake_native_node_view(node))
    let key = ObjectIdentifier(bakeMountedView(handle))
    let id = try XCTUnwrap(root.host.pendingBindings[key]?.1)
    XCTAssertEqual(bake_native_doc_node_by_id(doc, id), node)
    root.host.flushPendingListUpdates()
    return (node, handle, id)
  }

  @MainActor
  func testOverlayFocusTransferSchedulesOneStylePass() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let table = root.host.nativeHost.makeVTable()
    let first = try XCTUnwrap(table.create_view?(table.ctx, UInt8(BAKE_HOST_VIEW), 0) ?? nil)
    defer { table.release_view?(table.ctx, first) }
    let second = try XCTUnwrap(table.create_view?(table.ctx, UInt8(BAKE_HOST_VIEW), 0) ?? nil)
    defer { table.release_view?(table.ctx, second) }
    XCTAssertFalse(root.host.flushPendingLayoutUpdates())
    table.set_focus?(table.ctx, first, 0)
    table.set_focus?(table.ctx, second, 1)
    XCTAssertTrue(root.host.flushPendingLayoutUpdates())
    XCTAssertFalse(root.host.flushPendingLayoutUpdates())
  }

  @MainActor
  func testSliderCommitsOncePerEndAndRebindingRemovesOldActions() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let input = UInt32(BAKE_HANDLER_INPUT)
    let change = UInt32(BAKE_HANDLER_CHANGE)
    let mounted = try mount(7, in: root, mask: input | change)
    let table = root.host.nativeHost.makeVTable()
    let control = try XCTUnwrap(bakeMountedView(mounted.handle) as? BakeControlContainer)
    control.applyPayload(#"{"min":0,"max":10,"step":2}"#)
    var patch = BakeControlPatch()
    patch.kind = UInt8(BAKE_HOST_CONTROL_SLIDER)
    table.set_control?(table.ctx, mounted.handle, &patch)
    let slider = try XCTUnwrap(control.subviews.compactMap { $0 as? UISlider }.first)
    func bind(_ mask: UInt32) {
      table.set_handlers?(table.ctx, mounted.handle, mounted.id, mask)
      root.host.flushBindings()
    }
    var events: [String] = []
    root.host.onDispatchEvent = { node, name, value, _ in
      XCTAssertEqual(node, mounted.node)
      events.append("\(name) \(Int(value))")
    }
    let endings: [UIControl.Event] = [.touchUpInside, .touchUpOutside, .touchCancel]
    for end in endings {
      bind(input | change)
      events.removeAll()
      slider.value = 3.8
      slider.sendActions(for: .valueChanged)
      slider.value = 6.2
      slider.sendActions(for: .valueChanged)
      XCTAssertEqual(events, ["input 4", "input 6"])
      slider.sendActions(for: end)
      XCTAssertEqual(events, ["input 4", "input 6", "change 6"])
    }
    bind(input)
    events.removeAll()
    slider.sendActions(for: .valueChanged)
    for end in endings { slider.sendActions(for: end) }
    XCTAssertEqual(events, ["input 6"])
  }

  @MainActor
  func testStickySubtreeMovesBetweenScrollOwnersAndClears() {
    let services = BakeUIKitHost()
    defer { withExtendedLifetime(services) {} }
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
    services.setSticky(view: sticky, constraint: top)
    services.setSticky(view: fixed, constraint: pin)
    XCTAssertEqual(services.fixedViewCount, 1)
    services.insertChild(parent: wrapper, child: sticky, index: 0)
    services.insertChild(parent: wrapper, child: fixed, index: 1)
    inner.contentOffset.y = 30
    outer.contentOffset.y = 60
    other.contentOffset.y = 90
    services.insertChild(parent: inner, child: wrapper, index: 0)
    services.insertChild(parent: outer, child: inner, index: 0)
    XCTAssertEqual(sticky.bakeStickyOffset.y, 30)
    XCTAssertEqual(fixed.bakeStickyOffset.y, 60)
    inner.applyStickyOffsets()
    XCTAssertEqual(fixed.bakeStickyOffset.y, 60)
    services.removeChild(parent: inner, child: wrapper)
    XCTAssertEqual(sticky.bakeStickyOffset, .zero)
    XCTAssertEqual(fixed.bakeStickyOffset, .zero)
    services.insertChild(parent: other, child: wrapper, index: 0)
    outer.applyStickyOffsets()
    inner.applyStickyOffsets()
    XCTAssertEqual(sticky.bakeStickyOffset.y, 90)
    XCTAssertEqual(fixed.bakeStickyOffset.y, 90)
    services.insertChild(parent: inner, child: wrapper, index: 0)
    other.applyStickyOffsets()
    XCTAssertEqual(sticky.bakeStickyOffset.y, 30)
    XCTAssertEqual(fixed.bakeStickyOffset.y, 60)
    XCTAssertEqual(services.fixedViewCount, 1)
    services.setSticky(view: fixed, constraint: top)
    XCTAssertEqual(services.fixedViewCount, 0)
    outer.applyStickyOffsets()
    XCTAssertEqual(fixed.bakeStickyOffset.y, 30)
    services.setSticky(view: sticky, constraint: nil)
    services.setSticky(view: fixed, constraint: nil)
    services.insertChild(parent: other, child: wrapper, index: 0)
    inner.applyStickyOffsets()
    XCTAssertTrue(services.stickyPlacements.isEmpty)
    XCTAssertFalse(sticky.bakeHasStickyConstraint)
    XCTAssertEqual(sticky.bakeStickyOffset, .zero)
    XCTAssertEqual(fixed.bakeStickyOffset, .zero)
  }

  @MainActor
  func testListRecyclesSlotsAndDirectUpdatesReachLayer() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let mounted = try mount(4, in: root, mask: UInt32(BAKE_HANDLER_SCROLL))
    let table = root.host.nativeHost.makeVTable()
    let listPtr = mounted.handle
    let list = try XCTUnwrap(bakeMountedView(listPtr) as? BakeCollectionList)
    var lastOffset: CGPoint?
    let feedback = try XCTUnwrap(list.onScrollOffset)
    list.onScrollOffset = { [weak host = root.host] view, offset in
      XCTAssertEqual(host?.findNode(for: view), mounted.node)
      feedback(view, offset)
      lastOffset = offset
    }
    table.set_handlers?(table.ctx, listPtr, mounted.id, 0)
    let slot = try XCTUnwrap(table.create_view?(table.ctx, UInt8(BAKE_HOST_VIEW), 0) ?? nil)
    defer { table.release_view?(table.ctx, slot) }
    table.set_frame?(table.ctx, listPtr, 0, 0, 200, 80)
    var config = BakeListConfig(item_count: 10, item_height: 50, horizontal: 1, flags: 0, column_gap: 0, row_gap: 0)
    table.set_list_config?(table.ctx, listPtr, &config)
    table.insert_child?(table.ctx, listPtr, slot, 0)
    XCTAssertEqual(list.registeredSlotCount, 1)
    table.list_scroll_to?(table.ctx, listPtr, 75, 0)
    XCTAssertTrue(root.host.flushPendingListUpdates())
    XCTAssertTrue(list.isHorizontal)
    XCTAssertEqual(lastOffset, CGPoint(x: 75, y: 0))
    XCTAssertEqual(list.contentOffset.x, 75, accuracy: 0.01)
    table.remove_child?(table.ctx, listPtr, slot)
    XCTAssertEqual(list.registeredSlotCount, 0)
    XCTAssertTrue(root.host.flushPendingListUpdates())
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
  private func setA11y(_ table: BakeCHostVTable, _ ptr: UnsafeMutableRawPointer, role: UInt8) {
    Array("Name".utf8).withUnsafeBufferPointer { label in
      Array("field-id".utf8).withUnsafeBufferPointer { identifier in
        var props = BakeResolvedA11y()
        props.role = role
        props.label_ptr = label.baseAddress
        props.label_len = label.count
        props.test_id_ptr = identifier.baseAddress
        props.test_id_len = identifier.count
        table.set_a11y?(table.ctx, ptr, &props)
      }
    }
  }

  @MainActor
  func testFirstPatchKeepsEditorAndChromeState() throws {
    let host = BakeUIKitHost()
    defer { withExtendedLifetime(host) {} }
    let table = host.nativeHost.makeVTable()
    for subtype: UInt32 in [0, BAKE_CUSTOM_TYPE_HEADER, BAKE_CUSTOM_TYPE_TABBAR] {
      let kind = subtype == 0 ? BAKE_HOST_TEXT_INPUT : BAKE_HOST_CUSTOM
      let ptr = try XCTUnwrap(table.create_view?(table.ctx, UInt8(kind), subtype) ?? nil)
      defer { table.release_view?(table.ctx, ptr) }
      if subtype == BAKE_CUSTOM_TYPE_HEADER { XCTAssertTrue(bakeMountedView(ptr) is BakeHeaderView) }
      if subtype == BAKE_CUSTOM_TYPE_TABBAR { XCTAssertTrue(bakeMountedView(ptr) is BakeTabBarView) }
      table.set_frame?(table.ctx, ptr, 10, 20, 120, 80)
      var properties = BakePaintProperties()
      properties.opacity = 0.8
      var fill = BakePaintItem()
      fill.tag = 1
      table.apply_paint?(table.ctx, ptr, &properties, &fill, 1, MemoryLayout<BakePaintItem>.stride, 0)
      var matrix = BakeTransform2D(a: 2, b: 0, c: 0, d: 3, tx: 4, ty: 5)
      table.set_transform?(table.ctx, ptr, &matrix, 25, 75)
      table.set_opacity_direct?(table.ctx, ptr, 0.4)
      setA11y(table, ptr, role: 6)
      if subtype == 0 {
        var patch = BakeControlPatch()
        table.set_control?(table.ctx, ptr, &patch)
      }
      let view = bakeMountedView(ptr)
      XCTAssertEqual(view.layer.anchorPoint, CGPoint(x: 0.25, y: 0.75))
      XCTAssertEqual(view.layer.transform.m11, 2)
      XCTAssertEqual(view.layer.transform.m42, 5)
      XCTAssertEqual(view.layer.opacity, 0.4)
      XCTAssertEqual(view.accessibilityIdentifier, "field-id")
    }
  }

  @MainActor
  func testFirstDocumentCommitTransformsConcreteEditorsAndChrome() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    bake_native_doc_set_external_chrome(doc, 0, 0)
    var matrix = BakeTransform2D(a: 2, b: 0, c: 0, d: 3, tx: 4, ty: 5)
    let bytes = UIKitBakedFixture.encodeBaked(
      roots: [
        .init(kind: 5), .init(kind: 5),
        .init(kind: 12, customTypeId: UInt16(BAKE_CUSTOM_TYPE_HEADER)),
        .init(kind: 12, customTypeId: UInt16(BAKE_CUSTOM_TYPE_TABBAR)),
      ], bundleBytes: Data(), w: 320, h: 480)
    let result = bytes.withUnsafeBytes { buffer in
      bake_native_doc_load_baked(doc, buffer.bindMemory(to: UInt8.self).baseAddress, buffer.count)
    }
    XCTAssertEqual(result, 0)
    let field = try XCTUnwrap(bake_native_node_first_child(bake_native_doc_root(doc)))
    let area = try XCTUnwrap(bake_native_node_next_sibling(field))
    bake_native_node_set_attr(area, "multiline", 9, "true", 4)
    let header = try XCTUnwrap(bake_native_node_next_sibling(area))
    let tabs = try XCTUnwrap(bake_native_node_next_sibling(header))
    let nodes = [field, area, header, tabs]
    for node in nodes {
      bake_native_node_set_transform_direct(doc, node, &matrix, 25, 75)
    }
    _ = bake_native_doc_commit(doc, 320, 480)
    let views = try nodes.map { bakeMountedView(try XCTUnwrap(bake_native_node_view($0))) }
    XCTAssertTrue(views[0] is BakeTextInput)
    XCTAssertTrue(views[1] is BakeTextArea)
    XCTAssertTrue(views[2] is BakeHeaderView)
    XCTAssertTrue(views[3] is BakeTabBarView)
    for view in views {
      XCTAssertEqual(view.layer.anchorPoint, CGPoint(x: 0.25, y: 0.75))
      XCTAssertEqual(view.layer.transform.m11, 2)
      XCTAssertEqual(view.layer.transform.m42, 5)
    }
  }

  @MainActor
  func testNativeControlsAndHeadingKeepAccessibleChildren() throws {
    let host = BakeUIKitHost()
    defer { withExtendedLifetime(host) {} }
    let table = host.nativeHost.makeVTable()
    for subtype in BAKE_CUSTOM_TYPE_CHECKBOX...BAKE_CUSTOM_TYPE_METER {
      let kind = subtype <= BAKE_CUSTOM_TYPE_RADIO ? BAKE_HOST_SWITCH : BAKE_HOST_CUSTOM
      let ptr = try XCTUnwrap(table.create_view?(table.ctx, UInt8(kind), subtype) ?? nil)
      defer { table.release_view?(table.ctx, ptr) }
      let control = try XCTUnwrap(bakeMountedView(ptr) as? BakeControlContainer)
      var patch = BakeControlPatch()
      patch.checked = 1
      table.set_control?(table.ctx, ptr, &patch)
      setA11y(table, ptr, role: 7)
      if subtype <= BAKE_CUSTOM_TYPE_RADIO {
        XCTAssertEqual(control.accessibilityIdentifier, "field-id")
        XCTAssertEqual(control.accessibilityLabel, "Name")
      } else {
        XCTAssertNil(control.accessibilityIdentifier)
        XCTAssertTrue(control.subviews.contains { $0.accessibilityIdentifier == "field-id" })
      }
    }
    let heading = BakeView(), button = BakeView()
    heading.addSubview(button)
    setA11y(table, Unmanaged.passUnretained(heading).toOpaque(), role: 4)
    XCTAssertTrue(heading.isAccessibilityElement)
    setA11y(table, Unmanaged.passUnretained(button).toOpaque(), role: 1)
    XCTAssertFalse(heading.isAccessibilityElement)
    XCTAssertNil(heading.accessibilityLabel)
    XCTAssertTrue(button.isAccessibilityElement)
  }

  @MainActor
  func testPickerSubtypesUseNativeControlsAndKeepTheirValues() throws {
    let host = BakeUIKitHost()
    defer { withExtendedLifetime(host) {} }
    let table = host.nativeHost.makeVTable()
    for (subtype, value) in [(BAKE_CUSTOM_TYPE_DATE, "2026-03-08"), (BAKE_CUSTOM_TYPE_TIME, "02:30"),
                             (BAKE_CUSTOM_TYPE_DATETIME, "2026-03-08T02:30"), (BAKE_CUSTOM_TYPE_COLOR, "#11aabb")] {
      let ptr = try XCTUnwrap(table.create_view?(table.ctx, UInt8(BAKE_HOST_CUSTOM), subtype) ?? nil)
      defer { table.release_view?(table.ctx, ptr) }
      let control = try XCTUnwrap(bakeMountedView(ptr) as? UIControl)
      Array(value.utf8).withUnsafeBufferPointer { bytes in
        var patch = BakeControlPatch()
        patch.value_ptr = bytes.baseAddress
        patch.value_len = bytes.count
        table.set_control?(table.ctx, ptr, &patch)
      }
      setA11y(table, ptr, role: 57)
      XCTAssertEqual(control.accessibilityIdentifier, "field-id")
      XCTAssertEqual(BakeHostPicker.value(control), value)
      var events: [String] = []
      host.nativeHost.onEvent = { _, name, _, payload in
        XCTAssertEqual(payload as? String, value)
        events.append(name)
      }
      host.nativeHost.bind(control, id: 1, mask: UInt32(BAKE_HANDLER_INPUT | BAKE_HANDLER_CHANGE))
      control.sendActions(for: .valueChanged)
      XCTAssertEqual(events, ["input", "change"])
    }
  }

  @MainActor
  func testFieldErrorsResolveAfterCommitAndRespectBindingIdentity() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    let parent = try XCTUnwrap(bake_native_doc_root(doc))
    let error = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_text(error, "Required", 8)
    bake_native_node_set_attr(error, "id", 2, "err", 3)
    bake_native_node_insert(parent, error, nil)
    for multiline in [false, true] {
      let node = try XCTUnwrap(bake_native_node_create(doc, 5))
      if multiline { bake_native_node_set_attr(node, "multiline", 9, "true", 4) }
      bake_native_node_set_handlers(node, 1)
      bake_native_node_set_attr(node, "aria-label", 10, "Name", 4)
      bake_native_node_set_attr(node, "aria-invalid", 12, "true", 4)
      bake_native_node_set_attr(node, "aria-errormessage", 17, "err", 3)
      bake_native_node_insert(parent, node, nil)
      _ = bake_native_doc_commit(doc, 320, 480)
      let view = bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
      func message() -> String? {
        (view as? BakeTextInput)?.a11yError ?? (view as? BakeTextArea)?.a11yError
      }
      XCTAssertNil(message())
      root.host.flushPendingListUpdates()
      XCTAssertEqual(message(), "Required")
      bake_native_node_set_attr(node, "placeholder", 11, "New", 3)
      bake_native_node_set_attr(node, "aria-invalid", 12, "false", 5)
      _ = bake_native_doc_commit(doc, 320, 480)
      XCTAssertEqual(view.accessibilityLabel, "Name")
      let binding = try XCTUnwrap(root.host.handlerBinding(node))
      root.host.handlerBindings[node] = BakeUIKitHost.HandlerBinding(node)
      root.host.flushPendingListUpdates()
      XCTAssertEqual(message(), "Required")
      root.host.handlerBindings[node] = binding
      bake_native_node_remove(parent, node)
    }
  }

  @MainActor
  func testMotionListenersCanRemoveTheirOwnNodes() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    let parent = try XCTUnwrap(bake_native_doc_root(doc))
    let box = try XCTUnwrap(bake_native_node_create(doc, 0))
    let text = try XCTUnwrap(bake_native_node_create(doc, 1))
    bake_native_node_set_text(text, "123", 3)
    let css = """
      @keyframes fade { from { opacity:1 } to { opacity:0 } }
      bake-container { transition:opacity 100ms linear }
      bake-text { animation:fade 200ms linear forwards }
      """
    XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
    bake_native_node_set_handlers(box, UInt32(BAKE_HANDLER_TRANSITION))
    bake_native_node_set_handlers(text, UInt32(BAKE_HANDLER_ANIMATION))
    for node in [box, text] { bake_native_node_insert(parent, node, nil) }
    bake_native_node_set_style(box, 51, 0.25, UInt8(BAKE_UNIT_POINT))
    _ = bake_native_doc_commit(doc, 320, 480)
    bake_native_node_set_style(box, 51, 0.75, UInt8(BAKE_UNIT_POINT))
    _ = bake_native_doc_commit(doc, 320, 480)
    var events: [String] = []
    root.host.onDispatchEvent = { node, type, ms, name in
      events.append(type + "-" + String(Int(ms)) + "-" + (name as? String ?? ""))
      bake_native_node_remove(parent, node)
      _ = bake_native_doc_commit(doc, 320, 480)
    }
    root.handleMotionTick(nowMs: 0)
    XCTAssertTrue(events.isEmpty)
    root.handleMotionTick(nowMs: 250)
    XCTAssertEqual(events.sorted(), ["animationend-200-fade", "transitionend-100-opacity"])
    XCTAssertNil(bake_native_node_first_child(parent))
  }

  @MainActor
  func testCSSBackgroundImagesInstallReplaceAndClear() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    let nodes = try [UInt32(0), 1].map { tag in
      try XCTUnwrap(bake_native_node_create(doc, tag))
    }
    bake_native_node_set_text(nodes[1], "123", 3)
    for node in nodes { bake_native_node_insert(bake_native_doc_root(doc), node, nil) }
    var old: [BakeDecodedImage] = []
    for width in [1, 2, 0] {
      var css = ""
      if width != 0 {
        let size = CGSize(width: CGFloat(width), height: 1)
        let data = UIGraphicsImageRenderer(size: size).pngData { ctx in
          ctx.fill(CGRect(origin: .zero, size: size))
        }
        css = "bake-container, bake-text { background-image:url('data:image/png;base64," + data.base64EncodedString() + "') }"
      }
      XCTAssertEqual(bake_native_doc_set_stylesheet(doc, "test", 4, css, css.utf8.count), 0)
      _ = bake_native_doc_commit(doc, 320, 480)
      for (index, node) in nodes.enumerated() {
        let view = bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
        let layers = view.subviews.compactMap { $0 as? BakeBgImageLayerView }
        XCTAssertEqual(layers.count, width == 0 ? 0 : 1)
        if width == 0 { continue }
        let image = try XCTUnwrap(layers.first?.decoded)
        if width == 1 { old.append(image) }
        else { XCTAssertFalse(image === old[index]) }
      }
    }
  }

  @MainActor
  func testReusedSheetDismissesCurrentViewAndIgnoresStaleController() throws {
    let root = BakeNativeRootView(frame: .zero)
    defer { root.destroy() }
    let doc = try XCTUnwrap(root.core)
    let node = try XCTUnwrap(bake_native_node_create(doc, 0))
    bake_native_node_insert(bake_native_doc_root(doc), node, nil)
    _ = bake_native_doc_commit(doc, 320, 480)
    let current = bakeMountedView(try XCTUnwrap(bake_native_node_view(node)))
    let original = UIView()
    root.hoistedSheetView = original
    let vc = root.currentSheetController()
    root.hoistedSheetView = current
    XCTAssertTrue(root.currentSheetController() === vc)
    var dismissed: [OpaquePointer] = []
    root.host.onDispatchEvent = { target, type, _, _ in
      XCTAssertEqual(type, "dismiss")
      dismissed.append(target)
    }
    vc.onUserDismiss?()
    XCTAssertFalse(original.isHidden)
    XCTAssertTrue(current.isHidden)
    XCTAssertEqual(dismissed, [node])
    let next = root.currentSheetController()
    root.hoistedSheetView = original
    vc.onUserDismiss?()
    XCTAssertTrue(root.presentedSheetVC === next)
    XCTAssertFalse(original.isHidden)
    XCTAssertEqual(dismissed, [node])
  }

  @MainActor private static var commits = 0

  @MainActor
  func testDocumentUsesCopiedCallbacksAndBorrowsRoot() throws {
    let services = BakeUIKitHost()
    let root = UIView()
    defer { withExtendedLifetime((services, root)) {} }
    var table = services.nativeHost.makeVTable()
    XCTAssertNil(table.request_frame)
    XCTAssertNil(table.start_http)
    XCTAssertNil(table.invoke_module)
    Self.commits = 0
    table.on_commit_end = { _ in
      MainActor.assumeIsolated { BakeNativeUIKitHostTests.commits += 1 }
    }
    let doc = try XCTUnwrap(bake_native_doc_new(&table, Unmanaged.passUnretained(root).toOpaque()))
    defer { bake_native_doc_free(doc) }
    table.on_commit_end = nil
    XCTAssertNotNil(bake_native_doc_root(doc))
    _ = bake_native_doc_commit(doc, 320, 480)
    XCTAssertEqual(Self.commits, 1)
    XCTAssertEqual(bake_native_doc_commit(doc, 320, 480).nodes_visited, 0)
  }
  #endif
}
