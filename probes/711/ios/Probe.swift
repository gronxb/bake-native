// #711 probe. Is a UIScrollView still `isDecelerating` when UIKit asks hitTest for the touch that
// stops it, and what happens to the content below if hitTest answers with the scroll view?
// Panes, top to bottom:
//   A plain      a UIScrollView that only logs
//   B taking     hitTest answers `self` while it decelerates
//   C host       a plain outer UIScrollView around a small, offset root. The root answers with
//                itself while an outer scroll view decelerates
// The low friction only makes the coasting last long enough for a second, separate gesture.
import UIKit
import UIKit.UIGestureRecognizerSubclass

@MainActor final class Log {
  static let label = UILabel()
  static var lines: [String] = []
  static func add(_ line: String) {
    let text = String(format: "%.3f %@", ProcessInfo.processInfo.systemUptime, line)
    print("P711 \(text)")
    lines.append(line)
    label.text = lines.suffix(9).joined(separator: "\n")
    label.accessibilityLabel = lines.suffix(40).joined(separator: " | ")
  }
}

@MainActor func coasting(above view: UIView?) -> String {
  var out: [String] = []
  var current = view
  while let v = current {
    if let s = v as? UIScrollView {
      out.append("\(s.accessibilityIdentifier ?? "?"):dec=\(s.isDecelerating) trk=\(s.isTracking) drg=\(s.isDragging)")
    }
    current = v.superview
  }
  return out.joined(separator: " ")
}

final class Pane: UIScrollView {
  var takes = false
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    guard hit != nil else { return nil }
    Log.add("hitTest \(coasting(above: self)) event=\(event?.type.rawValue ?? -1) touches=\(event?.allTouches?.count ?? 0)")
    return takes && isDecelerating ? self : hit
  }
  override func touchesShouldBegin(_ touches: Set<UITouch>, with event: UIEvent?, in view: UIView) -> Bool {
    Log.add("touchesShouldBegin \(coasting(above: self))")
    return super.touchesShouldBegin(touches, with: event, in: view)
  }
}

final class Root: UIView {
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    guard hit != nil else { return nil }
    var current = superview
    while let v = current {
      if let s = v as? UIScrollView, s.isDecelerating {
        Log.add("root takes \(coasting(above: self))")
        return self
      }
      current = v.superview
    }
    return hit
  }
}

/// As BakeActivePressGesture: watches and never recognizes.
final class Watcher: UIGestureRecognizer, UIGestureRecognizerDelegate {
  let name711: String
  init(_ name: String) {
    name711 = name
    super.init(target: nil, action: nil)
    cancelsTouchesInView = false
    delegate = self
  }
  override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }
  func gestureRecognizer(_ g: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    Log.add("shouldReceive \(name711) in=\(type(of: touch.view!)) \(coasting(above: touch.view))")
    return true
  }
  override func touchesBegan(_ t: Set<UITouch>, with e: UIEvent) { Log.add("began \(name711) \(coasting(above: view))") }
  override func touchesEnded(_ t: Set<UITouch>, with e: UIEvent) { Log.add("ended \(name711)"); state = .failed }
  override func touchesCancelled(_ t: Set<UITouch>, with e: UIEvent) { Log.add("cancelled \(name711)"); state = .failed }
}

final class ProbeController: UIViewController, UIScrollViewDelegate {
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    view.accessibilityIdentifier = "probe"
    Log.label.numberOfLines = 0
    Log.label.font = .monospacedSystemFont(ofSize: 8, weight: .regular)
    Log.label.isAccessibilityElement = true
    Log.label.accessibilityIdentifier = "log"
    view.addSubview(Log.label)
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    guard view.subviews.count == 1 else { return }
    let top = view.safeAreaInsets.top
    Log.label.frame = CGRect(x: 4, y: top, width: view.bounds.width - 8, height: 120)
    let height = (view.bounds.height - top - 130) / 3
    for (index, name) in ["A", "B", "C"].enumerated() {
      let pane = Pane(frame: CGRect(x: 0, y: top + 125 + CGFloat(index) * height, width: view.bounds.width, height: height - 6))
      pane.accessibilityIdentifier = name
      pane.takes = name == "B"
      pane.delegate = self
      pane.decelerationRate = UIScrollView.DecelerationRate(rawValue: 0.9995)
      pane.backgroundColor = .secondarySystemBackground
      let size = CGSize(width: view.bounds.width, height: 400_000)
      pane.contentSize = size
      let content: UIView = name == "C" ? Root(frame: CGRect(x: 30, y: 40, width: 260, height: size.height - 80)) : UIView(frame: CGRect(origin: .zero, size: size))
      pane.addSubview(content)
      // A native control and a recognizer of our own, side by side: x < 130 and x >= 130.
      let button = UIButton(type: .custom, primaryAction: UIAction { _ in Log.add("BUTTON \(name)") })
      button.frame = CGRect(x: 0, y: 0, width: 130, height: content.bounds.height)
      button.backgroundColor = .systemTeal
      let own = UIView(frame: CGRect(x: 130, y: 0, width: 130, height: content.bounds.height))
      own.backgroundColor = .systemOrange
      own.addGestureRecognizer(Watcher("own-\(name)"))
      own.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped)))
      content.addSubview(button)
      content.addSubview(own)
      content.addGestureRecognizer(Watcher("root-\(name)"))
      view.addSubview(pane)
    }
  }

  @objc func tapped() { Log.add("TAP own") }
  func scrollViewWillBeginDragging(_ s: UIScrollView) { Log.add("willBeginDragging \(coasting(above: s))") }
  func scrollViewDidEndDragging(_ s: UIScrollView, willDecelerate d: Bool) { Log.add("didEndDragging dec=\(d)") }
  func scrollViewDidEndDecelerating(_ s: UIScrollView) { Log.add("didEndDecelerating \(s.accessibilityIdentifier!)") }
}

@main final class App: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  func application(_ a: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    window = UIWindow(frame: UIScreen.main.bounds)
    window?.rootViewController = ProbeController()
    window?.makeKeyAndVisible()
    return true
  }
}
