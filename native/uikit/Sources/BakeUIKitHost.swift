#if canImport(UIKit)
import CBakeNativeRust
import CoreFoundation
import CoreText
import Foundation
import UIKit

/// Signal Engine Swift 6 host driver bridging `bake-core` + `bake-jsi` (Hermes) straight to UIKit `UIView`s
/// with zero op-stream, zero shadow tree diff, and zero Objective-C.
@MainActor
final class BakeUIKitHost {
  typealias SyncModuleHandler = @MainActor (String, [Any]) throws -> Any?
  typealias AsyncModuleHandler = @MainActor (String, [Any], @escaping @MainActor (Result<Any?, Error>) -> Void) -> Void

  enum ModuleCallResult {
    case sync(Any?)
    case asyncPending
    case error(String)
  }

  struct TextMeasureKey: Hashable {
    let text: String
    let sizeBits: UInt32
    let weight: UInt16
    let maxLines: UInt8
    let maxWBits: UInt32
  }

  struct TextMeasureVal {
    let w: Float
    let h: Float
  }

  struct SingleLineMeasureKey: Hashable {
    let text: String
    let sizeBits: UInt32
    let weight: UInt16
  }

  final class WeakViewBox {
    weak var view: UIView?
    init(_ view: UIView) { self.view = view }
  }

  final class WeakSwiftUIHost {
    weak var host: BakeSwiftUIHostView?
    init(_ host: BakeSwiftUIHostView) { self.host = host }
  }

  final class WeakListBox {
    weak var list: BakeCollectionList?
    init(_ list: BakeCollectionList) { self.list = list }
  }

  struct PendingListConfig {
    let box: WeakListBox
    let itemCount: Int
    let itemHeight: CGFloat
    let horizontal: Bool
  }

  struct PendingSlotMeasurement {
    let listBox: WeakListBox
    let slotBox: WeakViewBox
    let size: CGSize
  }

  struct PendingSlotUnregister {
    let listBox: WeakListBox
    let slotBox: WeakViewBox
    let unboundSlotIndex: Int?
  }

  struct PendingListScrollTo {
    let box: WeakListBox
    let offset: CGPoint
    let animated: Bool
  }

  // Retaining a binding across boot distinguishes a reused address from the original target.
  final class HandlerBinding {
    let node: OpaquePointer
    init(_ node: OpaquePointer) { self.node = node }
  }

  struct PendingCustomEvent {
    weak var view: UIView?
    let event: String
    let json: String?
  }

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

  var viewsCreated: Int = 0
  var tabBarViewCount: Int = 0
  var headerViewCount: Int = 0
  var fixedViewCount: Int = 0
  var textMeasureCache: [TextMeasureKey: TextMeasureVal] = [:]
  var singleLineWidthCache: [SingleLineMeasureKey: CGFloat] = [:]
  /// Device px per CSS px of the screen the document is drawn on: the text measure rounds to them
  /// as Chromium does at that scale (BakeTextMeasure). Changing it drops the measured sizes.
  var textScale: CGFloat = UIScreen.main.scale {
    didSet {
      guard textScale != oldValue else { return }
      textMeasureCache.removeAll()
      singleLineWidthCache.removeAll()
    }
  }
  var timers: [UInt32: Timer] = [:]
  lazy var webSockets = BakeWebSockets { [weak self] in self?.onDispatchHostEvent?("WebSocket", $0) }
  var nextHttpStreamId: UInt32 = 1
  var httpStreams: [UInt32: Task<Void, Never>] = [:]
  lazy var streamSession: URLSession = {
    let cfg = URLSessionConfiguration.default
    cfg.timeoutIntervalForRequest = 3600
    cfg.timeoutIntervalForResource = 86400
    return URLSession(configuration: cfg)
  }()
  var _prefetchStore: BakePrefetchStore?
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

  var pendingRafs: [UInt32] = []
  var displayLink: BakeNativeDisplayLink?
  private let startTime = CFAbsoluteTimeGetCurrent()
  nonisolated(unsafe) private let platformCString = strdup("ios")!

