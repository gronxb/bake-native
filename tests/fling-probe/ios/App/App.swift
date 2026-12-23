import BakeNativeKit
import UIKit

/// Probe for #711, not for a release. `flingprobe://page`, `nested`, `list`, `octane` opens one page of
/// tests/fling-probe. In a scroll view of the app: `host` (fitsContent, as the docs say), `hostpage`
/// (without it) and `button` (plain UIButtons, no root: what iOS itself does). The label `log` says what every touch did and where the content was.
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
  var onDown: ((UITouch) -> Void)?
  var onLookup: (() -> Void)?
  var onEveryLookup: ((UIEvent) -> Void)?
  private var looked: TimeInterval = 0
  /// UIKit looks the touched view up before it sends the touch, more than once.
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    if let event, event.type == .touches { onEveryLookup?(event) }
    if let event, event.type == .touches, event.timestamp != looked {
      looked = event.timestamp
      onLookup?()
    }
    return super.hitTest(point, with: event)
  }
  override func sendEvent(_ event: UIEvent) {
    if event.type == .touches, let touch = event.allTouches?.first(where: { $0.phase == .began }) {
      onDown?(touch)
    }
    super.sendEvent(event)
  }
}

/// Asked about each touch where BakeActivePressGesture is asked. Takes none.
final class AskRecognizer: UIGestureRecognizer, UIGestureRecognizerDelegate {
  var onAsk: ((UITouch) -> Void)?
  func gestureRecognizer(_: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    onAsk?(touch)
    return false
  }
}

/// The reference: a system button with the same events.
final class ProbeButton: UIButton {
  override var isHighlighted: Bool {
    didSet { if oldValue != isHighlighted { say(isHighlighted ? "lookOn" : "lookOff") } }
  }
  func say(_ event: String) {
    Log.add("\(Int(ProcessInfo.processInfo.systemUptime * 1000)) PROBE \(event) row=\(tag)")
  }
  func listen() {
    addAction(UIAction { [weak self] _ in self?.say("onPressIn") }, for: .touchDown)
    addAction(UIAction { [weak self] _ in self?.say("onPressOut") }, for: [.touchUpInside, .touchUpOutside, .touchCancel])
    addAction(UIAction { [weak self] _ in self?.say("onPress") }, for: .touchUpInside)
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
    if ["host", "hostpage", "button"].contains(name) {
      let scroll = UIScrollView()
      if name == "button" {
        for row in 0 ..< 80 {
          let button = ProbeButton(type: .custom)
          button.tag = row
          button.setTitle("Button \(row)", for: .normal)
          button.setTitleColor(.black, for: .normal)
          button.backgroundColor = row % 2 == 0 ? .white : .systemGray5
          button.frame = CGRect(x: 32, y: 60 + row * 100, width: 280, height: 100)
          button.listen()
          scroll.addSubview(button)
        }
      } else {
        root.fitsContent = name == "host"
        scroll.addSubview(root)
      }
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
    if name == "button" {
      ready()
      return
    }
    let folder = name.hasPrefix("host") ? "page" : name
    guard let dir = Bundle.main.url(forResource: "Bundles/\(folder)", withExtension: nil) else {
      Log.add("NO BUNDLE \(folder)")
      return
    }
    root.loadBundle(at: dir, initialSize: root.bounds.size)
    ready()
  }

  private func ready() {
    Log.add("LOADED case=\(name) size=\(Int(view.bounds.width))x\(Int(view.bounds.height))")
    let window = view.window as? ProbeWindow
    window?.onLookup = { [weak self] in
      guard let self else { return }
      self.beforeTouch = self.lastFrame.map { "  SCROLL lastframe \($0)" } + self.scrollers().map { "  SCROLL lookup \($0)" }
    }
    window?.onDown = { [weak self] touch in self?.down(touch) }
    window?.onEveryLookup = { [weak self] event in
      guard let self else { return }
      let moving = self.scrollers().contains { $0.contains("decel=true") }
      self.looks.append("\(event.timestamp)/\(moving ? "moving" : "still")/\(event.allTouches?.count ?? 0)")
    }
    window?.gestureRecognizers?.filter { $0 is AskRecognizer }.forEach { window?.removeGestureRecognizer($0) }
    let ask = AskRecognizer()
    ask.delegate = ask
    ask.onAsk = { [weak self] touch in
      guard let self else { return }
      let moving = self.scrollers().contains { $0.contains("decel=true") }
      Log.add("  MATCH ask=\(touch.timestamp)/\(moving ? "moving" : "still") looks=\(self.looks.joined(separator: ","))")
      self.looks = []
    }
    window?.addGestureRecognizer(ask)
  }

  private var lastFrame: [String] = []
  private var beforeTouch: [String] = []
  private var after = 0
  private var looks: [String] = []

  /// Every scroll view in the window: where it is, how far it can go, what it does.
  private func scrollers() -> [String] {
    var out: [String] = []
    func walk(_ v: UIView) {
      if let s = v as? UIScrollView {
        let i = s.adjustedContentInset
        let top = -i.top
        let end = max(top, s.contentSize.height + i.bottom - s.bounds.height)
        out.append(
          "\(type(of: s)) y=\(String(format: "%.1f", s.contentOffset.y)) of \(Int(top))...\(Int(end)) h=\(Int(s.bounds.height))"
            + " content=\(Int(s.contentSize.height)) drag=\(s.isDragging) decel=\(s.isDecelerating) track=\(s.isTracking)"
            + " enabled=\(s.isScrollEnabled) safeTop=\(Int(s.superview?.safeAreaInsets.top ?? -1))"
        )
      }
      v.subviews.forEach(walk)
    }
    walk(view)
    return out
  }

  private func frame() {
    let y = position(view)
    if let last = frames.last, last != y {
      moves += 1
      movedAt = ProcessInfo.processInfo.systemUptime
    }
    frames.append(y)
    if frames.count > 3 { frames.removeFirst() }
    lastFrame = scrollers()
    if after > 0 {
      after -= 1
      if after % 4 == 0 { lastFrame.forEach { Log.add("  SCROLL after \($0)") } }
    }
  }

  private func down(_ touch: UITouch) {
    let at = touch.timestamp
    let still = Int((at - movedAt) * 1000)
    Log.add("\(Int(at * 1000)) DOWN y=\(position(view)) frames=\(frames.map(String.init).joined(separator: ",")) still=\(still) moves=\(moves)")
    moves = 0
    beforeTouch.forEach { Log.add($0) }
    scrollers().forEach { Log.add("  SCROLL down \($0)") }
    Log.add("  HIT \(touch.view.map { String(describing: type(of: $0)) } ?? "nothing")")
    after = 12
  }

  /// How far everything here has scrolled, in thirds of a point, the pixels of the screen.
  private func position(_ view: UIView) -> Int {
    let own = (view as? UIScrollView).map { Int(($0.contentOffset.y * 3).rounded()) } ?? 0
    return view.subviews.reduce(own) { $0 + position($1) }
  }
}

@main final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(
    _: UIApplication, configurationForConnecting session: UISceneSession, options _: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
    configuration.delegateClass = SceneDelegate.self
    return configuration
  }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  func scene(_ scene: UIScene, willConnectTo _: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let window = ProbeWindow(windowScene: scene)
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    self.window = window
    show(options.urlContexts)
  }
  func scene(_: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) { show(contexts) }
  private func show(_ contexts: Set<UIOpenURLContext>) {
    guard let url = contexts.first?.url else { return }
    Log.lines = []
    window?.rootViewController = ProbeController(url.host ?? "page")
  }
}
