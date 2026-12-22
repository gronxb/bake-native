#if canImport(UIKit)
import CBakeNativeRust
import CoreText
import Darwin
import UIKit
import XCTest
@testable import BakeNativeKit

final class List514Tests: XCTestCase {
  @MainActor private func list(in v: UIView) -> BakeCollectionList? {
    if let v = v as? BakeCollectionList { return v }
    for child in v.subviews {
      if let found = list(in: child) { return found }
    }
    return nil
  }

  private func live() -> Int {
    var stats = malloc_statistics_t()
    malloc_zone_statistics(malloc_default_zone(), &stats)
    return Int(stats.size_in_use)
  }

  @MainActor private func sample(_ script: Int, _ source: String, validate: Bool) throws -> String {
    let box = CGRect(x: 0, y: 0, width: 320, height: 640)
    let window = UIWindow(frame: box)
    let vc = UIViewController()
    window.rootViewController = vc
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    let cg = try XCTUnwrap(CGContext(
      data: nil, width: 960, height: 1920, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    cg.scaleBy(x: 3, y: 3)
    @MainActor func mount(_ empty: Bool) -> (BakeNativeRootView, Int) {
      let data = Data(("var script514=\(script),empty514=\(empty);\n" + source).utf8)
      let t = DispatchTime.now().uptimeNanoseconds
      let root = BakeNativeRootView(frame: box)
      vc.view.addSubview(root)
      root.loadBundle(baked: nil, bundle: data, initialSize: box.size, deferHermes: false)
      root.layoutIfNeeded()
      root.layer.render(in: cg)
      return (root, Int(DispatchTime.now().uptimeNanoseconds - t))
    }
    Probe514.reset()
    let (root, duration) = mount(false)
    defer { root.destroy(); root.removeFromSuperview() }
    let list = try XCTUnwrap(self.list(in: root))
    let rt = try XCTUnwrap(root.runtime)
    @MainActor func dispatch(_ name: String) throws {
      let result = name.withCString { bake_jsi_dispatch_event(rt, nil, $0, 0, nil) }
      if result != 1 { throw NSError(domain: name, code: Int(result)) }
    }
    try dispatch("mounted514")
    let counts = [Probe514.measured, Probe514.finalPrepare, Probe514.afterMeasure]
    if validate {
      try dispatch("change514")
      try dispatch("idle514")
      for _ in 0..<128 {
        list.setContentOffset(CGPoint(x: 0, y: list.contentOffset.y + 48), animated: false)
        list.layoutIfNeeded()
        list.layer.render(in: cg)
      }
      try dispatch("checked514")
      return "\(script)=" + (counts + [0]).map(String.init).joined(separator: ",")
    }
    var rows = [duration]
    @MainActor func phase(_ name: String, _ action: () throws -> Void) throws {
      for _ in 0..<30 { try autoreleasepool(invoking: action) }
      let calls = Probe514.applied
      let measures = Probe514.measured
      var samples = Array(repeating: 0, count: 200)
      for i in samples.indices {
        let t = DispatchTime.now().uptimeNanoseconds
        try autoreleasepool(invoking: action)
        samples[i] = Int(DispatchTime.now().uptimeNanoseconds - t)
      }
      if name == "idle" {
        XCTAssertEqual(calls, Probe514.applied)
        XCTAssertEqual(measures, Probe514.measured)
      }
      if name == "edit" { XCTAssertEqual(Probe514.applied - calls, samples.count) }
      samples.sort()
      rows += [(samples[99] + samples[100]) / 2, samples[189]]
      let before = live()
      for _ in 0..<200 { try autoreleasepool(invoking: action) }
      let delta = live() - before
      rows += [-1, delta / 200]
    }
    try phase("edit") { try dispatch("change514") }
    try phase("idle") { try dispatch("idle514") }
    try phase("scroll") {
      list.setContentOffset(CGPoint(x: 0, y: list.contentOffset.y + 48), animated: false)
      list.layoutIfNeeded()
      list.layer.render(in: cg)
    }
    try dispatch("checked514")
    XCTAssertGreaterThan(list.contentOffset.y, 4800)
    @MainActor func retained(_ empty: Bool) -> Int {
      let before = live()
      let (test, _) = autoreleasepool { mount(empty) }
      let bytes = live() - before
      test.destroy()
      test.removeFromSuperview()
      return bytes
    }
    let empty = retained(true)
    rows.append((retained(false) - empty) / 24)
    rows += counts + [0]
    return "\(script)=" + rows.map(String.init).joined(separator: ",")
  }

  @MainActor private func hasFinalWord(_ label: BakeText, scale: CGFloat) throws -> Bool {
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = false
    let image = UIGraphicsImageRenderer(size: label.bounds.size, format: format).image { r in
      label.draw(label.bounds); if let o = label.overflowTextView { r.cgContext.translateBy(x: o.frame.minX, y: o.frame.minY); o.draw(o.bounds) }
    }
    let cg = try XCTUnwrap(image.cgImage)
    let width = cg.width
    let height = cg.height
    let ctx = try XCTUnwrap(CGContext(
      data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
    ))
    ctx.setFillColor(gray: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: width, height: height))
    let gray = try XCTUnwrap(ctx.data).assumingMemoryBound(to: UInt8.self)
    for y in 0..<height {
      for x in (width * 7 / 8)..<width where gray[y * width + x] < 160 { return true }
    }
    return false
  }

  @MainActor func testBothSnapDirections() throws {
    let box = CGRect(x: 0, y: 0, width: 320, height: 640)
    let window = UIWindow(frame: box)
    let vc = UIViewController()
    let root = BakeNativeRootView(frame: box)
    vc.view.addSubview(root)
    window.rootViewController = vc
    window.makeKeyAndVisible()
    defer { root.destroy(); window.isHidden = true }
    let data = try Data(contentsOf: XCTUnwrap(Bundle.module.url(forResource: "edge514", withExtension: "js")))
    root.loadBundle(baked: nil, bundle: data, initialSize: box.size, deferHermes: false)
    let rt = try XCTUnwrap(root.runtime)
    @MainActor func change(_ type: String, _ value: CGFloat) {
      let result = type.withCString { bake_jsi_dispatch_event(rt, nil, $0, Double(value), nil) }
      XCTAssertEqual(result, 1)
      root.layoutIfNeeded()
    }
    @MainActor func label(_ view: UIView) -> BakeText? {
      if let found = view as? BakeText { return found }
      for child in view.subviews {
        if let found = label(child) { return found }
      }
      return nil
    }
    change("x514", 0)
    let text = try XCTUnwrap(label(root))
    let scale = window.screen.scale
    var advance: CGFloat = 0
    for i in 0..<64 {
      change("size514", 16 + CGFloat(i) / 32)
      let font = try XCTUnwrap(text.font)
      let value = NSAttributedString(string: "after a forced break", attributes: [.font: font])
      advance = CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(value), nil, nil, nil)) * scale
      if (0.4...0.8).contains(advance - floor(advance)) { break }
    }
    XCTAssertTrue((0.4...0.8).contains(advance - floor(advance)))
    change("width514", ceil(advance * 64) / (64 * scale))
    var shrank = false, grew = false
    for i in 0...15 {
      change("x514", CGFloat(i) / (16 * scale))
      shrank = shrank || text.bounds.width * scale < advance
      grew = grew || text.bounds.width * scale > advance
      XCTAssertEqual(text.bounds.height, 48, accuracy: 1 / scale)
      XCTAssertTrue(try hasFinalWord(text, scale: scale))
    }
    XCTAssertTrue(shrank && grew)
    change("width514", advance / scale - 20)
    XCTAssertGreaterThan(text.bounds.height, 48)
  }

  // Live bytes and live blocks in the default malloc zone. No cumulative allocation
  // counter is available here. The control dispatches and draws without committing.
  @MainActor func testAllocationPass() throws {
    let box = CGRect(x: 0, y: 0, width: 320, height: 640)
    let window = UIWindow(frame: box)
    let vc = UIViewController()
    window.rootViewController = vc
    window.makeKeyAndVisible()
    defer { window.isHidden = true }
    let cg = try XCTUnwrap(CGContext(
      data: nil, width: 960, height: 1920, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ))
    cg.scaleBy(x: 3, y: 3)
    let hooks = counter514(0)
    defer { _ = counter514(7) }
    guard hooks >= 0 else { throw NSError(domain: "Rust allocator self-test", code: -1) }
    @MainActor func collect(_ name: String) throws -> String {
      let row = name == "row"
      let event = name == "control" ? "control514" : (name == "idle" ? "idle514" : "change514")
      let resource = row ? "list514" : "alloc514"
      let source = try String(contentsOf: XCTUnwrap(Bundle.module.url(
        forResource: resource, withExtension: "js"
      )), encoding: .utf8)
      let data = Data(("var script514=0,empty514=false,five514=\(name == "five");\n" + source).utf8)
      Probe514.reset()
      let root = BakeNativeRootView(frame: box)
      vc.view.addSubview(root)
      defer { root.destroy(); root.removeFromSuperview() }
      root.loadBundle(baked: nil, bundle: data, initialSize: box.size, deferHermes: false)
      root.layoutIfNeeded()
      root.layer.render(in: cg)
      let rt = try XCTUnwrap(root.runtime)
      let list = row ? try XCTUnwrap(self.list(in: root)) : nil
      @MainActor func dispatch(_ type: String) throws {
        let result = type.withCString { bake_jsi_dispatch_event(rt, nil, $0, 0, nil) }
        if result != 1 { throw NSError(domain: type, code: Int(result)) }
      }
      @MainActor func step() throws {
        try autoreleasepool {
          if let list {
            list.setContentOffset(CGPoint(x: 0, y: list.contentOffset.y + 48), animated: false)
            list.layoutIfNeeded()
          } else {
            try dispatch(event)
          }
          root.layoutIfNeeded()
          root.layer.render(in: cg)
        }
      }
      for _ in 0..<16 { try step() }
      let calls = Probe514.applied, measures = Probe514.measured
      var before = malloc_statistics_t(), after = malloc_statistics_t()
      let zone = malloc_default_zone()
      malloc_zone_statistics(zone, &before)
      _ = counter514(1)
      do {
        defer { _ = counter514(2) }
        for _ in 0..<128 { try step() }
      }
      malloc_zone_statistics(zone, &after)
      let edits = Probe514.applied - calls, measured = Probe514.measured - measures
      switch name {
      case "control", "idle":
        XCTAssertEqual(edits, 0)
        XCTAssertEqual(measured, 0)
      case "row":
        try dispatch("checked514")
        XCTAssertGreaterThan(edits, 0)
      default: XCTAssertEqual(edits, 128)
      }
      let bytes = Int(after.size_in_use) - Int(before.size_in_use)
      let blocks = Int(after.blocks_in_use) - Int(before.blocks_in_use)
      let totals = [hooks, counter514(3), counter514(4), counter514(5), counter514(6)]
      return "\(name)=128,\(edits),\(measured),-1,-1,-1,\(bytes),\(blocks)," + totals.map(String.init).joined(separator: ",")
    }
    let parts = try ["control", "idle", "short", "five", "row"].map { name in
      try autoreleasepool { try collect(name) }
    }
    print("ALLOC514 ios \(parts.joined(separator: " ")) END514")
  }

  @MainActor private func runBlock(_ rotation: Int, validate: Bool = false) throws {
    let source = try String(contentsOf: XCTUnwrap(Bundle.module.url(
      forResource: "list514", withExtension: "js"
    )), encoding: .utf8)
    let parts = try (0..<3).map { i in
      try autoreleasepool { try sample((i + rotation) % 3, source, validate: validate) }
    }
    print("LIST514 ios \(parts.joined(separator: " ")) END514")
  }

  @MainActor func testValidation() throws { try runBlock(0, validate: true) }
  @MainActor func testLatinFirst() throws { try runBlock(0) }
  @MainActor func testKoreanFirst() throws { try runBlock(1) }
  @MainActor func testHebrewFirst() throws { try runBlock(2) }

  /// Every label has ink outside its box. Reported apart from the other rows.
  @MainActor func testInkRow() throws {
    let source = try String(contentsOf: XCTUnwrap(Bundle.module.url(
      forResource: "list514", withExtension: "js"
    )), encoding: .utf8)
    print("LIST514 ios \(try sample(3, source, validate: false)) END514")
  }
}
#endif
