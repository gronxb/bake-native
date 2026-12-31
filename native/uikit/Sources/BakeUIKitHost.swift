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
    let flags: UInt32
    let columnGap: CGFloat
    let rowGap: CGFloat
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
  var onRootWindowOrigin: (() -> CGPoint)?

  weak var rootView: UIView?
  var dialogs: [UInt32: PresentedDialog] = [:]
  lazy var nativeHost = BakeNativeUIKitHost(services: self)
  var docPtr: BakeDocument?
  var applyingPatch = false
  var refreshControls: [ObjectIdentifier: BakeRefreshControl] = [:]
  var pendingBindings: [ObjectIdentifier: (WeakViewBox, UInt64, UInt32)] = [:]
  var pendingMotionEnds: [(HandlerBinding, String, Double, String)] = []
  var pendingCommands: [() -> Void] = []
  var commandFlushScheduled = false
  let backdropBlurViews = NSHashTable<UIView>.weakObjects()
  var isRefreshingBackdropBlurs = false
  var styleContext: OpaquePointer?
  let fonts = BakeRootFonts()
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
  /// Views created before they were registered: those nodes are empty boxes. See `BakeViews.isRegistered`.
  /// No lock: this class is `@MainActor`, so views are created and the question is answered on main.
  var missingViewTypes: Set<UInt32> = []
  /// The mounted `<TabBar>`s, the first one first. The root shows one of them.
  var tabBars: [BakeTabBarView] = []
  var headerViewCount: Int = 0
  var fixedViewCount: Int = 0
  /// Device pixels per CSS pixel. Rust keys measured sizes by this scale.
  var textScale: CGFloat = UIScreen.main.scale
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
    _prefetchStore?.invalidate()
    _prefetchStore = nil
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
  /// `setLocale`; empty: forget the choice.
  var onSaveLocale: ((String) -> Void)?
  weak var pendingBlur: UIView?
  /// A field that waits for its Modal: UIKit takes the focus from a view that is in no window.
  weak var pendingFocus: UIView?
  var onKeyboardCommand: ((String, [Any]) -> Any?)?
  var onLoadChunk: ((String) -> Data?)?
  var onDrainWorkerEvents: (() -> Void)?
  private var moduleConstants: [String: [String: Any]] = [:]
  struct StickyPlacement {
    let constraint: bake_sticky_constraint
    weak var scroll: BakeScrollView?
  }
  var stickyPlacements: [ObjectIdentifier: StickyPlacement] = [:]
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
  /// Images that loaded or failed before JavaScript could hear it. Asked again when it can.
  let earlyImages = NSHashTable<BakeImageView>.weakObjects()
  /// Managed by `BakeNativeRootView`: false while baked Frame 0 is displayed prior to Hermes
  /// hydration so custom view events emitted on Frame 0 (e.g. `contentSizeChange`) are buffered
  /// and replayed once JS adopts the views.
  var isRuntimeReady: Bool = true

  /// By module, the members that it names. A module that is only a handler cannot name its own, so it is not here.
  var moduleMembers = BakeBuiltinModules.members
  /// A page runs that has the lists and constants. It hears of a registration once, after the last step.
  /// Registration is on the main actor, as the page is, so nobody reads a list halfway.
  var onModuleMembersChange: (() -> Void)?
  private var registrationDepth = 0

  func registering(_ work: () -> Void) {
    registrationDepth += 1
    work()
    registrationDepth -= 1
    if registrationDepth == 0 { onModuleMembersChange?() }
  }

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
    registering {
      syncModules[name] = handler
      moduleMembers[name] = nil
    }
  }

  func registerAsyncModule(_ name: String, handler: @escaping AsyncModuleHandler) {
    registering {
      asyncModules[name] = handler
      moduleMembers[name] = nil
    }
  }

  /// `copies`: from `BakeJsiValueCodec.copy`, so that reading them runs no code of the app.
  func setModuleConstants(_ name: String, copies: [String: Any]) {
    registering {
      moduleConstants[name] = copies
      // Only a handler knows its methods. The built-in module of this name still answers beside the constants.
      if syncModules[name] == nil, asyncModules[name] == nil, BakeBuiltinModules.members[name] == nil {
        moduleMembers[name] = Array(copies.keys)
      }
    }
  }

  var registeredModuleNames: [String] {
    var set = Set(BakeBuiltinModules.members.keys)
    for k in syncModules.keys { set.insert(k) }
    for k in asyncModules.keys { set.insert(k) }
    for k in moduleConstants.keys { set.insert(k) }
    return Array(set).sorted()
  }

  var allModuleConstants: [String: [String: Any]] {
    moduleConstants
  }

  // MARK: - JSI Environment

  private nonisolated static func performCall(
    args: OpaquePointer?, output: UnsafeMutablePointer<OpaquePointer?>?,
    error: UnsafeMutablePointer<CChar>?, capacity: Int,
    invoke: @MainActor @Sendable ([Any]) -> ModuleCallResult
  ) -> Int32 {
    let address = UInt(bitPattern: args)
    let wantsOutput = output != nil
    let result = MainActor.assumeIsolated { () -> (Int32, UInt, String?) in
      let values = BakeJsiValueCodec.toSwift(OpaquePointer(bitPattern: address)) as? [Any] ?? []
      switch invoke(values) {
      case .sync(let value): return (1, wantsOutput ? UInt(bitPattern: BakeJsiValueCodec.toRaw(value)) : 0, nil)
      case .asyncPending: return (2, 0, nil)
      case .error(let message): return (-1, 0, message)
      }
    }
    if result.0 == 1 { output?.pointee = OpaquePointer(bitPattern: result.1) }
    if let message = result.2 { BakeCStringWriter.writeCString(message, to: error, cap: capacity) }
    return result.0
  }

  func makeJsiEnv() -> bake_jsi_env_c {
    let ctx = Unmanaged.passUnretained(self).toOpaque()
    var env = bake_jsi_env_c()
    env.ctx = ctx
    env.platform_os = UnsafePointer(platformCString)

    env.schedule_timeout = { ctx, id, delayMs, repeatFlag in
      guard let ctx else { return }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      MainActor.assumeIsolated { host.scheduleTimeout(id: id, delayMs: delayMs, repeats: repeatFlag != 0) }
    }

    env.cancel_timeout = { ctx, id in
      guard let ctx else { return }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      MainActor.assumeIsolated { host.cancelTimeout(id: id) }
    }

    env.request_raf = { ctx, id in
      guard let ctx else { return }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      MainActor.assumeIsolated { host.requestRaf(id: id) }
    }

    env.cancel_raf = { ctx, id in
      guard let ctx else { return }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      MainActor.assumeIsolated { host.cancelRaf(id: id) }
    }

    env.now_ms = { ctx in
      guard let ctx else { return 0 }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      return MainActor.assumeIsolated { host.nowMs() }
    }

    env.console_log = { ctx, level, msg in
      guard let ctx, let msg else { return }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let text = String(cString: msg)
      MainActor.assumeIsolated { host.onLog?(level, text) }
    }

    env.on_commit = { ctx, stats in
      guard let ctx else { return }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      MainActor.assumeIsolated { host.onCommit?(stats) }
    }

    env.invoke_module = { ctx, reqId, modName, methName, argsVal, outResult, errBuf, errCap in
      guard let ctx, let modName, let methName else { return -1 }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let module = String(cString: modName)
      let method = String(cString: methName)
      return BakeUIKitHost.performCall(args: argsVal, output: outResult, error: errBuf, capacity: errCap) { args in
        host.invokeModule(reqId: reqId, module: module, method: method, args: args)
      }
    }

    env.invoke_view_command = { ctx, _, nodeKey, viewName, cmdName, argsVal, outResult, errBuf, errCap in
      guard let ctx, let cmdName else { return -1 }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let name = viewName.map { String(cString: $0) } ?? ""
      let command = String(cString: cmdName)
      return BakeUIKitHost.performCall(args: argsVal, output: outResult, error: errBuf, capacity: errCap) { args in
        host.invokeViewCommandTyped(nodeKey: nodeKey, viewName: name, command: command, args: args)
      }
    }

    env.set_screen_group = { ctx, groupPtr in
      guard let ctx else { return }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let grp = groupPtr.map { String(cString: $0).trimmingCharacters(in: .whitespacesAndNewlines) }
      MainActor.assumeIsolated { host.onSetScreenGroup?((grp?.isEmpty ?? true) ? nil : grp) }
    }

    env.save_locale = { ctx, tagPtr in
      guard let ctx else { return }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let tag = tagPtr.map { String(cString: $0) } ?? ""
      MainActor.assumeIsolated { host.onSaveLocale?(tag) }
    }

    env.load_chunk = { ctx, chunkIdPtr, outPtr, outLen, outRelease, outReleaseCtx, errBuf, errCap in
      guard let ctx, let chunkIdPtr, let outPtr, let outLen, let outRelease, let outReleaseCtx else {
        return -1
      }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let chunkId = String(cString: chunkIdPtr)
      let chunk = MainActor.assumeIsolated { host.onLoadChunk?(chunkId) }
      guard let chunk, !chunk.isEmpty else {
        BakeCStringWriter.writeCString("chunk not found: \(chunkId)", to: errBuf, cap: errCap)
        return -1
      }
      let data = chunk as NSData
      outPtr.pointee = data.bytes.assumingMemoryBound(to: UInt8.self)
      outLen.pointee = data.length
      outReleaseCtx.pointee = Unmanaged.passRetained(data).toOpaque()
      outRelease.pointee = { releaseCtx, _, _ in
        guard let releaseCtx else { return }
        Unmanaged<NSData>.fromOpaque(releaseCtx).release()
      }
      return 1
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

    env.root_window_origin = { ctx, outX, outY in
      guard let ctx else { return }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let origin = MainActor.assumeIsolated { host.onRootWindowOrigin?() ?? .zero }
      outX?.pointee = Float(origin.x)
      outY?.pointee = Float(origin.y)
    }

    env.fetch_start = { ctx, reqId, urlPtr, methodPtr, headersVal, bodyPtr in
      guard let ctx, let urlPtr else { return }
      let host = Unmanaged<BakeUIKitHost>.fromOpaque(ctx).takeUnretainedValue()
      let urlStr = String(cString: urlPtr)
      let method = methodPtr.map { String(cString: $0) } ?? "GET"
      let headers = UInt(bitPattern: headersVal)
      let body = bodyPtr.map { String(cString: $0) } ?? ""
      MainActor.assumeIsolated {
        let values = BakeJsiValueCodec.toSwift(OpaquePointer(bitPattern: headers)) as? [String: Any] ?? [:]
        host.startFetch(reqId: reqId, urlString: urlStr, method: method, headers: values, body: body)
      }
    }

    return env
  }
}
#endif
