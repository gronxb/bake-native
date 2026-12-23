#if canImport(UIKit)
@testable import BakeNativeKit
import Foundation
import UIKit
import XCTest

@MainActor
final class TextEditingTests: XCTestCase {
  func testEmptyBackspaceSendsKeyWithoutBeforeInputOrInput() {
    let field = BakeTextInput()
    let area = BakeTextArea()
    for (editing, erase) in [(field.textEditing, { field.deleteBackward() }), (area.textEditing, { area.deleteBackward() })] {
      var events: [String] = []
      editing.onKey = { phase, key, code, keyCode, isComposing in
        XCTAssertEqual(code, "Backspace")
        XCTAssertEqual(keyCode, 8)
        XCTAssertFalse(isComposing)
        events.append("\(phase == .down ? "D" : "U"):\(key)")
        return true
      }
      editing.onBeforeInput = { inputType, _, _, _ in
        XCTFail("Empty backspace must not fire beforeinput (got \(inputType))")
        return true
      }
      editing.onInput = { meta in
        XCTFail("Empty backspace must not fire input (got \(meta))")
      }
      erase()
      XCTAssertEqual(events, ["D:Backspace", "U:Backspace"])
    }
  }

  /// #771: a value from JavaScript during a syllable ends it without a compositionend, as React in Chromium does.
  private func composeThenSetValue(
    _ value: String = "ㅎ",
    insideTheKey: Bool,
    nextKey: String? = nil
  ) -> [String: [String]] {
    let field = BakeTextInput(frame: CGRect(x: 0, y: 100, width: 200, height: 40))
    let area = BakeTextArea(frame: CGRect(x: 0, y: 0, width: 200, height: 80))
    let inputs: [(String, BakeTextEditing, UITextInput, () -> Void)] = [
      ("field", field.textEditing, field, { field.applyControl(value: value, disabled: false) }),
      ("area", area.textEditing, area, { area.applyControl(value: value, disabled: false) }),
    ]
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    window.addSubview(field)
    window.addSubview(area)
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    var traces: [String: [String]] = [:]
    for (name, editing, input, setValue) in inputs {
      var trace: [String] = []
      editing.onComposition = { phase, data in
        if phase != .update { trace.append("\(phase):\(data)") }
      }
      editing.onInput = { meta in
        trace.append("input:\(meta.value)")
        if insideTheKey, meta.value == "하" { setValue() }
      }
      XCTAssertTrue((input as? UIView)?.becomeFirstResponder() == true, name)
      let caret = NSRange(location: 1, length: 0)
      input.setMarkedText("ㅎ", selectedRange: caret)
      input.setMarkedText("하", selectedRange: caret)
      if !insideTheKey { setValue() }
      if let nextKey { input.setMarkedText(nextKey, selectedRange: caret) }
      let whole = input.textRange(from: input.beginningOfDocument, to: input.endOfDocument)
      trace.append("text:\(whole.flatMap { input.text(in: $0) } ?? "")")
      trace.append("composing:\(input.markedTextRange != nil)")
      traces[name] = trace
    }
    return traces
  }

  private let afterAnOlderValue = ["start:", "input:ㅎ", "input:하", "text:ㅎ", "composing:false"]

  func testAValueSetAfterTheKeyEndsTheSyllableWithoutACompositionEnd() {
    let traces = composeThenSetValue(insideTheKey: false)
    XCTAssertEqual(traces["field"], afterAnOlderValue)
    XCTAssertEqual(traces["area"], afterAnOlderValue)
  }

  func testAValueSetInsideTheKeyEndsTheSyllableWithoutACompositionEnd() {
    let traces = composeThenSetValue(insideTheKey: true)
    XCTAssertEqual(traces["field"], afterAnOlderValue)
    XCTAssertEqual(traces["area"], afterAnOlderValue)
  }

  func testTheNextKeyAfterAnOlderValueStartsANewSyllable() {
    let traces = composeThenSetValue(insideTheKey: false, nextKey: "한")
    let expected = ["start:", "input:ㅎ", "input:하", "start:", "input:ㅎ한", "text:ㅎ한", "composing:true"]
    XCTAssertEqual(traces["field"], expected)
    XCTAssertEqual(traces["area"], expected)
  }

  func testTheNextKeyAfterAClearDoesNotBringTheSyllableBack() {
    let traces = composeThenSetValue("", insideTheKey: false, nextKey: "ㄱ")
    let expected = ["start:", "input:ㅎ", "input:하", "start:", "input:ㄱ", "text:ㄱ", "composing:true"]
    XCTAssertEqual(traces["field"], expected)
    XCTAssertEqual(traces["area"], expected)
  }

