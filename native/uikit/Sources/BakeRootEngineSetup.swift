#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import QuartzCore
import UIKit

extension BakeNativeRootView {
  func setupEngine() {
    pageScrollView.frame = effectiveSafeFrame()
    pageScrollView.autoresizingMask = []
    pageScrollView.contentInsetAdjustmentBehavior = .never
    pageScrollView.alwaysBounceVertical = false
    pageScrollView.isScrollEnabled = false
    pageScrollView.setAdjustedContentInsetHandler { [weak self] in
      guard let self, !self.fitsContent else { return }
      self.commitViewportIfNeeded()
    }
    pageScrollView.setScrollSettleHandler { [weak self] in
      guard let self, self.viewportCommitGate.isWaiting else { return }
      self.commitViewportIfNeeded(scrollSettled: true)
    }
    pageScrollView.setScrollHandler { [weak self] _, vpSize in
      self?.host.afterPatch { [weak self] in
        guard let self, !self.fitsContent else { return }
        let docOffset = self.pageScrollOffset
        if let doc = self.doc, let rootNode = doc.use({ core in bake_native_doc_root(core) }) {
          doc.use { core in bake_native_doc_set_scroll_offset(core, rootNode, Float(docOffset.x), Float(docOffset.y)) }
        }
        self.host.refreshBackdropBlurs(in: self)
        let h = vpSize.height > 0 ? vpSize.height : self.pageScrollView.bounds.height
        let visH = max(0, h - self.pageScrollView.adjustedContentInset.top - self.pageScrollView.adjustedContentInset.bottom)
        if BakeRootLayoutLogic.shouldDispatchScrollEvent(
          docOffset: docOffset,
          visibleHeight: visH,
          contentHeight: self.pageScrollView.contentSize.height,
          lastDispatchedX: self.lastDispatchedScrollX,
          lastDispatchedY: self.lastDispatchedScrollY,
          lastDispatchedH: self.lastDispatchedScrollH
        ) {
          self.lastDispatchedScrollX = docOffset.x
          self.lastDispatchedScrollY = docOffset.y
          self.lastDispatchedScrollH = visH
          self.sendHostEventValue(
            "scroll",
            payload: BakeRootLayoutLogic.scrollEventPayload(docOffset: docOffset, visibleHeight: visH)
          )
        }
      }
    }
    isMultipleTouchEnabled = true
    pageScrollView.isMultipleTouchEnabled = true
    pageContentView.isMultipleTouchEnabled = true
    pageContentView.backgroundColor = .clear
    syncPageContainerHierarchy()

    let dismissTap = BakeDismissKeyboardTapGesture { [weak self] _ in
      self?.endEditing(true)
    }
    let backSwipe = BakeBackSwipeGuard(target: nil, action: nil)
    backSwipe.delaysTouchesEnded = false
    addGestureRecognizer(backSwipe)
    addGestureRecognizer(dismissTap)
    dismissKeyboardTap = dismissTap
    observeActivePress(in: self, surface: .page)

    // A hovering pointer (iPad trackpad or mouse, Mac Catalyst): the node under it, for the
    // boundary events. A touch has no hover; the renderer enters and leaves around its press.
    let hover = UIHoverGestureRecognizer(target: hoverTarget, action: BakeNativeTargetAction.selector)
    addGestureRecognizer(hover)

    host.rootView = self
    host.onRootWindowOrigin = { [weak self] in
      guard let self, let win = self.window else { return .zero }
      return self.convert(self.pageViewportOrigin, to: win)
    }
    host.isRuntimeReady = false
    host.onLoadChunk = { [weak self] chunkId in
      guard let self, let dir = self.bundleDirectory else { return nil }
      let primary = dir.appendingPathComponent(chunkId)
      if let data = try? Data(contentsOf: primary, options: .mappedIfSafe), !data.isEmpty {
        return data
      }
      if chunkId.hasSuffix(".hbc") {
        let jsFallback = dir.appendingPathComponent(String(chunkId.dropLast(4)) + ".js")
        if let data = try? Data(contentsOf: jsFallback, options: .mappedIfSafe), !data.isEmpty {
          return data
        }
      }
      return nil
    }
    host.onDispatchEventFlags = { [weak self] nodePtr, type, payload, extra in
      guard let self else { return 0 }
      if self.host.applyingPatch {
        guard let binding = self.host.handlerBinding(nodePtr) else { return 0 }
        self.host.enqueueCommand { [weak host = self.host] in
          guard let host, host.handlerBinding(binding.node) === binding else { return }
          host.onDispatchEvent?(binding.node, type, payload, extra)
        }
        return 0
      }
      guard let rt = self.runtime else {
        // Capture user interaction events arriving on the baked Frame 0 before Hermes boots,
        // immediately wake deferred Hermes startup, and replay FIFO right after adoption.
        let action = type.withCString {
          bake_pre_hermes_input(
            $0, type.utf8.count, self.pendingPreHermesEvents.count,
            self.metrics.bakedLoaded ? 1 : 0, self.holdHydration ? 1 : 0,
            (self.pendingDeferredHermes || self.pendingBundle != nil) ? 1 : 0
          )
        }
        if action == 2, let target = self.host.handlerBinding(nodePtr) {
          self.pendingPreHermesEvents.append((target, type, payload, extra))
        }
        if action != 0 && self.pendingDeferredHermes { self.startHermesIfNeeded() }
        return 0
      }
      let rawExtra: OpaquePointer? = if let extra { BakeJsiValueCodec.toRaw(extra) } else { nil }
      defer { if let rawExtra { bake_jsi_value_free(rawExtra) } }
      let rc: Int32 = type.withCString { tPtr in
        rt.use { js in bake_jsi_dispatch_event(js, nodePtr, tPtr, payload, rawExtra) }
      }
      self.updateMotionLink()
      // Row recycling only needs a chrome sync if a commit changes layout or host views.
      if type != "bind" && type != "unbind" {
        self.schedulePostCommitChromeSync()
      }
      return rc
    }
    host.onDispatchEvent = { [weak self] nodePtr, type, payload, extra in
      _ = self?.host.onDispatchEventFlags?(nodePtr, type, payload, extra)
    }
    host.onDispatchHostEvent = { [weak self] name, payload in
      self?.sendHostEventValue(name, payload: payload)
    }
    host.onFireTimer = { [weak self] id in
      guard let self, let rt = self.runtime else { return }
      rt.use { js in bake_jsi_fire_timer(js, id) }
    }
    host.onFireRaf = { [weak self] id, nowMs in
      guard let self, let rt = self.runtime else { return }
      rt.use { js in bake_jsi_fire_raf(js, id, nowMs) }
    }
    host.onResolveFetch = { [weak self] reqId, status, headers, body, err in
      guard let self, let rt = self.runtime else { return }
      let rawHeaders = BakeJsiValueCodec.toRaw(headers)
      defer { bake_jsi_value_free(rawHeaders) }
      body.withCString { bPtr in
        if let err {
          err.withCString { ePtr in
            rt.use { js in bake_jsi_settle_fetch(js, reqId, status, rawHeaders, bPtr, ePtr) }
          }
        } else {
          rt.use { js in bake_jsi_settle_fetch(js, reqId, status, rawHeaders, bPtr, nil) }
        }
      }
      self.updateMotionLink()
    }
    host.onSettlePromise = { [weak self] reqId, ok, value, err in
      guard let self else { return }
      if self.host.applyingPatch {
        self.host.enqueueCommand { [weak host = self.host] in host?.onSettlePromise?(reqId, ok, value, err) }
        return
      }
      guard let rt = self.runtime else { return }
      if ok {
        let rawVal = BakeJsiValueCodec.toRaw(value)
        defer { bake_jsi_value_free(rawVal) }
        rt.use { js in bake_jsi_settle_promise(js, reqId, 1, rawVal, nil) }
      } else {
        let msg = err ?? "error"
        msg.withCString { ePtr in
          rt.use { js in bake_jsi_settle_promise(js, reqId, 0, nil, ePtr) }
        }
      }
      self.updateMotionLink()
    }
    host.onDrainWorkerEvents = { [weak self] in
      guard let self, let rt = self.runtime else { return }
      // Nodes that Hermes gave back after a trim. A function further out can still use one: then the next commit frees it.
      if let doc = self.doc, doc.uses == 0 { _ = doc.use { core in bake_native_doc_drain_release_queue(core) } }
      if rt.use({ js in bake_jsi_drain_worker_events(js) }) > 0 {
        self.updateMotionLink()
        self.schedulePostCommitChromeSync()
      }
    }
    host.onKeyboardCommand = { [weak self] method, _ in
      guard let self else { return nil }
      switch method {
      case "dismiss":
        self.window?.endEditing(true)
        self.endEditing(true)
        self.presentedModalVC?.view.endEditing(true)
        self.presentedSheetVC?.view.endEditing(true)
        return true
      case "isVisible":
        return self.keyboardOverlap > 0.5
      case "getHeight":
        return (Double(self.keyboardOverlap) * 100.0).rounded() / 100.0
      default:
        return nil
      }
    }
    host.onCommit = { [weak self] stats in
      guard let self else { return }
      self.screenStack?.detachPendingPage()
      var total = stats
      if let doc = self.doc {
        let settled = self.settlePendingLayoutUpdates(doc: doc)
        total.host_calls += settled.host_calls
        total.layout_ms += settled.layout_ms
      }
      self.metrics.lastLayoutMs = total.layout_ms
      self.metrics.lastHostCalls = total.host_calls
      if let doc = self.doc, !self.fitsContent {
        if doc.use({ core in bake_native_doc_has_modal(core) }) == 0 {
          self.syncOpenSheet(doc: doc)
          if doc.use({ core in bake_native_doc_top_overlay_view(core) }) == nil,
             (total.host_calls > 0 || total.layout_ms > 0 || self.fixedOverlayContainer != nil)
          {
            self.syncFixedScrimTopBand()
          }
        }
      }
      let actions = BakeRootLayoutLogic.postCommitActions(
        hostCalls: total.host_calls,
        layoutMs: total.layout_ms,
        hasActiveMotion: (self.doc?.use { core in bake_native_doc_has_active_motion(core) } ?? 0) != 0,
        hasMotionLink: self.motionDisplayLink != nil
      )
      if actions.syncChrome {
        self.schedulePostCommitChromeSync()
      }
      if actions.updateMotionLink {
        self.updateMotionLink()
      }
    }
    host.onRequestCommit = { [weak self] in
      self?.scheduleIntrinsicCommit()
    }
    host.onLog = { [weak self] level, msg in
      guard let self else { return }
      #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
      self.devClient?.send(BakeDevProtocol.console(level: level, text: msg))
      #endif
      if msg.hasPrefix("\u{0001}bake:dev ") { return }
      self.onJsLog?(level, msg)
      if level >= 2 && msg.hasPrefix("Uncaught ") {
        self.reportUncaughtError(msg)
      } else if level >= 2 {
        NSLog("[BakeNative] %@", msg)
      }
    }

    linkingToken = BakeNativeLinking.subscribe { [weak self] urlString in
      self?.sendEvent("url", payload: urlString)
    }

    registerEngineNotificationObservers()
    registerOpenRoot()
    createDocument()
  }

