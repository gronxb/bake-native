// FileSystem on iOS and macOS: FileManager, Data base64/UTF-8 I/O and URLSession downloads.
// Spec: FileSystem.native.ts next to this file; bake build generates FileSystemSpec.
// Copied into the app by `bake add file-system` (registry/modules/file-system); the app owns it.
#if canImport(BakeNativeApple)
import BakeNativeApple
#elseif canImport(BakeNativeKit)
import BakeNativeKit
#elseif canImport(BakeNativeAppKit)
import BakeNativeAppKit
#endif
import Foundation
import UniformTypeIdentifiers

/// `native.FileSystem`: File I/O in the app's folders and at any path that the app may open,
/// temporary file handoff and HTTP downloads on Apple hosts.
public final class FileSystemModule: FileSystemSpec, @unchecked Sendable {
  public let documentDirectory: String
  public let cacheDirectory: String
  public let tempDirectory: String

  public typealias Downloader = @Sendable (URLRequest) async throws -> (URL, URLResponse)

  private let fm: FileManager
  private let tempURL: URL
  private let folders: [URL]
  private let downloader: Downloader

  public init(
    fileManager: FileManager = .default,
    documentDirectory: URL? = nil,
    cacheDirectory: URL? = nil,
    tempDirectory: URL? = nil,
    downloader: Downloader? = nil
  ) {
    self.fm = fileManager
    #if os(macOS)
    let own = AppDirectories.current
    let docs = documentDirectory ?? own.documents
    let cache = cacheDirectory ?? own.cache
    let temp = tempDirectory ?? own.temporary
    #else
    let docs = documentDirectory
      ?? fileManager.urls(for: .documentDirectory, in: .userDomainMask).first
      ?? fileManager.temporaryDirectory
    let cache = cacheDirectory
      ?? fileManager.urls(for: .cachesDirectory, in: .userDomainMask).first
      ?? fileManager.temporaryDirectory
    let temp = tempDirectory ?? fileManager.temporaryDirectory
    #endif
    self.folders = [docs, cache, temp]
    self.tempURL = temp
    self.downloader = downloader ?? { request in try await URLSession.shared.download(for: request) }
    self.documentDirectory = Self.ensureTrailingSlash(Self.uri(of: docs))
    self.cacheDirectory = Self.ensureTrailingSlash(Self.uri(of: cache))
    self.tempDirectory = Self.ensureTrailingSlash(Self.uri(of: temp))
  }

