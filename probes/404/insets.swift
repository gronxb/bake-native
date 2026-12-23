// #722 C: does UIKit change `safeAreaInsets` of a view while a scroll view of the host moves it under
// a bar, and can its content be scrolled clear of the bar? Plain UIKit, nothing of BakeNative.
import SwiftUI
import UIKit

final class Card: UIView {
  var changes = 0
  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    changes += 1
  }
}

struct CardHost: UIViewRepresentable {
  let card: Card
  func makeUIView(context: Context) -> Card { card }
  func updateUIView(_ view: Card, context: Context) {}
}

struct Page: View {
  let cards: [Card]
  let gap: CGFloat
  var body: some View {
    ScrollView {
      VStack(spacing: gap) {
        ForEach(0..<cards.count, id: \.self) { CardHost(card: cards[$0]).frame(height: 300) }
      }
    }
  }
}

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {}

@objc(SceneDelegate)
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    let window = UIWindow(windowScene: scene as! UIWindowScene)
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    self.window = window
    Task { @MainActor in
      await self.frames(30)
      await self.run(window)
      say("PROBE done")
      exit(0)
    }
  }

  private func say(_ line: String) {
    print(line)
    fflush(stdout)
  }

  private func frames(_ count: Int) async {
    for _ in 0..<count { try? await Task.sleep(nanoseconds: 16_000_000) }
  }

  private func run(_ window: UIWindow) async {
    say("PROBE iOS \(UIDevice.current.systemVersion) window=\(window.bounds.size) bars=\(text(window.safeAreaInsets))")
    let gap = window.bounds.height
    let behaviors: [(String, UIScrollView.ContentInsetAdjustmentBehavior)] = [
      ("automatic", .automatic), ("always", .always), ("never", .never),
    ]
    for (name, behavior) in behaviors {
      let controller = UIViewController()
      window.rootViewController = controller
      let scroll = UIScrollView(frame: window.bounds)
      scroll.contentInsetAdjustmentBehavior = behavior
      let cards = (0..<3).map { index in
        Card(frame: CGRect(x: 0, y: CGFloat(index) * (300 + gap), width: window.bounds.width, height: 300))
      }
      cards.forEach(scroll.addSubview)
      scroll.contentSize = CGSize(width: window.bounds.width, height: 900 + 2 * gap)
      controller.view.addSubview(scroll)
      await walk("UIScrollView.\(name)", scroll, cards, window)
    }
    let cards = (0..<3).map { _ in Card() }
    let hosting = UIHostingController(rootView: Page(cards: cards, gap: gap))
    window.rootViewController = hosting
    await frames(30)
    guard let scroll = findScroll(hosting.view) else { return say("PROBE SwiftUI: no UIScrollView found") }
    await walk("SwiftUI.ScrollView", scroll, cards, window)
  }

  /// Scrolls from the top rest position to the bottom one, 4 pt a frame.
  private func walk(_ name: String, _ scroll: UIScrollView, _ cards: [Card], _ window: UIWindow) async {
    window.layoutIfNeeded()
    await frames(20)
    let top = -scroll.adjustedContentInset.top
    let bottom = scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height
    scroll.contentOffset.y = top
    window.layoutIfNeeded()
    await frames(10)
    say("PROBE \(name) | first card at the top rest | \(state(cards[0], window))")

    let card = cards[1]
    card.changes = 0
    var steps = 0, moving = 0, insetSteps = 0, wrong = 0
    var seen: [String] = []
    var lastOverlap = overlap(card, window)
    var lastInsets = card.safeAreaInsets
    var y = top
    while y < bottom {
      y = min(y + 4, bottom)
      scroll.contentOffset.y = y
      window.layoutIfNeeded()
      await frames(1)
      steps += 1
      let now = overlap(card, window)
      let insets = card.safeAreaInsets
      if now != lastOverlap { moving += 1 }
      if insets != lastInsets { insetSteps += 1 }
      if abs(insets.top - now.top) > 0.5 || abs(insets.bottom - now.bottom) > 0.5 { wrong += 1 }
      if !seen.contains(text(insets)) { seen.append(text(insets)) }
      lastOverlap = now
      lastInsets = insets
    }
    say(
      "PROBE \(name) | middle card | steps=\(steps) stepsWhereTheOverlapChanges=\(moving) "
        + "stepsWhereInsetsChange=\(insetSteps) didChangeCalls=\(card.changes) "
        + "stepsWhereInsetsAreNotTheOverlap=\(wrong) distinctInsets=\(seen.count) \(seen.prefix(6))")
    say("PROBE \(name) | last card at the bottom rest | \(state(cards[2], window))")
  }

  /// The part of the bars that really covers the view.
  private func overlap(_ view: UIView, _ window: UIWindow) -> UIEdgeInsets {
    let box = view.convert(view.bounds, to: window)
    let bars = window.safeAreaInsets
    let height = window.bounds.height
    if box.maxY <= 0 || box.minY >= height { return .zero }
    return UIEdgeInsets(
      top: max(0, min(box.maxY, bars.top) - max(box.minY, 0)), left: 0,
      bottom: max(0, min(box.maxY, height) - max(box.minY, height - bars.bottom)), right: 0)
  }

  private func state(_ card: Card, _ window: UIWindow) -> String {
    "coveredByBars=\(text(overlap(card, window))) safeAreaInsets=\(text(card.safeAreaInsets))"
  }

  private func text(_ insets: UIEdgeInsets) -> String {
    String(format: "(top %.1f, bottom %.1f)", insets.top, insets.bottom)
  }

  private func findScroll(_ view: UIView) -> UIScrollView? {
    if let scroll = view as? UIScrollView { return scroll }
    for child in view.subviews { if let found = findScroll(child) { return found } }
    return nil
  }
}
