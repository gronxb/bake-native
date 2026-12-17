#if canImport(UIKit)
import CBakeNativeRust
import CoreFoundation
import CoreText
import CryptoKit
import Foundation
import UIKit

/// Signal Engine Swift 6 host driver bridging `bake-core` + `bake-jsi` (Hermes) straight to UIKit `UIView`s
/// with zero op-stream, zero shadow tree diff, and zero Objective-C.
@MainActor
final class BakeUIKitHost {
  typealias SyncModuleHandler = @MainActor (String, [Any]) throws -> Any?
  typealias AsyncModuleHandler = @MainActor (String, [Any], @escaping @MainActor (Result<Any?, Error>) -> Void) -> Void

  var onDispatchEvent: ((OpaquePointer, String, Double, Any?) -> Void)?
  var onDispatchEventFlags: ((OpaquePointer, String, Double, Any?) -> Int32)?
  var onDispatchHostEvent: ((String, Any?) -> Void)?
  var onFireTimer: ((UInt32) -> Void)?
  var onFireRaf: ((UInt32, Double) -> Void)?
  var onResolveFetch: ((UInt32, Int32, [String: String], String, String?) -> Void)?
  var onSettlePromise: ((UInt32, Bool, Any?, String?) -> Void)?
  var onCommit: ((bake_commit_stats) -> Void)?
  var onRequestCommit: (() -> Void)?
  var onLog: ((Int32, String) -> Void)?

  weak var rootView: UIView?
  var docPtr: OpaquePointer?
  let backdropBlurViews = NSHashTable<UIView>.weakObjects()
  private var isRefreshingBackdropBlurs = false
  var bundleDirectory: URL? {
    didSet {
      // Update any image/video views already created before bundleDirectory was assigned
      for v in trackedBundleViews.allObjects {
        if let iv = v as? BakeImageView { iv.bundleDirectory = bundleDirectory }
        else if let vv = v as? BakeVideoView { vv.bundleDirectory = bundleDirectory }
      }
    }
  }

  private struct TextMeasureKey: Hashable {
    let text: String
    let sizeBits: UInt32
    let weight: UInt16
    let maxLines: UInt8
    let maxWBits: UInt32
  }

  private struct TextMeasureVal {
    let w: Float
    let h: Float
  }

  private struct SingleLineMeasureKey: Hashable {
    let text: String
    let sizeBits: UInt32
    let weight: UInt16
  }

  private(set) var viewsCreated: Int = 0
  private(set) var tabBarViewCount: Int = 0
  private(set) var headerViewCount: Int = 0
  private(set) var fixedViewCount: Int = 0
  private var textMeasureCache: [TextMeasureKey: TextMeasureVal] = [:]
  private var singleLineWidthCache: [SingleLineMeasureKey: CGFloat] = [:]
  /// Device px per CSS px of the screen the document is drawn on: the text measure rounds to them
  /// as Chromium does at that scale (BakeTextMeasure). Changing it drops the measured sizes.
  var textScale: CGFloat = UIScreen.main.scale {
    didSet {
      guard textScale != oldValue else { return }
      textMeasureCache.removeAll()
      singleLineWidthCache.removeAll()
    }
  }
  private var timers: [UInt32: Timer] = [:]
  private lazy var webSockets = BakeWebSockets { [weak self] in self?.onDispatchHostEvent?("WebSocket", $0) }
  private var nextHttpStreamId: UInt32 = 1
  private var httpStreams: [UInt32: Task<Void, Never>] = [:]
  private lazy var streamSession: URLSession = {
    let cfg = URLSessionConfiguration.default
    cfg.timeoutIntervalForRequest = 3600
    cfg.timeoutIntervalForResource = 86400
    return URLSession(configuration: cfg)
  }()
  private var _prefetchStore: BakePrefetchStore?
  var prefetchStore: BakePrefetchStore {
    if let existing = _prefetchStore { return existing }
    let store = BakePrefetchStore { [weak self] name, payload in
      self?.onDispatchHostEvent?(name, payload)
    }
    _prefetchStore = store
    return store
  }

  var prefetchStartedCount: Int { _prefetchStore?.startedCount ?? 0 }
  var prefetchClaimedCount: Int { _prefetchStore?.claimedCount ?? 0 }

  func cancelPrefetchesIfLoaded() {
    _prefetchStore?.cancelAll()
  }

  func schedulePrefetchGraceCleanupIfLoaded(after seconds: TimeInterval = 3.0) {
    _prefetchStore?.scheduleGraceCleanup(after: seconds)
  }

  var onPrepareRequest: ((inout URLRequest) -> Bool)?

  func writeStorageScalar(key: String, value: String) {
    if key.hasPrefix("kv:") {
      let rest = String(key.dropFirst(3))
      guard let slash = rest.firstIndex(of: "/") else { return }
      let storeId = String(rest[..<slash])
      let itemKey = String(rest[rest.index(after: slash)...])
      guard !storeId.isEmpty, !itemKey.isEmpty else { return }
      if let handler = syncModules["KvStorage"] {
        _ = try? handler("set", [itemKey, value, ["id": storeId]])
      }
      return
    }
    if key.hasPrefix("secure:") {
      let itemKey = String(key.dropFirst(7))
      guard !itemKey.isEmpty else { return }
      if let handler = asyncModules["SecureStorage"] {
        handler("setItem", [itemKey, value]) { _ in }
      }
      return
    }
    UserDefaults.standard.set(BakeResourceLoader.jsonString(from: value), forKey: "bn.\(key)")
  }

  func readStorageScalar(key: String) -> String? {
    if key.hasPrefix("kv:") {
      let rest = String(key.dropFirst(3))
      guard let slash = rest.firstIndex(of: "/") else { return nil }
      let storeId = String(rest[..<slash])
      let itemKey = String(rest[rest.index(after: slash)...])
      guard !storeId.isEmpty, !itemKey.isEmpty else { return nil }
      if let handler = syncModules["KvStorage"],
         let val = try? handler("getString", [itemKey, ["id": storeId]]) as? String
      {
        return val
      }
      return nil
    }
    if key.hasPrefix("secure:") {
      let itemKey = String(key.dropFirst(7))
      guard !itemKey.isEmpty else { return nil }
      if let handler = syncModules["SecureStorage"],
         let val = try? handler("getItemSync", [itemKey]) as? String
      {
        return val
      }
      return nil
    }
    guard let raw = UserDefaults.standard.string(forKey: "bn.\(key)"),
          let decoded = Self.decodeStorageDiskValue(raw)
    else { return nil }
    if let s = decoded as? String { return s }
    if let n = decoded as? NSNumber {
      if CFGetTypeID(n) == CFBooleanGetTypeID() {
        return n.boolValue ? "true" : "false"
      }
      let d = n.doubleValue
      if d.isFinite && d.truncatingRemainder(dividingBy: 1) == 0 && d >= Double(Int64.min) && d <= Double(Int64.max) {
        return String(Int64(d))
      }
      return n.stringValue
    }
    if let b = decoded as? Bool { return b ? "true" : "false" }
    return nil
  }
  private var pendingRafs: [UInt32] = []
  private var displayLink: BakeNativeDisplayLink?
  private let startTime = CFAbsoluteTimeGetCurrent()
  nonisolated(unsafe) private let platformCString = strdup("ios")!

  private var syncModules: [String: SyncModuleHandler] = [:]
  private var asyncModules: [String: AsyncModuleHandler] = [:]
  var onSetScreenGroup: ((String?) -> Void)?
  private weak var pendingBlur: UIView?
  var onKeyboardCommand: ((String, [Any]) -> Any?)?
  var onLoadChunk: ((String) -> Data?)?
  var onDrainWorkerEvents: (() -> Void)?
  private var moduleConstants: [String: [String: Any]] = [:]
  private var pendingSticky: [ObjectIdentifier: bake_sticky_constraint] = [:]
  private var viewToNode: [ObjectIdentifier: OpaquePointer] = [:]
  private final class WeakViewBox {
    weak var view: UIView?
    init(_ view: UIView) { self.view = view }
  }
  private final class WeakSwiftUIHost {
    weak var host: BakeSwiftUIHostView?
    init(_ host: BakeSwiftUIHostView) { self.host = host }
  }
  private final class WeakListBox {
    weak var list: BakeCollectionList?
    init(_ list: BakeCollectionList) { self.list = list }
  }
  private struct PendingListConfig {
    let box: WeakListBox
    let itemCount: Int
    let itemHeight: CGFloat
    let horizontal: Bool
  }
  private struct PendingSlotMeasurement {
    let listBox: WeakListBox
    let slotBox: WeakViewBox
    let size: CGSize
  }
  private struct PendingSlotUnregister {
    let listBox: WeakListBox
    let slotBox: WeakViewBox
    let unboundSlotIndex: Int?
  }
  private struct PendingListScrollTo {
    let box: WeakListBox
    let offset: CGPoint
    let animated: Bool
  }
  private var slotToList: [ObjectIdentifier: WeakListBox] = [:]
  private let trackedLists = NSHashTable<BakeCollectionList>.weakObjects()
  private var pendingListConfigs: [ObjectIdentifier: PendingListConfig] = [:]
  private var pendingListScrollTos: [ObjectIdentifier: PendingListScrollTo] = [:]
  private var pendingSlotMeasurements: [ObjectIdentifier: PendingSlotMeasurement] = [:]
  private var pendingSlotUnregisters: [PendingSlotUnregister] = []
  private var portalHosts: [ObjectIdentifier: WeakSwiftUIHost] = [:]
  private var portalMetaByView: [ObjectIdentifier: (hostId: Int, portalId: Int)] = [:]
  private var swiftUiHostsById: [Int: WeakSwiftUIHost] = [:]
  private var swiftUiHostIdByView: [ObjectIdentifier: Int] = [:]
  private var pendingPortalsByHostId: [Int: [(id: Int, box: WeakViewBox)]] = [:]
  private weak var portalRootView: UIView?
  private var pendingIntrinsicSizes: [ObjectIdentifier: (box: WeakViewBox, size: CGSize)] = [:]
  private var pendingPortalWidths: [ObjectIdentifier: (box: WeakViewBox, width: CGFloat)] = [:]
  private static let widthStyleKey: UInt16? = {
    let count = bake_style_key_count()
    for k in 0..<count {
      if let ptr = bake_style_key_name(k), String(cString: ptr) == "width" {
        return k
      }
    }
    return nil
  }()
  // Retaining a binding across boot distinguishes a reused address from the original target.
  final class HandlerBinding {
    let node: OpaquePointer
    init(_ node: OpaquePointer) { self.node = node }
  }
  private var handlerBindings: [OpaquePointer: HandlerBinding] = [:]
  private let trackedBundleViews = NSHashTable<UIView>.weakObjects()
  private struct PendingCustomEvent {
    weak var view: UIView?
    let event: String
    let json: String?
  }
  private var pendingCustomEvents: [PendingCustomEvent] = []
  /// Managed by `BakeNativeRootView`: false while baked Frame 0 is displayed prior to Hermes
  /// hydration so custom view events emitted on Frame 0 (e.g. `contentSizeChange`) are buffered
  /// and replayed once JS adopts the views.
  var isRuntimeReady: Bool = true

  static let builtinModuleNames: [String] = [
    "Platform", "Clipboard", "Linking", "Share", "Storage", "Haptics", "BakeDialogs", "HttpStream", "Crypto", "Keyboard",
  ]

  // Overlap CoreText's first font lookup and shaping with root setup and bundle I/O.
  // Only system font data is touched here. The host's font caches stay on the main actor.
  private static let warmTextLayout: Void = DispatchQueue.global(qos: .userInitiated).async {
    guard let font = CTFontCreateUIFontForLanguage(.system, 0, nil) else { return }
    let attrs = [kCTFontAttributeName: font] as CFDictionary
    if let text = CFAttributedStringCreate(nil, " " as CFString, attrs) {
      _ = CTLineCreateWithAttributedString(text)
    }
  }

  init() {
    _ = Self.warmTextLayout
  }

  deinit {
    free(platformCString)
  }

  func nowMs() -> Double {
    (CFAbsoluteTimeGetCurrent() - startTime) * 1000.0
  }

  func registerModule(_ name: String, handler: @escaping SyncModuleHandler) {
    syncModules[name] = handler
  }

  func registerAsyncModule(_ name: String, handler: @escaping AsyncModuleHandler) {
    asyncModules[name] = handler
  }

  func registerModuleConstants(_ name: String, constants: [String: Any]) {
    moduleConstants[name] = constants
  }

  var registeredModuleNames: [String] {
    var set = Set(Self.builtinModuleNames)
    for k in syncModules.keys { set.insert(k) }
    for k in asyncModules.keys { set.insert(k) }
    for k in moduleConstants.keys { set.insert(k) }
    return Array(set).sorted()
  }

  var allModuleConstants: [String: [String: Any]] {
    moduleConstants
  }

  func makeHostCallbacks() -> bake_host {
    let ctx = Unmanaged.passUnretained(self).toOpaque()
    var cb = bake_host()
    cb.ctx = ctx

    cb.create_view = { ctx, viewKind in
      let bits = MainActor.assumeIsolated { () -> UInt in
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx!).takeUnretainedValue()
        let v = host.createView(kind: viewKind)
        return UInt(bitPattern: Unmanaged.passRetained(v).toOpaque())
      }
      return UnsafeMutableRawPointer(bitPattern: bits)
    }

