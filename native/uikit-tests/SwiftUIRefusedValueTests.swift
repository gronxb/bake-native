#if canImport(UIKit)
@testable import BakeNativeKit
import Combine
import SwiftUI
import UIKit
import XCTest

/// A SwiftUI control shows the value of a tap until a tree of the app answers that tap (`answered`), and then what
/// the app says. The host is smaller than the window and not at its corner.
@MainActor
final class SwiftUIRefusedValueTests: XCTestCase {
  private struct Sent { let key: String, value: Any?, change: Int? }

  private func tree(isOn: Bool = true, selection: String = "name", text: String = "app", note: String = "", answered: Int? = nil) -> String {
    """
    {"id": 1, "kind": "host", "props": {}, "text": "", "children": [
      {"id": 2, "kind": "toggle", "props": {"label": "Name", "isOn": \(isOn)}, "text": "", "children": []},
      {"id": 3, "kind": "picker", "props": {"label": "Sort", "selection": "\(selection)"}, "text": "", "children": []},
      {"id": 4, "kind": "textfield", "props": {"label": "Filter", "text": "\(text)"}, "text": "", "children": []},
      {"id": 5, "kind": "text", "props": {}, "text": "\(note)", "children": []}
    ]\(answered.map { ", \"answered\": \($0)" } ?? "")}
    """
  }

  private var sent: [Sent] = []

  private func open() -> BakeSwiftUIHostView {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let controller = UIViewController()
    window.rootViewController = controller
    window.makeKeyAndVisible()
    let host = BakeSwiftUIHostView(frame: CGRect(x: 40, y: 160, width: 260, height: 320))
    controller.view.addSubview(host)
    addTeardownBlock { @MainActor in window.isHidden = true }
    host.onSwiftUIEvent = { [weak self] _, _, envelope in
      let payload = envelope["payload"] as? [String: Any] ?? [:]
      self?.sent.append(Sent(key: payload.keys.first ?? "", value: payload.values.first, change: envelope["change"] as? Int))
    }
    host.applyPayload(tree())
    window.layoutIfNeeded()
    return host
  }

  private func node(_ host: BakeSwiftUIHostView, _ kind: String) throws -> SUINode {
    try XCTUnwrap(host.model.root.children.first { $0.kind == kind })
  }

  /// What SwiftUI does when a person changes the value.
  private func change(_ host: BakeSwiftUIHostView, _ kind: String, _ key: String, _ value: SUIValue) throws {
    host.model.set(try node(host, kind), key, value, event: "\(key)change".lowercased(), payload: [key: value.any])
  }

  private func shown(_ host: BakeSwiftUIHostView, _ kind: String, _ key: String) throws -> SUIValue? {
    host.model.value(try node(host, kind), key)
  }

  func testEachChangeHasANumberOfItsOwn() throws {
    let host = open()
    try change(host, "toggle", "isOn", .bool(false))
    try change(host, "picker", "selection", .string("date"))
    XCTAssertEqual(sent.map(\.key), ["isOn", "selection"])
    XCTAssertEqual(sent.map(\.change), [1, 2])
    let other = open()
    try change(other, "toggle", "isOn", .bool(false))
    XCTAssertEqual(sent.last?.change, 1, "each Host counts its own changes")
  }

  func testARefusedValueGoesBackAndSwiftUIDrawsAgain() throws {
    let host = open()
    for (kind, key, tapped, said) in [
      ("toggle", "isOn", SUIValue.bool(false), SUIValue.bool(true)),
      ("picker", "selection", SUIValue.string("date"), SUIValue.string("name")),
    ] {
      try change(host, kind, key, tapped)
      XCTAssertEqual(try shown(host, kind, key), tapped, "\(key): the tapped value shows until the app answers")
      var draws = 0
      let watch = host.model.objectWillChange.sink { draws += 1 }
      host.applyPayload(tree(answered: sent.last?.change ?? sent.count))
      watch.cancel()
      XCTAssertEqual(try shown(host, kind, key), said, key)
      XCTAssertEqual(draws, 1, "\(key): SwiftUI hears that the value went back")
    }
  }

