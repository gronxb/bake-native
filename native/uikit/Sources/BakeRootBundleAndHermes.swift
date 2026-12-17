#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import UIKit

extension BakeNativeRootView {
  /// Loads a Signal Engine bundle directory containing `app.hbc` (or `app.js`), optional
  /// `manifest.json` + `frames/<screen>.baked` / `frame.baked`, optional `app.css`, and optional
  /// `assets/` + `fonts/` subdirectories.
  public func loadBundle(
    at directory: URL,
    initialSize: CGSize? = nil,
    deferHermes: Bool = true
  ) {
    loadBundle(at: directory, screen: nil, initialSize: initialSize, deferHermes: deferHermes)
  }

  /// Loads a Signal Engine bundle directory with an explicit launch `screen` override and optional
  /// structured frame-0 `params` dictionary (filling `bakedParam(...)` slots before Hermes starts).
  /// Resolves `explicit -> manifest.screenRules (native KV) -> manifest.defaultScreen` fail-closed
  /// through `bake-core` so an unknown/missing screen never paints another screen's baked frame.
  public func loadBundle(
    at directory: URL,
    screen: String?,
    params: [String: String]? = nil,
    initialSize: CGSize? = nil,
    deferHermes: Bool = true
  ) {
    bundleDirectory = directory
    host.bundleDirectory = directory
    bundleScreen = screen
    bundleParams = params
    let storageKey = "bakenative.screenGroup.\(directory.lastPathComponent)"
    screenGroupDefaultsKey = storageKey
    host.onSetScreenGroup = { group in
      if let group, !group.isEmpty {
        UserDefaults.standard.set(group, forKey: storageKey)
      } else {
        UserDefaults.standard.removeObject(forKey: storageKey)
      }
    }

    let hbcURL = directory.appendingPathComponent("app.hbc")
    let jsURL = directory.appendingPathComponent("app.js")
    let bundleData = (try? Data(contentsOf: hbcURL, options: .mappedIfSafe))
      ?? (try? Data(contentsOf: jsURL, options: .mappedIfSafe))
    guard let bundleData else { return }

    let manifestData = try? Data(contentsOf: directory.appendingPathComponent("manifest.json"))
    let savedGroup = UserDefaults.standard.string(forKey: storageKey)
    let rawParamsJson = BakeManifestLogic.encodeScreenParamsJson(params)
    let resolved = Self.resolveScreenFromManifest(
      manifestData: manifestData,
      explicitScreen: screen,
      savedGroup: savedGroup,
      explicitParamsJson: rawParamsJson
    )
    resolvedScreen = resolved.screen
    resolvedScreenGroup = resolved.group
    resolvedScreenParamsJson = resolved.paramsJson
    if resolved.ok {
      startPrefetchesForManifest(
        manifestData: manifestData,
        resolvedScreen: resolved.screen,
        resolvedParamsJson: resolved.paramsJson
      )
    } else {
      host.cancelPrefetchesIfLoaded()
      metrics.prefetchesStarted = 0
      metrics.prefetchesClaimed = 0
    }

    var bakedData: Data? = nil
    var bakedFile = ""
    if let relPath = resolved.frameRelPath {
      let resolvedURL = directory.appendingPathComponent(relPath)
      bakedData = try? Data(contentsOf: resolvedURL, options: .mappedIfSafe)
      bakedFile = relPath
      if BakeManifestLogic.shouldFallbackToAppBaked(
        bakedDataMissing: bakedData == nil,
        manifestDataMissing: manifestData == nil,
        explicitScreen: screen,
        frameRelPath: relPath
      ) {
        let appBakedURL = directory.appendingPathComponent("app.baked")
        bakedData = try? Data(contentsOf: appBakedURL, options: .mappedIfSafe)
        bakedFile = "app.baked"
      }
    }
    metrics.bakedFrameFile = bakedData == nil ? "" : bakedFile

    loadBundle(baked: bakedData, bundle: bundleData, initialSize: initialSize, deferHermes: deferHermes)
  }

