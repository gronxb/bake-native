// Window-addressed macOS real-input helper for BakeNative E2E.
//
// Delivers primary clicks, secondary clicks, double clicks, mouse moves, drags, and continuous
// scroll-wheel events directly to the target process via:
//   NSEvent.mouseEvent(..., windowNumber:)!.cgEvent!.postToPid(pid)
//
// Zero system cursor warp: the user's real pointer stays untouched.
// Activates the target app first (as a user would) and provides AXUIElementCopyElementAtPosition
// hit-test ancestry inspection so callers fail loudly before clicking an occluded element.
//
// Protocol:
//   --serve            Reads one JSON request per stdin line, writes one JSON response per stdout line.
//   --command <json>   Executes a single JSON request and prints one JSON response.
import AppKit
import ApplicationServices
import Foundation

final class EventCounter {
  private var nextValue = 1
  func next() -> Int {
    let value = nextValue
    nextValue += 1
    return value
  }
}

let eventCounter = EventCounter()

struct WindowInfo {
  let pid: pid_t
  let windowNumber: Int
  let bounds: CGRect
}

enum HelperError: Error {
  case message(code: String, text: String)
}

func currentCursorPoint() -> [String: Double] {
  let loc = CGEvent(source: nil)?.location ?? .zero
  return ["x": Double(loc.x), "y": Double(loc.y)]
}

func rectDict(_ r: CGRect) -> [String: Double] {
  ["x": Double(r.minX), "y": Double(r.minY), "width": Double(r.width), "height": Double(r.height)]
}

func resolveApp(pid: pid_t?, appPath: String?) throws -> NSRunningApplication {
  // Pump run loop briefly so NSWorkspace refreshes launched/terminated apps in --serve mode.
  RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.001))
  if let pid {
    guard kill(pid, 0) == 0, let app = NSRunningApplication(processIdentifier: pid), !app.isTerminated else {
      throw HelperError.message(code: "app-not-found", text: "No running macOS application with pid \(pid)")
    }
    return app
  }
  guard let appPath, !appPath.isEmpty else {
    throw HelperError.message(code: "invalid-args", text: "Expected pid or appPath")
  }
  let resolved = URL(fileURLWithPath: appPath).resolvingSymlinksInPath().path
  let matches = NSWorkspace.shared.runningApplications.filter {
    !$0.isTerminated && kill($0.processIdentifier, 0) == 0 && $0.bundleURL?.resolvingSymlinksInPath().path == resolved
  }
  guard matches.count == 1, let app = matches.first else {
    throw HelperError.message(
      code: "app-not-found",
      text: "Expected one running app at \(resolved), found \(matches.count)"
    )
  }
  return app
}

func queryWindows(pid: pid_t) -> [WindowInfo] {
  let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  guard let list = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
    return []
  }
  return list.compactMap { entry in
    guard let layer = entry[kCGWindowLayer as String] as? Int, layer == 0,
          let ownerPid = entry[kCGWindowOwnerPID as String] as? pid_t, ownerPid == pid,
          let winNum = entry[kCGWindowNumber as String] as? Int,
          let boundsDict = entry[kCGWindowBounds as String] as? NSDictionary,
          let bounds = CGRect(dictionaryRepresentation: boundsDict),
          bounds.width > 0, bounds.height > 0 else {
      return nil
    }
    return WindowInfo(pid: pid, windowNumber: winNum, bounds: bounds)
  }
}

func selectReferenceWindow(
  candidates: [WindowInfo],
  preferredWindowNumber: Int?,
  viewportWidth: Double?,
  viewportHeight: Double?
) -> WindowInfo? {
  if let preferred = preferredWindowNumber, let matched = candidates.first(where: { $0.windowNumber == preferred }) {
    return matched
  }
  if let vw = viewportWidth, let vh = viewportHeight, vw > 0, vh > 0 {
    if let exact = candidates.first(where: {
      abs(Double($0.bounds.width) - vw) <= 4.0 && abs(Double($0.bounds.height) - vh) <= 4.0
    }) {
      return exact
    }
  }
  // Prefer the largest layer-0 window when an auxiliary sheet (e.g. NSAlert) sits in front of the main window.
  return candidates.max(by: { $0.bounds.width * $0.bounds.height < $1.bounds.width * $1.bounds.height })
}