  func testTheAnswerOfTheFirstTapKeepsTheValueOfTheSecond() throws {
    let host = open()
    try change(host, "toggle", "isOn", .bool(false))
    let first = sent.last?.change ?? 1
    try change(host, "toggle", "isOn", .bool(true))
    try change(host, "toggle", "isOn", .bool(false))
    host.applyPayload(tree(answered: first))
    XCTAssertEqual(try shown(host, "toggle", "isOn"), .bool(false), "a refused first tap")
    host.applyPayload(tree(note: "another tree", answered: first))
    XCTAssertEqual(try shown(host, "toggle", "isOn"), .bool(false), "a new tree that does not know the last tap")
    host.applyPayload(tree(note: "another tree", answered: first + 2))
    XCTAssertEqual(try shown(host, "toggle", "isOn"), .bool(true), "the answer of the last tap")
  }

  func testAnAnswerLeavesTypedTextAlone() throws {
    let host = open()
    try change(host, "textfield", "text", .string("typed"))
    try change(host, "toggle", "isOn", .bool(false))
    host.applyPayload(tree(answered: sent.last?.change ?? 2))
    XCTAssertEqual(try shown(host, "toggle", "isOn"), .bool(true))
    XCTAssertEqual(try shown(host, "textfield", "text"), .string("typed"))
    host.applyPayload(tree(text: "typed", answered: sent.last?.change ?? 2))
    XCTAssertEqual(host.model.pending.count, 0, "a new tree is the truth for the text, as before")
  }

  func testATreeThatLeftBeforeTheFirstTapWasHeardKeepsIt() throws {
    let host = open()
    try change(host, "toggle", "isOn", .bool(false))
    host.applyPayload(tree(note: "on its way", answered: 0))
    XCTAssertEqual(try shown(host, "toggle", "isOn"), .bool(false))
    host.applyPayload(tree(note: "on its way", answered: 1))
    XCTAssertEqual(try shown(host, "toggle", "isOn"), .bool(true))
  }

  func testATreeOfAnOlderBundleIsTheTruthForAll() throws {
    let host = open()
    try change(host, "toggle", "isOn", .bool(false))
    try change(host, "textfield", "text", .string("typed"))
    host.applyPayload(tree(note: "no number"))
    XCTAssertEqual(try shown(host, "toggle", "isOn"), .bool(true))
    XCTAssertEqual(try shown(host, "textfield", "text"), .string("app"))
  }