  /// A controlled field: every input sets the state, and the state is the field's value.
  func testALateClearOfAControlledFieldLeavesTheStateEmptyToo() {
    let field = BakeTextInput(frame: CGRect(x: 0, y: 100, width: 200, height: 40))
    let area = BakeTextArea(frame: CGRect(x: 0, y: 0, width: 200, height: 80))
    let inputs: [(String, BakeTextEditing, UITextInput, (String) -> Void)] = [
      ("field", field.textEditing, field, { field.applyControl(value: $0, disabled: false) }),
      ("area", area.textEditing, area, { area.applyControl(value: $0, disabled: false) }),
    ]
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 480))
    window.addSubview(field)
    window.addSubview(area)
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    for (name, editing, input, setValue) in inputs {
      var state = ""
      var ends: [String] = []
      editing.onInput = { meta in
        state = meta.value
        setValue(state)
      }
      editing.onComposition = { phase, data in
        if phase == .end { ends.append(data) }
      }
      func text() -> String {
        input.textRange(from: input.beginningOfDocument, to: input.endOfDocument).flatMap { input.text(in: $0) } ?? ""
      }
      XCTAssertTrue((input as? UIView)?.becomeFirstResponder() == true, name)
      let caret = NSRange(location: 1, length: 0)
      input.setMarkedText("ㅎ", selectedRange: caret)
      input.setMarkedText("하", selectedRange: caret)
      XCTAssertEqual(state, "하", name)

      state = ""
      setValue(state)
      XCTAssertEqual(state, "", "\(name): the state after the clear")
      XCTAssertEqual(text(), "", "\(name): the text after the clear")
      XCTAssertEqual(ends, [], "\(name): the app ended the syllable, not the user")

      // The user's own keys and the user's own end are still reported.
      input.setMarkedText("가", selectedRange: caret)
      XCTAssertEqual(state, "가", name)
      input.unmarkText()
      XCTAssertEqual(state, "가", name)
      XCTAssertEqual(text(), "가", name)
      XCTAssertEqual(ends, ["가"], name)
    }
  }

  func testTextAreaInsertCancelAndLineBreakSequence() {
    let area = BakeTextArea(frame: CGRect(x: 0, y: 0, width: 200, height: 80))
    var blockKey = false
    var blockBeforeInput = false
    var trace: [String] = []

    area.textEditing.onKey = { phase, key, code, keyCode, _ in
      if phase == .down {
        trace.append("D:\(key):\(code):\(keyCode)")
        return !blockKey
      } else {
        trace.append("U:\(key)")
        return true
      }
    }
    area.textEditing.onBeforeInput = { inputType, data, cancelable, _ in
      XCTAssertTrue(cancelable)
      trace.append("B:\(inputType):\(data ?? "null")")
      return !blockBeforeInput
    }
    area.textEditing.onInput = { meta in
      trace.append("I:\(meta.inputType):\(meta.data ?? "null"):\(meta.value)")
    }

    // 1. Allowed character insert
    area.insertText("a")
    XCTAssertEqual(area.text, "a")
    XCTAssertEqual(trace, [
      "D:a:KeyA:65",
      "B:insertText:a",
      "I:insertText:a:a",
      "U:a",
    ])

    // 2. Blocked in keydown -> no beforeinput, no input, value unchanged
    trace.removeAll()
    blockKey = true
    area.deleteBackward()
    XCTAssertEqual(area.text, "a")
    XCTAssertEqual(trace, ["D:Backspace:Backspace:8", "U:Backspace"])

    // 3. Blocked in beforeinput -> no input, value unchanged
    trace.removeAll()
    blockKey = false
    blockBeforeInput = true
    area.deleteBackward()
    XCTAssertEqual(area.text, "a")
    XCTAssertEqual(trace, [
      "D:Backspace:Backspace:8",
      "B:deleteContentBackward:null",
      "U:Backspace",
    ])

    // 4. Programmatic controlled value replacement does not emit spurious input
    trace.removeAll()
    blockBeforeInput = false
    area.applyControl(value: "x", disabled: false)
    XCTAssertEqual(area.text, "x")
    XCTAssertTrue(trace.isEmpty)

    // 5. Subsequent real user key and backspace work cleanly
    area.insertText("e")
    XCTAssertEqual(area.text, "xe")
    XCTAssertEqual(trace, [
      "D:e:KeyE:69",
      "B:insertText:e",
      "I:insertText:e:xe",
      "U:e",
    ])

    trace.removeAll()
    area.deleteBackward()
    XCTAssertEqual(area.text, "x")
    XCTAssertEqual(trace, [
      "D:Backspace:Backspace:8",
      "B:deleteContentBackward:null",
      "I:deleteContentBackward:null:x",
      "U:Backspace",
    ])

    // 6. Line break on textarea
    trace.removeAll()
    area.insertText("\n")
    XCTAssertEqual(area.text, "x\n")
    XCTAssertEqual(trace, [
      "D:Enter:Enter:13",
      "B:insertLineBreak:null",
      "I:insertLineBreak:null:x\n",
      "U:Enter",
    ])
  }

  func testTextInputReturnKeyRespectsPreventDefault() async throws {
    let field = BakeTextInput(frame: CGRect(x: 0, y: 0, width: 200, height: 40))
    var submitted = false
    var preventEnter = true
    var phases: [String] = []

    field.setHandlers(
      onChange: nil,
      onFocus: nil,
      onBlur: nil,
      onSubmit: { _ in submitted = true }
    )
    field.textEditing.onKey = { phase, key, code, keyCode, _ in
      XCTAssertEqual(key, "Enter")
      XCTAssertEqual(code, "Enter")
      XCTAssertEqual(keyCode, 13)
      phases.append(phase == .down ? "D" : "U")
      return phase == .down ? !preventEnter : true
    }

    let allowedWhenPrevented = field.textFieldShouldReturn(field)
    XCTAssertFalse(allowedWhenPrevented)
    XCTAssertFalse(submitted)
    XCTAssertEqual(phases, ["D", "U"])

    // Advance past 50ms debounce and allow Enter
    try await Task.sleep(for: .milliseconds(70))

    phases.removeAll()
    preventEnter = false
    let allowedWhenNotPrevented = field.textFieldShouldReturn(field)
    XCTAssertTrue(allowedWhenNotPrevented)
    XCTAssertTrue(submitted)
    XCTAssertEqual(phases, ["D", "U"])
  }

  func testTraitsReachBothUIKitControls() {
    let traits = BakeInputTraits("""
      {"inputMode":"email","enterKeyHint":"send","autoCapitalize":"none","autoCorrect":false,"spellCheck":true,"autoComplete":"email"}
      """)
    let field = BakeTextInput()
    let area = BakeTextArea()
    for view: UIView & BakeMobileInputView in [field, area] {
      traits.apply(to: view, defaultReturnKey: .done)
      XCTAssertEqual(view.keyboardType, .emailAddress)
      XCTAssertEqual(view.returnKeyType, .send)
      XCTAssertEqual(view.autocapitalizationType, .none)
      XCTAssertEqual(view.autocorrectionType, .no)
      XCTAssertEqual(view.spellCheckingType, .yes)
      XCTAssertNil(view.inputView)
    }
    XCTAssertEqual(field.textContentType, .emailAddress)
    XCTAssertEqual(area.textContentType, .emailAddress)

    let noneTraits = BakeInputTraits("""
      {"inputMode":"none"}
      """)
    for view: UIView & BakeMobileInputView in [field, area] {
      noneTraits.apply(to: view, defaultReturnKey: .done)
      XCTAssertNotNil(view.inputView, "inputMode='none' must install an empty inputView")
    }
  }

  func testResigningActiveDoesNotHideThePageOrWakeHiddenRoots() {
    let js = """
      globalThis.__bnHostListeners["__bakeAppState"] = [state => console.log("STATE=" + state)];
      globalThis.__bnHostListeners["__bakeVisibility"] = [state => console.log("VIS=" + state)];
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    defer { root.destroy() }
    var logs: [String] = []
    root.onJsLog = { _, msg in logs.append(msg) }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: root.bounds.size, deferHermes: false)

    let center = NotificationCenter.default
    center.post(name: UIApplication.willResignActiveNotification, object: nil)
    center.post(name: UIApplication.didBecomeActiveNotification, object: nil)
    center.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
    center.post(name: UIApplication.willResignActiveNotification, object: nil)
    center.post(name: UIApplication.didBecomeActiveNotification, object: nil)
    XCTAssertEqual(logs.filter { $0.hasPrefix("STATE=") || $0.hasPrefix("VIS=") },
                   ["STATE=inactive", "STATE=active", "VIS=hidden"])
  }

  func testVisibilityNotificationsDeduplicateBackgroundAndForeground() {
    let js = """
      globalThis.__visLog = [];
      globalThis.__bnHostListeners["__bakeVisibility"] = [function(state) {
        globalThis.__visLog.push(state);
        console.log("VIS=" + state);
      }];
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    var logs: [String] = []
    root.onJsLog = { _, msg in logs.append(msg) }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 390, height: 844), deferHermes: false)

    NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
    NotificationCenter.default.post(name: UIScene.didEnterBackgroundNotification, object: nil)
    NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
    NotificationCenter.default.post(name: UIScene.willEnterForegroundNotification, object: nil)

    let visEvents = logs.filter { $0.hasPrefix("VIS=") }
    XCTAssertEqual(visEvents, ["VIS=hidden", "VIS=visible"], "Expected deduplicated hidden -> visible, got \(visEvents)")
    root.destroy()
  }

  func testKeyboardFrameChangeAndHide() {
    let js = """
      __bn.observeKeyboard(1, true);
      globalThis.__bnHostListeners["__bakeKeyboard"] = [function() {
        var obj = __bn.keyboardState();
        console.log("keyboard=" + Math.round(obj.height));
      }];
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    var logs: [String] = []
    root.onJsLog = { _, msg in logs.append(msg) }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 390, height: 844), deferHermes: false)

    let kbFrame = CGRect(x: 0, y: 544, width: 390, height: 300)
    NotificationCenter.default.post(
      name: UIResponder.keyboardWillChangeFrameNotification,
      object: nil,
      userInfo: [
        UIResponder.keyboardFrameEndUserInfoKey: NSValue(cgRect: kbFrame),
        UIResponder.keyboardAnimationDurationUserInfoKey: 0.0,
      ]
    )
    NotificationCenter.default.post(name: UIResponder.keyboardWillHideNotification, object: nil)

    let frames = logs.filter { $0.hasPrefix("keyboard=") }
    XCTAssertTrue(frames.contains("keyboard=300"), "Expected height 300 on keyboard frame change, got \(frames)")
    XCTAssertEqual(frames.last, "keyboard=0", "Expected height 0 on keyboard hide, got \(frames)")
    root.destroy()
  }

  func testBakeDialogsPromptDetachedRootRejectsUnavailable() {
    let js = """
      Promise.all([
        Promise.resolve(__bn.invokeModule("BakeDialogs", "prompt", ["Your name?", "Ada"])).then(
          function(v) { return "OK:" + v; },
          function(e) { return "ERR:" + (e && e.code ? e.code + ": " : "") + (e && e.message ? e.message : String(e)); }
        ),
        Promise.resolve(__bn.invokeModule("BakeDialogs", "confirm", ["Proceed?"])).then(
          function(v) { return "OK:" + v; },
          function(e) { return "ERR:" + (e && e.code ? e.code + ": " : "") + (e && e.message ? e.message : String(e)); }
        ),
        Promise.resolve(__bn.invokeModule("BakeDialogs", "alert", ["Notice"])).then(
          function(v) { return "OK:" + v; },
          function(e) { return "ERR:" + (e && e.code ? e.code + ": " : "") + (e && e.message ? e.message : String(e)); }
        )
      ]).then(function(results) {
        console.log("DIALOGS=" + results.join("|"));
      });
    """
    let root = BakeNativeRootView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    var logs: [String] = []
    let settled = expectation(description: "detached dialogs settle")
    root.onJsLog = { _, msg in
      logs.append(msg)
      if msg.hasPrefix("DIALOGS=") { settled.fulfill() }
    }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 390, height: 844), deferHermes: false)
    wait(for: [settled], timeout: 1.0)

    let line = logs.first(where: { $0.hasPrefix("DIALOGS=") }) ?? ""
    XCTAssertTrue(line.contains("E_UNAVAILABLE"), "Expected E_UNAVAILABLE rejection for detached root, got logs=\(logs)")
    let parts = line.dropFirst("DIALOGS=".count).split(separator: "|")
    XCTAssertEqual(parts.count, 3, "Expected 3 settled dialog calls, got \(line)")
    for p in parts {
      XCTAssertTrue(p.hasPrefix("ERR:") && p.contains("E_UNAVAILABLE"), "Expected ERR with E_UNAVAILABLE, got \(p)")
    }
    root.destroy()
  }
}
#endif