  var syncModules: [String: SyncModuleHandler] = [:]
  var asyncModules: [String: AsyncModuleHandler] = [:]
  var onSetScreenGroup: ((String?) -> Void)?
  weak var pendingBlur: UIView?
  var onKeyboardCommand: ((String, [Any]) -> Any?)?
  var onLoadChunk: ((String) -> Data?)?
  var onDrainWorkerEvents: (() -> Void)?
  private var moduleConstants: [String: [String: Any]] = [:]
  var pendingSticky: [ObjectIdentifier: bake_sticky_constraint] = [:]
  var viewToNode: [ObjectIdentifier: OpaquePointer] = [:]
  var portalHosts: [ObjectIdentifier: WeakSwiftUIHost] = [:]
  var portalMetaByView: [ObjectIdentifier: (hostId: Int, portalId: Int)] = [:]
  var swiftUiHostsById: [Int: WeakSwiftUIHost] = [:]
  var swiftUiHostIdByView: [ObjectIdentifier: Int] = [:]
  var pendingPortalsByHostId: [Int: [(id: Int, box: WeakViewBox)]] = [:]
  weak var portalRootView: UIView?
  var pendingIntrinsicSizes: [ObjectIdentifier: (box: WeakViewBox, size: CGSize)] = [:]
  var pendingPortalWidths: [ObjectIdentifier: (box: WeakViewBox, width: CGFloat)] = [:]
  var slotToList: [ObjectIdentifier: WeakListBox] = [:]
  let trackedLists = NSHashTable<BakeCollectionList>.weakObjects()
  var pendingListConfigs: [ObjectIdentifier: PendingListConfig] = [:]
  var pendingListScrollTos: [ObjectIdentifier: PendingListScrollTo] = [:]
  var pendingSlotMeasurements: [ObjectIdentifier: PendingSlotMeasurement] = [:]
  var pendingSlotUnregisters: [PendingSlotUnregister] = []
  static let widthStyleKey: UInt16? = {
    let count = bake_style_key_count()
    for k in 0..<count {
      if let ptr = bake_style_key_name(k), String(cString: ptr) == "width" {
        return k
      }
    }
    return nil
  }()
  var handlerBindings: [OpaquePointer: HandlerBinding] = [:]
  let trackedBundleViews = NSHashTable<UIView>.weakObjects()
  var pendingCustomEvents: [PendingCustomEvent] = []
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

  // MARK: - Storage Scalar Bridge

  func writeStorageScalar(key: String, value: String) {
    switch BakeStorageLogic.routeKey(key) {
    case .kv(let storeId, let itemKey):
      if let handler = syncModules["KvStorage"] {
        _ = try? handler("set", [itemKey, value, ["id": storeId]])
      }
    case .secure(let itemKey):
      if let handler = asyncModules["SecureStorage"] {
        handler("setItem", [itemKey, value]) { _ in }
      }
    case .defaults(let prefixedKey):
      UserDefaults.standard.set(BakeResourceLoader.jsonString(from: value), forKey: prefixedKey)
    case .invalid:
      return
    }
  }

  func readStorageScalar(key: String) -> String? {
    switch BakeStorageLogic.routeKey(key) {
    case .kv(let storeId, let itemKey):
      if let handler = syncModules["KvStorage"],
         let val = try? handler("getString", [itemKey, ["id": storeId]]) as? String
      {
        return val
      }
      return nil
    case .secure(let itemKey):
      if let handler = syncModules["SecureStorage"],
         let val = try? handler("getItemSync", [itemKey]) as? String
      {
        return val
      }
      return nil
    case .defaults(let prefixedKey):
      guard let raw = UserDefaults.standard.string(forKey: prefixedKey),
            let decoded = BakeStorageLogic.decodeDiskValue(raw)
      else { return nil }
      return BakeStorageLogic.stringifyScalar(decoded)
    case .invalid:
      return nil
    }
  }

  // MARK: - Module Registration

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

  // MARK: - Styled Text & CSS Extras

  /// Installs private Apple styled-text measurement and font-metrics callbacks (`@font-face`).
  func installStyledTextCallbacks(doc: OpaquePointer?) {
    guard let doc else { return }
    let measureCb: bake_apple_styled_measure_fn = { ctx, famPtr, famLen, textPtr, textLen, fontSize, weight, italic, maxLines, maxW, outW, outH in
      MainActor.assumeIsolated {
        guard let famPtr, famLen > 0 else { return false }
        let famCSV = BakeCStringWriter.decodeUTF8(famPtr, length: famLen)
        let text = BakeCStringWriter.decodeUTF8(textPtr, length: textLen)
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
        let famCSV = BakeCStringWriter.decodeUTF8(famPtr, length: famLen)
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
        let famCSV = BakeCStringWriter.decodeUTF8(famPtr, length: famLen)
        let shadowSpec = BakeCStringWriter.decodeUTF8(shPtr, length: shLen)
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
          let txt = BakeCStringWriter.decodeUTF8(f.text, length: f.text_len)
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

  // MARK: - JSI Environment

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
          BakeCStringWriter.writeCString(msg, to: errBuf, cap: errCap)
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
          BakeCStringWriter.writeCString(msg, to: errBuf, cap: errCap)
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
          BakeCStringWriter.writeCString("chunk not found: \(chunkId)", to: errBuf, cap: errCap)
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
}
#endif
