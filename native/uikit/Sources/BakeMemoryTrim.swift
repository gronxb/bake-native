#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// Gives each root that needs it a trim when memory is short. A trim collects garbage on the main thread, so each root
/// gets a task of its own, and a root for which the moment is bad is asked again in the next frame. Keeps no root alive.
@MainActor
final class BakeMemoryTrim {
  private final class Request {
    weak var root: BakeNativeRootView?
    /// Only as long as nobody sees the root.
    var onlyWhileHidden: Bool
    init(_ root: BakeNativeRootView, _ onlyWhileHidden: Bool) {
      self.root = root
      self.onlyWhileHidden = onlyWhileHidden
    }
  }

  static let shared = BakeMemoryTrim()

  private var waiting: [Request] = []
  /// Counts the steps. One that was replaced does nothing.
  private var turn = 0
  private var posted = false
  private var waitsForFrame = false
  private var frame: BakeNativeDisplayLink?

  /// False when the moment is bad. Replaceable, as the two below, for tests.
  var trim: @MainActor (BakeNativeRootView) -> Bool = { $0.trimNow() }
  var soon: @MainActor (@escaping @MainActor () -> Void) -> Void = { step in DispatchQueue.main.async { step() } }
  /// Nil: the next frame of the screen.
  var nextFrame: (@MainActor (@escaping @MainActor () -> Void) -> Void)?

  /// A second request before the trim changes nothing, except that a real warning also trims a root that is shown again,
  /// and that nothing waits for a frame any more: in the background none comes.
  func want(_ root: BakeNativeRootView, onlyWhileHidden: Bool) {
    if let request = waiting.first(where: { $0.root === root }) {
      request.onlyWhileHidden = request.onlyWhileHidden && onlyWhileHidden
    } else {
      waiting.append(Request(root, onlyWhileHidden))
    }
    if !posted || waitsForFrame { post(inNextFrame: false) }
  }

  /// The user is back: a pause would be seen now, and nothing is short.
  func shown(_ root: BakeNativeRootView) {
    waiting.removeAll { $0.root === root && $0.onlyWhileHidden }
  }

  private func step(_ asked: Int) {
    guard posted, asked == turn else { return }
    posted = false
    endFrame()
    waiting.removeAll { $0.root == nil }
    let done = waiting.first { request in
      guard let root = request.root else { return true }
      return trim(root)
    }
    if let done { waiting.removeAll { $0 === done } }
    if !waiting.isEmpty, !posted { post(inNextFrame: done == nil) }
  }

  private func post(inNextFrame: Bool) {
    endFrame()
    posted = true
    waitsForFrame = inNextFrame
    self.turn += 1
    let turn = self.turn
    if !inNextFrame {
      soon { [weak self] in self?.step(turn) }
    } else if let nextFrame {
      nextFrame { [weak self] in self?.step(turn) }
    } else {
      let link = BakeNativeDisplayLink { [weak self] _ in self?.step(turn) }
      link.add()
      frame = link
    }
  }

  private func endFrame() {
    frame?.invalidate()
    frame = nil
  }
}

extension BakeNativeRootView {
  /// `bake_jsi_trim_memory`: what the user does with the page. The run loop has a mode of its own while any scroll
  /// view of the app is dragged or still moves.
  func trimScreen(scrolling: Bool = RunLoop.main.currentMode == .tracking) -> UInt8 {
    if lifecycleBackground || detachedFromWindow || isHidden { return 0 }
    return touchStream.touching || scrolling ? 2 : 1
  }

  /// False when this is a bad moment, or when a function further out uses the document.
  func trimNow() -> Bool {
    guard let doc else { return true }
    guard doc.uses == 0 else { return false }
    _ = doc.use { core in bake_native_doc_drain_release_queue(core) }
    guard let runtime else { return true }
    let screen = trimScreen()
    guard runtime.use({ js in bake_jsi_trim_memory(js, screen) }) != 0 else { return false }
    _ = doc.use { core in bake_native_doc_drain_release_queue(core) }
    return true
  }
}
#endif
