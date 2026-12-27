// Never merged. A hand and an eye for one program: port-walk.mjs writes one JSON object per line, this answers each with
// one line. Only for a hosted Mac, where nobody's screen, mouse or keyboard is in use.
import AppKit
import ApplicationServices

guard ProcessInfo.processInfo.environment["RUNNER_ENVIRONMENT"] == "github-hosted" else {
  print("only on a hosted runner")
  exit(9)
}

let pid = pid_t(CommandLine.arguments[1])!
let program = AXUIElementCreateApplication(pid)
AXUIElementSetMessagingTimeout(program, 5)
var nodes: [AXUIElement] = []
let names = [
  kAXRoleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXEnabledAttribute,
  kAXPositionAttribute, kAXSizeAttribute, kAXChildrenAttribute, kAXFocusedAttribute, kAXSubroleAttribute,
]

func point(_ value: AnyObject) -> CGPoint {
  var result = CGPoint.zero
  if CFGetTypeID(value) == AXValueGetTypeID() { AXValueGetValue(value as! AXValue, .cgPoint, &result) }
  return result
}

func size(_ value: AnyObject) -> CGSize {
  var result = CGSize.zero
  if CFGetTypeID(value) == AXValueGetTypeID() { AXValueGetValue(value as! AXValue, .cgSize, &result) }
  return result
}

func collect(_ element: AXUIElement, _ depth: Int, _ found: inout [[String: Any]]) {
  if depth > 60 || nodes.count > 4000 { return }
  var copied: CFArray?
  let error = AXUIElementCopyMultipleAttributeValues(element, names as CFArray, AXCopyMultipleAttributeOptions(), &copied)
  guard error == .success, let values = copied as [AnyObject]?, values.count == names.count else { return }
  let at = point(values[5]), box = size(values[6])
  var node: [String: Any] = [:]
  node["i"] = nodes.count
  node["depth"] = depth
  node["role"] = values[0] as? String ?? ""
  node["title"] = values[1] as? String ?? ""
  node["label"] = values[2] as? String ?? ""
  if let text = values[3] as? String { node["value"] = text } else if let number = values[3] as? NSNumber { node["value"] = number.stringValue }
  node["enabled"] = (values[4] as? NSNumber)?.boolValue ?? true
  node["focused"] = (values[8] as? NSNumber)?.boolValue ?? false
  node["subrole"] = values[9] as? String ?? ""
  node["x"] = Double(at.x)
  node["y"] = Double(at.y)
  node["w"] = Double(box.width)
  node["h"] = Double(box.height)
  nodes.append(element)
  found.append(node)
  for child in values[7] as? [AXUIElement] ?? [] { collect(child, depth + 1, &found) }
}

func post(_ event: CGEvent?) {
  event?.post(tap: .cghidEventTap)
  usleep(12_000)
}

func click(_ x: Double, _ y: Double, _ right: Bool, _ hold: Double) {
  let at = CGPoint(x: x, y: y)
  let button: CGMouseButton = right ? .right : .left
  post(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: at, mouseButton: button))
  post(CGEvent(mouseEventSource: nil, mouseType: right ? .rightMouseDown : .leftMouseDown, mouseCursorPosition: at, mouseButton: button))
  usleep(UInt32(hold * 1000))
  post(CGEvent(mouseEventSource: nil, mouseType: right ? .rightMouseUp : .leftMouseUp, mouseCursorPosition: at, mouseButton: button))
}

func key(_ code: CGKeyCode, _ flags: CGEventFlags, _ text: String?) {
  for down in [true, false] {
    let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)
    event?.flags = flags
    if let text {
      let units = Array(text.utf16)
      event?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
    }
    post(event)
  }
}

func windows() -> [[String: Any]] {
  var found: [[String: Any]] = []
  for window in CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? [] {
    guard window[kCGWindowOwnerPID as String] as? Int32 == pid, window[kCGWindowLayer as String] as? Int == 0 else { continue }
    let box = window[kCGWindowBounds as String] as? [String: Any] ?? [:]
    found.append([
      "id": window[kCGWindowNumber as String] ?? 0, "x": box["X"] ?? 0, "y": box["Y"] ?? 0, "w": box["Width"] ?? 0,
      "h": box["Height"] ?? 0, "title": window[kCGWindowName as String] ?? "",
    ])
  }
  return found
}