  func testAValueThatTheAppDoesNotGiveBelongsToTheControl() throws {
    func tree(_ toggle: String, _ picker: String, note: String, answered: Int?) -> String {
      """
      {"id": 1, "kind": "host", "props": {}, "text": "", "children": [
        {"id": 2, "kind": "toggle", "props": {\(toggle)}, "text": "", "children": []},
        {"id": 3, "kind": "picker", "props": {\(picker)}, "text": "", "children": []},
        {"id": 5, "kind": "text", "props": {}, "text": "\(note)", "children": []}
      ]\(answered.map { ", \"answered\": \($0)" } ?? "")}
      """
    }
    let host = open()
    host.applyPayload(tree("", "", note: "", answered: 0))
    try change(host, "toggle", "isOn", .bool(true))
    try change(host, "picker", "selection", .string("date"))
    for answered in [0, 2] {
      host.applyPayload(tree("", "", note: "later \(answered)", answered: answered))
      XCTAssertEqual(try shown(host, "toggle", "isOn"), .bool(true), "another prop changed")
      XCTAssertEqual(try shown(host, "picker", "selection"), .string("date"), "another prop changed")
    }
    host.applyPayload(tree(#""isOn": false"#, #""selection": null"#, note: "", answered: 2))
    XCTAssertEqual(try shown(host, "toggle", "isOn"), .bool(false), "the app gives a value now")
    XCTAssertEqual(try shown(host, "picker", "selection"), .null, "no choice is a value of the app too")
    host.applyPayload(tree("", "", note: "", answered: 2))
    try change(host, "toggle", "isOn", .bool(true))
    host.applyPayload(#"{"id": 1, "kind": "host", "props": {}, "text": "", "children": [], "answered": 3}"#)
    XCTAssertEqual(host.model.pending.count, 0, "a control that is gone leaves nothing")

    let older = open()
    try change(older, "picker", "selection", .string("date"))
    older.applyPayload(tree(#""isOn": true"#, "", note: "", answered: nil))
    XCTAssertNil(try shown(older, "picker", "selection"), "an older bundle leaves the key out for no choice")
  }

  /// Moves the switch to off as a finger does. These tests run without an app, and `sendActions(for:)` reaches a target with
  /// a selector, as SwiftUI's is, only through one. So this calls what the switch has registered.
  private func turnOff(_ control: UISwitch) -> [String] {
    control.setOn(false, animated: false)
    var called: [String] = []
    control.enumerateEventHandlers { action, targetAction, event, _ in
      guard event.contains(.valueChanged) else { return }
      if let action {
        action.performWithSender(control, target: nil)
        called.append("action")
      } else if let (target, selector) = targetAction, let target {
        _ = (target as AnyObject).perform(selector, with: control, with: nil)
        called.append("\(type(of: target)) \(selector)")
      }
    }
    return called
  }

  /// Ends when the main run loop has drawn what has changed: just before it sleeps, after SwiftUI and Core Animation.
  private func waitForDrawing() {
    let drawn = expectation(description: "the run loop has drawn")
    let observer = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.beforeWaiting.rawValue, false, .max) { _, _ in
      drawn.fulfill()
    }
    CFRunLoopAddObserver(CFRunLoopGetMain(), observer, .commonModes)
    wait(for: [drawn], timeout: 5)
  }

  func testTheSwitchOnTheScreenGoesBack() throws {
    try checkSwitch(answersInSameTurn: [true, false])
  }

  func testFirstTapWithImmediateAnswer() throws {
    try checkSwitch(answersInSameTurn: [true])
  }

  func testFirstTapWithDelayedAnswer() throws {
    try checkSwitch(answersInSameTurn: [false])
  }

  private func checkSwitch(answersInSameTurn: [Bool]) throws {
    let host = open()
    func find(_ view: UIView) -> UISwitch? { (view as? UISwitch) ?? view.subviews.lazy.compactMap(find).first }
    let control = try XCTUnwrap(find(host), "SwiftUI draws a Toggle as a UISwitch")
    XCTAssertTrue(control.isOn)
    let listen = host.onSwiftUIEvent

    for (index, inTheSameTurn) in answersInSameTurn.enumerated() {
      sent = []
      host.onSwiftUIEvent = { [weak self, weak host] id, type, envelope in
        listen?(id, type, envelope)
        guard inTheSameTurn, let self, let host else { return }
        host.applyPayload(self.tree(answered: self.sent.last?.change ?? 1))
      }
      let called = turnOff(control)
      XCTAssertEqual(sent.map(\.key), ["isOn"], "SwiftUI heard the switch, which called \(called)")
      XCTAssertEqual(sent.last?.change, index + 1, "each host starts with change 1")
      if !inTheSameTurn {
        waitForDrawing()
        XCTAssertFalse(control.isOn, "the tapped value shows until the app answers")
        host.applyPayload(tree(answered: sent.last?.change ?? (index + 1)))
      }
      for _ in 0..<30 where !control.isOn { RunLoop.main.run(until: Date().addingTimeInterval(0.1)) }
      XCTAssertEqual(try shown(host, "toggle", "isOn"), .bool(true), "the model accepted the answer")
      XCTAssertTrue(try XCTUnwrap(find(host)).isOn, "the mounted switch reflects the answer")
      XCTAssertTrue(control.isOn, "the switch shows what the app says, answered in the same turn: \(inTheSameTurn)")
    }
  }
}
#endif
