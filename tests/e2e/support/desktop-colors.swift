import AppKit

// The desktop driver strips the display profile when it masks and re-encodes the window PNG.
// Resolve the profile independently of the screenshot and the pixels under test.
func windowScreen() -> NSScreen {
  let screens = NSScreen.screens
  if screens.count == 1 { return screens[0] }
  let bundle = URL(fileURLWithPath: CommandLine.arguments[1]).resolvingSymlinksInPath().path
  let owners = Set(NSWorkspace.shared.runningApplications.filter {
    $0.bundleURL?.resolvingSymlinksInPath().path == bundle
  }.map { $0.processIdentifier })
  let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                          kCGNullWindowID) as? [[String: Any]] ?? []
  var best: (screen: NSScreen, area: CGFloat)?
  for window in windows {
    guard let pid = window[kCGWindowOwnerPID as String] as? Int32, owners.contains(pid),
          window[kCGWindowLayer as String] as? Int == 0,
          let bounds = window[kCGWindowBounds as String] as? NSDictionary,
          let rect = CGRect(dictionaryRepresentation: bounds) else { continue }
    for screen in screens {
      guard let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? UInt32 else { continue }
      let visible = CGDisplayBounds(id).intersection(rect)
      let area = visible.width * visible.height
      if area > (best?.area ?? 0) { best = (screen, area) }
    }
  }
  guard let screen = best?.screen else { fatalError("Could not identify the desktop app's display") }
  return screen
}

guard let profile = windowScreen().colorSpace else { fatalError("Missing display profile") }
let colors = try JSONDecoder().decode([[Int]].self, from: Data(CommandLine.arguments[2].utf8))
let pixels = colors.map { rgb -> [Int] in
  let c = rgb.map { CGFloat($0) / 255 }
  let source = NSColor(srgbRed: c[0], green: c[1], blue: c[2], alpha: 1)
  guard let pixel = source.usingColorSpace(profile) else { fatalError("Cannot convert sRGB") }
  return [pixel.redComponent, pixel.greenComponent, pixel.blueComponent].map {
    Int((min(1, max(0, $0)) * 255).rounded())
  }
}
print(String(decoding: try JSONEncoder().encode(pixels), as: UTF8.self))
