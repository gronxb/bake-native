/**
 * Self-contained Swift runtime & C ABI bridge (`bake_desktop_plugin_v1`) compiled alongside
 * macOS app native modules into `libBakeAppModules.dylib`.
 *
 * Uses only Apple system frameworks (`Foundation`, `AppKit`) with zero link dependency on
 * `bakenative-app`, `CBakeNativeRust`, Rust, or Hermes.
 */

export const DESKTOP_PLUGIN_SWIFT_SPEC = `// Self-contained BakeNative Swift module spec runtime for prebuilt GPUI dynamic plugins.
import AppKit
import Foundation

public protocol BakeNativeAnchoredModule: AnyObject {
  @MainActor var anchor: NSView? { get set }
}

struct BakeNativePromiseHandle: Sendable {
  let complete: @Sendable (Result<Any?, Error>) -> Void

  func settle(_ result: Result<Any?, Error>) {
    complete(result)
  }
}

extension BakeNativeModuleError: LocalizedError {
  public var errorDescription: String? { code + ": " + message }
}

public protocol BakeNativeModule: AnyObject {
  static var name: String { get }
  var bakeNativeMembers: [BakeNativeMember] { get }
}

public struct BakeNativeMember {
  public enum Kind: String, Sendable { case function, asyncFunction, constant, event }
  typealias Subscribe = (_ emit: @escaping @Sendable (Any?) -> Void) throws -> BakeNativeSubscription
  public struct Parameter: Sendable {
    public var name: String?
    public var type: String
    public var optional: Bool
    public init(_ name: String?, _ type: String, optional: Bool = false) {
      self.name = name
      self.type = type
      self.optional = optional
    }
  }
  public let name: String
  public let kind: Kind
  public let parameters: [Parameter]
  public let returns: String
  let call: (([Any]) throws -> Any?)?
  let callAsync: (([Any], BakeNativePromiseHandle) throws -> Void)?
  let value: (() -> Any)?
  let subscribe: Subscribe?
}

public final class BakeNativeSubscription: @unchecked Sendable {
  private let lock = NSLock()
  private var body: (@Sendable () -> Void)?

  public init(_ cancel: @escaping @Sendable () -> Void) { body = cancel }

  public func cancel() {
    lock.lock()
    let b = body
    body = nil
    lock.unlock()
    b?()
  }
}

public struct BakeNativeModuleError: Error, CustomStringConvertible, Sendable {
  public var code: String
  public var message: String
  public init(code: String = "E_NATIVE", _ message: String) {
    self.code = code
    self.message = message
  }
  public var description: String { message }
}

public struct BakeNativeTypeMismatch: Error, Sendable {
  public var expected: String
  public var got: String
  public init(expected: String, got value: Any) {
    self.expected = expected
    self.got = Self.describe(value)
  }

  static func describe(_ v: Any) -> String {
    switch v {
    case is NSNull: return "null"
    case is Bool: return "boolean \\(v)"
    case let d as Double: return "number \\(d.rounded() == d && abs(d) < 1e15 ? String(Int64(d)) : String(d))"
    case let s as String: return "string \\"\\(s.count > 40 ? s.prefix(40) + "…" : Substring(s))\\""
    case is [Any]: return "array"
    case is [String: Any]: return "object"
    default: return "\\(type(of: v))"
    }
  }
}

public protocol BakeNativeValueConvertible {
  static func fromJS(_ value: Any) throws -> Self
  func toJS() -> Any
  static var typeScript: String { get }
  static var isOptional: Bool { get }
}

extension BakeNativeValueConvertible {
  public static var isOptional: Bool { false }
}

extension String: BakeNativeValueConvertible {
  public static func fromJS(_ value: Any) throws -> String {
    guard let s = value as? String else { throw BakeNativeTypeMismatch(expected: typeScript, got: value) }
    return s
  }
  public func toJS() -> Any { self }
  public static var typeScript: String { "string" }
}

extension Bool: BakeNativeValueConvertible {
  public static func fromJS(_ value: Any) throws -> Bool {
    guard CFGetTypeID(value as CFTypeRef) == CFBooleanGetTypeID(), let b = value as? Bool else {
      throw BakeNativeTypeMismatch(expected: typeScript, got: value)
    }
    return b
  }
  public func toJS() -> Any { self }
  public static var typeScript: String { "boolean" }
}

extension Double: BakeNativeValueConvertible {
  public static func fromJS(_ value: Any) throws -> Double {
    guard CFGetTypeID(value as CFTypeRef) != CFBooleanGetTypeID(), let d = value as? Double else {
      throw BakeNativeTypeMismatch(expected: typeScript, got: value)
    }
    return d
  }
  public func toJS() -> Any { self }
  public static var typeScript: String { "number" }
}

extension Float: BakeNativeValueConvertible {
  public static func fromJS(_ value: Any) throws -> Float { Float(try Double.fromJS(value)) }
  public func toJS() -> Any { Double(self) }
  public static var typeScript: String { "number" }
}

extension Int: BakeNativeValueConvertible {
  public static func fromJS(_ value: Any) throws -> Int {
    let d = try Double.fromJS(value)
    guard d.rounded() == d, let i = Int(exactly: d) else { throw BakeNativeTypeMismatch(expected: "integer", got: value) }
    return i
  }
  public func toJS() -> Any { Double(self) }
  public static var typeScript: String { "number" }
}

extension Optional: BakeNativeValueConvertible where Wrapped: BakeNativeValueConvertible {
  public static func fromJS(_ value: Any) throws -> Wrapped? { value is NSNull ? nil : try Wrapped.fromJS(value) }
  public func toJS() -> Any { map { $0.toJS() } ?? NSNull() }
  public static var typeScript: String { "\\(Wrapped.typeScript) | null" }
  public static var isOptional: Bool { true }
}

extension Array: BakeNativeValueConvertible where Element: BakeNativeValueConvertible {
  public static func fromJS(_ value: Any) throws -> [Element] {
    guard let a = value as? [Any] else { throw BakeNativeTypeMismatch(expected: typeScript, got: value) }
    return try a.enumerated().map { i, v in
      do { return try Element.fromJS(v) } catch let e as BakeNativeTypeMismatch {
        throw BakeNativeTypeMismatch(expected: "\\(e.expected) at [\\(i)]", got: v)
      }
    }
  }
  public func toJS() -> Any { map { $0.toJS() } }
  public static var typeScript: String {
    let t = Element.typeScript
    return t.contains(" ") ? "(\\(t))[]" : "\\(t)[]"
  }
}

extension Dictionary: BakeNativeValueConvertible where Key == String, Value: BakeNativeValueConvertible {
  public static func fromJS(_ value: Any) throws -> [String: Value] {
    guard let d = value as? [String: Any] else { throw BakeNativeTypeMismatch(expected: typeScript, got: value) }
    return try d.mapValues { try Value.fromJS($0) }
  }
  public func toJS() -> Any { mapValues { $0.toJS() } }
  public static var typeScript: String { "Record<string, \\(Value.typeScript)>" }
}

public struct BakeNativeAny: BakeNativeValueConvertible {
  public var value: Any
  public init(_ value: Any?) { self.value = value ?? NSNull() }
  public static func fromJS(_ value: Any) throws -> BakeNativeAny { BakeNativeAny(value) }
  public func toJS() -> Any { value }
  public static var typeScript: String { "unknown" }
}

extension BakeNativeAny: @unchecked Sendable {}

public protocol BakeNativeEnum: BakeNativeValueConvertible, RawRepresentable, CaseIterable where RawValue == String {}

extension BakeNativeEnum {
  public static func fromJS(_ value: Any) throws -> Self {
    guard let s = value as? String, let v = Self(rawValue: s) else { throw BakeNativeTypeMismatch(expected: typeScript, got: value) }
    return v
  }
  public func toJS() -> Any { rawValue }
  public static var typeScript: String {
    allCases.map { "'\\($0.rawValue.replacingOccurrences(of: "'", with: "\\\\'"))'" }.joined(separator: " | ")
  }
}

public enum BakeNativeGenerated {
  public static func function(
    _ name: String, _ parameters: [BakeNativeMember.Parameter], returns: String,
    _ call: @escaping ([Any]) throws -> Any?
  ) -> BakeNativeMember {
    BakeNativeMember(name: name, kind: .function, parameters: parameters, returns: returns, call: call, callAsync: nil, value: nil, subscribe: nil)
  }

  public static func asyncFunction(
    _ name: String, _ parameters: [BakeNativeMember.Parameter], returns: String,
    _ start: @escaping ([Any]) throws -> () async throws -> Any?
  ) -> BakeNativeMember {
    BakeNativeMember(name: name, kind: .asyncFunction, parameters: parameters, returns: returns, call: nil, callAsync: { args, handle in
      let work = Unchecked(try start(args))
      Task.detached {
        do { handle.settle(.success(try await work.value())) } catch { handle.settle(.failure(error)) }
      }
    }, value: nil, subscribe: nil)
  }

  public static func constant(_ name: String, returns: String, _ value: @escaping () -> Any) -> BakeNativeMember {
    BakeNativeMember(name: name, kind: .constant, parameters: [], returns: returns, call: nil, callAsync: nil, value: value, subscribe: nil)
  }

  public static func event(
    _ name: String, returns: String,
    _ subscribe: @escaping (_ emit: @escaping @Sendable (Any?) -> Void) throws -> BakeNativeSubscription
  ) -> BakeNativeMember {
    BakeNativeMember(name: name, kind: .event, parameters: [], returns: returns, call: nil, callAsync: nil, value: nil, subscribe: { emit in
      let live = BakeNativeLiveFlag()
      let inner = try subscribe { value in if live.isLive { emit(value) } }
      return BakeNativeSubscription {
        if live.stop() { inner.cancel() }
      }
    })
  }

  public static func count(_ args: [Any], _ n: Int) throws {
    if args.count > n {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "expected \\(n == 0 ? "no" : "at most \\(n)") argument\\(n == 1 ? "" : "s"), got \\(args.count)")
    }
  }

  public static func argument<T: BakeNativeValueConvertible>(_ args: [Any], _ i: Int) throws -> T {
    let v = i < args.count ? args[i] : NSNull()
    do {
      return try T.fromJS(v)
    } catch let e as BakeNativeTypeMismatch {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "argument \\(i): expected \\(e.expected), got \\(i < args.count ? e.got : "undefined")")
    } catch let e as BakeNativeModuleError {
      throw BakeNativeModuleError(code: e.code, "argument \\(i): \\(e.message)")
    }
  }

  public static func object<R: BakeNativeValueConvertible>(_ value: Any, _ record: R.Type) throws -> [String: Any] {
    guard let o = value as? [String: Any] else { throw BakeNativeTypeMismatch(expected: R.typeScript, got: value) }
    return o
  }

  public static func field<T: BakeNativeValueConvertible, R>(_ o: [String: Any], _ key: String, of record: R.Type) throws -> T {
    guard let v = o[key] else {
      if T.isOptional { return try T.fromJS(NSNull()) }
      throw BakeNativeModuleError(code: "E_ARGUMENT", "\\(R.self): missing field \\"\\(key)\\"")
    }
    do {
      return try T.fromJS(v)
    } catch let e as BakeNativeTypeMismatch {
      throw BakeNativeModuleError(code: "E_ARGUMENT", "\\(R.self): field \\"\\(key)\\" expected \\(e.expected), got \\(e.got)")
    } catch let e as BakeNativeModuleError {
      throw BakeNativeModuleError(code: e.code, "\\(R.self).\\(key): \\(e.message)")
    }
  }

  public static func put<T: BakeNativeValueConvertible>(_ o: inout [String: Any], _ key: String, _ value: T) {
    o[key] = value.toJS()
  }

  public static func put<T: BakeNativeValueConvertible>(_ o: inout [String: Any], _ key: String, _ value: T?) {
    if let value { o[key] = value.toJS() }
  }
}

final class BakeNativeLiveFlag: @unchecked Sendable {
  private let lock = NSLock()
  private var live = true
  var isLive: Bool { lock.lock(); defer { lock.unlock() }; return live }
  func stop() -> Bool {
    lock.lock(); defer { lock.unlock() }
    let was = live
    live = false
    return was
  }
}

struct Unchecked<T>: @unchecked Sendable {
  let value: T
  init(_ value: T) { self.value = value }
}
`;

