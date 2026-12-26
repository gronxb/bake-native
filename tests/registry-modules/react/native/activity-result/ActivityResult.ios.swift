// ActivityResult on iOS: closure-based presentation hooks for media/document pickers, camera
// capture, browser opening and OAuth sessions (pure Swift, zero NSObject / Objective-C).
// Spec: ActivityResult.native.ts next to this file; bake build generates ActivityResultSpec.
// Copied into the app by `bake add activity-result` (registry/modules/activity-result); the app owns it.
#if canImport(UIKit)
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import AVFoundation
import Foundation
import UIKit
import UniformTypeIdentifiers

/// `native.ActivityResult`: iOS system picker, browser and auth session presentation.
///
/// Hosts can inject SwiftUI / native sheet presenters through `Handlers` (for example `.photosPicker`,
/// `.fileImporter`, or `webAuthenticationSession`). Browser and URL opening work out of the box via
/// `UIApplication.shared.open`.
public final class ActivityResultModule: ActivityResultSpec, @unchecked Sendable {
  /// Injectable presentation closures so host apps (or SwiftUI views / tests) can present sheets
  /// without Objective-C delegate subclasses.
  public struct Handlers: Sendable {
    public var pickMedia: (@MainActor (MediaPickerOptions?) async throws -> PickerResult)?
    public var captureMedia: (@MainActor (CameraCaptureOptions?) async throws -> PickerResult)?
    public var pickDocument: (@MainActor (DocumentPickerOptions?) async throws -> DocumentPickerResult)?
    public var openBrowser: (@MainActor (URL, BrowserOptions?) async throws -> BrowserResult)?
    public var openAuthSession: (@MainActor (URL, URL) async throws -> AuthSessionResult)?

    public init(
      pickMedia: (@MainActor (MediaPickerOptions?) async throws -> PickerResult)? = nil,
      captureMedia: (@MainActor (CameraCaptureOptions?) async throws -> PickerResult)? = nil,
      pickDocument: (@MainActor (DocumentPickerOptions?) async throws -> DocumentPickerResult)? = nil,
      openBrowser: (@MainActor (URL, BrowserOptions?) async throws -> BrowserResult)? = nil,
      openAuthSession: (@MainActor (URL, URL) async throws -> AuthSessionResult)? = nil
    ) {
      self.pickMedia = pickMedia
      self.captureMedia = captureMedia
      self.pickDocument = pickDocument
      self.openBrowser = openBrowser
      self.openAuthSession = openAuthSession
    }
  }

  private let handlers: Handlers

  public init(handlers: Handlers = Handlers()) {
    self.handlers = handlers
  }

  @MainActor
  public func pickMedia(options: MediaPickerOptions?) async throws -> PickerResult {
    try Self.validateMediaOptions(options)
    if let custom = handlers.pickMedia {
      return try await custom(options)
    }
    throw BakeNativeModuleError(
      code: "E_UNAVAILABLE",
      "ActivityResult.pickMedia: attach a SwiftUI .photosPicker or custom pickMedia handler to ActivityResultModule"
    )
  }

  @MainActor
  public func captureMedia(options: CameraCaptureOptions?) async throws -> PickerResult {
    try Self.validateQuality(options?.quality, where: "ActivityResult.captureMedia")
    if let custom = handlers.captureMedia {
      return try await custom(options)
    }
    throw BakeNativeModuleError(
      code: "E_UNAVAILABLE",
      "ActivityResult.captureMedia: attach a camera capture handler to ActivityResultModule"
    )
  }

  @MainActor
  public func pickDocument(options: DocumentPickerOptions?) async throws -> DocumentPickerResult {
    if let custom = handlers.pickDocument {
      return try await custom(options)
    }
    throw BakeNativeModuleError(
      code: "E_UNAVAILABLE",
      "ActivityResult.pickDocument: attach a SwiftUI .fileImporter or custom pickDocument handler to ActivityResultModule"
    )
  }

