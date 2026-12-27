#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import Foundation
import QuartzCore
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// Closure-backed selector trampoline for UIKit / QuartzCore APIs that accept only target + selector
/// (`CADisplayLink`, `UIGestureRecognizer`).
final class BakeNativeTargetAction: NSObject {
  private let body: @MainActor (AnyObject) -> Void

  init(_ body: @escaping @MainActor (AnyObject) -> Void) {
    self.body = body
  }

  static let selector = #selector(fire(_:))

  @objc @MainActor func fire(_ sender: AnyObject) {
    body(sender)
  }
}

/// A display link that invokes a main-actor closure on each display refresh and invalidates on deinit.
@MainActor
public final class BakeNativeDisplayLink {
  nonisolated(unsafe) let link: CADisplayLink

  public init(highRefreshRate: Bool = true, _ tick: @escaping @MainActor (CADisplayLink) -> Void) {
    let trampoline = BakeNativeTargetAction { sender in
      if let dl = sender as? CADisplayLink { tick(dl) }
    }
    link = CADisplayLink(target: trampoline, selector: BakeNativeTargetAction.selector)
    if highRefreshRate {
      link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
    }
  }

  public func add(to runLoop: RunLoop = .main, forMode mode: RunLoop.Mode = .common) {
    link.add(to: runLoop, forMode: mode)
  }

  public func invalidate() {
    link.invalidate()
  }

  deinit {
    link.invalidate()
  }
}

/// A press recognizer that invokes a main-actor closure and retains its own trampoline. It lands
/// on lift however long the finger was held (`BakePressTracker`), as the web's `click` does; a
/// `UITapGestureRecognizer` fails a held press, so a long press never reached `onPress` on iOS.
class BakeNativeTapGesture: UIGestureRecognizer {
  private let trampoline: BakeNativeTargetAction
  private let body: @MainActor (UIGestureRecognizer) -> Void
  private var press = BakePressTracker()

  init(_ body: @escaping @MainActor (UIGestureRecognizer) -> Void) {
    self.body = body
    let t = BakeNativeTargetAction { sender in
      if let g = sender as? UIGestureRecognizer { body(g) }
    }
    trampoline = t
    super.init(target: t, action: BakeNativeTargetAction.selector)
  }

  @MainActor func invoke() {
    body(self)
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    super.touchesBegan(touches, with: event)
    // The touch belongs to the scroll it stopped, also for a press or keyboard dismissal around it.
    if touches.contains(where: { BakeActivePressGesture.stoppedScroll($0) }) {
      if state == .possible { state = .failed }
      return
    }
    for touch in touches {
      press.began(at: touch.location(in: nil), fingers: numberOfTouches)
    }
    if press.failed, state == .possible { state = .failed }
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    super.touchesMoved(touches, with: event)
    guard state == .possible, let touch = touches.first else { return }
    if !press.moved(to: touch.location(in: nil)) { state = .failed }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    super.touchesEnded(touches, with: event)
    guard state == .possible, let touch = touches.first else { return }
    state = press.ended(at: touch.location(in: nil)) ? .ended : .failed
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    super.touchesCancelled(touches, with: event)
    if state == .possible { state = .failed }
  }

  override func reset() {
    super.reset()
    press = BakePressTracker()
  }
}

/// Non-cancelling simultaneous tap gesture that dismisses an active text input when tapping outside
/// text fields/areas without blocking buttons or scrolling the page.
@MainActor
final class BakeDismissKeyboardTapGesture: BakeNativeTapGesture, UIGestureRecognizerDelegate {
  override init(_ body: @escaping @MainActor (UIGestureRecognizer) -> Void) {
    super.init(body)
    cancelsTouchesInView = false
    delaysTouchesBegan = false
    delaysTouchesEnded = false
    delegate = self
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    true
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    var cur = touch.view
    while let v = cur {
      if v is UITextField || v is UITextView || v is BakeNativeCustomView {
        return false
      }
      cur = v.superview
    }
    return true
  }

  private var pointerDownPrevented = false

  func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    !pointerDownPrevented
  }

  override func reset() {
    super.reset()
    pointerDownPrevented = false
  }

  // An ordinary Pressable also listens for pointerdown. Only preventDefault()
  // (e.g. on a keyboard toolbar button) asks to keep editing through this tap.
  static func preventDismissal(from view: UIView?) {
    var current = view
    while let v = current {
      for case let tap as BakeDismissKeyboardTapGesture in v.gestureRecognizers ?? [] {
        tap.pointerDownPrevented = true
      }
      current = v.superview
    }
  }
}

