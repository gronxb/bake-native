#if canImport(UIKit)
@testable import BakeNativeKit
import CBakeNativeRust
import UIKit
import XCTest

/// A `file:` source of a view is a URL: an encoded name finds its file, and a raw `#` says what to write.
@MainActor
final class FileAddressSourceTests: XCTestCase {
  private let host = BakeUIKitHost()
  private var events: [(type: String, extra: Any?)] = []

  private func show(_ source: String) throws {
    let view = try XCTUnwrap(host.createView(kind: BAKE_VIEW_KIND_IMAGE) as? BakeImageView)
    view.frame = CGRect(x: 0, y: 0, width: 30, height: 30)
    host.onDispatchEvent = { [weak self] _, type, _, extra in self?.events.append((type, extra)) }
    let node = OpaquePointer(Unmanaged.passUnretained(view).toOpaque())
    host.setHandlers(view: view, node: node, mask: UInt32(BAKE_HANDLER_LOAD))
    view.applySource(source, spec: bake_image_spec())
    let end = Date(timeIntervalSinceNow: 5)
    while events.isEmpty, Date() < end { RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.01)) }
  }

  func testAnImageReadsTheEncodedAddressOfItsFile() throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("bake-image-address-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    let data = UIGraphicsImageRenderer(size: CGSize(width: 6, height: 4)).pngData { $0.fill(CGRect(x: 0, y: 0, width: 6, height: 4)) }
    try data.write(to: folder.appendingPathComponent("a#b?c%d é 한.png"))
    try show("file://" + folder.path + "/a%23b%3Fc%25d%20%C3%A9%20%ED%95%9C.png")
    XCTAssertEqual(events.map(\.type), ["load"])
  }

  func testAnImageSaysHowToWriteARefusedAddress() throws {
    try show("file:///r/a#b.png")
    XCTAssertEqual(events.map(\.type), ["error"])
    let message = "\(events.first?.extra ?? "")"
    XCTAssertTrue(message.contains("%23"), message)
  }
}
#endif
