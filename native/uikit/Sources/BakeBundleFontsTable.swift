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
    /// The names of the files in the `fonts/` folder.
    let folder: [String]
    /// Every file the rules asked for, also those that were missing, and all files of the `fonts/` folder.
    let files: [(url: URL, stamp: FileStamp?)]

    /// A file that is missing or cannot be read says nothing about what is there now, so its set is not shared.
    @MainActor
    func isCurrent(_ fonts: BakeBundleFonts, manifest: Data, folder: [String]) -> Bool {
      self.manifest == manifest && self.folder == folder && !fonts.files.hasUnreadFile && files.allSatisfy { url, stamp in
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
    let folder = BakeBundleFontFiles.list(in: directory)
    let names = folder.map(\.lastPathComponent)
    if let entry = entries[path], let fonts = entry.fonts, entry.isCurrent(fonts, manifest: manifest, folder: names) {
      return fonts
    }
    var files: [(url: URL, stamp: FileStamp?)] = []
    let rules = parseManifestFontFaces(manifest) { relative in
      let url = directory.appendingPathComponent(relative)
      let stamp = FileStamp(url)
      files.append((url, stamp))
      return stamp == nil ? nil : url
    }
    files += folder.map { (url: $0, stamp: FileStamp($0)) }
    let fonts = BakeBundleFonts(rules: rules, files: BakeBundleFontFiles(folder))
    entries[path] = Entry(fonts: fonts, manifest: manifest, folder: names, files: files)
    return fonts
  }
}