  /// Starts an empty document whose views go into `pageContentView`.
  func createDocument() {
    documentHasBundle = false
    let nativeHost = host.nativeHost
    nativeHost.onEvent = { [weak host] id, type, value, payload in
      host?.afterPatch { [weak host] in
        guard let host, let node = host.docPtr?.use({ core in bake_native_doc_node_by_id(core, id) }) else { return }
        host.onDispatchEvent?(node, type, value, payload)
      }
    }
    var cb = nativeHost.makeVTable()
    let rootPtr = Unmanaged.passUnretained(pageContentView).toOpaque()
    doc = bake_native_doc_new(&cb, rootPtr).map { BakeDocument($0, host: host, content: pageContentView) }
    viewportCommitGate = BakeViewportCommitGate()
    let presentCanvas: BakeNativeCanvasPresenter = { _, view, width, height, rgba in
      guard let view, let rgba else { return }
      let address = UInt(bitPattern: view)
      let w = Int(width), h = Int(height)
      let data = Data(bytes: rgba, count: w * h * 4)
      MainActor.assumeIsolated {
        guard let view = UnsafeMutableRawPointer(bitPattern: address) else { return }
        guard let provider = CGDataProvider(data: data as CFData),
          let image = CGImage(
            width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
            provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent
          ) else { return }
        let target = Unmanaged<UIView>.fromOpaque(view).takeUnretainedValue()
        (target as? UIImageView)?.image = UIImage(cgImage: image)
      }
    }
    if let doc {
      doc.use { core in bake_native_doc_set_canvas_presenter(core, presentCanvas) }
      doc.use { core in bake_native_doc_set_external_chrome(core, fitsContent ? 0 : 1, fitsContent ? 0 : 1) }
      doc.use { core in bake_native_doc_set_wraps_content(core, fitsContent ? 1 : 0) }
      host.installDocumentHooks(doc: doc)
    }
    host.docPtr = doc
    // A fresh document can mount while the keyboard is already open.
    if let doc, keyboardCurrentRenderedH > 0 {
      let height = Double(keyboardCurrentRenderedH)
      _ = doc.use { core in bake_native_doc_keyboard(core, height, height, Double(cssSafeInsets().bottom), 1, 0, 1, true) }
    }
    syncEnvironment()
  }

