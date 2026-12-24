#if canImport(UIKit)
import CBakeNativeRust
import Foundation
import QuartzCore
import UIKit

extension BakeNativeRootView {
  // Each view has a separate Hermes runtime. Publish eligibility before
  // module evaluation and on sibling changes, never on the commit path.
  private static let runningRoots = NSHashTable<BakeNativeRootView>.weakObjects()

  func updateAppRootBinding() {
    let roots = Self.runningRoots
    if runtime != nil { roots.add(self) } else { roots.remove(self) }
    let running = roots.allObjects
    for root in running {
      guard let rt = root.runtime else { continue }
      let value = BakeJsiValueCodec.toRaw(root.isAppRoot && running.count == 1)
      defer { bake_jsi_value_free(value) }
      "__bakeHasAppRoot".withCString { name in rt.use { js in bake_jsi_set_global(js, name, value) } }
    }
  }

  func updateRootVisibility() {
    sendVisibility(isHidden || detachedFromWindow || lifecycleBackground ? "hidden" : "visible")
  }

  private func setBackground(_ background: Bool) {
    lifecycleBackground = background
    updateRootVisibility()
  }

  func registerEngineNotificationObservers() {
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
        self?.handleKeyboardFrameChange(
          kbScreenRect: kbRect,
          duration: duration,
          curve: curve,
          forceVisible: kbRect.height > 0.5
        )
      }
    }
    keyboardHideObserver = NotificationCenter.default.addObserver(
      forName: UIResponder.keyboardWillHideNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      let kbRect = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
      let duration = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double
      MainActor.assumeIsolated {
        self?.handleKeyboardWillHide(kbScreenRect: kbRect, duration: duration)
      }
    }

    let appBgObs = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.setBackground(true)
      }
    }
    let appFgObs = NotificationCenter.default.addObserver(
      forName: UIApplication.willEnterForegroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        self?.setBackground(false)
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
        self.setBackground(true)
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
        self.setBackground(false)
      }
    }
    let appResignObs = NotificationCenter.default.addObserver(
      forName: UIApplication.willResignActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, self.lastVisibilitySent == "visible" else { return }
        self.sendHostEventValue("__bakeAppState", payload: "inactive")
      }
    }
    let appActiveObs = NotificationCenter.default.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, self.lastVisibilitySent == "visible" else { return }
        self.sendHostEventValue("__bakeAppState", payload: "active")
      }
    }
    visibilityObservers = [appBgObs, appFgObs, sceneBgObs, sceneFgObs, appResignObs, appActiveObs]
  }

  #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
  /// Empties this root for another bundle: the mounted document ends (`releaseDocument`) and an
  /// empty one starts on the same views. The root's observers and its window stay.
  func resetDocument() {
    screenStack?.removeTabs()
    endEditing(true)
    uncaughtErrors.removeAll()
    uncaughtErrorPanel?.removeFromSuperview()
    uncaughtErrorPanel = nil
    releaseDocument()
    hermesStarted = false
    cssAutoLoaded = false
    pendingBundle = nil
    pendingHostEvents.removeAll()
    pendingPreHermesEvents.removeAll()
    metrics = BakeNativeMetrics()
    measuredContentHeight = 0
    hoverPointerNode = nil
    lastDispatchedScrollX = -.greatestFiniteMagnitude
    lastDispatchedScrollY = -.greatestFiniteMagnitude
    devShown = nil
    let inset = pageScrollView.adjustedContentInset
    pageScrollView.setContentOffset(CGPoint(x: -inset.left, y: -inset.top), animated: false)
    // The new document has been told nothing yet: the environment and the safe area go again.
    lastEnvDark = nil
    lastEnvScale = 0
    lastEnvRtl = 255
    lastEnvFontScale = 0
    createDocument()
    if hasExplicitSafeAreaInsets, let doc {
      let insets = lastReportedCssSafeInsets
      doc.use { core in bake_native_doc_set_root_insets(core, Float(insets.top), Float(insets.right), Float(insets.bottom), Float(insets.left)) }
    } else {
      lastReportedCssSafeInsets = .zero
    }
  }
  #endif

  public func destroy() {
    // What ends here calls the app: a subscription, a module, a view that loses the focus. It can call `destroy()` again.
    guard !destroying else { return }
    destroying = true
    defer { destroying = false }
    screenStack?.removeTabs()
    pendingMount = nil
    #if (DEBUG || targetEnvironment(simulator)) && canImport(Network)
    devClient?.close()
    devClient = nil
    #endif
    restoreNavigationChrome(animated: false)
    keyboardLink?.invalidate()
    keyboardLink = nil
    keyboardGeometryObservations.removeAll()
    keyboardMotion.removeFromSuperview()
    if let obs = keyboardChangeObserver {
      NotificationCenter.default.removeObserver(obs)
      keyboardChangeObserver = nil
    }
    if let obs = keyboardShowObserver {
      NotificationCenter.default.removeObserver(obs)
      keyboardShowObserver = nil
    }
    if let obs = keyboardHideObserver {
      NotificationCenter.default.removeObserver(obs)
      keyboardHideObserver = nil
    }
    for obs in visibilityObservers {
      NotificationCenter.default.removeObserver(obs)
    }
    visibilityObservers.removeAll()
    if let token = linkingToken {
      BakeNativeLinking.unsubscribe(token)
      linkingToken = nil
    }
    releaseDocument()
  }
}
#endif
