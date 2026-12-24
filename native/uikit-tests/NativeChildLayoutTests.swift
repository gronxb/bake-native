#if canImport(UIKit)
import SwiftUI
import UIKit
import XCTest
@testable import BakeNativeKit

/// A native view that asks for a new layout after the page came to rest is laid out in the next frame.
/// The root starts below the top of the window and is smaller than it.
@MainActor
final class NativeChildLayoutTests: XCTestCase {
  private static let name = "GrowingView"

  private final class Wrapped<Content: UIView>: NativeView {
    let content: Content
    init(content: Content) { self.content = content }
    func definition() -> ViewDefinition<Content> {
      Name(NativeChildLayoutTests.name)
      View { self.content }
    }
  }

  /// Sets the height of its child in its own layout.
  private final class FrameView: UIView {
    let child = UIView()
    var childHeight: CGFloat = 20
    override init(frame: CGRect) {
      super.init(frame: frame)
      addSubview(child)
    }
    required init?(coder: NSCoder) { nil }
    override func layoutSubviews() {
      super.layoutSubviews()
      child.frame = CGRect(x: 0, y: 0, width: bounds.width, height: childHeight)
    }
  }

  private final class IntrinsicView: UIView {
    var height: CGFloat = 20
    override var intrinsicContentSize: CGSize { CGSize(width: UIView.noIntrinsicMetric, height: height) }
  }

  private final class Model: ObservableObject {
    @Published var height: CGFloat = 20
  }

  private struct GrowingContent: View {
    @ObservedObject var model: Model
    let placed: (CGFloat) -> Void
    var body: some View {
      VStack(spacing: 0) {
        Color.red.frame(height: model.height).background(GeometryReader { place in
          Color.clear
            .onAppear { placed(place.size.height) }
            .onChange(of: place.size.height) { placed($0) }
        })
        Spacer(minLength: 0)
      }
    }
  }

  private func show<Content: UIView>(_ content: Content) -> UIWindow {
    let registry = BakeNativeCustomViewRegistry.shared
    registry.register(Wrapped(content: content))
    addTeardownBlock { @MainActor in registry.unregister(name: Self.name) }
    let box = BakeUIKitHost().createCustomView(
      kind: 0, customTypeId: BakeNativeCustomViewRegistry.typeId(for: Self.name))
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let root = UIView(frame: CGRect(x: 20, y: 60, width: 210, height: 130))
    let controller = UIViewController()
    window.rootViewController = controller
    controller.view.addSubview(root)
    root.addSubview(box)
    box.frame = CGRect(x: 0, y: 0, width: 200, height: 100)
    window.isHidden = false
    addTeardownBlock { @MainActor in window.isHidden = true }
    nextFrame()
    XCTAssertEqual(content.frame, CGRect(x: 0, y: 0, width: 200, height: 100))
    return window
  }

  /// No layout is forced here: the view gets the one that UIKit gives it.
  private func nextFrame() {
    RunLoop.main.run(until: Date().addingTimeInterval(0.1))
  }

  func testViewThatSetsFramesIsLaidOutAgain() {
    let content = FrameView()
    let window = show(content)
    for height in [40, 60] as [CGFloat] {
      content.childHeight = height
      content.setNeedsLayout()
      nextFrame()
      XCTAssertEqual(content.child.frame, CGRect(x: 0, y: 0, width: 200, height: height))
    }
    withExtendedLifetime(window) {}
  }

  func testViewWithConstraintsIsLaidOutAgain() {
    let content = UIView()
    let child = IntrinsicView()
    child.translatesAutoresizingMaskIntoConstraints = false
    content.addSubview(child)
    NSLayoutConstraint.activate([
      child.topAnchor.constraint(equalTo: content.topAnchor),
      child.leadingAnchor.constraint(equalTo: content.leadingAnchor),
      child.trailingAnchor.constraint(equalTo: content.trailingAnchor),
    ])
    let window = show(content)
    for height in [40, 60] as [CGFloat] {
      child.height = height
      child.invalidateIntrinsicContentSize()
      nextFrame()
      XCTAssertEqual(child.frame, CGRect(x: 0, y: 0, width: 200, height: height))
    }
    withExtendedLifetime(window) {}
  }

  func testSwiftUIContentIsLaidOutAgain() {
    let model = Model()
    var placed: CGFloat = 0
    let host = UIHostingController(rootView: GrowingContent(model: model) { placed = $0 })
    let window = show(host.view!)
    XCTAssertEqual(placed, 20)
    for height in [40, 60] as [CGFloat] {
      model.height = height
      nextFrame()
      XCTAssertEqual(placed, height)
    }
    withExtendedLifetime((window, host)) {}
  }
}
#endif