export const DESKTOP_PLUGIN_SWIFT_BRIDGE = `// C ABI v1 bridge for BakeNative prebuilt GPUI dynamic Swift plugins (libBakeAppModules.dylib).
import AppKit
import Foundation

// GPUI has no launch URL, matching the desktop Linking built-in.
enum BakeNativeLinking {
  static let initialURL: URL? = nil
  static let initialURLString = InitialURL()
  struct InitialURL { func get() -> String? { initialURL?.absoluteString } }
}

private let bakePluginBytesKey = "$bakeBytes"

private func bakePluginFromJSON(_ value: Any) -> Any {
  if let dict = value as? [String: Any] {
    if dict.count == 1, let encoded = dict[bakePluginBytesKey] as? String, let data = Data(base64Encoded: encoded) {
      return data
    }
    return dict.mapValues { bakePluginFromJSON($0) }
  }
  if let arr = value as? [Any] {
    return arr.map { bakePluginFromJSON($0) }
  }
  return value
}

private func bakePluginToJSONObject(_ value: Any?) -> Any {
  guard let value else { return NSNull() }
  if value is NSNull { return NSNull() }
  if let data = value as? Data {
    return [bakePluginBytesKey: data.base64EncodedString()]
  }
  if let num = value as? NSNumber {
    if CFGetTypeID(num) == CFBooleanGetTypeID() { return num }
    let d = num.doubleValue
    return d.isFinite ? num : NSNull()
  }
  if let s = value as? String { return s }
  if let arr = value as? [Any] { return arr.map { bakePluginToJSONObject($0) } }
  if let dict = value as? [String: Any] { return dict.mapValues { bakePluginToJSONObject($0) } }
  return String(describing: value)
}

private func bakePluginEncodeJSON(_ value: Any?) -> Data {
  let obj = bakePluginToJSONObject(value)
  return (try? JSONSerialization.data(withJSONObject: obj, options: [.fragmentsAllowed])) ?? Data("null".utf8)
}

private func bakePluginAllocBytes(_ data: Data, outLen: UnsafeMutablePointer<Int>) -> UnsafePointer<UInt8>? {
  let count = data.count
  outLen.pointee = count
  let buf = UnsafeMutablePointer<UInt8>.allocate(capacity: max(count, 1))
  if count > 0 {
    data.copyBytes(to: buf, count: count)
  }
  return UnsafePointer(buf)
}

private func bakePluginDecodeArgs(_ ptr: UnsafePointer<UInt8>?, _ len: Int) -> [Any] {
  guard let ptr, len > 0 else { return [] }
  let data = Data(bytes: ptr, count: len)
  guard let parsed = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]),
        let arr = parsed as? [Any] else { return [] }
  return arr.map { bakePluginFromJSON($0) }
}

private final class BakePluginModuleBox: @unchecked Sendable {
  let members: [BakeNativeMember]
  private let lock = NSLock()
  private var subscriptions: [Int: BakeNativeSubscription] = [:]

  init(_ module: any BakeNativeModule) { members = module.bakeNativeMembers }

  func replaceSubscription(at index: Int, with next: BakeNativeSubscription?) {
    lock.lock()
    let previous = next == nil ? subscriptions.removeValue(forKey: index) : subscriptions.updateValue(next!, forKey: index)
    lock.unlock()
    previous?.cancel()
  }

  deinit {
    lock.lock()
    let subs = Array(subscriptions.values)
    subscriptions.removeAll()
    lock.unlock()
    for sub in subs { sub.cancel() }
  }
}

public typealias BakePluginDeliver = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<UInt8>?, Int, Bool) -> Void
public typealias BakePluginRelease = @convention(c) (UnsafeMutableRawPointer?) -> Void

private final class BakePluginCallback: @unchecked Sendable {
  let context: UnsafeMutableRawPointer
  let deliver: BakePluginDeliver
  let release: BakePluginRelease

  init(_ context: UnsafeMutableRawPointer, _ deliver: @escaping BakePluginDeliver, _ release: @escaping BakePluginRelease) {
    self.context = context
    self.deliver = deliver
    self.release = release
  }

  deinit { release(context) }

  func send(_ value: Any?, failed: Bool = false) {
    let data: Data
    if failed {
      data = Data(String(describing: value ?? "E_NATIVE: plugin call failed").utf8)
    } else if value == nil {
      data = Data()
    } else {
      data = bakePluginEncodeJSON(value)
    }
    data.withUnsafeBytes { raw in
      let ptr = raw.bindMemory(to: UInt8.self).baseAddress
      deliver(context, ptr, data.count, failed)
    }
  }
}

@_cdecl("bake_desktop_plugin_abi_version")
public func bakeDesktopPluginAbiVersion() -> UInt32 {
  1
}

@_cdecl("bake_desktop_plugin_manifest")
public func bakeDesktopPluginManifest(_ outLen: UnsafeMutablePointer<Int>) -> UnsafePointer<UInt8>? {
  let data = Data(bakePluginManifestJSON.utf8)
  return bakePluginAllocBytes(data, outLen: outLen)
}

@_cdecl("bake_desktop_plugin_create")
public func bakeDesktopPluginCreate(_ index: Int) -> UnsafeMutableRawPointer? {
  guard let module = bakePluginCreateModule(index) else { return nil }
  return Unmanaged.passRetained(BakePluginModuleBox(module)).toOpaque()
}

@_cdecl("bake_desktop_plugin_release")
public func bakeDesktopPluginRelease(_ instance: UnsafeMutableRawPointer?) {
  guard let instance else { return }
  Unmanaged<BakePluginModuleBox>.fromOpaque(instance).release()
}

@_cdecl("bake_desktop_plugin_call")
public func bakeDesktopPluginCall(
  _ instance: UnsafeMutableRawPointer?,
  _ memberIndex: Int,
  _ argsPtr: UnsafePointer<UInt8>?,
  _ argsLen: Int,
  _ cbCtx: UnsafeMutableRawPointer?,
  _ deliver: @escaping BakePluginDeliver,
  _ release: @escaping BakePluginRelease,
  _ outLen: UnsafeMutablePointer<Int>,
  _ outFailed: UnsafeMutablePointer<Bool>
) -> UnsafePointer<UInt8>? {
  outLen.pointee = 0
  outFailed.pointee = false
  // Wrap cbCtx immediately so Rust callback ownership is always released even on early error return.
  let callback = cbCtx.map { BakePluginCallback($0, deliver, release) }
  guard let instance else {
    outFailed.pointee = true
    return bakePluginAllocBytes(Data("E_NATIVE: null plugin instance".utf8), outLen: outLen)
  }
  let args = bakePluginDecodeArgs(argsPtr, argsLen)
  let box = Unmanaged<BakePluginModuleBox>.fromOpaque(instance).takeUnretainedValue()
  guard memberIndex >= 0 && memberIndex < box.members.count else {
    outFailed.pointee = true
    return bakePluginAllocBytes(Data("E_NATIVE: invalid member index \\(memberIndex)".utf8), outLen: outLen)
  }
  let member = box.members[memberIndex]
  do {
    if let call = member.call {
      let result = try call(args)
      guard let result else {
        return bakePluginAllocBytes(Data(), outLen: outLen)
      }
      return bakePluginAllocBytes(bakePluginEncodeJSON(result), outLen: outLen)
    }
    if let value = member.value {
      return bakePluginAllocBytes(bakePluginEncodeJSON(value()), outLen: outLen)
    }
    if let callAsync = member.callAsync, let callback {
      try callAsync(args, BakeNativePromiseHandle { result in
        switch result {
        case .success(let value): callback.send(value, failed: false)
        case .failure(let error): callback.send(error.localizedDescription, failed: true)
        }
      })
      return nil
    }
    if let subscribe = member.subscribe {
      box.replaceSubscription(at: memberIndex, with: nil)
      if let callback {
        let sub = try subscribe { callback.send($0, failed: false) }
        box.replaceSubscription(at: memberIndex, with: sub)
      }
      return bakePluginAllocBytes(Data("null".utf8), outLen: outLen)
    }
    return nil
  } catch {
    outFailed.pointee = true
    return bakePluginAllocBytes(Data(error.localizedDescription.utf8), outLen: outLen)
  }
}

@_cdecl("bake_desktop_plugin_free_str")
public func bakeDesktopPluginFreeStr(_ ptr: UnsafePointer<UInt8>?, _ len: Int) {
  guard let ptr else { return }
  UnsafeMutablePointer(mutating: ptr).deallocate()
}
`;