func resolveEventTargetWindow(
  candidates: [WindowInfo],
  referenceWindow: WindowInfo,
  localX: Double,
  localY: Double
) -> (window: WindowInfo, localX: Double, localY: Double) {
  let screenPt = CGPoint(x: referenceWindow.bounds.minX + localX, y: referenceWindow.bounds.minY + localY)
  // `candidates` is ordered front-to-back from CGWindowListCopyWindowInfo, so an attached sheet
  // (like an NSAlert) covering `screenPt` is picked first and receives sheet-local coordinates.
  if let front = candidates.first(where: { $0.bounds.contains(screenPt) }) {
    return (front, Double(screenPt.x - front.bounds.minX), Double(screenPt.y - front.bounds.minY))
  }
  return (referenceWindow, localX, localY)
}

func activateAndResolveWindows(
  app: NSRunningApplication,
  preferredWindowNumber: Int?,
  viewportWidth: Double?,
  viewportHeight: Double?,
  shouldActivate: Bool,
  timeoutMs: Int
) throws -> (reference: WindowInfo, all: [WindowInfo]) {
  let deadline = Date(timeIntervalSinceNow: Double(max(timeoutMs, 100)) / 1000.0)
  if shouldActivate && !app.isActive {
    // Activate as a user would so focus and key-window state match real interactive usage.
    app.activate(options: [.activateIgnoringOtherApps])
  }
  while true {
    let all = queryWindows(pid: app.processIdentifier)
    let win = selectReferenceWindow(
      candidates: all,
      preferredWindowNumber: preferredWindowNumber,
      viewportWidth: viewportWidth,
      viewportHeight: viewportHeight
    )
    if let win, (!shouldActivate || app.isActive) {
      if shouldActivate {
        let appAx = AXUIElementCreateApplication(app.processIdentifier)
        var focusedWin: CFTypeRef?
        if AXUIElementCopyAttributeValue(appAx, kAXFocusedWindowAttribute as CFString, &focusedWin) == .success,
           let focusedWin {
          AXUIElementPerformAction(focusedWin as! AXUIElement, kAXRaiseAction as CFString)
        }
      }
      return (win, all)
    }
    if Date() >= deadline {
      if let win {
        if !shouldActivate { return (win, all) }
        throw HelperError.message(
          code: "activation-timeout",
          text: "Timed out waiting for app pid \(app.processIdentifier) to activate (frontmost: \(NSWorkspace.shared.frontmostApplication?.localizedName ?? "none"))"
        )
      }
      throw HelperError.message(
        code: "no-window",
        text: "Expected a visible layer-0 window for app pid \(app.processIdentifier)"
      )
    }
    if shouldActivate && !app.isActive {
      app.activate(options: [.activateIgnoringOtherApps])
    }
    RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.01))
  }
}

func nsEventLocation(localX: Double, localY: Double) -> NSPoint {
  let displayHeight = CGDisplayBounds(CGMainDisplayID()).height
  return NSPoint(x: localX, y: displayHeight - localY)
}

func parseModifiers(_ names: [String]?) -> NSEvent.ModifierFlags {
  guard let names else { return [] }
  var flags: NSEvent.ModifierFlags = []
  for name in names {
    switch name.lowercased() {
    case "shift": flags.insert(.shift)
    case "control", "ctrl": flags.insert(.control)
    case "option", "alt": flags.insert(.option)
    case "command", "cmd", "meta": flags.insert(.command)
    default: break
    }
  }
  return flags
}

func postMouseEvent(
  pid: pid_t,
  windowNumber: Int,
  type: NSEvent.EventType,
  location: NSPoint,
  modifiers: NSEvent.ModifierFlags = [],
  clickCount: Int = 0,
  pressure: Float = 0.0
) throws {
  guard let nsEvent = NSEvent.mouseEvent(
    with: type,
    location: location,
    modifierFlags: modifiers,
    timestamp: ProcessInfo.processInfo.systemUptime,
    windowNumber: windowNumber,
    context: nil,
    eventNumber: eventCounter.next(),
    clickCount: clickCount,
    pressure: pressure
  ), let cgEvent = nsEvent.cgEvent else {
    throw HelperError.message(code: "event-create-failed", text: "Failed to construct NSEvent/CGEvent for type \(type.rawValue)")
  }
  cgEvent.postToPid(pid)
}