func resize(_ width: Double, _ height: Double) -> Bool {
  var value: CFTypeRef?
  AXUIElementCopyAttributeValue(program, kAXWindowsAttribute as CFString, &value)
  guard let window = (value as? [AXUIElement])?.first else { return false }
  var corner = CGPoint(x: 10, y: 30), wanted = CGSize(width: width, height: height)
  AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, AXValueCreate(.cgPoint, &corner)!)
  return AXUIElementSetAttributeValue(window, kAXSizeAttribute as CFString, AXValueCreate(.cgSize, &wanted)!) == .success
}

func read(_ file: String) -> [String: Any] {
  guard let image = NSImage(contentsOfFile: file)?.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return ["error": "no picture"] }
  let w = image.width, h = image.height
  var bytes = [UInt8](repeating: 0, count: w * h * 4)
  let space = CGColorSpace(name: CGColorSpace.sRGB)!
  let context = CGContext(data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
  var count: [UInt32: Int] = [:]
  for i in stride(from: 0, to: bytes.count, by: 4) {
    var color: UInt32 = 0
    for j in 0..<3 { color = color << 8 | UInt32(bytes[i + j]) }
    count[color, default: 0] += 1
  }
  let most = count.max { $0.value < $1.value }!
  return [
    "w": w, "h": h, "colours": count.count, "most": String(format: "#%06x", most.key),
    "share": Double(most.value) / Double(w * h),
  ]
}

func answer(_ ask: [String: Any]) -> [String: Any] {
  func number(_ name: String) -> Double { (ask[name] as? NSNumber)?.doubleValue ?? 0 }
  switch ask["do"] as? String ?? "" {
  case "allowed":
    return ["pictures": CGPreflightScreenCaptureAccess(), "controls": AXIsProcessTrusted()]
  case "front":
    AXUIElementSetAttributeValue(program, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
    usleep(300_000)
    var front: CFTypeRef?
    AXUIElementCopyAttributeValue(program, kAXFrontmostAttribute as CFString, &front)
    let screen = CGDisplayBounds(CGMainDisplayID())
    return ["ok": (front as? NSNumber)?.boolValue ?? false, "screen": "\(Int(screen.width))x\(Int(screen.height))"]
  case "tree":
    nodes = []
    var found: [[String: Any]] = []
    collect(program, 0, &found)
    return ["nodes": found]
  case "press":
    let i = Int(number("i"))
    guard i < nodes.count else { return ["error": "no such node"] }
    return ["code": Int(AXUIElementPerformAction(nodes[i], (ask["action"] as? String ?? kAXPressAction) as CFString).rawValue)]
  case "click":
    click(number("x"), number("y"), ask["right"] as? Bool ?? false, max(40, number("hold")))
    return ["ok": true]
  case "drag":
    let (from, to, y) = (number("x"), number("tx"), number("y"))
    func at(_ part: Double) -> CGPoint { CGPoint(x: from + (to - from) * part, y: y) }
    post(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: at(0), mouseButton: .left))
    post(CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: at(0), mouseButton: .left))
    usleep(60_000)
    for step in 1...20 {
      post(CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: at(Double(step) / 20), mouseButton: .left))
      usleep(16_000)
    }
    usleep(150_000)
    post(CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: at(1), mouseButton: .left))
    return ["ok": true]
  case "type":
    for character in ask["text"] as? String ?? "" { key(0, [], String(character)) }
    return ["ok": true]
  case "key":
    var flags: CGEventFlags = []
    if ask["command"] as? Bool ?? false { flags.insert(.maskCommand) }
    if ask["shift"] as? Bool ?? false { flags.insert(.maskShift) }
    key(CGKeyCode(number("code")), flags, nil)
    return ["ok": true]
  case "wheel":
    post(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: number("x"), y: number("y")), mouseButton: .left))
    post(CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: Int32(number("by")), wheel2: 0, wheel3: 0))
    return ["ok": true]
  case "windows":
    return ["windows": windows()]
  case "size":
    return ["ok": resize(number("w"), number("h"))]
  case "read":
    return read(ask["file"] as? String ?? "")
  default:
    return ["error": "unknown"]
  }
}

setvbuf(stdout, nil, _IONBF, 0)
while let line = readLine() {
  let ask = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] ?? [:]
  let data = try! JSONSerialization.data(withJSONObject: answer(ask))
  print(String(decoding: data, as: UTF8.self))
}