  public func toTempFile(uri: String) async throws -> FileInfo {
    let handoffDir = tempURL.appendingPathComponent("bakenative-handoff", isDirectory: true)
    do {
      try fm.createDirectory(at: handoffDir, withIntermediateDirectories: true)
    } catch {
      throw BakeNativeModuleError(code: "E_FAILED", "FileSystem.toTempFile: \(error.localizedDescription)")
    }

    let lower = uri.lowercased()
    if (lower.hasPrefix("http://") || lower.hasPrefix("https://")),
       let remote = URL(string: uri),
       let host = remote.host, !host.isEmpty {
      let ext = remote.pathExtension
      let name = ext.isEmpty ? UUID().uuidString : "\(UUID().uuidString).\(ext)"
      let dest = handoffDir.appendingPathComponent(name)
      let result = try await downloadFile(url: uri, to: Self.uri(of: dest), options: nil)
      guard (200..<300).contains(result.status) else {
        try? fm.removeItem(at: dest)
        throw BakeNativeModuleError(code: "E_FAILED", "FileSystem.toTempFile: HTTP \(result.status)")
      }
      return Self.fileInfo(for: dest, fm: fm)
    }

    let source = try fileURL(uri)
    var isDir: ObjCBool = false
    guard fm.fileExists(atPath: source.path, isDirectory: &isDir) else {
      throw BakeNativeModuleError(code: "E_NOT_FOUND", "FileSystem.toTempFile: \"\(uri)\" does not exist")
    }
    guard !isDir.boolValue else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "FileSystem.toTempFile: \"\(uri)\" is a directory")
    }
    let ext = source.pathExtension
    let name = ext.isEmpty ? UUID().uuidString : "\(UUID().uuidString).\(ext)"
    let dest = handoffDir.appendingPathComponent(name)
    do {
      try fm.copyItem(at: source, to: dest)
    } catch {
      throw BakeNativeModuleError(code: "E_FAILED", "FileSystem.toTempFile: \(error.localizedDescription)")
    }
    return Self.fileInfo(for: dest, fm: fm)
  }

  public func getInfo(uri: String) async throws -> FileInfo {
    let url = try fileURL(uri)
    return Self.fileInfo(for: url, fm: fm, uri: try Self.uri(asGiven: uri))
  }

  public func readAsString(uri: String, options: ReadOptions?) async throws -> String {
    let url = try fileURL(uri)
    let data: Data
    do {
      data = try Data(contentsOf: url)
    } catch {
      let code = fm.fileExists(atPath: url.path) ? "E_FAILED" : "E_NOT_FOUND"
      throw BakeNativeModuleError(code: code, "FileSystem.readAsString: \(error.localizedDescription)")
    }
    switch options?.encoding ?? .utf8 {
    case .utf8:
      guard let text = String(data: data, encoding: .utf8) else {
        throw BakeNativeModuleError(code: "E_FAILED", "FileSystem.readAsString: file is not valid UTF-8")
      }
      return text
    case .base64:
      return data.base64EncodedString()
    }
  }

  public func writeAsString(uri: String, content: String, options: WriteOptions?) async throws {
    let url = try fileURL(uri)
    let data: Data
    switch options?.encoding ?? .utf8 {
    case .utf8:
      data = Data(content.utf8)
    case .base64:
      let stripped = String(content.filter { !$0.isWhitespace })
      guard let decoded = Data(base64Encoded: stripped) else {
        throw BakeNativeModuleError(code: "E_ARGUMENT", "FileSystem.writeAsString: invalid base64 content")
      }
      data = decoded
    }
    try keepAppFolders(url, "writeAsString", uri)
    do {
      try replace(url) { try data.write(to: $0) }
    } catch {
      throw BakeNativeModuleError(code: "E_FAILED", "FileSystem.writeAsString: \(error.localizedDescription)")
    }
  }

  public func delete(uri: String, options: DeleteOptions?) async throws {
    let url = try fileURL(uri)
    if !fm.fileExists(atPath: url.path) {
      if options?.idempotent == true { return }
      throw BakeNativeModuleError(code: "E_NOT_FOUND", "FileSystem.delete: \"\(uri)\" does not exist")
    }
    try keepAppFolders(url, "delete", uri)
    do {
      try fm.removeItem(atPath: url.path)
    } catch {
      throw BakeNativeModuleError(code: "E_FAILED", "FileSystem.delete: \(error.localizedDescription)")
    }
  }

  public func copy(from: String, to: String) async throws {
    let src = try fileURL(from)
    let dst = try fileURL(to)
    var isDir: ObjCBool = false
    guard fm.fileExists(atPath: src.path, isDirectory: &isDir) else {
      throw BakeNativeModuleError(code: "E_NOT_FOUND", "FileSystem.copy: \"\(from)\" does not exist")
    }
    if Self.isSame(src, dst) {
      return
    }
    try keepAppFolders(dst, "copy", to)
    if isDir.boolValue && Self.isIn(dst, src) {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "FileSystem.copy: cannot copy directory \"\(from)\" into itself \"\(to)\"")
    }
    if Self.isIn(src, dst) {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "FileSystem.copy: cannot replace directory \"\(to)\" by \"\(from)\", which is in it")
    }
    do {
      try replace(dst) { try fm.copyItem(at: src, to: $0) }
    } catch {
      throw BakeNativeModuleError(code: "E_FAILED", "FileSystem.copy: \(error.localizedDescription)")
    }
  }

  public func move(from: String, to: String) async throws {
    let src = try fileURL(from)
    let dst = try fileURL(to)
    var isDir: ObjCBool = false
    guard fm.fileExists(atPath: src.path, isDirectory: &isDir) else {
      throw BakeNativeModuleError(code: "E_NOT_FOUND", "FileSystem.move: \"\(from)\" does not exist")
    }
    // A link in the place of what it names would name itself. `a` to `A` goes on: that changes a name.
    if src.standardizedFileURL.path == dst.standardizedFileURL.path || (Self.isLink(src.path) && Self.isSame(src, dst)) {
      return
    }
    try keepAppFolders(src, "move", from)
    try keepAppFolders(dst, "move", to)
    if isDir.boolValue && Self.isIn(dst, src) {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "FileSystem.move: cannot move directory \"\(from)\" into itself \"\(to)\"")
    }
    if Self.isIn(src, dst) {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "FileSystem.move: cannot replace directory \"\(to)\" by \"\(from)\", which is in it")
    }
    do {
      try moveIn(src, to: dst)
    } catch {
      throw BakeNativeModuleError(code: "E_FAILED", "FileSystem.move: \(error.localizedDescription)")
    }
  }

  public func makeDirectory(uri: String, options: MakeDirOptions?) async throws {
    let url = try fileURL(uri)
    var isDir: ObjCBool = false
    if fm.fileExists(atPath: url.path, isDirectory: &isDir) {
      if isDir.boolValue { return }
      throw BakeNativeModuleError(code: "E_FAILED", "FileSystem.makeDirectory: \"\(uri)\" exists and is not a directory")
    }
    do {
      try fm.createDirectory(at: url, withIntermediateDirectories: options?.intermediates ?? false)
    } catch {
      throw BakeNativeModuleError(code: "E_FAILED", "FileSystem.makeDirectory: \(error.localizedDescription)")
    }
  }

  public func readDirectory(uri: String) async throws -> [String] {
    let url = try fileURL(uri)
    var isDir: ObjCBool = false
    guard fm.fileExists(atPath: url.path, isDirectory: &isDir) else {
      throw BakeNativeModuleError(code: "E_NOT_FOUND", "FileSystem.readDirectory: \"\(uri)\" does not exist")
    }
    guard isDir.boolValue else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "FileSystem.readDirectory: \"\(uri)\" is not a directory")
    }
    do {
      return try fm.contentsOfDirectory(atPath: url.path).filter { !$0.hasPrefix(Self.part) }.sorted()
    } catch {
      throw BakeNativeModuleError(code: "E_FAILED", "FileSystem.readDirectory: \(error.localizedDescription)")
    }
  }

  public func downloadFile(url: String, to: String, options: DownloadOptions?) async throws -> DownloadResult {
    let lower = url.lowercased()
    guard (lower.hasPrefix("http://") || lower.hasPrefix("https://")),
          let remote = URL(string: url),
          let scheme = remote.scheme?.lowercased(),
          (scheme == "http" || scheme == "https"),
          let host = remote.host, !host.isEmpty else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "FileSystem.downloadFile: \"\(url)\" must be an http:// or https:// URL")
    }
    let dest = try fileURL(to)
    try keepAppFolders(dest, "downloadFile", to)
    var request = URLRequest(url: remote)
    if let headers = options?.headers {
      for (k, v) in headers {
        request.setValue(v, forHTTPHeaderField: k)
      }
    }
    let (tempURL, response): (URL, URLResponse)
    do {
      (tempURL, response) = try await downloader(request)
    } catch {
      throw BakeNativeModuleError(code: "E_FAILED", "FileSystem.downloadFile: \(error.localizedDescription)")
    }
    let http = response as? HTTPURLResponse
    let status = http?.statusCode ?? 200
    var outHeaders: [String: String] = [:]
    if let fields = http?.allHeaderFields {
      for (k, v) in fields {
        outHeaders[String(describing: k)] = String(describing: v)
      }
    }
    do {
      try moveIn(tempURL, to: dest)
    } catch {
      throw BakeNativeModuleError(code: "E_FAILED", "FileSystem.downloadFile: \(error.localizedDescription)")
    }
    return DownloadResult(uri: try Self.uri(asGiven: to), status: status, headers: outHeaders)
  }

  /// Where `uri` is. An app finds its folders there from the start, so on macOS a call that names something in
  /// one makes that folder first. When that fails, the call itself says why.
  private func fileURL(_ uri: String) throws -> URL {
    let url = try Self.resolveFileURL(uri)
    #if os(macOS)
    try? AppDirectories.create(folders, for: url)
    #endif
    return url
  }

  /// An app never loses a folder that it has from the start: neither the folder nor one above it is deleted,
  /// moved or replaced.
  private func keepAppFolders(_ url: URL, _ call: String, _ uri: String) throws {
    if hasAppFolder(url) {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "FileSystem.\(call): \"\(uri)\" is a folder of the app, or has one in it")
    }
  }

  /// `url` is a folder of the app or one above it. Follows links, and only looks.
  func hasAppFolder(_ url: URL) -> Bool {
    folders.contains { Self.isIn($0.appendingPathComponent("in it"), url) }
  }

  /// How the name of a file starts that is not complete yet. An app that is killed can leave one.
  private static let part = ".bake-part-"
  private static let busy = BusyFiles()

  /// Where `url` really is, with its parent folders made.
  private func place(of url: URL) throws -> URL {
    // Only a link is followed: resolving `A` gives `a` when that is there under this name.
    let place = Self.isLink(url.path) ? url.resolvingSymlinksInPath() : url.standardizedFileURL
    let parent = place.deletingLastPathComponent()
    try fm.createDirectory(at: parent, withIntermediateDirectories: true)
    return parent.resolvingSymlinksInPath().appendingPathComponent(place.lastPathComponent)
  }

  /// `url` and some of its parents may not exist yet, so this starts at the first one that does. Compares the
  /// files and not their paths, because a Mac has two paths to one folder.
  private static func isIn(_ url: URL, _ folder: URL) -> Bool {
    guard let folder = fileId(folder.path) else { return false }
    var parent = url.standardizedFileURL.deletingLastPathComponent()
    while parent.path != "/" && realPath(parent) == nil { parent.deleteLastPathComponent() }
    var path = realPath(parent) ?? "/"
    while path != "/" && fileId(path) != folder { path = (path as NSString).deletingLastPathComponent }
    return fileId(path) == folder
  }

  private static func isSame(_ a: URL, _ b: URL) -> Bool {
    guard let id = fileId(a.path) else { return false }
    return id == fileId(b.path)
  }

  /// The disk and the number on it of the file that `path` leads to.
  private static func fileId(_ path: String) -> [UInt64]? {
    var info = stat()
    guard stat(path, &info) == 0 else { return nil }
    return [UInt64(truncatingIfNeeded: info.st_dev), UInt64(info.st_ino)]
  }

  private static func isLink(_ path: String) -> Bool {
    (try? FileManager.default.destinationOfSymbolicLink(atPath: path)) != nil
  }

  /// Follows every link and gives each name the case that it has on the disk.
  private static func realPath(_ url: URL) -> String? {
    guard let path = realpath(url.path, nil) else { return nil }
    defer { free(path) }
    return String(cString: path)
  }

  /// Fills a file or folder beside `url` and then puts it there. A failure leaves what was there.
  private func replace(_ url: URL, _ fill: (URL) throws -> Void) throws {
    let place = try self.place(of: url)
    let part = Self.beside(place)
    try Self.busy.alone(part.path) {
      try? fm.removeItem(at: part)
      defer { try? fm.removeItem(at: part) }
      try fill(part)
      try put(part, in: place)
    }
  }

  private func moveIn(_ source: URL, to url: URL) throws {
    let place = try self.place(of: url)
    do {
      try Self.busy.alone(Self.beside(place).path) { try put(source, in: place) }
    } catch {
      // Another disk: no file can be renamed to there.
      try replace(url) { try fm.copyItem(at: source, to: $0) }
      try fm.removeItem(at: source)
    }
  }

  private func put(_ source: URL, in place: URL) throws {
    var sourceIsFolder: ObjCBool = false
    var placeIsFolder: ObjCBool = false
    _ = fm.fileExists(atPath: source.path, isDirectory: &sourceIsFolder)
    let taken = fm.fileExists(atPath: place.path, isDirectory: &placeIsFolder)
    // A rename of `a` to `A` finds the source itself there, on a disk that takes both for one name.
    let key = URLResourceKey.fileResourceIdentifierKey
    let sourceId = try? source.resourceValues(forKeys: [key]).fileResourceIdentifier
    let placeId = try? place.resourceValues(forKeys: [key]).fileResourceIdentifier
    let isSource = placeId != nil && sourceId?.isEqual(placeId) == true
    if !taken || isSource || (!sourceIsFolder.boolValue && !placeIsFolder.boolValue) {
      return try Self.renameItem(source, to: place)
    }
    // No system call puts something in the place of a full folder.
    let old = Self.beside(place, "-old")
    try? fm.removeItem(at: old)
    try Self.renameItem(place, to: old)
    do {
      try Self.renameItem(source, to: place)
    } catch {
      try? Self.renameItem(old, to: place)
      throw error
    }
    try? fm.removeItem(at: old)
  }

  /// The name has a fixed length, because the name of `place` can be as long as the disk allows.
  private static func beside(_ place: URL, _ suffix: String = "") -> URL {
    let hash = place.lastPathComponent.utf8.reduce(5381 as UInt64) { $0 &* 33 &+ UInt64($1) }
    return place.deletingLastPathComponent().appendingPathComponent(part + String(hash, radix: 16) + suffix)
  }

  /// Unlike `FileManager.moveItem`, this takes the place of a file that is there.
  private static func renameItem(_ from: URL, to: URL) throws {
    guard rename(from.path, to.path) == 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
  }

  private static func uri(of url: URL) -> String {
    let uri = BakeFileAddress.addressOrPath(of: url.path)
    return url.hasDirectoryPath ? ensureTrailingSlash(uri) : uri
  }

  /// For a call that gives the caller's own path back: a path without an address keeps its `..`.
  private static func uri(asGiven raw: String) throws -> String {
    uri(of: try resolveFileURL(raw, asGiven: true))
  }

  private static func ensureTrailingSlash(_ s: String) -> String {
    s.hasSuffix("/") ? s : "\(s)/"
  }

  private static func resolveFileURL(_ raw: String, asGiven: Bool = false) throws -> URL {
    guard !raw.isEmpty else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "FileSystem: URI must not be empty")
    }
    guard !raw.contains("\0") else {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "FileSystem: URI must not contain NUL byte")
    }
    if BakeFileAddress.isAddress(raw) {
      do {
        return BakeFileAddress.url(of: try BakeFileAddress.path(of: raw))
      } catch {
        throw BakeNativeModuleError(code: "E_ARGUMENT", "FileSystem: \(error.localizedDescription): \"\(raw)\"")
      }
    }
    if raw.contains("://") || Self.hasSchemePrefix(raw) {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "FileSystem: unsupported URI scheme in \"\(raw)\"")
    }
    let path = asGiven ? raw : withoutStepsBack(raw)
    // This looks at the disk: the `uri` of a folder ends with a `/`.
    let isFolder = !path.hasSuffix("/") && URL(fileURLWithPath: path).hasDirectoryPath
    return BakeFileAddress.url(of: isFolder ? "\(path)/" : path)
  }

  /// Takes each `..` from where the folder before it really is, as the system does. Foundation takes it from the
  /// letters, so with a link before the `..` a call would check one place and write to another.
  private static func withoutStepsBack(_ raw: String) -> String {
    let slash = UInt8(ascii: "/")
    let names = raw.utf8.split(separator: slash).map { String(decoding: $0, as: UTF8.self) }
    guard names.contains("..") else { return raw }
    var path = raw.utf8.first == slash ? "" : FileManager.default.currentDirectoryPath
    if path == "/" { path = "" }
    for name in names where name != "." {
      if name == ".." {
        if isLink(path), let real = realPath(URL(fileURLWithPath: path)) { path = real }
        path = String(path[..<(path.utf8.lastIndex(of: slash) ?? path.startIndex)])
      } else {
        path += "/\(name)"
      }
    }
    return raw.hasSuffix("/") || path.isEmpty ? path + "/" : path
  }

  private static func hasSchemePrefix(_ raw: String) -> Bool {
    guard let colon = raw.firstIndex(of: ":"), colon != raw.startIndex else { return false }
    let scheme = raw[..<colon]
    guard let first = scheme.first, first.isASCII && first.isLetter else { return false }
    return scheme.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "+" || $0 == "-" || $0 == ".") }
  }

  private static func fileInfo(for url: URL, fm: FileManager, uri given: String? = nil) -> FileInfo {
    let uri = given ?? Self.uri(of: url)
    var isDir: ObjCBool = false
    guard fm.fileExists(atPath: url.path, isDirectory: &isDir) else {
      return FileInfo(exists: false, uri: uri, isDirectory: false, size: nil, modificationTime: nil, mimeType: nil)
    }
    let attrs = try? fm.attributesOfItem(atPath: url.path)
    let size = isDir.boolValue ? nil : (attrs?[.size] as? NSNumber)?.intValue
    let mtime = (attrs?[.modificationDate] as? Date)?.timeIntervalSince1970
    let mime = isDir.boolValue ? nil : UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
    return FileInfo(
      exists: true,
      uri: uri,
      isDirectory: isDir.boolValue,
      size: size,
      modificationTime: mtime,
      mimeType: mime
    )
  }
}

/// The temporary files that calls of any module instance use now. Two places can share one, so the
/// second call waits.
private final class BusyFiles: @unchecked Sendable {
  private let condition = NSCondition()
  private var files: Set<String> = []

  func alone(_ file: String, _ work: () throws -> Void) rethrows {
    condition.withLock {
      while !files.insert(file).inserted { condition.wait() }
    }
    defer {
      condition.withLock {
        files.remove(file)
        condition.broadcast()
      }
    }
    try work()
  }
}
