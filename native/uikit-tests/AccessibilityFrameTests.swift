#if canImport(UIKit)
import Darwin
import UIKit
import XCTest
@testable import BakeNativeKit

/// The frame that VoiceOver and other assistive tools get for a view is its box on the screen.
final class AccessibilityFrameTests: XCTestCase {
  @MainActor private func labels(in view: UIView) -> [BakeText] {
    (view as? BakeText).map { [$0] } ?? view.subviews.flatMap { labels(in: $0) }
  }

  /// A root that is smaller than the window and not at its corner, with an ordinary label, one with
  /// accents above its small lines and one in Times, and a plain `UILabel` beside it.
  @MainActor private func withLabels(_ body: ([BakeText], UILabel) throws -> Void) throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    let vc = UIViewController()
    window.rootViewController = vc
    window.makeKeyAndVisible()
    let root = BakeNativeRootView(frame: CGRect(x: 30, y: 90, width: 260, height: 300))
    vc.view.addSubview(root)
    let plain = UILabel(frame: CGRect(x: 30, y: 400, width: 200, height: 32))
    plain.text = "plain"
    vc.view.addSubview(plain)
    defer { root.destroy(); root.removeFromSuperview(); window.isHidden = true }
    let source = """
    (function () {
      var n = __bn, host = n.create(0);
      n.stylesheet(".t { width: 200px; height: 32px; font-size: 20px; line-height: 16px; white-space: pre-line; } .s { font-family: system-ui; }", "t.css");
      n.style(host, 3, 260, 0); n.style(host, 4, 300, 0);
      [["t s", "nose\\nzoo"], ["t s", "\\u00c5\\u00c9 wraps\\ngjpq"], ["t", "nose\\nzoo"]].forEach(function (item) {
        var label = n.create(1);
        n.className(label, item[0]);
        n.text(label, item[1]);
        n.insert(host, label, null);
      });
      n.insert(n.root(), host, null);
      n.commit();
    })();
    """
    root.loadBundle(baked: nil, bundle: Data(source.utf8), initialSize: root.bounds.size, deferHermes: false)
    root.layoutIfNeeded()
    let found = labels(in: root)
    XCTAssertEqual(found.count, 3)
    for label in found { XCTAssertEqual(label.bounds.size, CGSize(width: 200, height: 32), label.rawText) }
    try body(found, plain)
  }

  /// UIKit computes the frame, and may give every view an empty one while no assistive tool runs.
  @MainActor func testALabelIsLikeAPlainUILabel() throws {
    try withLabels { labels, plain in
      print("AXFRAME default UILabel=\(plain.accessibilityFrame)")
      for label in labels {
        print("AXFRAME default label=\(label.accessibilityFrame) element=\(label.isAccessibilityElement)")
        XCTAssertEqual(label.accessibilityFrame.isEmpty, plain.accessibilityFrame.isEmpty, label.rawText)
      }
    }
  }

  /// With UIKit's accessibility on, as with VoiceOver. This changes the whole process, so it runs
  /// alone: `TEST_RUNNER_AXFRAME=1 xcodebuild test -only-testing:...`.
  @MainActor func testAssistiveToolsGetTheBoxOfALabel() throws {
    try XCTSkipUnless(ProcessInfo.processInfo.environment["AXFRAME"] == "1", "runs alone, with AXFRAME=1")
    typealias Getter = @convention(c) () -> Int32
    typealias Setter = @convention(c) (Int32) -> Void
    let library = try XCTUnwrap(dlopen("/usr/lib/libAccessibility.dylib", RTLD_NOW))
    let get = unsafeBitCast(try XCTUnwrap(dlsym(library, "_AXSAutomationEnabled")), to: Getter.self)
    let set = unsafeBitCast(try XCTUnwrap(dlsym(library, "_AXSSetAutomationEnabled")), to: Setter.self)
    let before = get()
    set(1)
    defer { set(before) }
    try withLabels { labels, plain in
      let end = Date().addingTimeInterval(5)
      while plain.accessibilityFrame.isEmpty, Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
      print("AXFRAME assistive UILabel=\(plain.accessibilityFrame)")
      XCTAssertFalse(plain.accessibilityFrame.isEmpty, "UIKit's accessibility did not start, so this proves nothing")
      for label in labels {
        print("AXFRAME assistive label=\(label.accessibilityFrame) element=\(label.isAccessibilityElement)")
        XCTAssertTrue(label.isAccessibilityElement, label.rawText)
        XCTAssertEqual(label.accessibilityFrame, UIAccessibility.convertToScreenCoordinates(label.bounds, in: label), label.rawText)
      }
    }
  }
}
#endif