/// A horizontal scroller owns the content swipe. A touch that disallows horizontal
/// panning also owns the edge swipe. Hold only gestures the host had enabled.
final class BakeBackSwipeGuard: UIGestureRecognizer {
  private final class RestoreBox: @unchecked Sendable {
    weak var edge: UIGestureRecognizer?
    weak var content: UIGestureRecognizer?
  }
  private nonisolated(unsafe) let held = RestoreBox()
  private var activeTouches = Set<ObjectIdentifier>()

  deinit {
    let box = held
    if box.edge != nil || box.content != nil {
      DispatchQueue.main.async {
        box.edge?.isEnabled = true
        box.content?.isEnabled = true
      }
    }
  }

  override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }
  override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    for t in touches { activeTouches.insert(ObjectIdentifier(t)) }
    guard let page = view else { return }
    var blocksEdge = false
    var horizontal = false
    for touch in touches {
      if !bakeEffectiveTouchActionAxes(from: touch.view, stopAt: page).allowX {
        blocksEdge = true
      }
      var current = touch.view
      while let v = current, v !== page {
        if let scroll = v as? UIScrollView, scroll.isScrollEnabled,
           scroll.contentSize.width > scroll.bounds.width + 0.5 { horizontal = true }
        if v is UISlider || v is UISwitch || v is UISegmentedControl { horizontal = true }
        current = v.superview
      }
    }
    guard blocksEdge || horizontal else { return }

    var responder: UIResponder? = page
    while let r = responder {
      if let nav = r as? UINavigationController {
        if blocksEdge, held.edge == nil, let g = nav.interactivePopGestureRecognizer, g.isEnabled {
          held.edge = g
          g.isEnabled = false
        }
        if #available(iOS 26.0, *), held.content == nil, let g = nav.interactiveContentPopGestureRecognizer, g.isEnabled {
          held.content = g
          g.isEnabled = false
        }
        break
      }
      responder = r.next
    }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    for t in touches { activeTouches.remove(ObjectIdentifier(t)) }
    if activeTouches.isEmpty { state = .failed }
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    for t in touches { activeTouches.remove(ObjectIdentifier(t)) }
    if activeTouches.isEmpty { state = .failed }
  }

  override func reset() {
    super.reset()
    activeTouches.removeAll()
    held.edge?.isEnabled = true
    held.content?.isEnabled = true
    held.edge = nil
    held.content = nil
  }
}

/// Process-wide deep-link coordinator for `native.Linking.getInitialURL()` and the `url` host event.
@MainActor
public enum BakeNativeLinking {
  private static var initialURLString: String?
  private static var listeners: [UUID: @MainActor (String) -> Void] = [:]

  public static var initialURL: String? { initialURLString }

  /// Script, inline content or a file: no link to another app.
  static func isRefused(_ url: URL) -> Bool {
    ["javascript", "data", "blob", "about", "file"].contains(url.scheme?.lowercased() ?? "")
  }

  /// Records the URL that launched the app (call from `SceneDelegate.scene(_:willConnectTo:options:)`).
  public static func handleLaunch(options: UIScene.ConnectionOptions) {
    if let url = options.urlContexts.first?.url {
      initialURLString = url.absoluteString
    } else if let activity = options.userActivities.first(where: { $0.activityType == NSUserActivityTypeBrowsingWeb }),
              let url = activity.webpageURL {
      initialURLString = url.absoluteString
    }
  }

  /// Records an initial URL directly (useful in tests or custom delegates).
  public static func setInitialURL(_ url: URL?) {
    initialURLString = url?.absoluteString
  }

  /// Forwards incoming URL contexts (call from `SceneDelegate.scene(_:openURLContexts:)`).
  public static func handleOpen(contexts: Set<UIOpenURLContext>) {
    for ctx in contexts {
      handleOpen(url: ctx.url)
    }
  }

  /// Forwards a universal link activity (call from `SceneDelegate.scene(_:continue:)`).
  public static func handleOpen(activity: NSUserActivity) {
    if activity.activityType == NSUserActivityTypeBrowsingWeb, let url = activity.webpageURL {
      handleOpen(url: url)
    }
  }