  @discardableResult
  func settlePendingLayoutUpdates(doc: BakeDocument, maxPasses: Int = 3) -> bake_commit_stats {
    var total = bake_commit_stats()
    guard !isSettlingLayoutUpdates else { return total }
    isSettlingLayoutUpdates = true
    defer { isSettlingLayoutUpdates = false }
    for _ in 0..<maxPasses {
      let flushedLayout = host.flushPendingLayoutUpdates()
      if flushedLayout {
        var pass = bake_commit_stats()
        doc.use { core in bake_native_doc_commit_current(core, &pass) }
        total.nodes_visited += pass.nodes_visited
        total.host_calls += pass.host_calls
        total.layout_ms += pass.layout_ms
      }
      let flushedLists = host.flushPendingListUpdates()
      if !flushedLayout && !flushedLists {
        break
      }
    }
    _ = host.flushPendingListUpdates()
    host.syncDynamicListSlotsAfterCommit()
    return total
  }

  func scheduleIntrinsicCommit() {
    guard !intrinsicCommitScheduled else { return }
    intrinsicCommitScheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.intrinsicCommitScheduled = false
      guard let doc = self.doc, self.viewportSize.width > 0, self.viewportSize.height > 0 else { return }
      let settled = self.settlePendingLayoutUpdates(doc: doc)
      let actions = BakeRootLayoutLogic.postCommitActions(
        hostCalls: settled.host_calls,
        layoutMs: settled.layout_ms,
        hasActiveMotion: doc.use { core in bake_native_doc_has_active_motion(core) } != 0,
        hasMotionLink: self.motionDisplayLink != nil
      )
      if actions.syncChrome {
        self.metrics.lastLayoutMs = settled.layout_ms
        self.metrics.lastHostCalls = settled.host_calls
        self.syncPostCommitChrome()
      } else if actions.updateMotionLink {
        self.updateMotionLink()
      }
    }
  }

  /// Registers a synchronous per-root native module callable as `native.<name>.<method>(...args)`.
  /// Returning `nil` falls through to an async handler registered under the same module name (if any),
  /// or returns `null` otherwise. Throwing raises a synchronous JS Error.
  /// After the page has started, a new `name` is known only in a new root view. A new handler for a name that the
  /// page knows counts at once.
  public func registerModule(_ name: String, handler: @escaping @MainActor (String, [Any]) throws -> Any?) {
    host.registerModule(name, handler: handler)
  }

  /// Registers an asynchronous per-root native module returning a JS Promise settled via `bake_jsi_settle_promise`.
  public func registerAsyncModule(
    _ name: String,
    handler: @escaping @MainActor (String, [Any], @escaping @MainActor (Result<Any?, Error>) -> Void) -> Void
  ) {
    host.registerAsyncModule(name, handler: handler)
  }

  /// Registers readonly constant properties exposed on `native.<name>.<prop>`. Their values are read now.
  public func registerModuleConstants(_ name: String, constants: [String: Any]) {
    host.setModuleConstants(name, copies: BakeJsiValueCodec.copy(constants))
  }

  /// Dispatches a host event (`host.on(name, cb)` in JS) with a native Swift payload (zero JSON across JSI).
  public func sendEvent(_ name: String, payload: Any? = nil) {
    sendHostEventValue(name, payload: payload)
  }

  func sendHostEventValue(_ name: String, payload: Any?) {
    if host.applyingPatch {
      host.enqueueCommand { [weak self] in self?.sendHostEventValue(name, payload: payload) }
      return
    }
    guard let rt = runtime else {
      pendingHostEvents.append((name, payload))
      return
    }
    let rawPayload = BakeJsiValueCodec.toRaw(payload)
    defer { bake_jsi_value_free(rawPayload) }
    name.withCString { nPtr in
      rt.use { js in bake_jsi_dispatch_host_event(js, nPtr, rawPayload) }
    }
    updateMotionLink()
  }

  /// Injects `globalThis.__bakeInitialProps` and host module registry metadata (`__bnAllowedModules`,
  /// `__bnModuleConstants`) for `NativeModuleRegistry` / `hasNative(name)` with zero JS eval.
  func injectBootstrapPrelude(rt: BakeRuntime) {
    if let props = initialProps {
      let rawProps = BakeJsiValueCodec.toRaw(props)
      defer { bake_jsi_value_free(rawProps) }
      "__bakeInitialProps".withCString { namePtr in
        rt.use { js in bake_jsi_set_global(js, namePtr, rawProps) }
      }
    }

    let rawModNames = BakeJsiValueCodec.toRaw(host.registeredModuleNames)
    defer { bake_jsi_value_free(rawModNames) }
    "__bnAllowedModules".withCString { namePtr in
      rt.use { js in bake_jsi_set_global(js, namePtr, rawModNames) }
    }

    sendModuleMembers(to: rt)
    host.onModuleMembersChange = { [weak self] in
      guard let self, let rt = runtime else { return }
      sendModuleMembers(to: rt)
    }
  }

  /// The one place that hands the page what its modules have: at its start, and after each later registration.
  private func sendModuleMembers(to rt: BakeRuntime) {
    let rawMembers = BakeJsiValueCodec.toRaw(host.moduleMembers)
    defer { bake_jsi_value_free(rawMembers) }
    "__bnAllowedMethods".withCString { namePtr in
      rt.use { js in bake_jsi_set_global(js, namePtr, rawMembers) }
    }
    let rawConsts = BakeJsiValueCodec.toRaw(host.allModuleConstants)
    defer { bake_jsi_value_free(rawConsts) }
    "__bnModuleConstants".withCString { namePtr in
      rt.use { js in bake_jsi_set_global(js, namePtr, rawConsts) }
    }
  }

  /// Logs an uncaught JS error, hands it to `onUncaughtError` and, with `showsUncaughtErrors`,
  /// shows it over the page.
  func reportUncaughtError(_ message: String) {
    NSLog("[BakeNative] %@", message)
    onUncaughtError?(message)
    #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
    // When connected to `bake dev`, `dev-overlay.js` renders the interactive source-mapped modal;
    // keep the legacy red UILabel hidden so it does not linger beneath a dismissed modal.
    if devClient != nil { return }
    #endif
    guard showsUncaughtErrors else { return }
    uncaughtErrors.append(message)
    let panel = uncaughtErrorPanel ?? {
      let label = UILabel()
      label.accessibilityIdentifier = "bake-uncaught-error"
      label.numberOfLines = 14
      label.lineBreakMode = .byTruncatingTail
      label.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
      label.textColor = .white
      label.backgroundColor = UIColor(red: 0.72, green: 0.11, blue: 0.11, alpha: 0.94)
      label.isUserInteractionEnabled = false
      uncaughtErrorPanel = label
      return label
    }()
    let more = uncaughtErrors.count > 1 ? "\n(+\(uncaughtErrors.count - 1) more)" : ""
    panel.text = uncaughtErrors[0] + more
    if panel.superview !== self { addSubview(panel) }
    bringSubviewToFront(panel)
    layoutUncaughtErrorPanel()
  }

  func layoutUncaughtErrorPanel() {
    guard let panel = uncaughtErrorPanel, panel.superview === self else { return }
    let inset = safeAreaInsets
    let width = max(0, bounds.width - 16 - inset.left - inset.right)
    let fit = panel.sizeThatFits(CGSize(width: width - 16, height: .greatestFiniteMagnitude))
    panel.frame = CGRect(x: 8 + inset.left, y: max(8, inset.top), width: width, height: min(fit.height + 16, bounds.height / 2))
  }

  @discardableResult
  func handleMotionTick(nowMs: Double) -> UInt32 {
    guard let d = doc else { return 0 }
    // Motion ticks supply per-frame interpolated opacity/transform values directly from bake-core;
    // suppress Core Animation's implicit 0.25s layer actions for synchronous layer writes so
    // transitions never lag or flash opaque.
    let ticked: UInt32
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    do {
      defer { CATransaction.commit() }
      host.flushBindings()
      let hadBackdrop = host.backdropBlurViews.count > 0
      ticked = d.use { core in bake_native_doc_tick_motion(core, nowMs) }
      // A motion tick may publish a new base visual before the next document commit.
      let behindGlass = ticked & BAKE_MOTION_GLASS_REFRESH != 0
      if hadBackdrop || behindGlass { host.applyEffects(doc: d) }
      syncFixedWrapperBackdropAlpha()
      if behindGlass { host.refreshBackdropBlurs(in: self) }
      if fitsContent {
        updateContentHeightIfNeeded()
      }
    }
    let remaining = ticked & ~(BAKE_MOTION_LAYOUT_REPORT | BAKE_MOTION_GLASS_REFRESH)
    if remaining == 0 {
      motionDisplayLink?.invalidate()
      motionDisplayLink = nil
      schedulePostCommitChromeSync()
    }
    // Rust has released its mutable borrow. A listener can remove its own view,
    // invalidate another binding or start a new animation during dispatch.
    let ended = host.pendingMotionEnds
    host.pendingMotionEnds.removeAll(keepingCapacity: true)
    for (binding, type, elapsed, name) in ended where host.handlerBinding(binding.node) === binding {
      host.onDispatchEvent?(binding.node, type, elapsed, name)
    }
    // Last: a listener can close the page.
    if ticked & BAKE_MOTION_LAYOUT_REPORT != 0 { reportLayoutChange() }
    return remaining
  }

  func updateMotionLink() {
    guard let doc else { return }
    let active = doc.use { core in bake_native_doc_has_active_motion(core) } != 0
    if active && motionDisplayLink == nil {
      let link = BakeNativeDisplayLink(highRefreshRate: true) { [weak self] _ in
        self?.handleMotionTick(nowMs: CACurrentMediaTime() * 1000.0)
      }
      link.add()
      motionDisplayLink = link
    } else if !active, let link = motionDisplayLink {
      link.invalidate()
      motionDisplayLink = nil
    }
  }
}
#endif
