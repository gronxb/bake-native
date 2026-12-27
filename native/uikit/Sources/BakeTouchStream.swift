#if canImport(UIKit)
import CBakeNativeRust
import UIKit

/// The primary touch of one root. The core decides when a press shows. This tells it the time and the
/// facts, sets the one wake-up it asks for, commits, and then sends the press events.
@MainActor
final class BakeTouchStream {
  /// `DocCore::touch_step`: what the core cannot know about a touch that lands.
  struct Facts: OptionSet {
    let rawValue: UInt8
    static let mouse = Facts(rawValue: 1 << 0)
    static let stoppedScroll = Facts(rawValue: 1 << 1)
    static let hostScrolls = Facts(rawValue: 1 << 2)
  }

  private struct Reply: OptionSet {
    let rawValue: UInt32
    static let commit = Reply(rawValue: 1 << 0)
    static let pressOut = Reply(rawValue: 1 << 2)
    static let pressIn = Reply(rawValue: 1 << 3)
    static let pressOutside = Reply(rawValue: 1 << 4)
  }

  private enum Step { static let cancel: UInt8 = 0, lift: UInt8 = 4, wake: UInt8 = 5 }

  weak var root: BakeNativeRootView?
  private var wake: Timer?
  private var place: BakePointerPlace?
  private var facts: Facts = []
  private var downMs: UInt64 = 0
  /// Only a touch relay carries this value to bake_jsi_dispatch_event.
  var relayPayload: Double { touching ? -1 - Double(downMs) : 0 }
  /// Milliseconds since the start of the device, as `UITouch.timestamp`. Replaceable for tests.
  var clock: @MainActor () -> UInt64 = { UInt64(ProcessInfo.processInfo.systemUptime * 1000) }
  var waits: Bool { wake != nil }
  /// A finger is down in this root, on its page or in one of its presentations.
  private(set) var touching = false

  func down(at point: CGPoint, surface: BakeNativeRootView.PressSurface, facts: Facts, place: BakePointerPlace?) {
    touching = true
    self.place = place
    self.facts = facts
    downMs = clock()
    run(surface.rawValue, at: point, now: downMs)
  }

  func lift(at point: CGPoint) {
    touching = false
    run(Step.lift, at: point, now: clock())
  }

  func cancel() {
    touching = false
    run(Step.cancel, at: .zero, now: clock())
  }

  func wakeUp() { run(Step.wake, at: .zero, now: clock()) }

  /// The document goes away: no wake-up and no event may follow.
  func close() {
    wake?.invalidate()
    wake = nil
    touching = false
    place = nil
  }

  private func run(_ step: UInt8, at point: CGPoint, now: UInt64) {
    wake?.invalidate()
    wake = nil
    guard let root, let doc = root.doc else { return }
    var target: UInt64 = 0
    let result = doc.use { core in
      bake_native_doc_touch(core, Float(point.x), Float(point.y), step, facts.rawValue, now, &target)
    }
    let reply = Reply(rawValue: result & 0xff)
    let delay = result >> 8
    if delay > 0 {
      let timer = Timer(timeInterval: Double(delay) / 1000, repeats: false) { [weak self] _ in
        MainActor.assumeIsolated { self?.wakeUp() }
      }
      // A run loop that tracks a touch runs only the common modes' timers.
      RunLoop.main.add(timer, forMode: .common)
      wake = timer
    }
    if reply.contains(.commit) { root.commitActivePress(doc) }
    let heldMs = Double(now &- downMs)
    if reply.contains(.pressOut) { send("pressout", heldMs, buttons: 0, now, target, doc) }
    if reply.contains(.pressIn) { send("pressin", heldMs, buttons: 1, now, target, doc) }
    if reply.contains(.pressOutside) { send("pressoutside", 0, buttons: nil, now, target, doc) }
  }

  /// A listener can remove any node or close the root, so each event looks its target up again.
  private func send(_ type: String, _ value: Double, buttons: Int?, _ now: UInt64, _ target: UInt64, _ doc: BakeDocument) {
    guard let root, root.doc === doc,
          let node = doc.use({ core in bake_native_doc_node_by_id(core, target) }) else { return }
    let extra = buttons.flatMap { buttons in
      place?.payload(
        pointerId: 0, buttons: buttons, pointerType: facts.contains(.mouse) ? "mouse" : "touch", tsMs: Double(now)
      )
    }
    root.host.onDispatchEvent?(node, type, value, extra)
  }
}
#endif