func postWheelEvent(
  pid: pid_t,
  windowNumber: Int,
  location: NSPoint,
  modifiers: NSEvent.ModifierFlags,
  dx: Double,
  dy: Double
) throws {
  guard let base = NSEvent.mouseEvent(
    with: .mouseMoved,
    location: location,
    modifierFlags: modifiers,
    timestamp: ProcessInfo.processInfo.systemUptime,
    windowNumber: windowNumber,
    context: nil,
    eventNumber: eventCounter.next(),
    clickCount: 0,
    pressure: 0.0
  ), let cgEvent = base.cgEvent else {
    throw HelperError.message(code: "event-create-failed", text: "Failed to construct base CGEvent for scrollWheel")
  }
  cgEvent.type = .scrollWheel
  cgEvent.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
  cgEvent.setIntegerValueField(.scrollWheelEventPointDeltaAxis1, value: Int64(dy.rounded()))
  cgEvent.setIntegerValueField(.scrollWheelEventPointDeltaAxis2, value: Int64(dx.rounded()))
  cgEvent.setDoubleValueField(.scrollWheelEventFixedPtDeltaAxis1, value: dy)
  cgEvent.setDoubleValueField(.scrollWheelEventFixedPtDeltaAxis2, value: dx)
  cgEvent.setIntegerValueField(.scrollWheelEventDeltaAxis1, value: Int64((dy / 10.0).rounded()))
  cgEvent.setIntegerValueField(.scrollWheelEventDeltaAxis2, value: Int64((dx / 10.0).rounded()))
  cgEvent.postToPid(pid)
}

func axStringAttribute(_ element: AXUIElement, _ attr: String) -> String? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, attr as CFString, &value) == .success, let value else {
    return nil
  }
  if let s = value as? String { return s }
  if let n = value as? NSNumber { return n.stringValue }
  return nil
}

func axFrameLocal(_ element: AXUIElement, windowBounds: CGRect) -> [String: Double]? {
  var posRef: CFTypeRef?
  var sizeRef: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, kAXPositionAttribute as CFString, &posRef) == .success,
        AXUIElementCopyAttributeValue(element, kAXSizeAttribute as CFString, &sizeRef) == .success,
        let posRef, let sizeRef else {
    return nil
  }
  var pt = CGPoint.zero
  var sz = CGSize.zero
  guard AXValueGetValue(posRef as! AXValue, .cgPoint, &pt),
        AXValueGetValue(sizeRef as! AXValue, .cgSize, &sz) else {
    return nil
  }
  return [
    "x": Double(pt.x - windowBounds.minX),
    "y": Double(pt.y - windowBounds.minY),
    "width": Double(sz.width),
    "height": Double(sz.height),
  ]
}

func describeAxChain(_ start: AXUIElement, windowBounds: CGRect) -> [[String: Any]] {
  var chain: [[String: Any]] = []
  var current: AXUIElement? = start
  var depth = 0
  while let element = current, depth < 48 {
    var entry: [String: Any] = [:]
    let role = axStringAttribute(element, kAXRoleAttribute)
    if let role { entry["role"] = role }
    if let subrole = axStringAttribute(element, kAXSubroleAttribute) { entry["subrole"] = subrole }
    if let identifier = axStringAttribute(element, kAXIdentifierAttribute) { entry["identifier"] = identifier }
    if let title = axStringAttribute(element, kAXTitleAttribute) { entry["title"] = title }
    if let desc = axStringAttribute(element, kAXDescriptionAttribute) { entry["description"] = desc }
    if let val = axStringAttribute(element, kAXValueAttribute) { entry["value"] = val }
    if let frame = axFrameLocal(element, windowBounds: windowBounds) { entry["frame"] = frame }
    chain.append(entry)
    if role == kAXWindowRole { break }
    var parentRef: CFTypeRef?
    if AXUIElementCopyAttributeValue(element, kAXParentAttribute as CFString, &parentRef) == .success,
       let parentRef {
      current = (parentRef as! AXUIElement)
    } else {
      current = nil
    }
    depth += 1
  }
  return chain
}

