#if canImport(UIKit)
import UIKit
import XCTest
@testable import BakeNativeKit

@MainActor
final class ViewDefinitionTests: XCTestCase {
  private final class GreetingView: NativeView {
    func definition() -> ViewDefinition<UIButton> {
      Name("GreetingView")
      View { emit in
        let button = UIButton(type: .system)
        button.addAction(UIAction { [weak button] _ in
          emit("select", ["text": button?.currentTitle ?? ""])
        }, for: .touchUpInside)
        return button
      }
      Prop("text") { (button: UIButton, text: String?) in button.setTitle(text, for: .normal) }
      Prop("enabled") { (button: UIButton, enabled: Bool) in button.isEnabled = enabled }
    }
  }

  func testUnregisterRequiresTheSameNameEvenWhenViewIDsCollide() {
    let registry = BakeNativeCustomViewRegistry.shared
    let id = BakeNativeCustomViewRegistry.typeId(for: "DarkTab")
    XCTAssertEqual(id, BakeNativeCustomViewRegistry.typeId(for: "NewView"))
    registry.register(name: "DarkTab") { UILabel() }
    defer { registry.unregister(name: "DarkTab") }
    registry.register(name: "DarkTab") { UIButton() }
    registry.unregister(name: "NewView")
    XCTAssertTrue(registry.create(typeId: id) is UIButton)
    XCTAssertTrue(registry.isRegistered(typeId: id))
    XCTAssertFalse(registry.isRegistered(typeId: BakeNativeCustomViewRegistry.typeId(for: "MissingView")))
  }

  func testAViewCanBeRegisteredAfterTheBundleLoadedAndBeforeItsFirstUse() {
    let registry = BakeNativeCustomViewRegistry.shared
    let host = BakeUIKitHost()
    let late = BakeNativeCustomViewRegistry.typeId(for: "LateView")
    let tooLate = BakeNativeCustomViewRegistry.typeId(for: "TooLateView")
    defer {
      registry.unregister(name: "LateView")
      registry.unregister(name: "TooLateView")
    }
    func isRegistered(_ typeId: UInt32) -> Bool? {
      let result = host.invokeModule(
        reqId: 1, module: "BakeViews", method: "isRegistered", args: [NSNumber(value: Double(typeId))])
      guard case .sync(let value) = result else { return nil }
      return value as? Bool
    }
    XCTAssertEqual(isRegistered(late), false)
    registry.register(name: "LateView") { UILabel() }
    XCTAssertEqual(isRegistered(late), true)
    XCTAssertTrue(host.createCustomView(kind: 9, customTypeId: late) is UILabel)

    // The baked first screen creates the view before JavaScript asks: one empty box, then the view.
    XCTAssertFalse(host.createCustomView(kind: 9, customTypeId: tooLate) is UILabel)
    registry.register(name: "TooLateView") { UILabel() }
    XCTAssertEqual(isRegistered(tooLate), false)
    XCTAssertEqual(isRegistered(tooLate), true)
    XCTAssertTrue(host.createCustomView(kind: 9, customTypeId: tooLate) is UILabel)
  }

  func testPayloadUpdatesAndEventsBelongToEachMountedView() throws {
    let registry = BakeNativeCustomViewRegistry.shared
    registry.register(GreetingView())
    defer { registry.unregister(name: "GreetingView") }
    let host = BakeUIKitHost()
    let typeId = BakeNativeCustomViewRegistry.typeId(for: "GreetingView")
    let first = host.createCustomView(kind: 0, customTypeId: typeId)
    let second = host.createCustomView(kind: 0, customTypeId: typeId)
    let button = try XCTUnwrap(first.subviews.first as? UIButton)
    let sibling = try XCTUnwrap(second.subviews.first as? UIButton)
    let custom = try XCTUnwrap(first as? BakeNativeCustomView)
    first.frame = CGRect(x: 0, y: 0, width: 200, height: 50)
    first.layoutIfNeeded()
    XCTAssertEqual(button.frame, first.bounds)
    custom.applyCustomPayload(#"{"text":"Hello","enabled":false}"#)
    XCTAssertEqual(button.currentTitle, "Hello")
    XCTAssertFalse(button.isEnabled)
    XCTAssertNil(sibling.currentTitle)
    custom.applyCustomPayload(#"{"text":42,"enabled":true}"#)
    XCTAssertEqual(button.currentTitle, "Hello")
    XCTAssertTrue(button.isEnabled)

    let node = OpaquePointer(bitPattern: 0x1000)!
    host.setHandlers(view: first, node: node, mask: 0)
    host.flushPendingCustomEvents()
    var events: [String] = []
    host.onDispatchEvent = { source, event, _, payload in
      XCTAssertEqual(source, node)
      XCTAssertEqual(event, "select")
      if let json = payload as? String { events.append(json) }
    }
    button.sendActions(for: .touchUpInside)
    XCTAssertEqual(events, [#"{"text":"Hello"}"#])
    custom.applyCustomPayload("{}")
    XCTAssertNil(button.currentTitle)
  }
}
#endif