  private func startPrefetchesForManifest(
    manifestData: Data?,
    resolvedScreen: String?,
    resolvedParamsJson: String?
  ) {
    host.cancelPrefetchesIfLoaded()
    metrics.prefetchesStarted = 0
    metrics.prefetchesClaimed = 0
    guard let manifestData, !manifestData.isEmpty else { return }

    let keysPtr: UnsafeMutablePointer<CChar>? = manifestData.withUnsafeBytes { raw in
      guard let ptr = raw.baseAddress?.assumingMemoryBound(to: CChar.self) else { return nil }
      return Self.withOptionalCString(resolvedScreen) { scrPtr in
        bake_prefetch_input_keys_json(ptr, raw.count, scrPtr)
      }
    }
    guard let keysPtr else { return }
    let keysJson = String(cString: keysPtr)
    bake_core_string_free(keysPtr)

    guard let collected = BakeManifestLogic.collectPrefetchInputs(
      keysJson: keysJson,
      initialProps: initialProps,
      readStorage: { [host] key in host.readStorageScalar(key: key) }
    ) else { return }

    let propsJson = collected.propsJson
    let storageJson = collected.storageJson
    let allowHttp: UInt8 = allowHttpPrefetch ? 1 : 0

    let resolvedPtr: UnsafeMutablePointer<CChar>? = manifestData.withUnsafeBytes { raw in
      guard let ptr = raw.baseAddress?.assumingMemoryBound(to: CChar.self) else { return nil }
      return Self.withOptionalCString(resolvedScreen) { scrPtr in
        Self.withOptionalCString(resolvedParamsJson) { paramsPtr in
          Self.withOptionalCString(propsJson) { propsPtr in
            Self.withOptionalCString(storageJson) { storagePtr in
              bake_resolve_prefetches_json(
                ptr,
                raw.count,
                scrPtr,
                paramsPtr,
                propsPtr,
                storagePtr,
                allowHttp
              )
            }
          }
        }
      }
    }
    guard let resolvedPtr else { return }
    let resolvedJson = String(cString: resolvedPtr)
    bake_core_string_free(resolvedPtr)

    host.prefetchStore.onClaimed = { [weak self] count in
      guard let self else { return }
      self.metrics.prefetchesClaimed = count
      self.onMetricsUpdated?(self.metrics)
    }
    host.prefetchStore.onPersistStorage = { [weak self] key, val in
      self?.host.writeStorageScalar(key: key, value: val)
    }
    host.prefetchStore.startFromResolvedJson(
      resolvedJson,
      allowHttp: allowHttpPrefetch,
      onPrepareRequest: onPrepareRequest,
      onPrepare: onPreparePrefetch
    )
    metrics.prefetchesStarted = host.prefetchStore.startedCount
    metrics.prefetchesClaimed = host.prefetchStore.claimedCount
  }

  private static func resolveScreenFromManifest(
    manifestData: Data?,
    explicitScreen: String?,
    savedGroup: String?,
    explicitParamsJson: String?
  ) -> BakeResolvedManifestScreen {
    var screenBuf = [CChar](repeating: 0, count: 256)
    var groupBuf = [CChar](repeating: 0, count: 256)
    var frameBuf = [CChar](repeating: 0, count: 512)
    var paramsBuf = [CChar](repeating: 0, count: 16384)

    let rc: Int32 = withOptionalCString(explicitScreen) { expPtr in
      withOptionalCString(savedGroup) { grpPtr in
        withOptionalCString(explicitParamsJson) { paramsPtr in
          if let manifestData, !manifestData.isEmpty {
            return manifestData.withUnsafeBytes { raw -> Int32 in
              let ptr = raw.baseAddress?.assumingMemoryBound(to: CChar.self)
              return bake_resolve_screen(
                ptr,
                raw.count,
                expPtr,
                grpPtr,
                paramsPtr,
                &screenBuf,
                screenBuf.count,
                &groupBuf,
                groupBuf.count,
                &frameBuf,
                frameBuf.count,
                &paramsBuf,
                paramsBuf.count
              )
            }
          }
          return bake_resolve_screen(
            nil,
            0,
            expPtr,
            grpPtr,
            paramsPtr,
            &screenBuf,
            screenBuf.count,
            &groupBuf,
            groupBuf.count,
            &frameBuf,
            frameBuf.count,
            &paramsBuf,
            paramsBuf.count
          )
        }
      }
    }

    return BakeManifestLogic.buildResolvedScreenFromCResult(
      rc: rc,
      screen: String(cString: screenBuf),
      group: String(cString: groupBuf),
      frameRelPath: String(cString: frameBuf),
      paramsJson: String(cString: paramsBuf)
    )
  }

  static func withOptionalCString<R>(
    _ value: String?,
    _ body: (UnsafePointer<CChar>?) -> R
  ) -> R {
    if let value {
      return value.withCString { body($0) }
    }
    return body(nil)
  }