func validateInsideWindow(x: Double, y: Double, bounds: CGRect) throws {
  if !x.isFinite || !y.isFinite || x < 0 || y < 0 || x >= Double(bounds.width) || y >= Double(bounds.height) {
    throw HelperError.message(
      code: "out-of-bounds",
      text: "Point (\(x), \(y)) is outside the \(bounds.width)x\(bounds.height) window"
    )
  }
}

func handleCommand(_ req: [String: Any]) throws -> [String: Any] {
  guard let cmd = req["cmd"] as? String else {
    throw HelperError.message(code: "invalid-args", text: "Missing cmd field")
  }
  if cmd == "cursor" {
    return ["ok": true, "cursor": currentCursorPoint()]
  }

  let pidArg = (req["pid"] as? NSNumber)?.int32Value
  let appPath = req["appPath"] as? String
  let preferredWin = (req["windowNumber"] as? NSNumber)?.intValue
  let viewportWidth = (req["viewportWidth"] as? NSNumber)?.doubleValue
  let viewportHeight = (req["viewportHeight"] as? NSNumber)?.doubleValue
  let shouldActivate = (req["activate"] as? Bool) ?? true
  let timeoutMs = (req["timeoutMs"] as? NSNumber)?.intValue ?? 1500
  let modifiers = parseModifiers(req["modifiers"] as? [String])

  let app = try resolveApp(pid: pidArg, appPath: appPath)
  let resolvedWindows = try activateAndResolveWindows(
    app: app,
    preferredWindowNumber: preferredWin,
    viewportWidth: viewportWidth,
    viewportHeight: viewportHeight,
    shouldActivate: shouldActivate,
    timeoutMs: timeoutMs
  )
  let win = resolvedWindows.reference
  let allWindows = resolvedWindows.all

  switch cmd {
  case "activate":
    return [
      "ok": true,
      "pid": Int(win.pid),
      "windowNumber": win.windowNumber,
      "bounds": rectDict(win.bounds),
      "isActive": app.isActive,
    ]

  case "hitTest":
    guard let x = (req["x"] as? NSNumber)?.doubleValue,
          let y = (req["y"] as? NSNumber)?.doubleValue else {
      throw HelperError.message(code: "invalid-args", text: "hitTest requires numeric x and y")
    }
    try validateInsideWindow(x: x, y: y, bounds: win.bounds)
    let sx = Float(win.bounds.minX + x)
    let sy = Float(win.bounds.minY + y)
    let system = AXUIElementCreateSystemWide()
    var hit: AXUIElement?
    var axErr: AXError = .failure
    let deadline = Date(timeIntervalSinceNow: 0.35)
    while true {
      axErr = AXUIElementCopyElementAtPosition(system, sx, sy, &hit)
      if axErr == .success, hit != nil { break }
      if Date() >= deadline { break }
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.015))
    }
    guard axErr == .success, let hit else {
      throw HelperError.message(
        code: "hit-test-failed",
        text: "AXUIElementCopyElementAtPosition failed at (\(sx), \(sy)) with AXError \(axErr.rawValue)"
      )
    }
    var ownerPid: pid_t = 0
    AXUIElementGetPid(hit, &ownerPid)
    let ownerAppName = NSRunningApplication(processIdentifier: ownerPid)?.localizedName ?? ""
    let chain = describeAxChain(hit, windowBounds: win.bounds)
    return [
      "ok": true,
      "pid": Int(win.pid),
      "windowNumber": win.windowNumber,
      "bounds": rectDict(win.bounds),
      "ownerPid": Int(ownerPid),
      "ownerAppName": ownerAppName,
      "chain": chain,
    ]

  case "click":
    guard let x = (req["x"] as? NSNumber)?.doubleValue,
          let y = (req["y"] as? NSNumber)?.doubleValue else {
      throw HelperError.message(code: "invalid-args", text: "click requires numeric x and y")
    }
    try validateInsideWindow(x: x, y: y, bounds: win.bounds)
    let button = (req["button"] as? String) ?? "left"
    let clickCount = max(1, (req["clickCount"] as? NSNumber)?.intValue ?? 1)
    let holdMs = max(0, (req["holdMs"] as? NSNumber)?.intValue ?? 30)
    let target = resolveEventTargetWindow(candidates: allWindows, referenceWindow: win, localX: x, localY: y)
    let loc = nsEventLocation(localX: target.localX, localY: target.localY)
    let cursorBefore = currentCursorPoint()
    let downType: NSEvent.EventType = button == "right" ? .rightMouseDown : .leftMouseDown
    let upType: NSEvent.EventType = button == "right" ? .rightMouseUp : .leftMouseUp
    try postMouseEvent(pid: target.window.pid, windowNumber: target.window.windowNumber, type: .mouseMoved, location: loc, modifiers: modifiers)
    Thread.sleep(forTimeInterval: 0.005)
    for clickIndex in 1...clickCount {
      try postMouseEvent(
        pid: target.window.pid,
        windowNumber: target.window.windowNumber,
        type: downType,
        location: loc,
        modifiers: modifiers,
        clickCount: clickIndex,
        pressure: 1.0
      )
      if holdMs > 0 { Thread.sleep(forTimeInterval: Double(holdMs) / 1000.0) }
      try postMouseEvent(
        pid: target.window.pid,
        windowNumber: target.window.windowNumber,
        type: upType,
        location: loc,
        modifiers: modifiers,
        clickCount: clickIndex,
        pressure: 0.0
      )
      if clickIndex < clickCount { Thread.sleep(forTimeInterval: 0.03) }
    }
    let cursorAfter = currentCursorPoint()
    return [
      "ok": true,
      "pid": Int(target.window.pid),
      "windowNumber": target.window.windowNumber,
      "bounds": rectDict(target.window.bounds),
      "cursorBefore": cursorBefore,
      "cursorAfter": cursorAfter,
    ]

  case "wheel":
    guard let x = (req["x"] as? NSNumber)?.doubleValue,
          let y = (req["y"] as? NSNumber)?.doubleValue else {
      throw HelperError.message(code: "invalid-args", text: "wheel requires numeric x and y")
    }
    try validateInsideWindow(x: x, y: y, bounds: win.bounds)
    let dx = (req["dx"] as? NSNumber)?.doubleValue ?? 0
    let dy = (req["dy"] as? NSNumber)?.doubleValue ?? 0
    let steps = max(1, (req["steps"] as? NSNumber)?.intValue ?? 1)
    let target = resolveEventTargetWindow(candidates: allWindows, referenceWindow: win, localX: x, localY: y)
    let loc = nsEventLocation(localX: target.localX, localY: target.localY)
    let cursorBefore = currentCursorPoint()
    try postMouseEvent(pid: target.window.pid, windowNumber: target.window.windowNumber, type: .mouseMoved, location: loc, modifiers: modifiers)
    Thread.sleep(forTimeInterval: 0.005)
    let stepDx = dx / Double(steps)
    let stepDy = dy / Double(steps)
    for step in 0..<steps {
      try postWheelEvent(
        pid: target.window.pid,
        windowNumber: target.window.windowNumber,
        location: loc,
        modifiers: modifiers,
        dx: stepDx,
        dy: stepDy
      )
      if step + 1 < steps { Thread.sleep(forTimeInterval: 0.012) }
    }
    let cursorAfter = currentCursorPoint()
    return [
      "ok": true,
      "pid": Int(target.window.pid),
      "windowNumber": target.window.windowNumber,
      "bounds": rectDict(target.window.bounds),
      "cursorBefore": cursorBefore,
      "cursorAfter": cursorAfter,
    ]

  case "move":
    guard let x = (req["x"] as? NSNumber)?.doubleValue,
          let y = (req["y"] as? NSNumber)?.doubleValue else {
      throw HelperError.message(code: "invalid-args", text: "move requires numeric x and y")
    }
    try validateInsideWindow(x: x, y: y, bounds: win.bounds)
    let loc = nsEventLocation(localX: x, localY: y)
    let cursorBefore = currentCursorPoint()
    try postMouseEvent(pid: win.pid, windowNumber: win.windowNumber, type: .mouseMoved, location: loc, modifiers: modifiers)
    let cursorAfter = currentCursorPoint()
    return [
      "ok": true,
      "pid": Int(win.pid),
      "windowNumber": win.windowNumber,
      "bounds": rectDict(win.bounds),
      "cursorBefore": cursorBefore,
      "cursorAfter": cursorAfter,
    ]

  case "drag":
    guard let fromX = (req["fromX"] as? NSNumber)?.doubleValue,
          let fromY = (req["fromY"] as? NSNumber)?.doubleValue,
          let toX = (req["toX"] as? NSNumber)?.doubleValue,
          let toY = (req["toY"] as? NSNumber)?.doubleValue else {
      throw HelperError.message(code: "invalid-args", text: "drag requires numeric fromX, fromY, toX, toY")
    }
    try validateInsideWindow(x: fromX, y: fromY, bounds: win.bounds)
    try validateInsideWindow(x: toX, y: toY, bounds: win.bounds)
    let durationMs = max(0, (req["durationMs"] as? NSNumber)?.doubleValue ?? 300)
    let holdMs = max(0, (req["holdMs"] as? NSNumber)?.doubleValue ?? 0)
    let fromLoc = nsEventLocation(localX: fromX, localY: fromY)
    let toLoc = nsEventLocation(localX: toX, localY: toY)
    let cursorBefore = currentCursorPoint()
    try postMouseEvent(pid: win.pid, windowNumber: win.windowNumber, type: .mouseMoved, location: fromLoc, modifiers: modifiers)
    Thread.sleep(forTimeInterval: 0.005)
    try postMouseEvent(
      pid: win.pid,
      windowNumber: win.windowNumber,
      type: .leftMouseDown,
      location: fromLoc,
      modifiers: modifiers,
      clickCount: 1,
      pressure: 1.0
    )
    if holdMs > 0 { Thread.sleep(forTimeInterval: holdMs / 1000.0) }
    let durationSec = durationMs / 1000.0
    let steps = (durationSec == 0 && fromX == toX && fromY == toY) ? 0 : max(1, Int(ceil(durationSec * 60.0)))
    let start = ProcessInfo.processInfo.systemUptime
    for step in 0..<steps {
      let t = Double(step + 1) / Double(steps)
      let wait = start + durationSec * t - ProcessInfo.processInfo.systemUptime
      if wait > 0 { Thread.sleep(forTimeInterval: wait) }
      let pt = nsEventLocation(
        localX: fromX + (toX - fromX) * t,
        localY: fromY + (toY - fromY) * t
      )
      try postMouseEvent(
        pid: win.pid,
        windowNumber: win.windowNumber,
        type: .leftMouseDragged,
        location: pt,
        modifiers: modifiers,
        clickCount: 1,
        pressure: 1.0
      )
    }
    try postMouseEvent(
      pid: win.pid,
      windowNumber: win.windowNumber,
      type: .leftMouseUp,
      location: toLoc,
      modifiers: modifiers,
      clickCount: 1,
      pressure: 0.0
    )
    let cursorAfter = currentCursorPoint()
    return [
      "ok": true,
      "pid": Int(win.pid),
      "windowNumber": win.windowNumber,
      "bounds": rectDict(win.bounds),
      "cursorBefore": cursorBefore,
      "cursorAfter": cursorAfter,
    ]

  default:
    throw HelperError.message(code: "unknown-cmd", text: "Unknown command: \(cmd)")
  }
}