    cb.create_custom_view = { ctx, viewKind, customTypeId in
      let bits = MainActor.assumeIsolated { () -> UInt in
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx!).takeUnretainedValue()
        let v = host.createCustomView(kind: viewKind, customTypeId: customTypeId)
        return UInt(bitPattern: Unmanaged.passRetained(v).toOpaque())
      }
      return UnsafeMutableRawPointer(bitPattern: bits)
    }

    cb.release_view = { ctx, viewPtr in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        if let ctx {
          let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
          if let removedNode = host.viewToNode.removeValue(forKey: ObjectIdentifier(v)) {
            host.handlerBindings.removeValue(forKey: removedNode)
          }
          (v as? BakeScrollView)?.nodePtr = nil
          let key = ObjectIdentifier(v)
          host.pendingSticky.removeValue(forKey: key)
          if let sui = host.portalHosts.removeValue(forKey: key)?.host {
            sui.removePortalChild(v)
          }
          if let meta = host.portalMetaByView.removeValue(forKey: key) {
            host.pendingPortalsByHostId[meta.hostId]?.removeAll { $0.box.view == nil || $0.box.view === v }
          }
          if let hostId = host.swiftUiHostIdByView.removeValue(forKey: key) {
            if host.swiftUiHostsById[hostId]?.host === v {
              host.swiftUiHostsById.removeValue(forKey: hostId)
              host.pendingPortalsByHostId.removeValue(forKey: hostId)
            }
          }
          host.pendingIntrinsicSizes.removeValue(forKey: key)
          host.pendingPortalWidths.removeValue(forKey: key)
          host.slotToList.removeValue(forKey: key)
          host.pendingListConfigs.removeValue(forKey: key)
          host.pendingListScrollTos.removeValue(forKey: key)
          host.pendingSlotMeasurements.removeValue(forKey: key)
          if let list = v as? BakeCollectionList {
            host.trackedLists.remove(list)
          }
          if v is BakeTabBarView {
            host.tabBarViewCount = max(0, host.tabBarViewCount - 1)
          } else if v is BakeHeaderView {
            host.headerViewCount = max(0, host.headerViewCount - 1)
          }
          if v.bakeIsFixedPosition {
            v.bakeIsFixedPosition = false
            host.fixedViewCount = max(0, host.fixedViewCount - 1)
          }
        }
        Unmanaged<UIView>.fromOpaque(viewPtr).release()
      }
    }

    cb.insert_child = { ctx, parentPtr, childPtr, index in
      guard let parentPtr, let childPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx!).takeUnretainedValue()
        let p = Unmanaged<UIView>.fromOpaque(parentPtr).takeUnretainedValue()
        let c = Unmanaged<UIView>.fromOpaque(childPtr).takeUnretainedValue()
        host.insertChild(parent: p, child: c, index: Int(index))
      }
    }

    cb.remove_child = { ctx, parentPtr, childPtr in
      guard let parentPtr, let childPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx!).takeUnretainedValue()
        let p = Unmanaged<UIView>.fromOpaque(parentPtr).takeUnretainedValue()
        let c = Unmanaged<UIView>.fromOpaque(childPtr).takeUnretainedValue()
        host.removeChild(parent: p, child: c)
      }
    }

    cb.set_frame = { ctx, viewPtr, x, y, w, h in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let host = ctx.map { Unmanaged<BakeUIKitHost>.fromOpaque($0).takeUnretainedValue() }
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        let rect = CGRect(x: CGFloat(x), y: CGFloat(y), width: max(0, CGFloat(w)), height: max(0, CGFloat(h)))
        v.bakeLayoutFrame = rect
        if let sui = host?.portalHosts[ObjectIdentifier(v)]?.host {
          let anchored = CGRect(origin: .zero, size: rect.size)
          if let framed = v as? BakeFramedView {
            framed.applyFrame(anchored)
          } else {
            bakeApplyFrame(v, anchored)
          }
          sui.portalViewDidLayout(v, size: rect.size)
          return
        }
        if v.bakeIsPinnedChrome {
          return
        }
        if v.bakeIsHoistedOverlay {
          if let offset = v.bakeHoistedOriginOffset {
            let shifted = rect.offsetBy(dx: offset.x, dy: offset.y)
            if let framed = v as? BakeFramedView {
              framed.applyFrame(shifted)
            } else {
              bakeApplyFrame(v, shifted)
            }
          }
          return
        }
        if let framed = v as? BakeFramedView {
          framed.applyFrame(rect)
        } else {
          bakeApplyFrame(v, rect)
        }
        if let sui = v as? BakeSwiftUIHostView {
          sui.didApplyLayoutFrame(rect)
        }
        if let superview = v.superview, let sui = host?.portalHosts[ObjectIdentifier(superview)]?.host {
          sui.portalContentDidLayout(superview)
        }
        if let sv = v.superview as? BakeScrollView {
          sv.markContentSizeDirty()
        }
        if let host, let list = host.slotToList[ObjectIdentifier(v)]?.list {
          host.pendingSlotMeasurements[ObjectIdentifier(v)] = PendingSlotMeasurement(
            listBox: WeakListBox(list),
            slotBox: WeakViewBox(v),
            size: rect.size
          )
        }
      }
    }

    cb.set_visual = { _, viewPtr, visualPtr in
      guard let viewPtr, let visualPtr else { return }
      MainActor.assumeIsolated {
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        let vis = visualPtr.pointee
        if let framed = v as? BakeFramedView {
          framed.applyVisual(vis)
        } else {
          applyCommonVisual(v, vis)
        }
      }
    }

    cb.set_transform = { @MainActor _, viewPtr, trPtr, ox, oy in
      guard let viewPtr, let trPtr else { return }
      let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
      let tr = trPtr.pointee
      if let bv = v as? BakeView {
        bv.applyDirectTransform(tr, ox: CGFloat(ox), oy: CGFloat(oy))
        return
      }
      // `bake-core` passes transform-origin in 0..100 percent (50.0 default).
      let newAnchor = CGPoint(x: CGFloat(ox / 100.0), y: CGFloat(oy / 100.0))
      if v.layer.anchorPoint != newAnchor {
        let savedTransform = v.transform
        v.transform = .identity
        let savedFrame = v.frame
        v.layer.anchorPoint = newAnchor
        v.frame = savedFrame
        v.transform = savedTransform
      }
      v.bakeBaseTransform = CGAffineTransform(
        a: CGFloat(tr.a),
        b: CGFloat(tr.b),
        c: CGFloat(tr.c),
        d: CGFloat(tr.d),
        tx: CGFloat(tr.tx),
        ty: CGFloat(tr.ty)
      )
    }

    cb.set_text = { _, viewPtr, utf8, len, metaPtr in
      guard let viewPtr, let metaPtr else { return }
      MainActor.assumeIsolated {
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        // A text field: its text style and content box (the value comes with set_control).
        if let input = v as? BakeTextInput {
          input.applyTextStyle(metaPtr.pointee)
          return
        }
        if let area = v as? BakeTextArea {
          area.applyTextStyle(metaPtr.pointee)
          return
        }
        // A spinner: its color (RN ActivityIndicator `color`); it has no text.
        if let control = v as? BakeControlContainer, control.authorLabel == nil {
          control.applySpinnerColor(metaPtr.pointee.argb)
          return
        }
        // A select whose box is the author's: its selected option's label, drawn as text.
        guard let label = (v as? BakeControlContainer)?.authorLabel ?? v as? BakeText else { return }
        let s: String
        if let utf8, len > 0 {
          let buf = UnsafeRawBufferPointer(start: utf8, count: len)
          s = String(decoding: buf, as: UTF8.self)
        } else {
          s = ""
        }
        label.applyText(s, meta: metaPtr.pointee)
      }
    }

    cb.set_image = { _, viewPtr, srcPtr, srcLen, specPtr in
      guard let viewPtr, let specPtr else { return }
      MainActor.assumeIsolated {
        guard let iv = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue() as? BakeImageView else { return }
        let s: String
        if let srcPtr, srcLen > 0 {
          s = String(decoding: UnsafeRawBufferPointer(start: srcPtr, count: srcLen), as: UTF8.self)
        } else {
          s = ""
        }
        iv.applySource(s, spec: specPtr.pointee)
      }
    }

    cb.set_custom_floats = { _, viewPtr, _, dataPtr, count, accentArgb in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        guard let chart = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue() as? BakeChartView else { return }
        chart.applyChart(pointer: dataPtr, count: count, colorArgb: accentArgb)
      }
    }

    cb.set_custom_payload = { ctx, viewPtr, arg3, utf8, len in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let host = ctx.map { Unmanaged<BakeUIKitHost>.fromOpaque($0).takeUnretainedValue() }
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        let s: String
        if let utf8, len > 0 {
          s = String(decoding: UnsafeRawBufferPointer(start: utf8, count: len), as: UTF8.self)
        } else {
          s = ""
        }
        if s == "bake-portal-root" {
          v.isHidden = true
          v.isUserInteractionEnabled = false
          v.accessibilityElementsHidden = true
          host?.portalRootView = v
          return
        }
        if s.hasPrefix("bake-portal:") {
          let parts = s.dropFirst("bake-portal:".count).split(separator: ":")
          if parts.count == 2, let hostId = Int(parts[0]), let portalId = Int(parts[1]) {
            host?.registerPortalView(v, hostId: hostId, portalId: portalId)
            return
          }
        }
        if let svg = v as? BakeSvgView {
          svg.applySvg(s, tintArgb: arg3)
        } else if let header = v as? BakeHeaderView {
          header.applyPayload(s)
        } else if let tabBar = v as? BakeTabBarView {
          tabBar.applyPayload(s)
        } else if let ctrl = v as? BakeControlContainer {
          ctrl.applyPayload(s, authorAppearance: arg3 == BAKE_CUSTOM_TYPE_AUTHOR_CONTROL)
        } else if let video = v as? BakeVideoView {
          video.applyPayload(s)
        } else if let input = v as? BakeTextInput {
          input.applyPayload(s)
        } else if let ta = v as? BakeTextArea {
          ta.applyPayload(s)
        } else if let sui = v as? BakeSwiftUIHostView {
          sui.applyPayload(s)
        } else if let custom = v as? BakeNativeCustomView {
          custom.applyCustomPayload(s)
        }
      }
    }

    cb.set_control = { _, viewPtr, controlKind, valuePtr, valueLen, checked, disabled, numericValue in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        let val: String
        if let valuePtr, valueLen > 0 {
          val = String(decoding: UnsafeRawBufferPointer(start: valuePtr, count: valueLen), as: UTF8.self)
        } else {
          val = ""
        }
        if let input = v as? BakeTextInput {
          input.applyControl(value: val, disabled: disabled != 0)
        } else if let ta = v as? BakeTextArea {
          ta.applyControl(value: val, disabled: disabled != 0)
        } else if let ctrl = v as? BakeControlContainer {
          ctrl.applyControl(
            kind: controlKind,
            value: val,
            checked: checked != 0,
            disabled: disabled != 0,
            numericValue: numericValue
          )
        }
      }
    }

    cb.set_list_config = { ctx, viewPtr, itemCount, itemHeight, horizontal in
      guard let ctx, let viewPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        guard let list = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue() as? BakeCollectionList else { return }
        host.pendingListConfigs[ObjectIdentifier(list)] = PendingListConfig(
          box: WeakListBox(list),
          itemCount: Int(itemCount),
          itemHeight: CGFloat(itemHeight),
          horizontal: horizontal != 0
        )
      }
    }

    cb.set_sticky = { ctx, viewPtr, constraintPtr in
      guard let ctx, let viewPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        host.setSticky(view: v, constraint: constraintPtr?.pointee)
      }
    }

    cb.set_scroll_to = { ctx, viewPtr, x, y, animated in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let rawView = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        let sv: UIScrollView? = (rawView as? UIScrollView) ?? (rawView.superview as? UIScrollView)
        if let sv {
          if rawView === sv, let list = sv as? BakeCollectionList {
            // C1: Never re-enter `bake_node_set_scroll_offset` or JS `"scroll"` synchronously
            // while Rust `Doc::scroll_to(&mut self)` holds `&mut Doc`. Defer to post-commit flush
            // (and schedule an async main-queue fallback for standalone `scrollTo` without commit).
            if let ctx {
              let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
              host.trackedLists.add(list)
              host.pendingListScrollTos[ObjectIdentifier(list)] = PendingListScrollTo(
                box: WeakListBox(list),
                offset: CGPoint(x: CGFloat(x), y: CGFloat(y)),
                animated: animated != 0
              )
              DispatchQueue.main.async { [weak host] in
                MainActor.assumeIsolated {
                  _ = host?.flushPendingListUpdates()
                }
              }
            }
            return
          }
          // A scroll command can follow a change to the content frame in the same commit
          // (including RTL root horizontal overflow applied to `pageContentView` inside `pageScrollView`).
          if rawView === sv, let bsv = sv as? BakeScrollView {
            bsv.updateContentSizeIfNeeded()
          } else {
            var maxW = sv.contentSize.width
            var maxH = sv.contentSize.height
            for sub in rawView.subviews {
              if sub.frame.maxX > maxW { maxW = sub.frame.maxX }
              if sub.frame.maxY > maxH { maxH = sub.frame.maxY }
            }
            let nextW = max(maxW, sv.bounds.width)
            let nextH = max(maxH, sv.bounds.height)
            if abs(sv.contentSize.width - nextW) > 0.5 || abs(sv.contentSize.height - nextH) > 0.5 {
              sv.contentSize = CGSize(width: nextW, height: nextH)
              if rawView !== sv {
                rawView.frame = CGRect(x: 0, y: 0, width: nextW, height: nextH)
              }
            }
          }
          let maxX = max(0, sv.contentSize.width - sv.bounds.width + sv.adjustedContentInset.left + sv.adjustedContentInset.right)
          let maxY = max(0, sv.contentSize.height - sv.bounds.height + sv.adjustedContentInset.top + sv.adjustedContentInset.bottom)
          let cx = min(max(0, CGFloat(x)), maxX) - sv.adjustedContentInset.left
          let cy = min(max(0, CGFloat(y)), maxY) - sv.adjustedContentInset.top
          sv.setContentOffset(CGPoint(x: cx, y: cy), animated: animated != 0)
        }
      }
    }

    cb.set_handlers = { ctx, viewPtr, nodePtr, mask in
      guard let ctx, let viewPtr, let nodePtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        host.setHandlers(view: v, node: nodePtr, mask: mask)
      }
    }

    cb.measure_text = { ctx, utf8, len, fontSize, weight, maxLines, maxW, outW, outH in
      MainActor.assumeIsolated {
        let s: String
        if let utf8, len > 0 {
          s = String(decoding: UnsafeRawBufferPointer(start: utf8, count: len), as: UTF8.self)
        } else {
          s = ""
        }
        let isBoundedW = maxW.isFinite && maxW >= 0
        let host = ctx.map { Unmanaged<BakeUIKitHost>.fromOpaque($0).takeUnretainedValue() }
        let cacheKey = TextMeasureKey(
          text: s,
          sizeBits: fontSize.bitPattern,
          weight: weight,
          maxLines: maxLines,
          maxWBits: isBoundedW ? maxW.bitPattern : 0xFFFF_FFFF
        )
        if let cached = host?.textMeasureCache[cacheKey] {
          outW?.pointee = cached.w
          outH?.pointee = cached.h
          return
        }
        let (font, ctAttrs) = bakeCTFontAttrs(size: CGFloat(fontSize), weight: weight)
        // Chromium's measure (BakeTextMeasure): the advance as a LayoutUnit of device px, the
        // line as the font's metrics rounded to device px, at this screen's scale.
        let scale = Double(host?.textScale ?? UIScreen.main.scale)
        let lineH = CGFloat(BakeTextMeasure.lineHeight(font as CTFont, scale: scale))
        let limitW: Float? = isBoundedW ? maxW : nil
        // One paragraph (no hard break): its width unwrapped, and its lines at `limitW`.
        @MainActor func paragraph(_ p: String, lineBudget: Int) -> (w: CGFloat, lines: Int, wrapped: Bool) {
          if p.isEmpty { return (0, 1, false) }
          let slKey = SingleLineMeasureKey(text: p, sizeBits: fontSize.bitPattern, weight: weight)
          var attr: CFAttributedString?
          let singleW: CGFloat
          if let cached = host?.singleLineWidthCache[slKey] {
            singleW = cached
          } else {
            let a = CFAttributedStringCreate(nil, p as CFString, ctAttrs)!
            attr = a
            let advance = BakeTextMeasure.advance(CTLineCreateWithAttributedString(a))
            singleW = CGFloat(BakeTextMeasure.width(advance: advance, scale: scale))
            if let host {
              if host.singleLineWidthCache.count >= 4096 {
                host.singleLineWidthCache.removeAll(keepingCapacity: true)
              }
              host.singleLineWidthCache[slKey] = singleW
            }
          }
          // Compared in float, as the core hands the width back: a box sized to this text fits it.
          guard let limitW, Float(singleW) > limitW else { return (singleW, 1, false) }
          if limitW <= 0.5 { return (0, 1, false) }
          if lineBudget == 1 { return (CGFloat(limitW), 1, false) }
          let a = attr ?? CFAttributedStringCreate(nil, p as CFString, ctAttrs)!
          let ts = CTTypesetterCreateWithAttributedString(a)
          let total = (p as NSString).length
          var start = 0
          var count = 0
          while start < total {
            let n = CTTypesetterSuggestLineBreak(ts, start, Double(limitW))
            if n <= 0 { break }
            count += 1
            if lineBudget > 0 && count >= lineBudget { break }
            start += n
          }
          count = max(1, count)
          return (count > 1 ? CGFloat(limitW) : min(singleW, CGFloat(limitW)), count, count > 1)
        }
        var measuredW: CGFloat = 0
        var lineCount = 0
        if s.isEmpty {
          lineCount = 1
        } else if !s.utf8.contains(0x0A) && !s.utf8.contains(0x0D) {
          let r = paragraph(s, lineBudget: Int(maxLines))
          measuredW = r.w
          lineCount = r.lines
        } else {
          // Hard breaks (pre / pre-wrap / pre-line text): each paragraph is measured on its own.
          let paragraphs = s.replacingOccurrences(of: "\r\n", with: "\n")
            .split(separator: "\n", omittingEmptySubsequences: false)
            .flatMap { $0.split(separator: "\r", omittingEmptySubsequences: false) }
          var wrapped = false
          for p in paragraphs {
            let budget = maxLines > 0 ? Int(maxLines) - lineCount : 0
            if maxLines > 0 && budget <= 0 { break }
            let r = paragraph(String(p), lineBudget: budget)
            measuredW = max(measuredW, r.w)
            lineCount += r.lines
            wrapped = wrapped || r.wrapped
          }
          if wrapped, let limitW { measuredW = CGFloat(limitW) }
        }
        let clampedH = lineH * CGFloat(max(1, lineCount))
        let fw = Float(measuredW)
        let fh = Float(clampedH)
        if let host {
          if host.textMeasureCache.count >= 4096 {
            host.textMeasureCache.removeAll(keepingCapacity: true)
          }
          host.textMeasureCache[cacheKey] = TextMeasureVal(w: fw, h: fh)
        }
        outW?.pointee = fw
        outH?.pointee = fh
      }
    }

    // The font measure_text lays text out in, rounded as measure_text rounds its line.
    cb.font_metrics = { ctx, fontSize, weight, outAscent, outDescent, outLineHeight in
      MainActor.assumeIsolated {
        guard let outAscent, let outDescent, let outLineHeight else { return 0 }
        let host = ctx.map { Unmanaged<BakeUIKitHost>.fromOpaque($0).takeUnretainedValue() }
        let scale = Double(host?.textScale ?? UIScreen.main.scale)
        let m = BakeTextMeasure.metrics(bakeFont(size: CGFloat(fontSize), weight: weight) as CTFont, scale: scale)
        outAscent.pointee = Float(m.ascent)
        outDescent.pointee = Float(m.descent)
        outLineHeight.pointee = Float(m.normalLineHeight)
        return 1
      }
    }

    cb.set_a11y = { ctx, viewPtr, a11yPtr in
      guard let ctx, let viewPtr, let a11yPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        host.applyA11y(view: v, props: a11yPtr.pointee)
      }
    }

    cb.set_focus = { ctx, viewPtr, focused in
      guard let ctx, let viewPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        if focused != 0 {
          if host.pendingBlur === v { host.pendingBlur = nil }
          _ = v.becomeFirstResponder()
        } else if v.isFirstResponder {
          // The core sends blur before focus. Give UIKit the chance to transfer first
          // responder directly instead of dismissing and re-presenting the keyboard.
          host.pendingBlur = v
          DispatchQueue.main.async { [weak host, weak v] in
            guard let v, host?.pendingBlur === v else { return }
            host?.pendingBlur = nil
            if v.isFirstResponder { v.resignFirstResponder() }
          }
        }
      }
    }

    cb.set_background_image = { ctx, viewPtr, urlPtr, urlLen, specPtr in
      guard let ctx, let viewPtr, let specPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        let url: String
        if let urlPtr, urlLen > 0 {
          url = String(decoding: UnsafeRawBufferPointer(start: urlPtr, count: urlLen), as: UTF8.self)
        } else {
          url = ""
        }
        let spec = specPtr.pointee
        if let bv = v as? BakeView {
          bv.applyBackgroundImage(
            url: url,
            spec: spec,
            bundleDirectory: host.bundleDirectory
          )
        } else if let bt = v as? BakeText {
          bt.applyBackgroundImage(
            url: url,
            spec: spec,
            bundleDirectory: host.bundleDirectory
          )
        }
      }
    }

    cb.on_motion_end = { ctx, nodePtr, isAnim, namePtr, nameLen, elapsedMs in
      guard let ctx, let nodePtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let name: String
        if let namePtr, nameLen > 0 {
          name = String(decoding: UnsafeRawBufferPointer(start: namePtr, count: nameLen), as: UTF8.self)
        } else {
          name = ""
        }
        let eventType = isAnim != 0 ? "animationend" : "transitionend"
        let key = isAnim != 0 ? "animationName" : "propertyName"
        let payload: [String: Any] = [key: name, "elapsedTime": elapsedMs / 1000.0]
        host.onDispatchEvent?(nodePtr, eventType, elapsedMs, payload)
      }
    }

    return cb
  }

  /// Installs private Apple styled-text measurement and font-metrics callbacks (`@font-face`).
  func installStyledTextCallbacks(doc: OpaquePointer?) {
    guard let doc else { return }
    let measureCb: bake_apple_styled_measure_fn = { ctx, famPtr, famLen, textPtr, textLen, fontSize, weight, italic, maxLines, maxW, outW, outH in
      MainActor.assumeIsolated {
        guard let famPtr, famLen > 0 else { return false }
        let famCSV = String(decoding: UnsafeRawBufferPointer(start: famPtr, count: famLen), as: UTF8.self)
        let text: String
        if let textPtr, textLen > 0 {
          text = String(decoding: UnsafeRawBufferPointer(start: textPtr, count: textLen), as: UTF8.self)
        } else {
          text = ""
        }
        let host = ctx.map { Unmanaged<BakeUIKitHost>.fromOpaque($0).takeUnretainedValue() }
        let scale = Double(host?.textScale ?? UIScreen.main.scale)
        let fallback = bakeFont(size: CGFloat(fontSize), weight: weight, italic: italic != 0) as CTFont
        guard let (w, h) = BakeFontFaceRegistry.shared.measureStyledText(
          familiesCSV: famCSV,
          text: text,
          fontSize: CGFloat(fontSize),
          weight: weight,
          italic: italic != 0,
          maxLines: Int(maxLines),
          maxW: maxW,
          scale: scale,
          defaultFamily: BakeFontRegistry.defaultFamily,
          fallbackFont: fallback
        ) else { return false }
        outW?.pointee = w
        outH?.pointee = h
        return true
      }
    }

    let metricsCb: bake_apple_styled_metrics_fn = { ctx, famPtr, famLen, fontSize, weight, italic, outAscent, outDescent, outNormalLH in
      MainActor.assumeIsolated {
        guard let famPtr, famLen > 0, let outAscent, let outDescent, let outNormalLH else { return false }
        let famCSV = String(decoding: UnsafeRawBufferPointer(start: famPtr, count: famLen), as: UTF8.self)
        guard BakeFontFaceRegistry.shared.hasCustomMatch(
          familiesCSV: famCSV,
          defaultFamily: BakeFontRegistry.defaultFamily,
          text: nil
        ) else { return false }
        let host = ctx.map { Unmanaged<BakeUIKitHost>.fromOpaque($0).takeUnretainedValue() }
        let scale = Double(host?.textScale ?? UIScreen.main.scale)
        let fallback = bakeFont(size: CGFloat(fontSize), weight: weight, italic: italic != 0) as CTFont
        guard let first = BakeFontFaceRegistry.shared.firstAvailableFont(
          familiesCSV: famCSV,
          size: CGFloat(fontSize),
          weight: weight,
          italic: italic != 0,
          synthesis: 0,
          fallbackFont: fallback
        ) else { return false }
        let m = BakeTextMeasure.metrics(first.font, scale: scale)
        outAscent.pointee = Float(m.ascent)
        outDescent.pointee = Float(m.descent)
        outNormalLH.pointee = Float(m.normalLineHeight)
        return true
      }
    }

    bake_apple_doc_install_styled_text(doc, measureCb, metricsCb)
    bake_apple_doc_set_supports_inline_fragments(doc, true)
  }

  /// Syncs cached CSS paint effects (`box-shadow`, `outline`, `radial`/`conic` gradient, `filter`,
  /// `background-clip: padding-box`) and text extras (`font-family`, `font-synthesis`, `text-shadow`)
  /// from `bake-core` to mounted UIKit views after a commit.
  func syncCssExtras(doc: OpaquePointer?) {
    guard let doc else { return }
    let ctx = Unmanaged.passUnretained(self).toOpaque()
    let dpr = Float(max(1.0, textScale > 0 ? textScale : UIScreen.main.scale))

    let onEffects: bake_apple_effects_cb = { ctx, viewPtr, padL, padT, padR, padB, width, height, rgba, rgbaLen, suppressChildren in
      guard let ctx, let viewPtr, let rgba else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let scale = max(1.0, host.textScale > 0 ? host.textScale : UIScreen.main.scale)
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        if let bv = v as? BakeView {
          bv.applyEffectsBitmap(
            padLeft: CGFloat(padL),
            padTop: CGFloat(padT),
            padRight: CGFloat(padR),
            padBottom: CGFloat(padB),
            widthPx: Int(width),
            heightPx: Int(height),
            rgba: rgba,
            rgbaLen: rgbaLen,
            scale: scale,
            suppressChildren: suppressChildren != 0
          )
        } else if let bt = v as? BakeText {
          bt.applyEffectsBitmap(
            padLeft: CGFloat(padL),
            padTop: CGFloat(padT),
            padRight: CGFloat(padR),
            padBottom: CGFloat(padB),
            widthPx: Int(width),
            heightPx: Int(height),
            rgba: rgba,
            rgbaLen: rgbaLen,
            scale: scale,
            suppressChildren: suppressChildren != 0
          )
        } else if let bsv = v as? BakeScrollView {
          bsv.applyEffectsBitmap(
            padLeft: CGFloat(padL),
            padTop: CGFloat(padT),
            padRight: CGFloat(padR),
            padBottom: CGFloat(padB),
            widthPx: Int(width),
            heightPx: Int(height),
            rgba: rgba,
            rgbaLen: rgbaLen,
            scale: scale,
            suppressChildren: suppressChildren != 0
          )
        } else if let ti = v as? BakeTextInput {
          ti.applyEffectsBitmap(
            padLeft: CGFloat(padL),
            padTop: CGFloat(padT),
            padRight: CGFloat(padR),
            padBottom: CGFloat(padB),
            widthPx: Int(width),
            heightPx: Int(height),
            rgba: rgba,
            rgbaLen: rgbaLen,
            scale: scale,
            suppressChildren: suppressChildren != 0
          )
        }
      }
    }

    let onClearEffects: bake_apple_clear_effects_cb = { _, viewPtr in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        if let bv = v as? BakeView {
          bv.clearEffectsBitmap()
        } else if let bt = v as? BakeText {
          bt.clearEffectsBitmap()
        } else if let bsv = v as? BakeScrollView {
          bsv.clearEffectsBitmap()
        } else if let ti = v as? BakeTextInput {
          ti.clearEffectsBitmap()
        }
      }
    }

    let onTextExtras: bake_apple_text_extras_cb = { _, viewPtr, famPtr, famLen, synth, shPtr, shLen in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        guard let bt = v as? BakeText else { return }
        let famCSV = (famPtr != nil && famLen > 0)
          ? String(decoding: UnsafeRawBufferPointer(start: famPtr!, count: famLen), as: UTF8.self)
          : ""
        let shadowSpec = (shPtr != nil && shLen > 0)
          ? String(decoding: UnsafeRawBufferPointer(start: shPtr!, count: shLen), as: UTF8.self)
          : ""
        bt.applyTextExtras(fontFamilyCSV: famCSV, fontSynthesis: synth, textShadowSpec: shadowSpec)
      }
    }

    let onBackdropBlur: bake_apple_backdrop_blur_cb = { ctx, viewPtr, radiusPt in
      guard let ctx, let viewPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        let r = CGFloat(radiusPt)
        bakeSetBackdropBlurRadius(r, on: v)
        if r > 0 {
          host.backdropBlurViews.add(v)
        } else {
          host.backdropBlurViews.remove(v)
        }
      }
    }

    let onInlineFragments: bake_apple_inline_fragments_cb = { _, viewPtr, fragsPtr, count in
      guard let viewPtr else { return }
      MainActor.assumeIsolated {
        let v = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()
        guard let bt = v as? BakeText else { return }
        if count == 0 || fragsPtr == nil {
          bt.setInlineFragments([])
          return
        }
        let buf = UnsafeBufferPointer(start: fragsPtr!, count: count)
        var parsed: [BakeInlineFragment] = []
        parsed.reserveCapacity(count)
        for f in buf {
          let txt = (f.text != nil && f.text_len > 0)
            ? String(decoding: UnsafeRawBufferPointer(start: f.text!, count: f.text_len), as: UTF8.self)
            : ""
          parsed.append(BakeInlineFragment(
            x: CGFloat(f.x),
            y: CGFloat(f.y),
            w: CGFloat(f.w),
            h: CGFloat(f.h),
            insetTop: CGFloat(f.inset_top),
            insetRight: CGFloat(f.inset_right),
            insetBottom: CGFloat(f.inset_bottom),
            insetLeft: CGFloat(f.inset_left),
            text: txt
          ))
        }
        bt.setInlineFragments(parsed)
      }
    }

    bake_apple_doc_sync_css_extras(doc, ctx, dpr, onEffects, onClearEffects, onTextExtras)
    bake_apple_doc_sync_backdrop_blur(doc, ctx, onBackdropBlur)
    bake_apple_doc_sync_inline_fragments(doc, ctx, onInlineFragments)
  }

  /// Re-snapshots and blurs the layers behind any active `backdrop-filter: blur(...)` views.
  func refreshBackdropBlurs(in rootView: UIView) {
    guard !isRefreshingBackdropBlurs else { return }
    let views = backdropBlurViews.allObjects
    guard !views.isEmpty else { return }
    isRefreshingBackdropBlurs = true
    defer { isRefreshingBackdropBlurs = false }
    for v in views {
      let r = bakeBackdropBlurRadius(of: v)
      if r > 0 {
        bakeRefreshBackdropBlur(for: v, in: rootView, radiusPt: r)
      } else {
        bakeClearBackdropBlurLayer(of: v)
        backdropBlurViews.remove(v)
      }
    }
  }

  func makeJsiEnv() -> bake_jsi_env_c {
    let ctx = Unmanaged.passUnretained(self).toOpaque()
    var env = bake_jsi_env_c()
    env.ctx = ctx
    env.platform_os = UnsafePointer(platformCString)

    env.schedule_timeout = { ctx, id, delayMs, repeatFlag in
      guard let ctx else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        host.scheduleTimeout(id: id, delayMs: delayMs, repeats: repeatFlag != 0)
      }
    }

    env.cancel_timeout = { ctx, id in
      guard let ctx else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        host.cancelTimeout(id: id)
      }
    }

    env.request_raf = { ctx, id in
      guard let ctx else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        host.requestRaf(id: id)
      }
    }

    env.cancel_raf = { ctx, id in
      guard let ctx else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        host.cancelRaf(id: id)
      }
    }

    env.now_ms = { ctx in
      guard let ctx else { return 0 }
      return MainActor.assumeIsolated {
        Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue().nowMs()
      }
    }

    env.console_log = { ctx, level, msg in
      guard let ctx, let msg else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let text = String(cString: msg)
        host.onLog?(level, text)
      }
    }

    env.on_commit = { ctx, stats in
      guard let ctx else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        host.onCommit?(stats)
      }
    }

    env.invoke_module = { ctx, reqId, modName, methName, argsVal, outResult, errBuf, errCap in
      guard let ctx, let modName, let methName else { return -1 }
      return MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let m = String(cString: modName)
        let f = String(cString: methName)
        let args = (BakeJsiValueCodec.toSwift(argsVal) as? [Any]) ?? []
        switch host.invokeModule(reqId: reqId, module: m, method: f, args: args) {
        case .sync(let value):
          outResult?.pointee = BakeJsiValueCodec.toRaw(value)
          return 1
        case .asyncPending:
          return 2
        case .error(let msg):
          BakeUIKitHost.writeCString(msg, to: errBuf, cap: errCap)
          return -1
        }
      }
    }

    env.invoke_view_command = { ctx, _, nodeKey, viewName, cmdName, argsVal, outResult, errBuf, errCap in
      guard let ctx, let cmdName else { return -1 }
      return MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let vName = viewName.map { String(cString: $0) } ?? ""
        let cName = String(cString: cmdName)
        let args = (BakeJsiValueCodec.toSwift(argsVal) as? [Any]) ?? []
        switch host.invokeViewCommandTyped(nodeKey: nodeKey, viewName: vName, command: cName, args: args) {
        case .sync(let value):
          outResult?.pointee = BakeJsiValueCodec.toRaw(value)
          return 1
        case .asyncPending:
          return 2
        case .error(let msg):
          BakeUIKitHost.writeCString(msg, to: errBuf, cap: errCap)
          return -1
        }
      }
    }

    env.set_screen_group = { ctx, groupPtr in
      guard let ctx else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let grp = groupPtr.map { String(cString: $0).trimmingCharacters(in: .whitespacesAndNewlines) }
        host.onSetScreenGroup?((grp?.isEmpty ?? true) ? nil : grp)
      }
    }

    env.load_chunk = { ctx, chunkIdPtr, outPtr, outLen, outRelease, outReleaseCtx, errBuf, errCap in
      guard let ctx, let chunkIdPtr, let outPtr, let outLen, let outRelease, let outReleaseCtx else {
        return -1
      }
      return MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let chunkId = String(cString: chunkIdPtr)
        guard let loader = host.onLoadChunk, let data = loader(chunkId), !data.isEmpty else {
          BakeUIKitHost.writeCString("chunk not found: \(chunkId)", to: errBuf, cap: errCap)
          return -1
        }
        let nsData = data as NSData
        let retained = Unmanaged.passRetained(nsData)
        outPtr.pointee = nsData.bytes.assumingMemoryBound(to: UInt8.self)
        outLen.pointee = nsData.length
        outReleaseCtx.pointee = retained.toOpaque()
        outRelease.pointee = { releaseCtx, _, _ in
          guard let releaseCtx else { return }
          Unmanaged<NSData>.fromOpaque(releaseCtx).release()
        }
        return 1
      }
    }

    env.wake_main = { ctx in
      guard let ctx else { return }
      let addr = UInt(bitPattern: Unmanaged<BakeUIKitHost>.fromOpaque(ctx).retain().toOpaque())
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          guard let ptr = UnsafeMutableRawPointer(bitPattern: addr) else { return }
          let host = Unmanaged<BakeUIKitHost>.fromOpaque(ptr).takeRetainedValue()
          host.onDrainWorkerEvents?()
        }
      }
    }

    env.fetch_start = { ctx, reqId, urlPtr, methodPtr, headersVal, bodyPtr in
      guard let ctx, let urlPtr else { return }
      MainActor.assumeIsolated {
        let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
        let urlStr = String(cString: urlPtr)
        let method = methodPtr.map { String(cString: $0) } ?? "GET"
        let headersDict = (BakeJsiValueCodec.toSwift(headersVal) as? [String: Any]) ?? [:]
        let body = bodyPtr.map { String(cString: $0) } ?? ""
        host.startFetch(reqId: reqId, urlString: urlStr, method: method, headers: headersDict, body: body)
      }
    }

    return env
  }

  private static func writeCString(_ str: String, to buf: UnsafeMutablePointer<CChar>?, cap: Int) {
    guard let buf, cap > 0 else { return }
    let bytes = Array(str.utf8.prefix(cap - 1))
    for (i, b) in bytes.enumerated() { buf[i] = CChar(bitPattern: b) }
    buf[bytes.count] = 0
  }

  func createView(kind: UInt32) -> UIView {
    viewsCreated += 1
    switch kind {
    case BAKE_VIEW_KIND_TEXT: return BakeText()
    case BAKE_VIEW_KIND_SCROLL: return BakeScrollView()
    case BAKE_VIEW_KIND_LIST:
      let list = BakeCollectionList()
      trackedLists.add(list)
      list.onSlotLayout = { [weak self] slot, row, origin in
        guard let node = self?.findNode(for: slot) else { return }
        if row < 0 {
          bake_node_set_list_slot_layout(node, -1, 0, 0)
        } else {
          bake_node_set_list_slot_layout(node, Int32(clamping: row), Float(origin.x), Float(origin.y))
        }
      }
      list.onContentSize = { [weak self] list, size in
        guard let node = self?.findNode(for: list) else { return }
        bake_node_set_list_content_size(node, Float(size.width), Float(size.height))
      }
      list.onScrollOffset = { [weak self] list, offset in
        guard let node = self?.findNode(for: list) else { return }
        bake_node_set_scroll_offset(node, Float(offset.x), Float(offset.y))
      }
      return list
    case BAKE_VIEW_KIND_IMAGE:
      let iv = BakeImageView()
      iv.bundleDirectory = bundleDirectory
      iv.onNaturalSize = { [weak self, weak iv] w, h in
        guard let self, let iv else { return }
        self.reportIntrinsicSize(for: iv, width: w, height: h)
      }
      trackedBundleViews.add(iv)
      return iv
    case BAKE_VIEW_KIND_SVG: return BakeSvgView()
    case BAKE_VIEW_KIND_INPUT:
      let tf = BakeTextInput()
      bindTextEditing(tf.textEditing, for: tf) { [weak tf] in tf?.text ?? "" }
      tf.setHandlers(
        onChange: { [weak self, weak tf] text in
          guard let self, let tf, let node = self.findNode(for: tf) else { return }
          self.onDispatchEvent?(node, "change", 0, text)
        },
        onFocus: { [weak self, weak tf] in
          guard let self, let tf, let node = self.findNode(for: tf) else { return }
          self.onDispatchEvent?(node, "focus", 0, nil)
        },
        onBlur: { [weak self, weak tf] in
          guard let self, let tf, let node = self.findNode(for: tf) else { return }
          self.onDispatchEvent?(node, "blur", 0, nil)
        },
        onSubmit: { [weak self, weak tf] text in
          guard let self, let tf, let node = self.findNode(for: tf) else { return }
          self.onDispatchEvent?(node, "submit", 0, text)
        }
      )
      return tf
    case BAKE_VIEW_KIND_TEXTAREA:
      let ta = BakeTextArea()
      bindTextEditing(ta.textEditing, for: ta) { [weak ta] in ta?.text ?? "" }
      ta.setHandlers(
        onChange: { [weak self, weak ta] text in
          guard let self, let ta, let node = self.findNode(for: ta) else { return }
          self.onDispatchEvent?(node, "change", 0, text)
        },
        onFocus: { [weak self, weak ta] in
          guard let self, let ta, let node = self.findNode(for: ta) else { return }
          self.onDispatchEvent?(node, "focus", 0, nil)
        },
        onBlur: { [weak self, weak ta] in
          guard let self, let ta, let node = self.findNode(for: ta) else { return }
          self.onDispatchEvent?(node, "blur", 0, nil)
        }
      )
      return ta
    case BAKE_VIEW_KIND_CONTROL: return BakeControlContainer()
    case BAKE_VIEW_KIND_HEADER:
      headerViewCount += 1
      return BakeHeaderView()
    case BAKE_VIEW_KIND_TABBAR:
      tabBarViewCount += 1
      return BakeTabBarView()
    case BAKE_VIEW_KIND_MODAL: return BakeModalView()
    case BAKE_VIEW_KIND_VIDEO:
      let vv = BakeVideoView()
      vv.bundleDirectory = bundleDirectory
      vv.onNaturalSize = { [weak self, weak vv] w, h in
        guard let self, let vv else { return }
        self.reportIntrinsicSize(for: vv, width: w, height: h)
      }
      vv.onMediaEvent = { [weak self, weak vv] eventType, payload in
        guard let self, let vv, let node = self.findNode(for: vv) else { return }
        self.onDispatchEvent?(node, eventType, 0, payload)
      }
      trackedBundleViews.add(vv)
      return vv
    default: return BakeView()
    }
  }

  private func dispatchCustomEvent(from view: UIView, event: String, json: String?) {
    if !isRuntimeReady {
      let vid = ObjectIdentifier(view)
      if let idx = pendingCustomEvents.firstIndex(where: {
        $0.view.map(ObjectIdentifier.init) == vid && $0.event == event
      }) {
        pendingCustomEvents.remove(at: idx)
      }
      pendingCustomEvents.append(PendingCustomEvent(view: view, event: event, json: json))
      return
    }
    guard let node = findNode(for: view) else { return }
    onDispatchEvent?(node, event, 0, json)
  }

  func flushPendingCustomEvents() {
    isRuntimeReady = true
    guard !pendingCustomEvents.isEmpty else { return }
    let queued = pendingCustomEvents
    pendingCustomEvents.removeAll()
    for item in queued {
      guard let view = item.view, let node = findNode(for: view) else { continue }
      onDispatchEvent?(node, item.event, 0, item.json)
    }
  }

  func clearPendingCustomEvents() {
    isRuntimeReady = false
    pendingCustomEvents.removeAll()
  }

  func createCustomView(kind: UInt32, customTypeId: UInt32) -> UIView {
    if let custom = BakeNativeCustomViewRegistry.shared.create(typeId: customTypeId) {
      if let cv = custom as? BakeNativeCustomView {
        cv.onCustomEvent = { [weak self, weak custom] event, json in
          guard let self, let custom else { return }
          self.dispatchCustomEvent(from: custom, event: event, json: json)
        }
      }
      if let measuring = custom as? BakeNativeCustomViewMeasuring {
        measuring.onIntrinsicSize = { [weak self, weak custom] w, h in
          guard let self, let custom else { return }
          self.reportIntrinsicSize(for: custom, width: w, height: h)
        }
      }
      custom.isMultipleTouchEnabled = true
      viewsCreated += 1
      return custom
    }
    if customTypeId == BakeCameraView.customTypeId
      || customTypeId == BakeNativeCustomViewRegistry.typeId(for: "CameraView")
    {
      viewsCreated += 1
      let cam = BakeCameraView()
      cam.isMultipleTouchEnabled = true
      cam.onCustomEvent = { [weak self, weak cam] event, json in
        guard let self, let cam else { return }
        self.dispatchCustomEvent(from: cam, event: event, json: json)
      }
      return cam
    }
    if customTypeId == BakeWebView.customTypeId
      || customTypeId == BakeNativeCustomViewRegistry.typeId(for: "WebView")
    {
      viewsCreated += 1
      let wv = BakeWebView()
      wv.isMultipleTouchEnabled = true
      wv.onCustomEvent = { [weak self, weak wv] event, json in
        guard let self, let wv else { return }
        self.dispatchCustomEvent(from: wv, event: event, json: json)
      }
      return wv
    }
    if customTypeId == BAKE_CUSTOM_TYPE_SWIFTUI {
      viewsCreated += 1
      let sui = BakeSwiftUIHostView()
      sui.isMultipleTouchEnabled = true
      sui.onSwiftUIEvent = { [weak self, weak sui] targetId, _, envelope in
        guard let self, let sui, let node = self.findNode(for: sui) else { return }
        self.onDispatchEvent?(node, "swiftui", Double(targetId), envelope)
      }
      sui.onIntrinsicSize = { [weak self, weak sui] w, h in
        guard let self, let sui else { return }
        self.reportIntrinsicSize(for: sui, width: w, height: h)
      }
      sui.onPortalWidthRequest = { [weak self] portalView, width in
        self?.requestPortalWidth(for: portalView, width: width)
      }
      sui.onHostIdRegistered = { [weak self, weak sui] hostId in
        guard let self, let sui else { return }
        self.registerSwiftUIHost(sui, id: hostId)
      }
      return sui
    }
    if customTypeId == BAKE_CUSTOM_TYPE_CANVAS {
      viewsCreated += 1
      let img = UIImageView()
      img.isMultipleTouchEnabled = true
      return img
    }
    if customTypeId == BAKE_CUSTOM_TYPE_CHART {
      viewsCreated += 1
      return BakeChartView()
    }
    if customTypeId == BAKE_CUSTOM_TYPE_VIDEO {
      return createView(kind: BAKE_VIEW_KIND_VIDEO)
    }
    if customTypeId == BAKE_CUSTOM_TYPE_SVG {
      return createView(kind: BAKE_VIEW_KIND_SVG)
    }
    return createView(kind: kind)
  }

  private func dispatchEventFlags(
    _ node: OpaquePointer,
    _ type: String,
    _ payload: Double,
    _ extra: Any?
  ) -> Int32 {
    if let fn = onDispatchEventFlags {
      return fn(node, type, payload, extra)
    }
    onDispatchEvent?(node, type, payload, extra)
    return 0
  }

  private func bindTextEditing(
    _ editing: BakeTextEditing,
    for view: UIView,
    currentText: @escaping @MainActor () -> String
  ) {
    editing.onKey = { [weak self, weak view] phase, key, code, keyCode, isComposing in
      guard let self, let view, let node = self.findNode(for: view) else { return true }
      let eventName = phase == .down ? "keydown" : "keyup"
      let payload: [String: Any] = [
        "key": key,
        "code": code,
        "keyCode": Int(keyCode),
        "isComposing": isComposing,
        "value": currentText(),
      ]
      let rc = self.dispatchEventFlags(node, eventName, Double(keyCode), payload)
      return (rc & 2) == 0
    }
    editing.onBeforeInput = { [weak self, weak view] inputType, data, cancelable, isComposing in
      guard let self, let view, let node = self.findNode(for: view) else { return true }
      let dataVal: Any = if let data { data } else { NSNull() }
      let payload: [String: Any] = [
        "inputType": inputType,
        "data": dataVal,
        "cancelable": cancelable,
        "isComposing": isComposing,
        "value": currentText(),
      ]
      let rc = self.dispatchEventFlags(node, "beforeinput", 0, payload)
      return !cancelable || (rc & 2) == 0
    }
    editing.onInput = { [weak self, weak view] meta in
      guard let self, let view, let node = self.findNode(for: view) else { return }
      let dataVal: Any = if let d = meta.data { d } else { NSNull() }
      let payload: [String: Any] = [
        "value": meta.value,
        "inputType": meta.inputType,
        "data": dataVal,
        "isComposing": meta.isComposing,
      ]
      _ = self.dispatchEventFlags(node, "input", 0, payload)
    }
    editing.onComposition = { [weak self, weak view] phase, data in
      guard let self, let view, let node = self.findNode(for: view) else { return }
      let eventName = switch phase {
      case .start: "compositionstart"
      case .update: "compositionupdate"
      case .end: "compositionend"
      }
      _ = self.dispatchEventFlags(node, eventName, 0, ["data": data])
    }
  }

  func findNode(for view: UIView) -> OpaquePointer? {
    let key = ObjectIdentifier(view)
    if let cached = viewToNode[key] {
      return cached
    }
    guard let doc = docPtr, let root = bake_doc_root(doc) else { return nil }
    let targetPtr = Unmanaged.passUnretained(view).toOpaque()
    var stack: [OpaquePointer] = [root]
    while let node = stack.popLast() {
      if bake_node_view(node) == targetPtr {
        viewToNode[key] = node
        return node
      }
      var child = bake_node_first_child(node)
      while let c = child {
        stack.append(c)
        child = bake_node_next_sibling(c)
      }
    }
    return nil
  }

  private func reportIntrinsicSize(for view: UIView, width: CGFloat, height: CGFloat) {
    guard width.isFinite, height.isFinite, width > 0, height > 0 else { return }
    pendingIntrinsicSizes[ObjectIdentifier(view)] = (WeakViewBox(view), CGSize(width: width, height: height))
    onRequestCommit?()
  }

  private func requestPortalWidth(for view: UIView, width: CGFloat) {
    guard width.isFinite, width > 0, width < 10_000, Self.widthStyleKey != nil else { return }
    pendingPortalWidths[ObjectIdentifier(view)] = (WeakViewBox(view), width)
    onRequestCommit?()
  }

  var hasSafeAreaSwiftUIScene: Bool {
    swiftUiHostsById.values.contains { entry in
      guard let host = entry.host, host.wantsSafeAreaRegions, host.superview != nil else { return false }
      if let root = rootView, !host.isDescendant(of: root) { return false }
      var cur: UIView? = host
      while let v = cur {
        if v.isHidden { return false }
        if v === rootView { break }
        cur = v.superview
      }
      return true
    }
  }

  private func registerSwiftUIHost(_ sui: BakeSwiftUIHostView, id hostId: Int) {
    let key = ObjectIdentifier(sui)
    if let oldId = swiftUiHostIdByView[key], oldId != hostId, swiftUiHostsById[oldId]?.host === sui {
      swiftUiHostsById.removeValue(forKey: oldId)
    }
    swiftUiHostIdByView[key] = hostId
    swiftUiHostsById[hostId] = WeakSwiftUIHost(sui)
    if let pending = pendingPortalsByHostId.removeValue(forKey: hostId) {
      for entry in pending {
        guard let view = entry.box.view else { continue }
        portalHosts[ObjectIdentifier(view)] = WeakSwiftUIHost(sui)
        sui.insertPortalChild(view, portalId: entry.id)
      }
    }
  }

  private func registerPortalView(_ view: UIView, hostId: Int, portalId: Int) {
    if view.superview != nil && !(view.superview is SUIPortalSlotView) {
      view.removeFromSuperview()
    }
    let key = ObjectIdentifier(view)
    portalMetaByView[key] = (hostId, portalId)
    if let sui = swiftUiHostsById[hostId]?.host {
      portalHosts[key] = WeakSwiftUIHost(sui)
      sui.insertPortalChild(view, portalId: portalId)
    } else {
      var list = pendingPortalsByHostId[hostId] ?? []
      list.removeAll { $0.box.view == nil || $0.box.view === view }
      list.append((portalId, WeakViewBox(view)))
      pendingPortalsByHostId[hostId] = list
    }
  }

  /// Applies queued intrinsic-size and portal-width updates onto their Rust nodes.
  /// Called synchronously after `bake_doc_commit` returns (outside Rust's mutable borrow) so
  /// SwiftUI hosts and `<BakeView>` portals settle on frame 1 without an async layout jump.
  func flushPendingLayoutUpdates() -> Bool {
    guard !pendingIntrinsicSizes.isEmpty || !pendingPortalWidths.isEmpty else { return false }
    let intrinsics = pendingIntrinsicSizes
    let widths = pendingPortalWidths
    pendingIntrinsicSizes.removeAll()
    pendingPortalWidths.removeAll()
    var applied = false
    for (_, entry) in intrinsics {
      guard let view = entry.box.view, let node = findNode(for: view) else { continue }
      bake_node_set_intrinsic_size(node, Float(entry.size.width), Float(entry.size.height))
      applied = true
    }
    if let key = Self.widthStyleKey {
      for (_, entry) in widths {
        guard let view = entry.box.view, let node = findNode(for: view) else { continue }
        bake_node_set_style(node, key, Double(entry.width), UInt8(BAKE_UNIT_POINT))
        applied = true
      }
    }
    return applied
  }

  func clearPendingListScrollTo(for list: BakeCollectionList) {
    pendingListScrollTos.removeValue(forKey: ObjectIdentifier(list))
  }

  /// Applies queued `<List>` configs, slot measurements, deferred slot unregisters, and
  /// `data-bake-list-prepend` / `data-bake-scroll-index` commands synchronously AFTER
  /// `bake_doc_commit` returns (outside Rust's `&mut Doc` borrow).
  @discardableResult
  func flushPendingListUpdates() -> Bool {
    var didWork = false

    if !pendingSlotUnregisters.isEmpty {
      let unregisters = pendingSlotUnregisters
      pendingSlotUnregisters.removeAll()
      for entry in unregisters {
        if let slot = entry.slotBox.view, let slotNode = findNode(for: slot) {
          bake_node_set_list_slot_layout(slotNode, -1, 0, 0)
        }
        if let unboundIdx = entry.unboundSlotIndex, let list = entry.listBox.list {
          list.dispatchDeferredUnbind(slotIndex: unboundIdx)
        }
      }
      didWork = true
    }

    if !pendingSlotMeasurements.isEmpty {
      let measurements = pendingSlotMeasurements
      pendingSlotMeasurements.removeAll()
      for (_, entry) in measurements {
        guard let list = entry.listBox.list, let slot = entry.slotBox.view else { continue }
        list.onSlotMeasuredExtent(slot, size: entry.size)
      }
      didWork = true
    }

    let liveLists = trackedLists.allObjects
    for list in liveLists where list.isDynamicHeight {
      list.syncDynamicSlotMeasurements()
    }

    var pendingScrollCommands: [(list: BakeCollectionList, index: Int, animated: Bool)] = []
    for list in liveLists {
      guard let node = findNode(for: list) else { continue }
      var prependSeq: UInt32 = 0
      var prependDelta: UInt32 = 0
      var scrollSeq: UInt32 = 0
      var scrollIndex: UInt32 = 0
      var scrollAnimated: UInt8 = 0
      bake_apple_node_list_commands(
        node,
        &prependSeq,
        &prependDelta,
        &scrollSeq,
        &scrollIndex,
        &scrollAnimated
      )
      if prependSeq > 0 && prependDelta > 0 && prependSeq != list.lastPrependSeq {
        list.lastPrependSeq = prependSeq
        list.applyPrepend(delta: Int(prependDelta))
        didWork = true
      }
      if scrollSeq > 0 && scrollSeq != list.lastScrollIndexSeq {
        list.lastScrollIndexSeq = scrollSeq
        pendingScrollCommands.append((list, Int(scrollIndex), scrollAnimated != 0))
      }
    }

    if !pendingListConfigs.isEmpty {
      let configs = pendingListConfigs
      pendingListConfigs.removeAll()
      for (_, entry) in configs {
        guard let list = entry.box.list else { continue }
        let flagsRaw: UInt32 = if let node = findNode(for: list) {
          bake_node_list_flags(node)
        } else {
          0
        }
        list.setListConfig(
          itemCount: entry.itemCount,
          itemHeight: entry.itemHeight,
          horizontal: entry.horizontal,
          flags: BakeListFlags(rawValue: flagsRaw)
        )
      }
      didWork = true
    }

    if !pendingListScrollTos.isEmpty {
      let scrolls = pendingListScrollTos
      pendingListScrollTos.removeAll()
      for (_, entry) in scrolls {
        guard let list = entry.box.list else { continue }
        _ = list.scrollToProgrammatic(entry.offset, animated: entry.animated)
      }
      didWork = true
    }

    for cmd in pendingScrollCommands {
      _ = cmd.list.scrollToIndex(cmd.index, animated: cmd.animated)
      didWork = true
    }

    return didWork
  }

  func syncDynamicListSlotsAfterCommit() {
    for list in trackedLists.allObjects where list.isDynamicHeight {
      list.syncDynamicSlotMeasurements()
    }
  }

  func applyA11y(view: UIView, props: bake_a11y_props) {
    let label: String = if let p = props.label, props.label_len > 0 {
      String(decoding: UnsafeRawBufferPointer(start: p, count: props.label_len), as: UTF8.self)
    } else {
      ""
    }
    let value: String = if let p = props.value, props.value_len > 0 {
      String(decoding: UnsafeRawBufferPointer(start: p, count: props.value_len), as: UTF8.self)
    } else {
      ""
    }
    let testId: String = if let p = props.test_id, props.test_id_len > 0 {
      String(decoding: UnsafeRawBufferPointer(start: p, count: props.test_id_len), as: UTF8.self)
    } else {
      ""
    }

    let flags = props.flags
    let isHidden = (flags & BAKE_A11Y_HIDDEN) != 0
    let isDisabled = (flags & BAKE_A11Y_DISABLED) != 0
    let isChecked = (flags & BAKE_A11Y_CHECKED) != 0
    let isSelected = (flags & BAKE_A11Y_SELECTED) != 0
    let isExpanded = (flags & BAKE_A11Y_EXPANDED) != 0
    let isModal = (flags & BAKE_A11Y_MODAL) != 0
    let isClickable = (flags & BAKE_A11Y_CLICKABLE) != 0
    let isHeading = (flags & BAKE_A11Y_HEADING) != 0
    let isCheckable = (flags & BAKE_A11Y_CHECKABLE) != 0
    let hasExpanded = (flags & BAKE_A11Y_HAS_EXPANDED) != 0

    let idOrNil = testId.isEmpty ? nil : testId
    view.accessibilityIdentifier = (view is BakeControlContainer) ? nil : idOrNil
    view.accessibilityElementsHidden = isHidden
    view.accessibilityViewIsModal = isModal
    // A dialog is a group VoiceOver names as it enters it (the dialog's accessible name).
    if props.role == 15 || props.role == 16 {
      view.accessibilityContainerType = .semanticGroup
    } else if view.accessibilityContainerType == .semanticGroup {
      view.accessibilityContainerType = .none
    }

    // Native text inputs keep UIKit's native traits and value for XCUITest (`toHaveValue`).
    if let input = view as? BakeTextInput {
      input.applyA11yLabel(label.isEmpty ? nil : label)
      input.a11yError = bakeFieldErrorMessage(findNode(for: view))
      return
    }
    if let ta = view as? BakeTextArea {
      ta.applyA11yLabel(label.isEmpty ? nil : label)
      ta.a11yError = bakeFieldErrorMessage(findNode(for: view))
      return
    }

    var traits: UIAccessibilityTraits = []
    var computedValue: String?

    switch props.role {
    case 1, 11, 22, 57, 58, 59, 60: // Button, ComboBox, Tab, Date, Time, DateTime, Color
      traits.insert(.button)
    case 2: // Link
      traits.insert(.link)
    case 3: // Text
      traits.insert(.staticText)
    case 4: // Heading
      traits.insert(.header)
    case 5: // Image
      traits.insert(.image)
    case 6: // TextField
      break
    case 7: // CheckBox: no .button trait; UIKit has none for a checkbox, so the value names it
      if isChecked { traits.insert(.selected) }
      computedValue = isChecked ? "checkbox, checked" : "checkbox, unchecked"
    case 8: // Switch
      traits.insert(.button)
      computedValue = isChecked ? "1" : "0"
    case 9: // Radio: no .button trait
      if isChecked { traits.insert(.selected) }
      computedValue = isChecked ? "radio button, checked" : "radio button, unchecked"
    case 10: // Slider
      traits.insert(.adjustable)
    case 12: // ProgressIndicator
      traits.insert(.updatesFrequently)
    case 26, 48, 49: // MenuItem, MenuItemCheckBox, MenuItemRadio: a menu item, checked or not
      if isCheckable || props.role != 26 {
        if isChecked { traits.insert(.selected) }
        computedValue = isChecked ? "menu item, checked" : "menu item, unchecked"
      } else {
        computedValue = "menu item"
      }
    default:
      if isClickable {
        traits.insert(.button)
      }
    }

    if isHeading && props.role != 4 {
      traits.insert(.header)
    }
    if isSelected {
      traits.insert(.selected)
    }
    if isDisabled {
      traits.insert(.notEnabled)
    }
    if hasExpanded && computedValue == nil {
      computedValue = isExpanded ? "expanded" : "collapsed"
    }

    if let ctrl = view as? BakeControlContainer {
      let overrideNative = props.role == 7 || props.role == 9
      ctrl.applyA11y(
        identifier: idOrNil,
        label: label.isEmpty ? nil : label,
        traits: traits,
        value: computedValue ?? (value.isEmpty ? nil : value),
        overrideNativeTraits: overrideNative
      )
      return
    }

    view.accessibilityTraits = traits
    view.accessibilityLabel = label.isEmpty ? nil : label
    if let computedValue {
      view.accessibilityValue = computedValue
    } else if !value.isEmpty {
      view.accessibilityValue = value
    } else {
      view.accessibilityValue = nil
    }

    let isLeafRole: Bool = switch props.role {
    case 1, 2, 5, 6, 7, 8, 9, 10, 11, 12, 22, 26, 48, 49:
      true
    case 3: // Text / Label: leaf only for text views or empty containers (never hide child controls inside <label>)
      (view is BakeText) || view.subviews.isEmpty
    case 4: // Heading: leaf unless it wraps an interactive button (e.g. Accordion trigger)
      !view.subviews.contains { $0.isAccessibilityElement && $0.accessibilityTraits.contains(.button) }
    case 0: // Generic: leaf if clickable with a label/testId, or plain text view
      (isClickable && (!label.isEmpty || !testId.isEmpty)) || (view is BakeText)
    default:
      false
    }
    view.isAccessibilityElement = isLeafRole
    // A heading around a button is a container: its name is the button's, not another element's.
    if props.role == 4 && !isLeafRole { view.accessibilityLabel = nil }
    // A heading that became a leaf before this button was made one would hide it.
    if isLeafRole, traits.contains(.button), let heading = view.superview { Self.openHeading(heading) }
  }

  /// A heading wrapping a button (an accordion trigger in an <h3>) is a container, not a leaf
  /// element: its button has to stay reachable by VoiceOver and XCUITest, as in Chromium. The
  /// heading's own props may be applied before its button exists or is a button.
  static func openHeading(_ heading: UIView) {
    guard !(heading is BakeText), heading.isAccessibilityElement, heading.accessibilityTraits.contains(.header)
    else { return }
    heading.isAccessibilityElement = false
    heading.accessibilityLabel = nil
  }

  func insertChild(parent: UIView, child: UIView, index: Int) {
    if let root = portalRootView, parent === root {
      let key = ObjectIdentifier(child)
      if let meta = portalMetaByView[key] {
        registerPortalView(child, hostId: meta.hostId, portalId: meta.portalId)
      }
      return
    }
    if let container = parent as? BakeNativeChildContainer {
      let slot = container.contentView(forChildAt: index)
      if slot !== parent {
        insertChild(parent: slot, child: child, index: 0)
        return
      }
    }
    if let list = parent as? BakeCollectionList {
      slotToList[ObjectIdentifier(child)] = WeakListBox(list)
      list.registerSlot(child, at: index)
      return
    }
    if child.bakeIsHoistedOverlay || child.bakeIsPinnedChrome {
      return
    }
    if child.superview !== parent {
      child.removeFromSuperview()
      // The core's index counts children only: a background the view draws in a subview
      // (padding-box background, background image) is not one.
      if let count = (parent as? BakeView)?.plainSubviewCount {
        parent.insertSubview(child, at: min(max(0, index), count))
      } else {
        let subviews = parent.subviews
        if index < subviews.count,
           let before = subviews.lazy.filter({ !($0 is BakeDecorationView) }).dropFirst(max(0, index)).first {
          parent.insertSubview(child, belowSubview: before)
        } else {
          parent.addSubview(child)
        }
      }
    }
    if !(parent is BakeText) && parent.accessibilityTraits == .staticText && parent.isAccessibilityElement {
      parent.isAccessibilityElement = false
    }
    if child.isAccessibilityElement && child.accessibilityTraits.contains(.button) {
      Self.openHeading(parent)
    }
    if let sv = findScrollView(for: child, isFixed: false) {
      sv.markContentSizeDirty()
    }
    if !pendingSticky.isEmpty {
      var touched: [ObjectIdentifier: BakeScrollView] = [:]
      flushPendingSticky(in: child, touchedScrollViews: &touched)
      for sv in touched.values {
        sv.applyStickyOffsets()
      }
    }
    if let sui = portalHosts[ObjectIdentifier(parent)]?.host {
      sui.portalContentDidLayout(parent)
    }
  }

  func removeChild(parent: UIView, child: UIView) {
    let key = ObjectIdentifier(child)
    if let sui = portalHosts.removeValue(forKey: key)?.host {
      sui.removePortalChild(child)
      return
    }
    if let root = portalRootView, parent === root {
      if let meta = portalMetaByView[key] {
        pendingPortalsByHostId[meta.hostId]?.removeAll { $0.box.view == nil || $0.box.view === child }
      }
      return
    }
    if let list = parent as? BakeCollectionList {
      slotToList.removeValue(forKey: key)
      pendingSlotMeasurements.removeValue(forKey: key)
      let unboundIdx = list.unregisterSlot(child, deferCallbacks: true)
      pendingSlotUnregisters.append(PendingSlotUnregister(
        listBox: WeakListBox(list),
        slotBox: WeakViewBox(child),
        unboundSlotIndex: unboundIdx
      ))
      return
    }
    let wasFixed = child.bakeIsFixedPosition
    if let sv = findScrollView(for: child, isFixed: wasFixed) {
      sv.setSticky(view: child, constraint: nil)
    } else if let sv = findScrollView(for: parent, isFixed: wasFixed) {
      sv.setSticky(view: child, constraint: nil)
    }
    if wasFixed {
      child.bakeIsFixedPosition = false
      fixedViewCount = max(0, fixedViewCount - 1)
    }
    child.bakeHasStickyConstraint = false
    child.bakeIsHoistedOverlay = false
    child.bakeHoistedOriginOffset = nil
    child.bakeStickyOffset = .zero
    pendingSticky.removeValue(forKey: ObjectIdentifier(child))
    child.removeFromSuperview()
    if let sui = portalHosts[ObjectIdentifier(parent)]?.host {
      sui.portalContentDidLayout(parent)
    }
  }

  private func findScrollView(for view: UIView, isFixed: Bool) -> BakeScrollView? {
    var cur = view.superview
    var outermost: BakeScrollView?
    var reachedRoot = (rootView == nil)
    while let v = cur {
      if let sv = v as? BakeScrollView {
        if !isFixed { return sv }
        outermost = sv
      }
      if let rv = rootView, v === rv {
        reachedRoot = true
        break
      }
      cur = v.superview
    }
    return isFixed ? (reachedRoot ? outermost : nil) : outermost
  }

  private func flushPendingSticky(in view: UIView, touchedScrollViews: inout [ObjectIdentifier: BakeScrollView]) {
    guard !pendingSticky.isEmpty else { return }
    let key = ObjectIdentifier(view)
    if let pending = pendingSticky[key] {
      let isFixed = (pending.edge_mask & 16) != 0
      if let sv = findScrollView(for: view, isFixed: isFixed) {
        pendingSticky.removeValue(forKey: key)
        sv.setSticky(view: view, constraint: pending)
        touchedScrollViews[ObjectIdentifier(sv)] = sv
      }
    }
    if pendingSticky.isEmpty { return }
    for sub in view.subviews {
      flushPendingSticky(in: sub, touchedScrollViews: &touchedScrollViews)
      if pendingSticky.isEmpty { return }
    }
  }

  func setSticky(view: UIView, constraint: bake_sticky_constraint?) {
    let wasFixed = view.bakeIsFixedPosition
    let isNowFixed = constraint.map { ($0.edge_mask & 16) != 0 } ?? false
    let hasSticky = constraint.map { $0.edge_mask != 0 } ?? false
    let targetSv: BakeScrollView? = constraint != nil ? findScrollView(for: view, isFixed: isNowFixed) : nil
    if (constraint == nil || wasFixed != isNowFixed),
       let prevSv = findScrollView(for: view, isFixed: wasFixed),
       prevSv !== targetSv
    {
      prevSv.setSticky(view: view, constraint: nil)
    }
    if wasFixed != isNowFixed {
      fixedViewCount = max(0, fixedViewCount + (isNowFixed ? 1 : -1))
    }
    view.bakeIsFixedPosition = isNowFixed
    view.bakeHasStickyConstraint = hasSticky
    if let constraint {
      if let sv = targetSv {
        pendingSticky.removeValue(forKey: ObjectIdentifier(view))
        sv.setSticky(view: view, constraint: constraint)
      } else {
        pendingSticky[ObjectIdentifier(view)] = constraint
      }
    } else {
      pendingSticky.removeValue(forKey: ObjectIdentifier(view))
      view.bakeStickyOffset = .zero
    }
  }

  func setStickyForTesting(
    view: UIView,
    edgeMask: UInt32,
    insetTop: Float = 0,
    insetRight: Float = 0,
    insetBottom: Float = 0,
    insetLeft: Float = 0,
    flowX: Float = 0,
    flowY: Float = 0,
    flowW: Float = 0,
    flowH: Float = 0,
    limitX: Float = 0,
    limitY: Float = 0,
    limitW: Float = 0,
    limitH: Float = 0
  ) {
    var c = bake_sticky_constraint()
    c.edge_mask = edgeMask
    c.inset_top = insetTop
    c.inset_right = insetRight
    c.inset_bottom = insetBottom
    c.inset_left = insetLeft
    c.flow_x = flowX
    c.flow_y = flowY
    c.flow_w = flowW
    c.flow_h = flowH
    c.limit_x = limitX
    c.limit_y = limitY
    c.limit_w = limitW
    c.limit_h = limitH
    setSticky(view: view, constraint: edgeMask == 0 ? nil : c)
  }

  func dispatchHeaderItemPress(for header: BakeHeaderView, itemId: String) {
    if let cb = header.onItemPress {
      cb(itemId)
      return
    }
    if let node = findNode(for: header) {
      onDispatchEvent?(node, "headeritem", 0, itemId)
    }
  }

  func handlerBinding(_ node: OpaquePointer) -> HandlerBinding? {
    handlerBindings[node]
  }

  func setHandlers(view: UIView, node: OpaquePointer, mask: UInt32) {
    let key = ObjectIdentifier(view)
    let previous = viewToNode.updateValue(node, forKey: key)
    if let previous, previous != node { handlerBindings.removeValue(forKey: previous) }
    if mask == 0 {
      handlerBindings.removeValue(forKey: node)
    } else if previous != node || handlerBindings[node] == nil {
      handlerBindings[node] = HandlerBinding(node)
    }
    view.bakeTouchActionMask = mask & (
      UInt32(BAKE_HANDLER_TOUCH_ACTION_NONE)
        | UInt32(BAKE_HANDLER_TOUCH_ACTION_PAN_X)
        | UInt32(BAKE_HANDLER_TOUCH_ACTION_PAN_Y)
    )

    // 1. Press gesture (BakeView, BakeText, BakeImageView, BakeSvgView)
    if let pressable = view as? BakePressableView {
      if (mask & BAKE_HANDLER_PRESS) != 0 {
        pressable.setPressHandler { [weak self] in
          self?.onDispatchEvent?(node, "press", 0, nil)
        }
      } else {
        pressable.setPressHandler(nil)
      }
    }

    // 2. Pointer/Drag gesture on any view with HANDLER_POINTER
    if (mask & BAKE_HANDLER_POINTER) != 0 {
      view.bakeSetPointerHandler { [weak self] eventType, payload in
        self?.onDispatchEvent?(node, eventType, 0, payload)
      }
    } else {
      view.bakeSetPointerHandler(nil)
    }

    // 3. View-specific handlers
    if let list = view as? BakeCollectionList {
      if (mask & BAKE_HANDLER_SCROLL) != 0 {
        let bindOnly = (mask & BAKE_HANDLER_LIST_BIND_ONLY) != 0
        let unbind: @MainActor (Int) -> Void = { [weak self] slotIdx in
          self?.onDispatchEvent?(node, "unbind", Double(slotIdx), nil)
        }
        let scroll: @MainActor (BakeListScrollEvent) -> Void = { [weak self] ev in
          self?.onDispatchEvent?(node, "scroll", Double(ev.y), [
            "x": Double(ev.x),
            "y": Double(ev.y),
            "contentWidth": Double(ev.contentWidth),
            "contentHeight": Double(ev.contentHeight),
            "viewportWidth": Double(ev.viewportWidth),
            "viewportHeight": Double(ev.viewportHeight),
            "isAtEnd": ev.isAtEnd,
          ])
        }
        list.setBindHandlers(
          onBind: { [weak self] slotIdx, pos in
            let packed = Double(slotIdx) * 16_777_216.0 + Double(pos)
            self?.onDispatchEvent?(node, "bind", packed, nil)
          },
          onUnbind: bindOnly ? nil : unbind,
          onScroll: bindOnly ? nil : scroll
        )
      } else {
        list.setBindHandlers(onBind: nil, onUnbind: nil, onScroll: nil)
      }
    } else if let sv = view as? BakeScrollView {
      sv.nodePtr = node
      // Always deliver node scroll offsets so JS element handles keep live scrollTop / scrollLeft
      // (used by KeyboardAwareScrollView restoration and scrollIntoView) even without an onScroll
      // listener. JS updates cached offsets and invokes user listeners only if registered.
      sv.setScrollHandler { [weak self] offset, size in
        guard let self else { return }
        self.onDispatchEvent?(node, "scroll", Double(offset.y), ["x": Double(offset.x), "y": Double(offset.y)])
        self.onDispatchHostEvent?("scroll", [
          "x": Double(offset.x),
          "y": Double(offset.y),
          "width": Double(size.width),
          "height": Double(size.height),
        ])
      }
    } else if let tf = view as? BakeTextInput {
      // Keep text editing, focus, blur, change, and submit wired unconditionally so
      // ancestor listeners and ref.addEventListener(...) receive all events.
      tf.setHandlers(
        onChange: { [weak self] text in self?.onDispatchEvent?(node, "change", 0, text) },
        onFocus: { [weak self] in self?.onDispatchEvent?(node, "focus", 0, nil) },
        onBlur: { [weak self] in self?.onDispatchEvent?(node, "blur", 0, nil) },
        onSubmit: { [weak self] text in self?.onDispatchEvent?(node, "submit", 0, text) }
      )
    } else if let ta = view as? BakeTextArea {
      ta.setHandlers(
        onChange: { [weak self] text in self?.onDispatchEvent?(node, "change", 0, text) },
        onFocus: { [weak self] in self?.onDispatchEvent?(node, "focus", 0, nil) },
        onBlur: { [weak self] in self?.onDispatchEvent?(node, "blur", 0, nil) }
      )
    } else if let ctrl = view as? BakeControlContainer {
      let wantsChange = (mask & BAKE_HANDLER_CHANGE) != 0
      let wantsInput = (mask & BAKE_HANDLER_INPUT) != 0
      var onToggle: (@MainActor (Bool) -> Void)?
      var onSliderInput: (@MainActor (Double) -> Void)?
      var onSliderChange: (@MainActor (Double) -> Void)?
      var onSelect: (@MainActor (String) -> Void)?
      if wantsChange {
        onToggle = { [weak self] checked in
          self?.onDispatchEvent?(node, "change", checked ? 1.0 : 0.0, checked ? "true" : "false")
        }
        onSliderChange = { [weak self] val in
          self?.onDispatchEvent?(node, "change", val, String(val))
        }
        onSelect = { [weak self] value in
          self?.onDispatchEvent?(node, "change", 0, value)
        }
      }
      if wantsInput || wantsChange {
        onSliderInput = { [weak self] val in
          self?.onDispatchEvent?(node, "input", val, String(val))
        }
      }
      ctrl.setControlHandlers(
        onToggle: onToggle,
        onSliderInput: onSliderInput,
        onSliderChange: onSliderChange,
        onSelect: onSelect
      )
    } else if let header = view as? BakeHeaderView {
      header.onItemPress = { [weak self] itemId in
        self?.onDispatchEvent?(node, "headeritem", 0, itemId)
      }
    } else if let tabBar = view as? BakeTabBarView {
      tabBar.onTabSelect = { [weak self] tabId in
        self?.onDispatchEvent?(node, "tabselect", 0, tabId)
      }
    } else if let iv = view as? BakeImageView {
      if (mask & UInt32(BAKE_HANDLER_LOAD)) != 0 {
        iv.setLoadHandlers(
          onLoad: { [weak self] in
            self?.onDispatchEvent?(node, "load", 0, nil)
          },
          onError: { [weak self] msg in
            self?.onDispatchEvent?(node, "error", 0, msg)
          }
        )
      } else {
        iv.setLoadHandlers(onLoad: nil, onError: nil)
      }
    } else if let modal = view as? BakeModalView {
      if (mask & BAKE_HANDLER_DISMISS) != 0 {
        modal.onDismiss = { [weak self] in
          self?.onDispatchEvent?(node, "dismiss", 0, nil)
        }
      } else {
        modal.onDismiss = nil
      }
    }
  }

  // MARK: - Timers & RAF

  func scheduleTimeout(id: UInt32, delayMs: Double, repeats: Bool) {
    timers[id]?.invalidate()
    let interval = max(0.001, delayMs / 1000.0)
    let t = Timer.scheduledTimer(withTimeInterval: interval, repeats: repeats) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        if !repeats { self.timers.removeValue(forKey: id) }
        self.onFireTimer?(id)
      }
    }
    RunLoop.main.add(t, forMode: .common)
    timers[id] = t
  }

  func cancelTimeout(id: UInt32) {
    timers.removeValue(forKey: id)?.invalidate()
  }

  func requestRaf(id: UInt32) {
    pendingRafs.append(id)
    if displayLink == nil {
      let link = BakeNativeDisplayLink { [weak self] _ in
        guard let self else { return }
        let ids = self.pendingRafs
        self.pendingRafs.removeAll(keepingCapacity: true)
        if ids.isEmpty {
          self.displayLink?.invalidate()
          self.displayLink = nil
          return
        }
        let now = self.nowMs()
        // Frame callbacks supply the interpolated values. Skip Core Animation's
        // implicit action lookup for every layer written in this frame.
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        for rafId in ids {
          self.onFireRaf?(rafId, now)
        }
      }
      link.add()
      displayLink = link
    }
  }

  func cancelRaf(id: UInt32) {
    pendingRafs.removeAll { $0 == id }
  }

  func cancelAllTimers() {
    for t in timers.values { t.invalidate() }
    timers.removeAll()
    pendingRafs.removeAll()
    displayLink?.invalidate()
    displayLink = nil
    for task in httpStreams.values { task.cancel() }
    httpStreams.removeAll()
    _prefetchStore?.cancelAll()
    webSockets.cancelAll()
  }

  // MARK: - View Commands & Native Modules

  enum ModuleCallResult {
    case sync(Any?)
    case asyncPending
    case error(String)
  }

  private func invokeViewCommandTyped(
    nodeKey: Double,
    viewName: String,
    command: String,
    args: [Any]
  ) -> ModuleCallResult {
    let bits = UInt(nodeKey)
    guard bits != 0,
          let nodePtr = OpaquePointer(bitPattern: bits),
          let viewPtr = bake_node_view(nodePtr) else {
      return .sync(nil)
    }
    let view = Unmanaged<UIView>.fromOpaque(viewPtr).takeUnretainedValue()

    if let video = view as? BakeVideoView {
      switch command {
      case "play":
        video.play()
        return .sync(nil)
      case "pause":
        video.pause()
        return .sync(nil)
      case "seek":
        if let secs = (args.first as? NSNumber)?.doubleValue {
          video.seek(to: secs)
        }
        return .sync(nil)
      default:
        break
      }
    } else if let modal = view as? BakeModalView {
      switch command {
      case "showModal":
        modal.showModal()
        return .sync(nil)
      case "hideOverlay":
        modal.hideOverlay()
        return .sync(nil)
      default:
        break
      }
    }
    return .error("unknown view command: \(viewName).\(command)")
  }

  func invokeModule(reqId: UInt32, module: String, method: String, args: [Any] = []) -> ModuleCallResult {
    // 1. Pluggable per-root sync modules (checked first; returning nil falls through to asyncModules if registered)
    if let syncHandler = syncModules[module] {
      do {
        if let res = try syncHandler(method, args) {
          return .sync(res)
        }
        if asyncModules[module] == nil {
          return .sync(nil)
        }
      } catch {
        return .error(error.localizedDescription)
      }
    }

    // 2. Pluggable per-root async modules
    if let asyncHandler = asyncModules[module] {
      var settled = false
      asyncHandler(method, args) { [weak self] result in
        guard !settled else { return }
        settled = true
        // A handler can complete inline. Hermes installs the promise only after we return.
        Task { @MainActor [weak self] in
          switch result {
          case .success(let value):
            self?.onSettlePromise?(reqId, true, value, nil)
          case .failure(let err):
            self?.onSettlePromise?(reqId, false, nil, err.localizedDescription)
          }
        }
      }
      return .asyncPending
    }

    // 3. Built-in first-party iOS modules (zero JSON across JSI)
    switch "\(module).\(method)" {
    case "Platform.info":
      return .sync([
        "os": "ios",
        "version": UIDevice.current.systemVersion,
        "hostProtocol": 5,
      ])
    case "Platform.getOS":
      return .sync("ios")
    case "Platform.delay":
      let ms: Double = if let num = args.first as? NSNumber, num.doubleValue.isFinite {
        max(0, num.doubleValue)
      } else {
        0
      }
      let start = CFAbsoluteTimeGetCurrent()
      DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000.0) { [weak self] in
        let elapsed = ((CFAbsoluteTimeGetCurrent() - start) * 1000.0 * 100.0).rounded() / 100.0
        self?.onSettlePromise?(reqId, true, elapsed, nil)
      }
      return .asyncPending

    case "BakeDialogs.alert":
      let message = (args.first as? String) ?? ""
      guard rootView?.window != nil, let topVC = BakeResourceLoader.topViewController(from: rootView) else {
        DispatchQueue.main.async { [weak self] in
          self?.onSettlePromise?(reqId, false, nil, "E_UNAVAILABLE: no window to present from")
        }
        return .asyncPending
      }
      let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
      alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in
        self?.onSettlePromise?(reqId, true, nil, nil)
      })
      topVC.present(alert, animated: true)
      return .asyncPending

    case "BakeDialogs.confirm":
      let message = (args.first as? String) ?? ""
      guard rootView?.window != nil, let topVC = BakeResourceLoader.topViewController(from: rootView) else {
        DispatchQueue.main.async { [weak self] in
          self?.onSettlePromise?(reqId, false, nil, "E_UNAVAILABLE: no window to present from")
        }
        return .asyncPending
      }
      let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
      alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
        self?.onSettlePromise?(reqId, true, false, nil)
      })
      alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in
        self?.onSettlePromise?(reqId, true, true, nil)
      })
      topVC.present(alert, animated: true)
      return .asyncPending

    case "BakeDialogs.prompt":
      let message = (args.first as? String) ?? ""
      let defaultValue = (args.count > 1 ? args[1] as? String : nil) ?? ""
      guard rootView?.window != nil, let topVC = BakeResourceLoader.topViewController(from: rootView) else {
        DispatchQueue.main.async { [weak self] in
          self?.onSettlePromise?(reqId, false, nil, "E_UNAVAILABLE: no window to present from")
        }
        return .asyncPending
      }
      let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
      alert.addTextField { tf in
        tf.text = defaultValue
      }
      alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
        self?.onSettlePromise?(reqId, true, nil, nil)
      })
      alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self, weak alert] _ in
        let val = alert?.textFields?.first?.text ?? ""
        self?.onSettlePromise?(reqId, true, val, nil)
      })
      topVC.present(alert, animated: true)
      return .asyncPending

    case "BakeDialogs.showAlert":
      let raw = (args.first as? String) ?? ""
      guard rootView?.window != nil, let topVC = BakeResourceLoader.topViewController(from: rootView) else {
        DispatchQueue.main.async { [weak self] in
          self?.onSettlePromise?(reqId, false, nil, "E_UNAVAILABLE: no window to present from")
        }
        return .asyncPending
      }
      let parsed = (try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any]) ?? [:]
      let title = (parsed["title"] as? String) ?? ""
      let message = (parsed["message"] as? String) ?? ""
      let buttons = (parsed["buttons"] as? [[String: Any]]) ?? []
      let alert = UIAlertController(
        title: title.isEmpty ? nil : title,
        message: message.isEmpty ? nil : message,
        preferredStyle: .alert
      )
      if buttons.isEmpty {
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in
          self?.onSettlePromise?(reqId, true, 0, nil)
        })
      } else {
        // UIAlertController throws NSInternalInconsistencyException if more than one action
        // uses `.cancel`. Keep `.cancel` on the first cancel button and fall back to `.default`.
        var hasCancelAction = false
        for (index, btn) in buttons.enumerated() {
          let label = (btn["text"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "OK"
          let styleStr = (btn["style"] as? String) ?? "default"
          let style: UIAlertAction.Style
          if styleStr == "cancel" && !hasCancelAction {
            hasCancelAction = true
            style = .cancel
          } else if styleStr == "destructive" {
            style = .destructive
          } else {
            style = .default
          }
          alert.addAction(UIAlertAction(title: label, style: style) { [weak self] _ in
            self?.onSettlePromise?(reqId, true, index, nil)
          })
        }
      }
      topVC.present(alert, animated: true)
      return .asyncPending

    case "Clipboard.writeText", "Clipboard.setString":
      let text = (args.first as? String) ?? ""
      UIPasteboard.general.string = text
      return .sync(nil)

    case "Clipboard.readText", "Clipboard.getString":
      return .sync(UIPasteboard.general.string ?? "")

    case "Linking.getInitialURL":
      return .sync(BakeNativeLinking.initialURL)

    case "Linking.canOpenURL":
      let urlStr = (args.first as? String) ?? ""
      guard let url = URL(string: urlStr) else { return .sync(false) }
      let scheme = url.scheme?.lowercased() ?? ""
      let canOpen = UIApplication.shared.canOpenURL(url) || scheme == "http" || scheme == "https"
      return .sync(canOpen)

    case "Linking.openURL":
      let urlStr = (args.first as? String) ?? ""
      guard let url = URL(string: urlStr) else {
        return .error("invalid URL: \(urlStr)")
      }
      UIApplication.shared.open(url, options: [:]) { [weak self] ok in
        DispatchQueue.main.async {
          if ok {
            self?.onSettlePromise?(reqId, true, true, nil)
          } else {
            self?.onSettlePromise?(reqId, false, nil, "Unable to open URL: \(urlStr)")
          }
        }
      }
      return .asyncPending

    case "Linking.openSettings":
      guard let url = URL(string: UIApplication.openSettingsURLString) else {
        return .sync(false)
      }
      UIApplication.shared.open(url, options: [:]) { [weak self] ok in
        DispatchQueue.main.async {
          self?.onSettlePromise?(reqId, true, ok, nil)
        }
      }
      return .asyncPending

    case "Share.share":
      var items: [Any] = []
      if let dict = args.first as? [String: Any] {
        if let title = dict["title"] as? String, !title.isEmpty { items.append(title) }
        if let text = dict["text"] as? String, !text.isEmpty { items.append(text) }
        if let message = dict["message"] as? String, !message.isEmpty { items.append(message) }
        if let urlStr = dict["url"] as? String, let u = URL(string: urlStr) { items.append(u) }
      } else {
        for item in args {
          if let s = item as? String, !s.isEmpty {
            if let u = URL(string: s), u.scheme != nil { items.append(u) } else { items.append(s) }
          }
        }
      }
      guard !items.isEmpty else {
        return .sync(["action": "dismissed"])
      }
      guard let topVC = BakeResourceLoader.topViewController(from: rootView) else {
        return .sync(["action": "shared"])
      }
      let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
      if let pop = sheet.popoverPresentationController {
        pop.sourceView = rootView ?? topVC.view
        pop.sourceRect = CGRect(x: (rootView?.bounds.midX ?? 160), y: (rootView?.bounds.midY ?? 240), width: 1, height: 1)
      }
      sheet.completionWithItemsHandler = { [weak self] _, completed, _, err in
        DispatchQueue.main.async {
          if let err {
            self?.onSettlePromise?(reqId, false, nil, err.localizedDescription)
          } else {
            self?.onSettlePromise?(reqId, true, ["action": completed ? "shared" : "dismissed"], nil)
          }
        }
      }
      topVC.present(sheet, animated: true)
      return .asyncPending

    case "Haptics.impact":
      let styleName = (args.first as? String)?.lowercased() ?? "medium"
      let style: UIImpactFeedbackGenerator.FeedbackStyle = switch styleName {
      case "light": .light
      case "heavy": .heavy
      case "soft": .soft
      case "rigid": .rigid
      default: .medium
      }
      UIImpactFeedbackGenerator(style: style).impactOccurred()
      return .sync(nil)

    case "Haptics.selection":
      UISelectionFeedbackGenerator().selectionChanged()
      return .sync(nil)

    case "Haptics.notification":
      let kind = (args.first as? String)?.lowercased() ?? "success"
      let type: UINotificationFeedbackGenerator.FeedbackType = switch kind {
      case "warning": .warning
      case "error": .error
      default: .success
      }
      UINotificationFeedbackGenerator().notificationOccurred(type)
      return .sync(nil)

    case "Storage.set", "Storage.setItem", "Storage.setItemSync":
      if args.count >= 2, let key = args[0] as? String {
        let valJson = BakeResourceLoader.jsonString(from: args[1])
        UserDefaults.standard.set(valJson, forKey: "bn.\(key)")
      }
      return .sync(nil)

    case "Storage.get", "Storage.getItem", "Storage.getItemSync":
      let key = (args.first as? String) ?? ""
      if let raw = UserDefaults.standard.string(forKey: "bn.\(key)") {
        return .sync(Self.decodeStorageDiskValue(raw))
      }
      return .sync(nil)

    case "Storage.remove", "Storage.removeItem", "Storage.removeItemSync":
      let key = (args.first as? String) ?? ""
      UserDefaults.standard.removeObject(forKey: "bn.\(key)")
      return .sync(nil)

    case "Crypto.aesGcmEncrypt":
      guard args.count >= 3,
        let keyB64 = args[0] as? String,
        let nonceB64 = args[1] as? String,
        let plaintext = args[2] as? String,
        let keyData = Data(base64Encoded: keyB64, options: .ignoreUnknownCharacters),
        let nonceData = Data(base64Encoded: nonceB64, options: .ignoreUnknownCharacters)
      else {
        return .error("Crypto.aesGcmEncrypt requires (keyB64, nonceB64, plaintext)")
      }
      do {
        let key = SymmetricKey(data: keyData)
        let nonce = try AES.GCM.Nonce(data: nonceData)
        let sealed = try AES.GCM.seal(Data(plaintext.utf8), using: key, nonce: nonce)
        var combined = Data(capacity: sealed.ciphertext.count + sealed.tag.count)
        combined.append(sealed.ciphertext)
        combined.append(sealed.tag)
        return .sync(combined.base64EncodedString())
      } catch {
        return .error("Crypto.aesGcmEncrypt failed: \(error.localizedDescription)")
      }

    case "Crypto.aesGcmDecrypt":
      guard args.count >= 3,
        let keyB64 = args[0] as? String,
        let nonceB64 = args[1] as? String,
        let ciphertextB64 = args[2] as? String,
        let keyData = Data(base64Encoded: keyB64, options: .ignoreUnknownCharacters),
        let nonceData = Data(base64Encoded: nonceB64, options: .ignoreUnknownCharacters),
        let ctData = Data(base64Encoded: ciphertextB64, options: .ignoreUnknownCharacters),
        ctData.count >= 16
      else {
        return .error("Crypto.aesGcmDecrypt requires (keyB64, nonceB64, ciphertextB64)")
      }
      do {
        let key = SymmetricKey(data: keyData)
        let nonce = try AES.GCM.Nonce(data: nonceData)
        let splitIdx = ctData.count - 16
        let box = try AES.GCM.SealedBox(
          nonce: nonce,
          ciphertext: ctData.prefix(splitIdx),
          tag: ctData.suffix(16)
        )
        let plainData = try AES.GCM.open(box, using: key)
        let plainStr = String(decoding: plainData, as: UTF8.self)
        return .sync(plainStr)
      } catch {
        return .error("Crypto.aesGcmDecrypt failed: \(error.localizedDescription)")
      }

    case "Crypto.aesGcmEncryptAsync":
      guard args.count >= 3,
        let keyB64 = args[0] as? String,
        let nonceB64 = args[1] as? String,
        let plaintext = args[2] as? String
      else {
        return .error("Crypto.aesGcmEncryptAsync requires (keyB64, nonceB64, plaintext)")
      }
      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        do {
          guard let keyData = Data(base64Encoded: keyB64, options: .ignoreUnknownCharacters),
            let nonceData = Data(base64Encoded: nonceB64, options: .ignoreUnknownCharacters)
          else {
            throw NSError(domain: "BakeCrypto", code: 1, userInfo: [NSLocalizedDescriptionKey: "invalid base64"])
          }
          let key = SymmetricKey(data: keyData)
          let nonce = try AES.GCM.Nonce(data: nonceData)
          let sealed = try AES.GCM.seal(Data(plaintext.utf8), using: key, nonce: nonce)
          var combined = Data(capacity: sealed.ciphertext.count + sealed.tag.count)
          combined.append(sealed.ciphertext)
          combined.append(sealed.tag)
          let outB64 = combined.base64EncodedString()
          DispatchQueue.main.async { [weak self] in
            self?.onSettlePromise?(reqId, true, outB64, nil)
          }
        } catch {
          let msg = "Crypto.aesGcmEncryptAsync failed: \(error.localizedDescription)"
          DispatchQueue.main.async { [weak self] in
            self?.onSettlePromise?(reqId, false, nil, msg)
          }
        }
      }
      return .asyncPending

    case "Crypto.aesGcmDecryptAsync":
      guard args.count >= 3,
        let keyB64 = args[0] as? String,
        let nonceB64 = args[1] as? String,
        let ciphertextB64 = args[2] as? String
      else {
        return .error("Crypto.aesGcmDecryptAsync requires (keyB64, nonceB64, ciphertextB64)")
      }
      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        do {
          guard let keyData = Data(base64Encoded: keyB64, options: .ignoreUnknownCharacters),
            let nonceData = Data(base64Encoded: nonceB64, options: .ignoreUnknownCharacters),
            let ctData = Data(base64Encoded: ciphertextB64, options: .ignoreUnknownCharacters),
            ctData.count >= 16
          else {
            throw NSError(domain: "BakeCrypto", code: 2, userInfo: [NSLocalizedDescriptionKey: "invalid base64 or ciphertext"])
          }
          let key = SymmetricKey(data: keyData)
          let nonce = try AES.GCM.Nonce(data: nonceData)
          let splitIdx = ctData.count - 16
          let box = try AES.GCM.SealedBox(
            nonce: nonce,
            ciphertext: ctData.prefix(splitIdx),
            tag: ctData.suffix(16)
          )
          let plainData = try AES.GCM.open(box, using: key)
          let plainStr = String(decoding: plainData, as: UTF8.self)
          DispatchQueue.main.async { [weak self] in
            self?.onSettlePromise?(reqId, true, plainStr, nil)
          }
        } catch {
          let msg = "Crypto.aesGcmDecryptAsync failed: \(error.localizedDescription)"
          DispatchQueue.main.async { [weak self] in
            self?.onSettlePromise?(reqId, false, nil, msg)
          }
        }
      }
      return .asyncPending

    case "WebSocket.open", "WebSocket.send", "WebSocket.close", "WebSocket.cancel":
      return webSockets.invoke(method, args)

    case "HttpStream.open":
      return openHttpStream(args: args)

    case "HttpStream.abort":
      let sid: UInt32 = if let n = args.first as? NSNumber {
        n.uint32Value
      } else if let s = args.first as? String, let parsed = UInt32(s) {
        parsed
      } else {
        0
      }
      if _prefetchStore?.abort(streamId: sid) == true {
        return .sync(true)
      }
      if let task = httpStreams.removeValue(forKey: sid) {
        task.cancel()
        return .sync(true)
      }
      return .sync(false)

    case "Keyboard.dismiss", "Keyboard.isVisible", "Keyboard.getHeight", "Keyboard.setAvoidanceMode":
      if let res = onKeyboardCommand?(method, args) {
        return .sync(res)
      }
      if method == "dismiss" {
        rootView?.window?.endEditing(true)
        rootView?.endEditing(true)
        return .sync(true)
      }
      return .sync(method == "isVisible" ? false : method == "getHeight" ? 0.0 : nil)

    default:
      return .error("unknown iOS module call: \(module).\(method)")
    }
  }

  private static func decodeStorageDiskValue(_ raw: String) -> Any? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty || trimmed == "null" || trimmed == "undefined" { return nil }
    if trimmed == "true" { return true }
    if trimmed == "false" { return false }
    if let d = Double(trimmed), d.isFinite { return d }
    if let data = trimmed.data(using: .utf8),
       let obj = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) {
      return obj is NSNull ? nil : obj
    }
    return raw
  }

  // MARK: - Fetch & HttpStream

  nonisolated private static func serializeResponseHeaders(_ response: URLResponse?) -> [String: String] {
    guard let http = response as? HTTPURLResponse else { return [:] }
    var out: [String: String] = [:]
    for (k, v) in http.allHeaderFields {
      let key = String(describing: k).lowercased()
      out[key] = String(describing: v)
    }
    return out
  }

  func startFetch(reqId: UInt32, urlString: String, method: String, headers: [String: Any] = [:], body: String) {
    guard let url = URL(string: urlString) else {
      onResolveFetch?(reqId, 0, [:], "", "invalid URL")
      return
    }
    var req = URLRequest(url: url)
    let httpMethod = method.isEmpty ? "GET" : method
    req.httpMethod = httpMethod
    for (k, v) in headers {
      if v is NSNull { continue }
      let val = (v as? String) ?? String(describing: v)
      req.setValue(val, forHTTPHeaderField: k)
    }
    if !body.isEmpty && httpMethod != "GET" && httpMethod != "HEAD" {
      req.httpBody = Data(body.utf8)
    }
    URLSession.shared.dataTask(with: req) { [weak self] data, response, error in
      let status = Int32((response as? HTTPURLResponse)?.statusCode ?? 0)
      let headersDict = Self.serializeResponseHeaders(response)
      let bodyText = data.map { String(decoding: $0, as: UTF8.self) } ?? ""
      let errText = error?.localizedDescription
      DispatchQueue.main.async {
        self?.onResolveFetch?(reqId, status, headersDict, bodyText, errText)
      }
    }.resume()
  }

  private func openHttpStream(args: [Any]) -> ModuleCallResult {
    guard let urlStr = args.first as? String, !urlStr.isEmpty, let url = URL(string: urlStr) else {
      return .error("HttpStream.open requires a URL")
    }
    let opts = (args.count > 1 ? args[1] as? [String: Any] : nil) ?? [:]
    let method = (opts["method"] as? String)?.isEmpty == false ? (opts["method"] as! String) : "GET"
    let credentials = opts["credentials"] as? String ?? "same-origin"
    var req = URLRequest(url: url)
    req.httpMethod = method
    req.httpShouldHandleCookies = credentials != "omit"
    var normalizedHeaders: [String: String] = [:]
    if let hdrs = opts["headers"] as? [String: Any] {
      for (k, v) in hdrs {
        if v is NSNull { continue }
        let s = (v as? String) ?? String(describing: v)
        normalizedHeaders[k] = s
        req.setValue(s, forHTTPHeaderField: k)
      }
    }
    var hasBinaryBody = false
    var stringBody: String? = nil
    if method != "GET", method != "HEAD" {
      if let data = opts["body"] as? Data, !data.isEmpty {
        req.httpBody = data
        hasBinaryBody = true
      } else if let text = opts["body"] as? String, !text.isEmpty {
        req.httpBody = Data(text.utf8)
        stringBody = text
      }
    }
    let binary = opts["binary"] as? Bool == true
    let buffered = opts["stream"] as? Bool == false

    let streamId = nextHttpStreamId
    nextHttpStreamId &+= 1
    if nextHttpStreamId == 0 { nextHttpStreamId = 1 }

    if !hasBinaryBody, let store = _prefetchStore, store.claim(
      streamId: streamId,
      method: method,
      url: urlStr,
      headers: normalizedHeaders,
      body: stringBody,
      credentials: credentials,
      binary: binary
    ) {
      return .sync(Int(streamId))
    }
    if let prepare = onPrepareRequest, !prepare(&req) {
      return .error("Request cancelled by host")
    }
    let session = streamSession

    let task = Task { [weak self] in
      var statusCode = 200
      do {
        if buffered {
          let (data, response) = try await URLSession.shared.data(for: req)
          let status = (response as? HTTPURLResponse)?.statusCode ?? 200
          let finalUrl = response.url?.absoluteString ?? urlStr
          self?.httpStreams.removeValue(forKey: streamId)
          if Task.isCancelled { return }
          self?.onDispatchHostEvent?("HttpStream.open", [
            "id": Int(streamId),
            "status": status,
            "headers": Self.serializeResponseHeaders(response),
            "url": finalUrl,
            "redirected": finalUrl != urlStr,
          ])
          if !data.isEmpty {
            self?.onDispatchHostEvent?("HttpStream.chunk", ["id": Int(streamId), "chunk": data])
          }
          self?.onDispatchHostEvent?("HttpStream.done", ["id": Int(streamId), "status": status, "aborted": false])
          return
        }
        let (bytes, response) = try await session.bytes(for: req)
        if Task.isCancelled {
          let finalStatus = statusCode
          await MainActor.run { [weak self] in
            self?.httpStreams.removeValue(forKey: streamId)
            self?.onDispatchHostEvent?("HttpStream.done", ["id": Int(streamId), "status": finalStatus, "aborted": true])
          }
          return
        }
        statusCode = (response as? HTTPURLResponse)?.statusCode ?? 200
        let openStatus = statusCode
        let headersDict = Self.serializeResponseHeaders(response)
        let finalUrl = response.url?.absoluteString ?? urlStr
        await MainActor.run { [weak self] in
          self?.onDispatchHostEvent?("HttpStream.open", [
            "id": Int(streamId),
            "status": openStatus,
            "headers": headersDict,
            "url": finalUrl,
            "redirected": finalUrl != urlStr,
          ])
        }

        var buffer: [UInt8] = []
        buffer.reserveCapacity(1024)
        for try await byte in bytes {
          if Task.isCancelled { break }
          buffer.append(byte)
          // Flush SSE lines immediately. Only legacy text listeners need a UTF-8 boundary.
          if byte == 0x0A || (buffer.count >= 4096 && (binary || byte < 0x80)) {
            let chunk: Any = binary ? Data(buffer) : String(decoding: buffer, as: UTF8.self)
            self?.onDispatchHostEvent?("HttpStream.chunk", ["id": Int(streamId), "chunk": chunk])
            buffer.removeAll(keepingCapacity: true)
          }
        }
        if !buffer.isEmpty && !Task.isCancelled {
          let chunk: Any = binary ? Data(buffer) : String(decoding: buffer, as: UTF8.self)
          self?.onDispatchHostEvent?("HttpStream.chunk", ["id": Int(streamId), "chunk": chunk])
        }
        let wasCancelled = Task.isCancelled
        let finalStatus = statusCode
        await MainActor.run { [weak self] in
          self?.httpStreams.removeValue(forKey: streamId)
          self?.onDispatchHostEvent?("HttpStream.done", ["id": Int(streamId), "status": finalStatus, "aborted": wasCancelled])
        }
      } catch {
        let wasCancelled = Task.isCancelled || (error as NSError).code == NSURLErrorCancelled
        let errDesc = error.localizedDescription
        await MainActor.run { [weak self] in
          self?.httpStreams.removeValue(forKey: streamId)
          self?.onDispatchHostEvent?("HttpStream.error", [
            "id": Int(streamId),
            "error": errDesc,
            "aborted": wasCancelled,
          ])
        }
      }
    }
    httpStreams[streamId] = task
    return .sync(Int(streamId))
  }
}
#endif
