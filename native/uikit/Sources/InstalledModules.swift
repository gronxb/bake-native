#if canImport(UIKit)
import Foundation

/// The modules of one root, and how each lets go of what it holds when the root's document ends.
@MainActor
final class InstalledModules {
  /// Stands for one document of a root.
  final class Document {}

  /// The last document that called a module object, whichever root it is in.
  final class Usage { var document: Document? }

  @MainActor final class Module {
    let name: String
    let usage: Usage
    let release: @MainActor () throws -> Void

    init(_ object: AnyObject, name: String, release: @escaping @MainActor () throws -> Void) {
      self.name = name
      self.usage = InstalledModules.usage(of: object)
      self.release = release
    }
  }

  private static let usages = NSMapTable<AnyObject, Usage>(
    keyOptions: [.weakMemory, .objectPointerPersonality], valueOptions: .strongMemory)

  private static func usage(of object: AnyObject) -> Usage {
    if let known = usages.object(forKey: object) { return known }
    let usage = Usage()
    usages.setObject(usage, forKey: object)
    return usage
  }

  private var modules: [Module] = []
  private var document = Document()
  private let onFailure: @MainActor (Module, Error) -> Void

  init(onFailure: @escaping @MainActor (Module, Error) -> Void) { self.onFailure = onFailure }

  func add(_ module: Module) { modules.append(module) }

  /// JavaScript of the current document calls `module`.
  func use(_ module: Module) { module.usage.document = document }

  func releaseAll() {
    document = Document()
    modules.forEach(release)
  }

  /// JavaScript that still ran when the document ended has returned. It can have opened something, so what it called
  /// is released once more.
  func releaseUsedSinceTheEnd() {
    let used = modules.filter { $0.usage.document === document }
    document = Document()
    used.forEach(release)
  }

  /// The completion of a call into `module`. A call can open something after `releaseAll` released
  /// the module, such as a recorder that takes a moment. So a call that outlives its document
  /// releases the module once more, unless a newer document has used the same object since: what it
  /// holds now may be that one's.
  func completion(
    of module: Module, _ complete: @escaping @MainActor (Result<Any?, Error>) -> Void
  ) -> @MainActor (Result<Any?, Error>) -> Void {
    use(module)
    let began = document
    return { result in
      complete(result)
      if self.document !== began, module.usage.document === began { self.release(module) }
    }
  }

  private func release(_ module: Module) {
    do { try module.release() } catch { onFailure(module, error) }
  }
}
#endif