func emit(_ obj: [String: Any]) {
  if let data = try? JSONSerialization.data(withJSONObject: obj),
     let line = String(data: data, encoding: .utf8) {
    FileHandle.standardOutput.write((line + "\n").data(using: .utf8)!)
  }
}

func runJsonLine(_ line: String) {
  guard let data = line.data(using: .utf8),
        let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
    emit(["ok": false, "code": "invalid-json", "error": "Failed to parse JSON request"])
    return
  }
  let reqId = parsed["id"]
  do {
    var response = try handleCommand(parsed)
    if let reqId { response["id"] = reqId }
    emit(response)
  } catch HelperError.message(let code, let text) {
    var response: [String: Any] = ["ok": false, "code": code, "error": text]
    if let reqId { response["id"] = reqId }
    emit(response)
  } catch {
    var response: [String: Any] = ["ok": false, "code": "internal-error", "error": "\(error)"]
    if let reqId { response["id"] = reqId }
    emit(response)
  }
}

let cliArgs = CommandLine.arguments
if cliArgs.contains("--serve") {
  while let line = readLine() {
    let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { continue }
    runJsonLine(trimmed)
  }
} else if let idx = cliArgs.firstIndex(of: "--command"), idx + 1 < cliArgs.count {
  runJsonLine(cliArgs[idx + 1])
} else {
  fputs("Usage: real-input --serve | --command '<json>'\n", stderr)
  exit(2)
}
