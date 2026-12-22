import Foundation

/// Finds the fonts of a bundle that another root has open. It keeps nothing alive.
@MainActor
final class BakeBundleFontsTable {
  static let shared = BakeBundleFontsTable()

  /// Changes when a file is written again or replaced, also with a manifest that has no hash for it.
  private struct FileStamp: Equatable {
    let inode: UInt64
    let size: Int64
    let seconds: Int
    let nanoseconds: Int
    let readable: Bool

    init?(_ url: URL) {
      var info = stat()
      guard stat(url.path, &info) == 0, info.st_mode & S_IFMT == S_IFREG else { return nil }
      inode = UInt64(info.st_ino)
      size = Int64(info.st_size)
      seconds = info.st_mtimespec.tv_sec
      nanoseconds = info.st_mtimespec.tv_nsec
      readable = access(url.path, R_OK) == 0
    }
  }

  private struct Entry {
    weak var fonts: BakeBundleFonts?
    let manifest: Data
    /// Every file the rules asked for, also those that were missing.
    let files: [(url: URL, stamp: FileStamp?)]

    /// A file that is missing or cannot be read says nothing about what is there now, so its set is not shared.
    @MainActor
    func isCurrent(_ fonts: BakeBundleFonts, manifest: Data) -> Bool {
      self.manifest == manifest && !fonts.hasUnreadFile && files.allSatisfy { url, stamp in
        guard let stamp, stamp.readable else { return false }
        return FileStamp(url) == stamp
      }
    }
  }

  private var entries: [String: Entry] = [:]

  /// The number of bundle paths with a set that a root still has open.
  var liveCount: Int { entries.values.filter { $0.fonts != nil }.count }

  func open(_ directory: URL) -> BakeBundleFonts {
    MainActor.assertIsolated("the fonts of a bundle are opened on the main thread")
    entries = entries.filter { $0.value.fonts != nil }
    let path = directory.standardizedFileURL.path
    let manifest = (try? Data(contentsOf: directory.appendingPathComponent("manifest.json"))) ?? Data()
    if let entry = entries[path], let fonts = entry.fonts, entry.isCurrent(fonts, manifest: manifest) {
      return fonts
    }
    var files: [(url: URL, stamp: FileStamp?)] = []
    let fonts = BakeBundleFonts(rules: parseManifestFontFaces(manifest) { relative in
      let url = directory.appendingPathComponent(relative)
      let stamp = FileStamp(url)
      files.append((url, stamp))
      return stamp == nil ? nil : url
    })
    entries[path] = Entry(fonts: fonts, manifest: manifest, files: files)
    return fonts
  }
}

/// The fonts of one root. It is the only owner of its bundle's set.
@MainActor
final class BakeRootFonts {
  private let table: BakeBundleFontsTable
  private(set) var bundle: BakeBundleFonts?

  init(table: BakeBundleFontsTable = .shared) {
    self.table = table
  }

  func open(_ directory: URL) -> BakeBundleFonts {
    let fonts = table.open(directory)
    bundle = fonts
    return fonts
  }

  func close() {
    bundle = nil
  }
}