  /// Loads a Signal Engine bundle from explicit `app.hbc` and optional `frame.baked` file URLs.
  public func loadBundle(
    hbcURL: URL,
    bakedURL: URL? = nil,
    initialSize: CGSize? = nil,
    deferHermes: Bool = true
  ) {
    let dir = hbcURL.deletingLastPathComponent()
    bundleDirectory = dir
    host.bundleDirectory = dir
    BakeResourceLoader.registerBundleFonts(in: dir)

    guard let bundleData = try? Data(contentsOf: hbcURL, options: .mappedIfSafe) else { return }
    let bakedData = bakedURL.flatMap { try? Data(contentsOf: $0, options: .mappedIfSafe) }
    loadBundle(baked: bakedData, bundle: bundleData, initialSize: initialSize, deferHermes: deferHermes)
  }

  public func loadBundle(
    baked: Data?,
    bundle: Data,
    initialSize: CGSize? = nil,
    deferHermes: Bool = true
  ) {
    guard let doc else { return }
    pendingPreHermesEvents.removeAll()
    bundleInitialSize = initialSize
    #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
    connectDevServerFromEnvironmentIfNeeded()
    #endif
    let extHeader: UInt8 = (!fitsContent && !isContainerMounted && nearestViewController()?.navigationController != nil) ? 1 : 0
    let extTabBar: UInt8 = fitsContent ? 0 : 1
    bake_doc_set_external_chrome(doc, extHeader, extTabBar)
    syncEnvironment()
    if let dir = bundleDirectory {
      host.bundleDirectory = dir
      BakeResourceLoader.registerBundleFonts(in: dir)
    }

    let fallbackSize = CGSize(width: 390, height: 844)
    let rawSize = initialSize ?? (bounds.size.width > 0 ? bounds.size : fallbackSize)
    let effInsets = effectiveLayoutSafeInsets()
    appliedLayoutSafeInsets = effInsets
    let sz = BakeRootLayoutLogic.initialViewportSize(
      rawSize: rawSize,
      effectiveInsets: effInsets.bakeRootInsets,
      fitsContent: fitsContent,
      screenHeight: UIScreen.main.bounds.height
    )
    _ = syncEffectiveCssSafeInsets()
    viewportSize = sz
    bake_doc_set_viewport(doc, Float(sz.width), Float(sz.height))
    pendingBundle = bundle

    #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
    // With a dev server, app.css is the sheet a `css` frame replaces: it goes in first, and a
    // baked frame's own copy of it then adds nothing.
    if devClient != nil { loadBundleStylesheetIfNeeded() }
    #endif

    var bakedRc: Int32 = -1
    if let baked {
      let expectedId: UInt64 = bundle.withUnsafeBytes { raw -> UInt64 in
        guard let ptr = raw.baseAddress?.assumingMemoryBound(to: UInt8.self), raw.count >= 20 else { return 0 }
        return bake_compute_hbc_identity(ptr, raw.count)
      }
      bakedRc = baked.withUnsafeBytes { raw -> Int32 in
        guard let ptr = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return BAKE_BAKED_ERR_NULL_ARG }
        if let paramsJson = resolvedScreenParamsJson, !paramsJson.isEmpty {
          let pData = Data(paramsJson.utf8)
          return pData.withUnsafeBytes { pRaw -> Int32 in
            let pPtr = pRaw.baseAddress?.assumingMemoryBound(to: CChar.self)
            return bake_doc_load_baked_checked_with_params(doc, ptr, raw.count, expectedId, pPtr, pRaw.count)
          }
        }
        return bake_doc_load_baked_checked(doc, ptr, raw.count, expectedId)
      }
    }

