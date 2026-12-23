import BakeNativeKit
import UIKit

/// Probe for #711, not for a release. `flingprobe://page`, `nested`, `list` or `host` opens one page
/// of tests/fling-probe. The label `log` says what every touch did and where the content was.
@MainActor final class Log {
  static let label = UILabel()
  static var lines: [String] = []
  static func add(_ line: String) {
    lines.append(line)
    label.accessibilityLabel = lines.joined(separator: "\n")
  }
}

@MainActor final class FrameTarget: NSObject {
  let run: () -> Void
  init(_ run: @escaping () -> Void) { self.run = run }
  @objc func fire() { run() }
}

final class ProbeWindow: UIWindow {
  var onDown: ((TimeInterval) -> Void)?
  override func sendEvent(_ event: UIEvent) {
    if event.type == .touches, let touch = event.allTouches?.first(where: { $0.phase == .began }) {
      onDown?(touch.timestamp)
    }
    super.sendEvent(event)
  }
}

final class ProbeController: UIViewController {
  private let name: String
  private let root = BakeNativeRootView()
  private var outer: UIScrollView?
  private var link: CADisplayLink?
  private var loaded = false
  private var frames: [Int] = []
  private var movedAt: TimeInterval = 0
  private var moves = 0

  init(_ name: String) {
    self.name = name
    super.init(nibName: nil, bundle: nil)
  }
  required init?(coder: NSCoder) { nil }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    root.onJsLog = { _, text in
      guard text.contains("PROBE ") else { return }
      Log.add("\(Int(ProcessInfo.processInfo.systemUptime * 1000)) \(text)")
    }
    if name == "host" {
      // The root is as tall as its content, so only the app's own scroll view scrolls.
      let scroll = UIScrollView()
      scroll.addSubview(root)
      view.addSubview(scroll)
      outer = scroll
    } else {
      view.addSubview(root)
    }
    Log.label.isAccessibilityElement = true
    Log.label.accessibilityIdentifier = "log"
    view.addSubview(Log.label)
    link = CADisplayLink(target: FrameTarget { [weak self] in self?.frame() }, selector: #selector(FrameTarget.fire))
    link?.add(to: .main, forMode: .common)
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    guard !loaded, view.bounds.width > 0 else { return }
    loaded = true
    Log.label.frame = CGRect(x: 0, y: view.safeAreaInsets.top, width: 20, height: 20)
    if let outer {
      outer.frame = view.bounds
      outer.contentSize = CGSize(width: view.bounds.width, height: 8120)
      root.frame = CGRect(x: 32, y: 60, width: 280, height: 8000)
    } else {
      root.frame = view.bounds
    }
    let folder = name == "host" ? "page" : name
    guard let dir = Bundle.main.url(forResource: "Bundles/\(folder)", withExtension: nil) else {
      Log.add("NO BUNDLE \(folder)")
      return
    }
    root.loadBundle(at: dir, initialSize: root.bounds.size)
    Log.add("LOADED case=\(name) size=\(Int(view.bounds.width))x\(Int(view.bounds.height))")
    (view.window as? ProbeWindow)?.onDown = { [weak self] at in self?.down(at) }
  }

  private func frame() {
    let y = position(view)
    if let last = frames.last, last != y {
      moves += 1
      movedAt = ProcessInfo.processInfo.systemUptime
    }
    frames.append(y)
    if frames.count > 3 { frames.removeFirst() }
  }

  private func down(_ at: TimeInterval) {
    let still = Int((at - movedAt) * 1000)
    Log.add("\(Int(at * 1000)) DOWN y=\(position(view)) frames=\(frames.map(String.init).joined(separator: ",")) still=\(still) moves=\(moves)")
    moves = 0
  }

  /// How far everything here has scrolled, in thirds of a point, the pixels of the screen.
  private func position(_ view: UIView) -> Int {
    let own = (view as? UIScrollView).map { Int(($0.contentOffset.y * 3).rounded()) } ?? 0
    return view.subviews.reduce(own) { $0 + position($1) }
  }
}

@main final class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  func application(_: UIApplication, didFinishLaunchingWithOptions _: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    let window = ProbeWindow(frame: UIScreen.main.bounds)
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    self.window = window
    return true
  }
  func application(_: UIApplication, open url: URL, options _: [UIApplication.OpenURLOptionsKey: Any]) -> Bool {
    Log.lines = []
    window?.rootViewController = ProbeController(url.host ?? "page")
    return true
  }
}
