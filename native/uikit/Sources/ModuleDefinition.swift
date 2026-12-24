#if canImport(UIKit)
import Foundation

/// A module described by the host, without a generated spec.
public protocol NativeModule: AnyObject {
  @ModuleDefinition func definition() -> ModuleDefinition
  /// Lets go of what the module holds open for its root, such as a recorder or an app-wide flag.
  /// The root calls it when it closes, and when a reload replaces its document.
  ///
  /// JavaScript has ended by then, so do not call it. Do not wait or block: closing a screen must
  /// not stall the app, so give slow work to another queue. The call can come more than once, and
  /// after a reload the module is used again. An error is logged and stops nothing else.
  @MainActor func releaseResources() throws
}

extension NativeModule {
  @MainActor public func releaseResources() throws {}
}

/// The first expression names the module. Each following expression defines one JS method.
@resultBuilder
public struct ModuleDefinition {
  let name: String
  let members: [BakeNativeMember]

  public static func buildBlock(_ name: String, _ members: BakeNativeMember...) -> ModuleDefinition {
    precondition(name.range(of: #"\A[A-Z][A-Za-z0-9_]*\z"#, options: .regularExpression) != nil,
                 "Invalid native module name: \(name)")
    var names = Set<String>()
    for member in members {
      let identifier = #"\A(?!then\z|toJSON\z|on[A-Z])[a-zA-Z_][a-zA-Z0-9_]*\z"#
      precondition(member.name.range(of: identifier, options: .regularExpression) != nil,
                   "Invalid native method: \(name).\(member.name)")
      precondition(names.insert(member.name).inserted, "Duplicate native method: \(name).\(member.name)")
    }
    return ModuleDefinition(name: name, members: members)
  }
}

extension NativeModule {
  public func Name(_ name: String) -> String { name }

  public func Function<each A: BakeNativeValueConvertible, R: BakeNativeValueConvertible>(
    _ name: String, _ call: @escaping (repeat each A) throws -> R
  ) -> BakeNativeMember {
    syncMember(name, call, returns: R.typeScript) { $0.toJS() }
  }

  public func Function<each A: BakeNativeValueConvertible>(
    _ name: String, _ call: @escaping (repeat each A) throws -> Void
  ) -> BakeNativeMember {
    syncMember(name, call, returns: "void") { _ in nil }
  }

  public func AsyncFunction<each A: BakeNativeValueConvertible & Sendable, R: BakeNativeValueConvertible>(
    _ name: String, _ call: @escaping @Sendable (repeat each A) async throws -> R
  ) -> BakeNativeMember {
    asyncMember(name, call, returns: R.typeScript) { $0.toJS() }
  }

  public func AsyncFunction<each A: BakeNativeValueConvertible & Sendable>(
    _ name: String, _ call: @escaping @Sendable (repeat each A) async throws -> Void
  ) -> BakeNativeMember {
    asyncMember(name, call, returns: "void") { _ in nil }
  }
}

private func syncMember<each A: BakeNativeValueConvertible, R>(
  _ name: String, _ call: @escaping (repeat each A) throws -> R, returns: String, encode: @escaping (R) -> Any?
) -> BakeNativeMember {
  let parameters = moduleParameters(repeat (each A).self)
  return BakeNativeGenerated.function(name, parameters, returns: returns) { args in
    try BakeNativeGenerated.count(args, parameters.count)
    let values = try moduleArguments(args, repeat (each A).self)
    return try encode(call(repeat each values))
  }
}

private func asyncMember<each A: BakeNativeValueConvertible & Sendable, R>(
  _ name: String, _ call: @escaping @Sendable (repeat each A) async throws -> R, returns: String, encode: @escaping (R) -> Any?
) -> BakeNativeMember {
  let parameters = moduleParameters(repeat (each A).self)
  return BakeNativeGenerated.asyncFunction(name, parameters, returns: returns) { args in
    try BakeNativeGenerated.count(args, parameters.count)
    let values = try moduleArguments(args, repeat (each A).self)
    return { try await encode(call(repeat each values)) }
  }
}

private func moduleParameters<each A: BakeNativeValueConvertible>(
  _ types: repeat (each A).Type
) -> [BakeNativeMember.Parameter] {
  var parameters: [BakeNativeMember.Parameter] = []
  for type in repeat each types {
    parameters.append(.init(nil, type.typeScript, optional: type.isOptional))
  }
  return parameters
}

private func moduleArguments<each A: BakeNativeValueConvertible>(
  _ args: [Any], _ types: repeat (each A).Type
) throws -> (repeat each A) {
  var index = 0
  func next<T: BakeNativeValueConvertible>(_ type: T.Type) throws -> T {
    defer { index += 1 }
    return try BakeNativeGenerated.argument(args, index)
  }
  return try (repeat next(each types))
}
#endif