    if bakedRc == BAKE_BAKED_OK {
      metrics.bakedLoaded = true
      let t0 = CFAbsoluteTimeGetCurrent()
      var stats = bake_commit_stats()
      bake_doc_commit(doc, Float(sz.width), Float(sz.height), &stats)
      let settled = settlePendingLayoutUpdates(doc: doc)
      metrics.firstCommitMs = (CFAbsoluteTimeGetCurrent() - t0) * 1000.0
      metrics.viewsBeforeHermes = host.viewsCreated
      metrics.lastLayoutMs = stats.layout_ms + settled.layout_ms
      metrics.lastHostCalls = stats.host_calls + settled.host_calls
      syncPostCommitChrome()
      if holdHydration {
        pendingDeferredHermes = false
        #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
        noteDevShown(phase: "baked")
        #endif
      } else if deferHermes {
        pendingDeferredHermes = true
        if window != nil && bounds.width > 0 {
          scheduleHermesAfterFirstFrame()
        } else {
          // Fallback for headless tests where the view is never attached to a UIWindow.
          let fallback = DispatchWorkItem { [weak self] in
            self?.startHermesIfNeeded()
          }
          deferredHermesFallback = fallback
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: fallback)
        }
      } else {
        startHermesIfNeeded()
      }
    } else {
      loadBundleStylesheetIfNeeded()
      startHermesIfNeeded()
    }
  }

  func loadBundleStylesheetIfNeeded() {
    guard !cssAutoLoaded, let doc, let dir = bundleDirectory else { return }
    let cssURL = dir.appendingPathComponent("app.css")
    guard let cssData = try? Data(contentsOf: cssURL), !cssData.isEmpty else { return }
    cssAutoLoaded = true
    // Keyed, so a dev `css` frame for `app.css` replaces it where it stands in the cascade.
    _ = cssData.withUnsafeBytes { raw -> Int32 in
      guard let base = raw.baseAddress?.assumingMemoryBound(to: CChar.self) else { return -1 }
      return "app.css".withCString { key in
        bake_doc_set_stylesheet(doc, key, strlen(key), base, raw.count)
      }
    }
  }

  func scheduleHermesAfterFirstFrame() {
    guard pendingDeferredHermes, !hermesStarted, window != nil, bounds.width > 0 else { return }
    pendingDeferredHermes = false
    deferredHermesFallback?.cancel()
    deferredHermesFallback = nil
    // Wait for the next display vsync after Frame 0 layout so CoreAnimation
    // commits and presents the baked screen before Hermes boots and adopts it.
    let link = BakeNativeDisplayLink(highRefreshRate: false) { [weak self] _ in
      guard let self else { return }
      self.deferredHermesDisplayLink?.invalidate()
      self.deferredHermesDisplayLink = nil
      if BakeImageView.activeEagerDecodes > 0 {
        let safety = DispatchWorkItem { [weak self] in
          self?.startHermesIfNeeded()
        }
        self.deferredHermesFallback = safety
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.04, execute: safety)
        BakeImageView.whenEagerDecodesIdle { [weak self] in
          DispatchQueue.main.async {
            self?.startHermesIfNeeded()
          }
        }
      } else {
        self.startHermesIfNeeded()
      }
    }
    deferredHermesDisplayLink = link
    link.add(to: .main, forMode: .common)
  }

  #if DEBUG
  /// Every view of the page with its frame in this view's coordinates (firstCommitShift).
  private func pageViewFrames() -> [(view: UIView, frame: CGRect)] {
    var out: [(view: UIView, frame: CGRect)] = []
    func walk(_ v: UIView) {
      for s in v.subviews {
        out.append((s, s.convert(s.bounds, to: self)))
        walk(s)
      }
    }
    walk(pageContentView)
    return out
  }
  #endif

  public func startHermesIfNeeded() {
    pendingDeferredHermes = false
    deferredHermesFallback?.cancel()
    deferredHermesFallback = nil
    deferredHermesDisplayLink?.invalidate()
    deferredHermesDisplayLink = nil
    guard !hermesStarted, let doc, let bundle = pendingBundle else { return }
    hermesStarted = true
    pendingBundle = nil

    if !metrics.bakedLoaded {
      loadBundleStylesheetIfNeeded()
    }

    let viewsBefore = host.viewsCreated
    #if DEBUG
    let framesBefore = metrics.bakedLoaded ? pageViewFrames() : []
    #endif
    let liveNodes = Int(bake_doc_live_node_count(doc))
    metrics.adoptedNodes = max(0, liveNodes - 1)

    let scale = Float(window?.screen.scale ?? UIScreen.main.scale)
    host.textScale = CGFloat(scale)
    var jsiEnv = host.makeJsiEnv()

    let t0 = CFAbsoluteTimeGetCurrent()
    let rt = bake_jsi_runtime_new(
      doc,
      &jsiEnv,
      Float(viewportSize.width),
      Float(jsViewportHeight(for: viewportSize.height)),
      scale
    )
    let t1 = CFAbsoluteTimeGetCurrent()
    runtime = rt

    var errBuf = [CChar](repeating: 0, count: 1024)
    if let rt {
      if let activeScreen = resolvedScreen, !activeScreen.isEmpty {
        activeScreen.withCString { sPtr in
          bake_jsi_set_screen(rt, sPtr)
        }
      }
      if let activeGroup = resolvedScreenGroup, !activeGroup.isEmpty {
        activeGroup.withCString { gPtr in
          bake_jsi_set_screen_group(rt, gPtr)
        }
      }
      if let paramsDict = BakeManifestLogic.decodeScreenParamsJson(resolvedScreenParamsJson) {
        let rawParams = BakeJsiValueCodec.toRaw(paramsDict)
        defer { bake_jsi_value_free(rawParams) }
        bake_jsi_set_screen_params(rt, rawParams)
      }
      injectBootstrapPrelude(rt: rt)
      let evaluated = bundle.withUnsafeBytes { raw -> Int32 in
        guard let ptr = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return -1 }
        return "app.hbc".withCString { urlPtr in
          bake_jsi_eval_bundle(rt, ptr, raw.count, urlPtr, &errBuf, errBuf.count)
        }
      }
      if evaluated != 0 {
        let thrown = String(cString: errBuf)
        let msg = "Uncaught " + (thrown.isEmpty ? "error while the bundle ran" : thrown)
        #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
        self.devClient?.send(BakeDevProtocol.console(level: 2, text: msg))
        #endif
        reportUncaughtError(msg)
      }
      _ = settlePendingLayoutUpdates(doc: doc)
    }
    let t2 = CFAbsoluteTimeGetCurrent()

    metrics.hermesCreateMs = (t1 - t0) * 1000.0
    metrics.evalMs = (t2 - t1) * 1000.0
    metrics.viewsCreatedOnAdopt = host.viewsCreated - viewsBefore
    metrics.prefetchesStarted = host.prefetchStartedCount
    metrics.prefetchesClaimed = host.prefetchClaimedCount
    host.schedulePrefetchGraceCleanupIfLoaded(after: 3.0)
    #if DEBUG
    if metrics.bakedLoaded {
      metrics.firstCommitShift = Double(framesBefore.reduce(CGFloat(0)) { shift, entry in
        let v = entry.view
        guard v.isDescendant(of: self) else { return shift }
        let now = v.convert(v.bounds, to: self)
        let b = entry.frame
        return max(shift, abs(now.minX - b.minX), abs(now.minY - b.minY), abs(now.maxX - b.maxX), abs(now.maxY - b.maxY))
      })
    }
    #endif

    if !pendingHostEvents.isEmpty {
      let queued = pendingHostEvents
      pendingHostEvents.removeAll()
      for (name, payload) in queued {
        sendHostEventValue(name, payload: payload)
      }
    }
    host.flushPendingCustomEvents()

    if !pendingPreHermesEvents.isEmpty {
      let queued = pendingPreHermesEvents
      pendingPreHermesEvents.removeAll()
      // Recheck after every dispatch. A previous tap may have changed the screen.
      for (target, type, payload, extra) in queued {
        guard runtime != nil, host.handlerBinding(target.node) === target else { continue }
        _ = host.onDispatchEventFlags?(target.node, type, payload, extra)
      }
    }

    let isBackground = (window?.windowScene?.activationState == .background)
      || (UIApplication.shared.applicationState == .background)
    if isBackground {
      sendVisibility("hidden")
    }
    emitVisualViewportIfChanged()

    syncPostCommitChrome()
    notifyJsViewportChange()
    #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
    noteDevShown(phase: "hydrated")
    #endif
    onHydrated?(metrics)
  }

  #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
  /// Connects this root to `bake dev` at `address` (`host:port`), which then sends it stylesheet
  /// and JS updates and full reloads (`BakeDevClient`). `build` is the number of the build this
  /// root loads. Returns false when `address` is not an address.
  @discardableResult
  func connectDevServer(_ address: String, build: UInt32 = 0) -> Bool {
    let client = BakeDevClient(address: address, build: build, onFrame: { [weak self] frame in
      self?.applyDevFrame(frame)
    })
    guard let client else { return false }
    devClient?.close()
    devClient = client
    devBuild = build
    if let devShown { client.send(devShown) }
    return true
  }

  /// An app started with `BAKE_DEV_SERVER` in its environment connects to that dev server.
  private func connectDevServerFromEnvironmentIfNeeded() {
    guard devClient == nil else { return }
    let env = ProcessInfo.processInfo.environment
    guard let address = env["BAKE_DEV_SERVER"], !address.isEmpty else { return }
    // Without `BAKE_DEV_BUILD`, the build is the name of its directory (`.bake/dev/<n>`).
    let named = env["BAKE_DEV_BUILD"].flatMap { UInt32($0) }
    let build = named ?? bundleDirectory.flatMap { UInt32($0.lastPathComponent) } ?? 0
    if !connectDevServer(address, build: build) {
      NSLog("[BakeNative] BAKE_DEV_SERVER is not host:port: %@", address)
    }
  }

  /// The current build is on screen in `phase` (`baked` or `hydrated`): says so to the dev server.
  private func noteDevShown(phase: String, ms: Double? = nil) {
    guard !devReloading else { return }
    let sinceCreated = (CFAbsoluteTimeGetCurrent() - createdAt) * 1000.0
    let frame = BakeDevProtocol.shown(build: devBuild, ms: ms ?? sinceCreated, phase: phase)
    devShown = frame
    devClient?.send(frame)
  }

  private func commitForDev() {
    guard let doc, viewportSize.width > 0, viewportSize.height > 0 else { return }
    var stats = bake_commit_stats()
    bake_doc_commit(doc, Float(viewportSize.width), Float(viewportSize.height), &stats)
    let settled = settlePendingLayoutUpdates(doc: doc)
    metrics.lastLayoutMs = stats.layout_ms + settled.layout_ms
    metrics.lastHostCalls = stats.host_calls + settled.host_calls
    syncPostCommitChrome()
  }

  /// Applies one frame from the dev server and answers it.
  private func applyDevFrame(_ frame: BakeDevFrame) {
    guard let client = devClient, let doc else { return }
    let t0 = CFAbsoluteTimeGetCurrent()
    func ms() -> Double { (CFAbsoluteTimeGetCurrent() - t0) * 1000.0 }
    switch frame {
    case let .css(seq, key, css):
      key.withCString { keyPtr in
        css.withCString { cssPtr in
          _ = bake_doc_set_stylesheet(doc, keyPtr, strlen(keyPtr), cssPtr, strlen(cssPtr))
        }
      }
      commitForDev()
      client.send(BakeDevProtocol.applied(seq: seq, level: 0, ms: ms()))

    case let .js(seq, _, bytes):
      guard let rt = runtime else {
        // The patch is for a runtime that is not there yet: the bundle it starts from is the
        // old one, so only a reload brings this root to the new build.
        client.send(BakeDevProtocol.error(seq: seq, message: "the JS runtime has not started", needsReload: true))
        return
      }
      var errBuf = [CChar](repeating: 0, count: 4096)
      let rc: Int32 = bytes.withUnsafeBytes { raw -> Int32 in
        guard let ptr = raw.baseAddress?.assumingMemoryBound(to: UInt8.self) else { return -1 }
        return "hmr-\(seq).hbc".withCString { urlPtr in
          bake_jsi_eval_bundle(rt, ptr, raw.count, urlPtr, &errBuf, errBuf.count)
        }
      }
      // What the patch did is in the document, also when it threw part of the way: show it.
      commitForDev()
      guard rc == 0 else {
        let thrown = String(cString: errBuf)
        client.send(BakeDevProtocol.jsError(seq: seq, message: thrown.isEmpty ? "the update failed" : thrown))
        return
      }
      // The HMR runtime leaves the level it applied (1 a boundary took it, 2 the root rendered
      // again); a patch that does not say is a level 1.
      let left = "__bakeHmrLastLevel".withCString { bake_jsi_take_global_number(rt, $0, 1) }
      let level = (0.0...3.0).contains(left) ? Int(left) : 1
      client.send(BakeDevProtocol.applied(seq: seq, level: level, ms: ms()))

    case let .reload(seq, build, dir):
      let directory = URL(fileURLWithPath: dir, isDirectory: true)
      let hasBundle = ["app.hbc", "app.js"].contains { name in
        FileManager.default.fileExists(atPath: directory.appendingPathComponent(name).path)
      }
      guard hasBundle else {
        client.send(BakeDevProtocol.error(seq: seq, message: "no app.hbc or app.js in \(dir)", needsReload: false))
        return
      }
      devReloading = true
      resetDocument()
      loadBundle(
        at: directory,
        screen: bundleScreen,
        params: bundleParams,
        initialSize: bounds.width > 0 ? nil : bundleInitialSize,
        deferHermes: false
      )
      devReloading = false
      devBuild = build
      client.build = build
      let took = ms()
      client.send(BakeDevProtocol.applied(seq: seq, level: 3, ms: took))
      noteDevShown(phase: hermesStarted ? "hydrated" : "baked", ms: took)

    case .restart:
      client.close()
      devClient = nil
      exit(0)
    }
  }
  #endif
}
#endif