  @MainActor
  public func openBrowser(url: String, options: BrowserOptions?) async throws -> BrowserResult {
    let target = try Self.validateHttpURL(url, where: "ActivityResult.openBrowser")
    if let custom = handlers.openBrowser {
      return try await custom(target, options)
    }
    let ok = await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
      UIApplication.shared.open(target, options: [:]) { success in
        done.resume(returning: success)
      }
    }
    return ok ? .opened : .cancel
  }

  @MainActor
  public func openAuthSession(url: String, redirectUrl: String) async throws -> AuthSessionResult {
    let target = try Self.validateHttpURL(url, where: "ActivityResult.openAuthSession")
    let redirect = try Self.validateRedirectURL(redirectUrl, where: "ActivityResult.openAuthSession")
    if let custom = handlers.openAuthSession {
      return try await custom(target, redirect)
    }
    throw BakeNativeModuleError(
      code: "E_UNAVAILABLE",
      "ActivityResult.openAuthSession: no auth session handler registered on this host (attach an ASWebAuthenticationSession handler)"
    )
  }

  /// Inspects a local file URL and builds a `PickedAsset` (usable by host picker handlers).
  public static func asset(from fileURL: URL) -> PickedAsset {
    let values = try? fileURL.resourceValues(forKeys: [.fileSizeKey, .nameKey])
    let mime = UTType(filenameExtension: fileURL.pathExtension)?.preferredMIMEType
    var width: Int?
    var height: Int?
    var duration: Double?
    if let image = UIImage(contentsOfFile: fileURL.path) {
      width = Int(image.size.width * image.scale)
      height = Int(image.size.height * image.scale)
    } else if mime?.hasPrefix("video/") == true {
      let asset = AVURLAsset(url: fileURL)
      let seconds = CMTimeGetSeconds(asset.duration)
      if seconds.isFinite && seconds >= 0 { duration = seconds }
    }
    return PickedAsset(
      uri: uri(of: fileURL),
      name: values?.name ?? fileURL.lastPathComponent,
      mimeType: mime,
      width: width,
      height: height,
      size: values?.fileSize,
      duration: duration
    )
  }

  /// A path with `..` has no address, because a link can lead elsewhere. The path itself names the file then.
  private static func uri(of file: URL) -> String {
    let uri = (try? BakeFileAddress.address(of: file.path)) ?? file.path
    return file.hasDirectoryPath && !uri.hasSuffix("/") ? uri + "/" : uri
  }

  /// Copies a file URL into a temporary cache folder when `copyToCache` is requested.
  public static func document(from fileURL: URL, copyToCache: Bool) throws -> PickedDocument {
    var target = fileURL
    if copyToCache {
      do {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("bakenative-documents", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dest = dir.appendingPathComponent("\(UUID().uuidString)-\(fileURL.lastPathComponent)")
        try FileManager.default.copyItem(at: fileURL, to: dest)
        target = dest
      } catch {
        throw BakeNativeModuleError(code: "E_FAILED", "ActivityResult.pickDocument: could not copy document (\(error.localizedDescription))")
      }
    }
    let values = try? target.resourceValues(forKeys: [.fileSizeKey, .nameKey])
    let mime = UTType(filenameExtension: target.pathExtension)?.preferredMIMEType
    return PickedDocument(
      uri: uri(of: target),
      name: values?.name ?? fileURL.lastPathComponent,
      mimeType: mime,
      size: values?.fileSize
    )
  }

  private static let blockedRedirectSchemes: Set<String> = ["javascript", "data", "blob", "about"]

  private static func validateMediaOptions(_ options: MediaPickerOptions?) throws {
    if let limit = options?.selectionLimit, limit < 1 {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "ActivityResult.pickMedia: selectionLimit must be >= 1")
    }
    try validateQuality(options?.quality, where: "ActivityResult.pickMedia")
  }

  private static func validateQuality(_ quality: Double?, where context: String) throws {
    if let q = quality, (!q.isFinite || q < 0 || q > 1) {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "\(context): quality must be between 0 and 1")
    }
  }

  private static func validateHttpURL(_ raw: String, where context: String) throws -> URL {
    let lower = raw.lowercased()
    guard raw.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
          (lower.hasPrefix("http://") || lower.hasPrefix("https://")),
          let url = URL(string: raw),
          let scheme = url.scheme?.lowercased(),
          (scheme == "http" || scheme == "https"),
          let host = url.host, !host.isEmpty else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "\(context): \"\(raw)\" must be an http:// or https:// URL")
    }
    return url
  }

  private static func validateRedirectURL(_ raw: String, where context: String) throws -> URL {
    guard raw.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
          let colon = raw.firstIndex(of: ":") else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "\(context): invalid redirectUrl \"\(raw)\"")
    }
    let schemePart = String(raw[..<colon])
    guard isValidScheme(schemePart),
          !blockedRedirectSchemes.contains(schemePart.lowercased()),
          let url = URL(string: raw),
          let scheme = url.scheme, !scheme.isEmpty else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "\(context): invalid or disallowed redirectUrl \"\(raw)\"")
    }
    return url
  }

  private static func isValidScheme(_ s: String) -> Bool {
    guard let first = s.unicodeScalars.first,
          (first >= "a" && first <= "z") || (first >= "A" && first <= "Z") else {
      return false
    }
    return s.unicodeScalars.dropFirst().allSatisfy { u in
      (u >= "a" && u <= "z") || (u >= "A" && u <= "Z") || (u >= "0" && u <= "9") || u == "+" || u == "." || u == "-"
    }
  }
}
#endif