  /// Dispatches an incoming URL to all active `BakeNativeRootView` instances via host event `"url"`.
  public static func handleOpen(url: URL) {
    let s = url.absoluteString
    if initialURLString == nil {
      initialURLString = s
    }
    for listener in listeners.values {
      listener(s)
    }
  }

  static func subscribe(_ handler: @escaping @MainActor (String) -> Void) -> UUID {
    let id = UUID()
    listeners[id] = handler
    return id
  }

  static func unsubscribe(_ id: UUID) {
    listeners.removeValue(forKey: id)
  }
}

@MainActor
enum BakeResourceLoader {
  private static var registeredFontFamiliesByPath: [String: String] = [:]

  /// Registers all `.ttf` and `.otf` font files in `<bundleDir>/fonts/` via CoreText and records
  /// their family names as fallback cascade faces for the active bundle (e.g. Hebrew/Arabic).
  static func registerBundleFonts(in bundleDirectory: URL?) {
    guard let bundleDirectory else {
      BakeFontRegistry.setFallbackFamilies([])
      return
    }
    let fontsDir = bundleDirectory.appendingPathComponent("fonts", isDirectory: true)
    guard let entries = try? FileManager.default.contentsOfDirectory(
      at: fontsDir,
      includingPropertiesForKeys: nil,
      options: [.skipsHiddenFiles]
    ) else {
      BakeFontRegistry.setFallbackFamilies([])
      return
    }

    var bundleFamilies: [String] = []
    var registered = false
    for url in entries.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
      let ext = url.pathExtension.lowercased()
      guard ext == "ttf" || ext == "otf" else { continue }
      let path = url.standardizedFileURL.path
      let familyName: String
      if let cached = registeredFontFamiliesByPath[path] {
        familyName = cached
      } else {
        guard let provider = CGDataProvider(url: url as CFURL),
              let cgFont = CGFont(provider) else { continue }
        var cfErr: Unmanaged<CFError>?
        _ = CTFontManagerRegisterGraphicsFont(cgFont, &cfErr)
        let ct = CTFontCreateWithGraphicsFont(cgFont, 12, nil, nil)
        familyName = CTFontCopyFamilyName(ct) as String
        registeredFontFamiliesByPath[path] = familyName
        registered = true
      }
      if !familyName.isEmpty && !bundleFamilies.contains(familyName) {
        bundleFamilies.append(familyName)
      }
    }
    if registered { BakeFontRegistry.invalidateCaches() }
    BakeFontRegistry.setFallbackFamilies(bundleFamilies)
  }

  /// Resolves an `asset://`, `file://`, relative (`assets/...`), or `http(s)://` URI to a URL.
  static func resolveURL(_ src: String, bundleDirectory: URL?) -> URL? {
    // Before the trim: the reader refuses a space at the end instead of naming another file.
    if BakeFileAddress.isAddress(src) {
      return (try? BakeFileAddress.path(of: src)).map { URL(fileURLWithPath: $0, isDirectory: false) }
    }
    let trimmed = src.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }
    if trimmed.hasPrefix("http://") || trimmed.hasPrefix("https://") {
      return URL(string: trimmed)
    }
    if trimmed.hasPrefix("asset://") {
      let name = String(trimmed.dropFirst(8)).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
      if let bundleDirectory {
        let inAssets = bundleDirectory.appendingPathComponent("assets").appendingPathComponent(name)
        if FileManager.default.fileExists(atPath: inAssets.path) { return inAssets }
        let direct = bundleDirectory.appendingPathComponent(name)
        if FileManager.default.fileExists(atPath: direct.path) { return direct }
      }
      if let res = Bundle.main.resourceURL {
        let inAssets = res.appendingPathComponent("assets").appendingPathComponent(name)
        if FileManager.default.fileExists(atPath: inAssets.path) { return inAssets }
        let direct = res.appendingPathComponent(name)
        if FileManager.default.fileExists(atPath: direct.path) { return direct }
      }
      return nil
    }
    // Relative path (e.g. `assets/hero.png`, `./assets/clip.mp4`)
    let rel = trimmed.hasPrefix("./") ? String(trimmed.dropFirst(2)) : trimmed
    if !rel.hasPrefix("/") {
      if let bundleDirectory {
        let candidate = bundleDirectory.appendingPathComponent(rel)
        if FileManager.default.fileExists(atPath: candidate.path) { return candidate }
      }
      if let res = Bundle.main.resourceURL {
        let candidate = res.appendingPathComponent(rel)
        if FileManager.default.fileExists(atPath: candidate.path) { return candidate }
      }
    }
    if FileManager.default.fileExists(atPath: trimmed) {
      return URL(fileURLWithPath: trimmed)
    }
    return nil
  }

  /// Only the calling view's responder chain and its own window can supply a presenter.
  static func topViewController(from anchorView: UIView?) -> UIViewController? {
    guard let anchorView, let window = anchorView.window else { return nil }
    var responder: UIResponder? = anchorView
    while let current = responder, !(current is UIViewController) {
      responder = current.next
    }
    guard var top = responder as? UIViewController ?? window.rootViewController else { return nil }
    while let presented = top.presentedViewController, !presented.isBeingDismissed {
      top = presented
    }
    return top.viewIfLoaded?.window === window ? top : nil
  }

  /// Parses a CSS color string (`#rgb`, `#rrggbb`, `#rrggbbaa`, `rgba(...)`, `rgb(...)`, named) into `UIColor`.
  static func parseCssColor(_ raw: String?) -> UIColor? {
    guard var s = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty else { return nil }
    let lower = s.lowercased()
    switch lower {
    case "transparent": return .clear
    case "white": return .white
    case "black": return .black
    case "red": return .systemRed
    case "blue": return .systemBlue
    case "green": return .systemGreen
    case "gray", "grey": return .systemGray
    default: break
    }
    if s.hasPrefix("#") {
      s.removeFirst()
      var hex: UInt64 = 0
      guard Scanner(string: s).scanHexInt64(&hex) else { return nil }
      switch s.count {
      case 3:
        let r = CGFloat((hex >> 8) & 0xF) / 15.0
        let g = CGFloat((hex >> 4) & 0xF) / 15.0
        let b = CGFloat(hex & 0xF) / 15.0
        return UIColor(red: r, green: g, blue: b, alpha: 1)
      case 6:
        let r = CGFloat((hex >> 16) & 0xFF) / 255.0
        let g = CGFloat((hex >> 8) & 0xFF) / 255.0
        let b = CGFloat(hex & 0xFF) / 255.0
        return UIColor(red: r, green: g, blue: b, alpha: 1)
      case 8:
        let r = CGFloat((hex >> 24) & 0xFF) / 255.0
        let g = CGFloat((hex >> 16) & 0xFF) / 255.0
        let b = CGFloat((hex >> 8) & 0xFF) / 255.0
        let a = CGFloat(hex & 0xFF) / 255.0
        return UIColor(red: r, green: g, blue: b, alpha: a)
      default:
        return nil
      }
    }
    if lower.hasPrefix("rgb(") || lower.hasPrefix("rgba("),
       let open = lower.firstIndex(of: "("),
       let close = lower.lastIndex(of: ")") {
      let inner = lower[lower.index(after: open)..<close]
      let parts = inner.split(whereSeparator: { $0 == "," || $0 == "/" || $0 == " " }).compactMap { Double($0) }
      if parts.count >= 3 {
        let a = parts.count >= 4 ? CGFloat(parts[3]) : 1.0
        return UIColor(red: CGFloat(parts[0]) / 255.0, green: CGFloat(parts[1]) / 255.0, blue: CGFloat(parts[2]) / 255.0, alpha: a)
      }
    }
    return nil
  }

  /// Safely encodes an arbitrary JSON-compatible Swift value into a JSON string.
  static func jsonString(from value: Any) -> String {
    if let s = value as? String {
      if let data = try? JSONSerialization.data(withJSONObject: [s]),
         let arr = String(data: data, encoding: .utf8),
         arr.count >= 2 {
        return String(arr.dropFirst().dropLast())
      }
      return "\"\(s)\""
    }
    if let b = value as? Bool { return b ? "true" : "false" }
    if let n = value as? Int { return String(n) }
    if let n = value as? Double { return n.isFinite ? String(n) : "null" }
    if value is NSNull { return "null" }
    if JSONSerialization.isValidJSONObject(value),
       let data = try? JSONSerialization.data(withJSONObject: value, options: []),
       let str = String(data: data, encoding: .utf8) {
      return str
    }
    return "null"
  }
}
#endif
