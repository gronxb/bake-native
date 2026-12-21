// Desktop locators report points relative to the entire window, including the title bar.
// GPUI receives taps and drags through the system pointer. Limit them to the foreground test window.
import AppKit

func fail(_ message: String) -> Never {
  fputs(message + "\n", stderr)
  exit(1)
}

let args = CommandLine.arguments
let path = URL(fileURLWithPath: args[1]).resolvingSymlinksInPath().path
let apps = NSWorkspace.shared.runningApplications.filter { $0.bundleURL?.resolvingSymlinksInPath().path == path }
guard apps.count == 1, let app = apps.first else { fail("Expected one running test app at \(path)") }
let deadline = Date(timeIntervalSinceNow: 1)
if !app.isActive {
  app.activate(options: [])
  while !app.isActive && Date() < deadline { RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.01)) }
}

let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
let frames = windows.compactMap { window -> CGRect? in
  guard window[kCGWindowLayer as String] as? Int == 0,
        window[kCGWindowOwnerPID as String] as? pid_t == app.processIdentifier,
        let bounds = window[kCGWindowBounds as String] as? NSDictionary else { return nil }
  return CGRect(dictionaryRepresentation: bounds)
}
guard frames.count == 1, let frame = frames.first else { fail("Expected one visible test window") }
let from = CGPoint(x: frame.minX + Double(args[2])!, y: frame.minY + Double(args[3])!)
let to = CGPoint(x: frame.minX + Double(args[4])!, y: frame.minY + Double(args[5])!)
guard frame.contains(from), frame.contains(to) else { fail("Drag outside test window") }

// AppKit activation and the system accessibility hit test can settle separately
// after a relaunch. Wait for both before posting any pointer event.
let system = AXUIElementCreateSystemWide()
while true {
  var hit: AXUIElement?
  var owner: pid_t = 0
  if app.isActive,
     AXUIElementCopyElementAtPosition(system, Float(from.x), Float(from.y), &hit) == .success,
     let hit, AXUIElementGetPid(hit, &owner) == .success, owner == app.processIdentifier { break }
  guard Date() < deadline else {
    fail("The drag would start outside the focused test app (active: \(app.isActive), owner: \(owner), expected: \(app.processIdentifier))")
  }
  RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.01))
}

// Posting is asynchronous. Keep the sender alive until Quartz routes its release
// to this app. Report only this process's button events, never another click.
let buttons = (1 << CGEventType.leftMouseDown.rawValue) | (1 << CGEventType.leftMouseUp.rawValue)
guard let tap = CGEvent.tapCreateForPid(
  pid: app.processIdentifier, place: .tailAppendEventTap, options: .listenOnly,
  eventsOfInterest: CGEventMask(buttons), callback: { _, type, event, _ in
    if event.getIntegerValueField(.eventSourceUnixProcessID) == getpid() {
      if type == .leftMouseDown { print("down") }
      if type == .leftMouseUp {
        print("up")
        CFRunLoopStop(CFRunLoopGetCurrent())
      }
    }
    return Unmanaged.passUnretained(event)
  }, userInfo: nil
) else { fail("Cannot observe pointer delivery to the test app") }
CFRunLoopAddSource(CFRunLoopGetCurrent(), CFMachPortCreateRunLoopSource(nil, tap, 0), .defaultMode)

func send(_ type: CGEventType, _ point: CGPoint) {
  let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left)!
  event.setIntegerValueField(.mouseEventClickState, value: 1)
  event.post(tap: .cghidEventTap)
}

let duration = Double(args[6])! / 1000
let steps = duration == 0 && from == to ? 0 : max(1, Int(ceil(duration * 60)))
send(.mouseMoved, from)
send(.leftMouseDown, from)
Thread.sleep(forTimeInterval: Double(args[7])! / 1000)
let start = ProcessInfo.processInfo.systemUptime
for step in 0..<steps {
  let t = CGFloat(step + 1) / CGFloat(steps)
  Thread.sleep(forTimeInterval: max(0, start + duration * t - ProcessInfo.processInfo.systemUptime))
  guard NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier else {
    send(.leftMouseUp, CGEvent(source: nil)!.location)
    fail("The test window lost focus")
  }
  send(.leftMouseDragged, CGPoint(x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t))
}
send(.leftMouseUp, to)
CFRunLoopRunInMode(.defaultMode, 2, false)
