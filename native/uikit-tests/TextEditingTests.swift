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

  func testTextInputReturnKeyRespectsPreventDefault() {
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
    let exp = expectation(description: "return debounce")
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.07) { exp.fulfill() }
    wait(for: [exp], timeout: 1.0)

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

    let exp = expectation(description: "visibility notifications delivered")
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { exp.fulfill() }
    wait(for: [exp], timeout: 1.0)

    let visEvents = logs.filter { $0.hasPrefix("VIS=") }
    XCTAssertEqual(visEvents, ["VIS=hidden", "VIS=visible"], "Expected deduplicated hidden -> visible, got \(visEvents)")
    root.destroy()
  }

  func testVisualViewportKeyboardFrameChangeAndHide() {
    let js = """
      __bn.observeKeyboard(4, true);
      globalThis.__bnHostListeners["__bakeVisualViewport"] = [function() {
        var obj = __bn.visualViewportState();
        console.log("VV=" + Math.round(obj.width) + "x" + Math.round(obj.height) + " top=" + obj.offsetTop);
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

    let exp = expectation(description: "visualViewport events delivered")
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { exp.fulfill() }
    wait(for: [exp], timeout: 1.0)

    let vvEvents = logs.filter { $0.hasPrefix("VV=") }
    XCTAssertTrue(vvEvents.contains("VV=390x544 top=0"), "Expected shrunk height 544 on keyboard frame change, got \(vvEvents)")
    XCTAssertEqual(vvEvents.last, "VV=390x844 top=0", "Expected restored height 844 on keyboard hide, got \(vvEvents)")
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
    root.onJsLog = { _, msg in logs.append(msg) }
    root.loadBundle(baked: nil, bundle: Data(js.utf8), initialSize: CGSize(width: 390, height: 844), deferHermes: false)

    let exp = expectation(description: "detached dialogs settle")
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { exp.fulfill() }
    wait(for: [exp], timeout: 1.0)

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
