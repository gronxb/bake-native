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
    pageScrollView.setScrollHandler { [weak self] _, vpSize in
      guard let self, !self.fitsContent else { return }
      let docOffset = self.pageScrollOffset
      if let doc = self.doc, let rootNode = bake_doc_root(doc) {
        bake_node_set_scroll_offset(rootNode, Float(docOffset.x), Float(docOffset.y))
      }
      self.emitVisualViewportIfChanged()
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
    let lightDismissTap = BakeLightDismissTapGesture { [weak self] tap in
      self?.lightDismiss(at: tap.location(in: tap.view))
    }
    lightDismissTap.began = { [weak self] in
      guard let self else { return }
      self.lightDismissOpenAtStart = self.doc.flatMap { bake_doc_light_dismiss_target($0, nil) }
    }
    addGestureRecognizer(lightDismissTap)

    // A hovering pointer (iPad trackpad or mouse, Mac Catalyst): the node under it, for the
    // boundary events. A touch has no hover; the renderer enters and leaves around its press.
    let hover = UIHoverGestureRecognizer(target: hoverTarget, action: BakeNativeTargetAction.selector)
    addGestureRecognizer(hover)

    host.rootView = self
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
        bake_jsi_dispatch_event(rt, nodePtr, tPtr, payload, rawExtra)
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
      bake_jsi_fire_timer(rt, id)
    }
    host.onFireRaf = { [weak self] id, nowMs in
      guard let self, let rt = self.runtime else { return }
      bake_jsi_fire_raf(rt, id, nowMs)
    }
    host.onResolveFetch = { [weak self] reqId, status, headers, body, err in
      guard let self, let rt = self.runtime else { return }
      let rawHeaders = BakeJsiValueCodec.toRaw(headers)
      defer { bake_jsi_value_free(rawHeaders) }
      body.withCString { bPtr in
        if let err {
          err.withCString { ePtr in
            bake_jsi_settle_fetch(rt, reqId, status, rawHeaders, bPtr, ePtr)
          }
        } else {
          bake_jsi_settle_fetch(rt, reqId, status, rawHeaders, bPtr, nil)
        }
      }
      self.updateMotionLink()
    }
    host.onSettlePromise = { [weak self] reqId, ok, value, err in
      guard let self, let rt = self.runtime else { return }
      if ok {
        let rawVal = BakeJsiValueCodec.toRaw(value)
        defer { bake_jsi_value_free(rawVal) }
        bake_jsi_settle_promise(rt, reqId, 1, rawVal, nil)
      } else {
        let msg = err ?? "error"
        msg.withCString { ePtr in
          bake_jsi_settle_promise(rt, reqId, 0, nil, ePtr)
        }
      }
      self.updateMotionLink()
    }
    host.onDrainWorkerEvents = { [weak self] in
      guard let self, let rt = self.runtime else { return }
      if bake_jsi_drain_worker_events(rt) > 0 {
        self.updateMotionLink()
        self.schedulePostCommitChromeSync()
      }
    }
    host.onKeyboardCommand = { [weak self] method, args in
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
      case "setAvoidanceMode":
        self.keyboardAvoidanceMode = BakeKeyboardAvoidanceLogic.normalizeModuleMode(args.first as? String)
        if self.keyboardAvoidanceMode == "manual" {
          self.handleKeyboardAvoidanceHide()
        } else if self.keyboardOverlap > 0, let responder = self.findFirstResponder(in: self.pageContentView) {
          self.avoidKeyboard(for: responder)
        }
        return true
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
        if bake_doc_has_modal(doc) == 0 {
          self.syncOpenSheet(doc: doc)
          if bake_doc_top_overlay_view(doc) == nil,
             (total.host_calls > 0 || total.layout_ms > 0 || self.fixedOverlayContainer != nil)
          {
            self.syncFixedScrimTopBand()
          }
        }
      }
      let actions = BakeRootLayoutLogic.postCommitActions(
        hostCalls: total.host_calls,
        layoutMs: total.layout_ms,
        hasActiveMotion: self.doc.map { bake_doc_has_active_motion($0) != 0 } ?? false,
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
    createDocument()
  }

  private func registerEngineNotificationObservers() {
    keyboardChangeObserver = NotificationCenter.default.addObserver(
      forName: UIResponder.keyboardWillChangeFrameNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      let kbRect = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
      let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
      let curve = (note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 7
      MainActor.assumeIsolated {
        guard let kbRect else { return }
        self?.handleKeyboardFrameChange(kbScreenRect: kbRect, duration: duration, curve: curve)
      }
    }
    keyboardShowObserver = NotificationCenter.default.addObserver(
      forName: UIResponder.keyboardWillShowNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      let kbRect = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
      let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
      let curve = (note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 7
      MainActor.assumeIsolated {
        guard let kbRect else { return }
        self?.handleKeyboardFrameChange(kbScreenRect: kbRect, duration: duration, curve: curve)
      }
    }
    editingBeganObservers = [UITextField.textDidBeginEditingNotification, UITextView.textDidBeginEditingNotification].map { name in
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
        let field = note.object as? UIView
        MainActor.assumeIsolated {
          guard let self, let field, field.isDescendant(of: self) else { return }
          self.avoidKeyboard(for: field)
        }
      }
    }
    keyboardHideObserver = NotificationCenter.default.addObserver(
      forName: UIResponder.keyboardWillHideNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.handleKeyboardWillHide()
      }
    }

    let appBgObs = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.sendVisibility("hidden")
      }
    }
    let appFgObs = NotificationCenter.default.addObserver(
      forName: UIApplication.willEnterForegroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.sendVisibility("visible")
      }
    }
    let sceneBgObs = NotificationCenter.default.addObserver(
      forName: UIScene.didEnterBackgroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      let noteObjId = (note.object as? NSObject).map(ObjectIdentifier.init)
      MainActor.assumeIsolated {
        guard let self else { return }
        if let myScene = self.window?.windowScene,
           let noteObjId,
           ObjectIdentifier(myScene) != noteObjId
        {
          return
        }
        self.sendVisibility("hidden")
      }
    }
    let sceneFgObs = NotificationCenter.default.addObserver(
      forName: UIScene.willEnterForegroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      let noteObjId = (note.object as? NSObject).map(ObjectIdentifier.init)
      MainActor.assumeIsolated {
        guard let self else { return }
        if let myScene = self.window?.windowScene,
           let noteObjId,
           ObjectIdentifier(myScene) != noteObjId
        {
          return
        }
        self.sendVisibility("visible")
      }
    }
    let appResignObs = NotificationCenter.default.addObserver(
      forName: UIApplication.willResignActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.sendHostEventValue("__bakeAppState", payload: "inactive")
      }
    }
    let appActiveObs = NotificationCenter.default.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.sendHostEventValue("__bakeAppState", payload: "active")
      }
    }
    visibilityObservers = [appBgObs, appFgObs, sceneBgObs, sceneFgObs, appResignObs, appActiveObs]
  }

  /// Starts an empty document whose views go into `pageContentView`.
  func createDocument() {
    var cb = host.makeHostCallbacks()
    let rootPtr = Unmanaged.passUnretained(pageContentView).toOpaque()
    doc = bake_doc_new(&cb, rootPtr)
    bake_doc_set_canvas_presenter(doc) { _, view, width, height, rgba in
      guard let view, let rgba else { return }
      MainActor.assumeIsolated {
        let w = Int(width), h = Int(height)
        let data = Data(bytes: rgba, count: w * h * 4)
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
      bake_doc_set_external_chrome(doc, fitsContent ? 0 : 1, fitsContent ? 0 : 1)
      host.installStyledTextCallbacks(doc: doc)
    }
    host.docPtr = doc
    syncEnvironment()
  }

  @discardableResult
  func settlePendingLayoutUpdates(doc: OpaquePointer, maxPasses: Int = 3) -> bake_commit_stats {
    var total = bake_commit_stats()
    guard !isSettlingLayoutUpdates else { return total }
    isSettlingLayoutUpdates = true
    defer { isSettlingLayoutUpdates = false }
    for _ in 0..<maxPasses {
      let flushedLayout = host.flushPendingLayoutUpdates()
      if flushedLayout {
        var pass = bake_commit_stats()
        bake_doc_commit_current(doc, &pass)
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
        hasActiveMotion: bake_doc_has_active_motion(doc) != 0,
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

  /// Registers readonly constant properties exposed on `native.<name>.<prop>`.
  public func registerModuleConstants(_ name: String, constants: [String: Any]) {
    host.registerModuleConstants(name, constants: constants)
  }

  /// Dispatches a host event (`host.on(name, cb)` in JS) with a native Swift payload (zero JSON across JSI).
  public func sendEvent(_ name: String, payload: Any? = nil) {
    sendHostEventValue(name, payload: payload)
  }

  func sendHostEventValue(_ name: String, payload: Any?) {
    guard let rt = runtime else {
      pendingHostEvents.append((name, payload))
      return
    }
    let rawPayload = BakeJsiValueCodec.toRaw(payload)
    defer { bake_jsi_value_free(rawPayload) }
    name.withCString { nPtr in
      bake_jsi_dispatch_host_event(rt, nPtr, rawPayload)
    }
    updateMotionLink()
  }

  /// Injects `globalThis.__bakeInitialProps` and tightens `globalThis.native` so `hasNative(name)`
  /// reflects the actual built-in + per-root registered modules and readonly module constants.
  func injectBootstrapPrelude(rt: OpaquePointer) {
    if let props = initialProps {
      let rawProps = BakeJsiValueCodec.toRaw(props)
      defer { bake_jsi_value_free(rawProps) }
      "__bakeInitialProps".withCString { namePtr in
        bake_jsi_set_global(rt, namePtr, rawProps)
      }
    }

    let rawModNames = BakeJsiValueCodec.toRaw(host.registeredModuleNames)
    defer { bake_jsi_value_free(rawModNames) }
    "__bnAllowedModules".withCString { namePtr in
      bake_jsi_set_global(rt, namePtr, rawModNames)
    }

    let rawConsts = BakeJsiValueCodec.toRaw(host.allModuleConstants)
    defer { bake_jsi_value_free(rawConsts) }
    "__bnModuleConstants".withCString { namePtr in
      bake_jsi_set_global(rt, namePtr, rawConsts)
    }

    let script = """
      (function() {
        var allowed = Object.create(null);
        var names = globalThis.__bnAllowedModules || [];
        var consts = globalThis.__bnModuleConstants || {};
        delete globalThis.__bnAllowedModules;
        delete globalThis.__bnModuleConstants;
        for (var i = 0; i < names.length; i++) allowed[names[i]] = true;
        var asyncModules = {
          Clipboard: { writeText: 1, setString: 1, readText: 1, getString: 1 },
          Linking: { getInitialURL: 1, canOpenURL: 1, openURL: 1, openSettings: 1 },
          Share: { share: 1 },
          Storage: { get: 1, getItem: 1, set: 1, setItem: 1, remove: 1, removeItem: 1 },
          Platform: { delay: 1 },
          BakeDialogs: { alert: 1, confirm: 1, prompt: 1, showAlert: 1 }
        };
        var viewsProxy = globalThis.native && globalThis.native.$views ? globalThis.native.$views : {};
        var modCache = Object.create(null);
        globalThis.native = new Proxy({ $views: viewsProxy }, {
          get: function(target, modName) {
            if (modName === '$views') return target.$views;
            if (typeof modName !== 'string' || !allowed[modName]) return undefined;
            if (!modCache[modName]) {
              var modConsts = consts[modName] || null;
              var modAsync = asyncModules[modName] || null;
              modCache[modName] = new Proxy({}, {
                get: function(__, methodName) {
                  if (typeof methodName !== 'string') return undefined;
                  if (modConsts && Object.prototype.hasOwnProperty.call(modConsts, methodName)) {
                    return modConsts[methodName];
                  }
                  var isAsync = !!(modAsync && modAsync[methodName]);
                  return function() {
                    var args = Array.prototype.slice.call(arguments);
                    if (isAsync) {
                      try {
                        return Promise.resolve(__bn.invokeModule(modName, methodName, args));
                      } catch (err) {
                        return Promise.reject(err);
                      }
                    }
                    return __bn.invokeModule(modName, methodName, args);
                  };
                },
                has: function(__, key) {
                  return typeof key === 'string';
                }
              });
            }
            return modCache[modName];
          },
          has: function(_, key) {
            return key === '$views' || (typeof key === 'string' && !!allowed[key]);
          },
          ownKeys: function() {
            return Object.keys(allowed);
          },
          getOwnPropertyDescriptor: function(_, key) {
            if (typeof key === 'string' && allowed[key]) {
              return { enumerable: true, configurable: true, value: true };
            }
            return undefined;
          }
        });
      })();
      """

    var errBuf = [CChar](repeating: 0, count: 512)
    let data = Data(script.utf8)
    _ = data.withUnsafeBytes { raw -> Int32 in
      guard let ptr = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return -1 }
      return "bake_ios_prelude.js".withCString { urlPtr in
        bake_jsi_eval_bundle(rt, ptr, raw.count, urlPtr, &errBuf, errBuf.count)
      }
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
    // transitions never lag or flash opaque (cb.on_motion_end re-enables actions for JS listeners).
    let remaining: UInt32
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    do {
      defer { CATransaction.commit() }
      remaining = bake_doc_tick_motion(d, nowMs)
      syncFixedWrapperBackdropAlpha()
      if fitsContent {
        updateContentHeightIfNeeded()
      }
      if BakeBackdropBlurLogic.shouldRefreshBackdropBlursOnMotionTick(
        activeBlurViewCount: host.backdropBlurViews.allObjects.count,
        remainingMotionCount: remaining
      ) {
        host.refreshBackdropBlurs(in: self)
      }
    }
    if remaining == 0 {
      motionDisplayLink?.invalidate()
      motionDisplayLink = nil
      schedulePostCommitChromeSync()
    }
    return remaining
  }

  func updateMotionLink() {
    guard let doc else { return }
    let active = bake_doc_has_active_motion(doc) != 0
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
