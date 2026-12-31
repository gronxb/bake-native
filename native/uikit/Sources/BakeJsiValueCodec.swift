#if canImport(UIKit) || BAKE_GPUI
import CBakeNativeRust
import Foundation

/// Zero-JSON converter between C `bake_jsi_value` trees (`bake_jsi_c.h`) and native Swift values.
enum BakeJsiValueCodec {
  static func toSwift(_ raw: OpaquePointer?) -> Any? {
    guard let raw else { return nil }
    switch bake_jsi_value_get_kind(raw) {
    case BAKE_JSI_UNDEFINED, BAKE_JSI_NULL:
      return nil
    case BAKE_JSI_BOOL:
      return bake_jsi_value_get_bool(raw) != 0
    case BAKE_JSI_NUMBER:
      return bake_jsi_value_get_number(raw)
    case BAKE_JSI_STRING:
      var len: Int = 0
      guard let ptr = bake_jsi_value_get_string(raw, &len), len > 0 else { return "" }
      return String(decoding: UnsafeRawBufferPointer(start: ptr, count: len), as: UTF8.self)
    case BAKE_JSI_BYTES:
      var len: Int = 0
      guard let ptr = bake_jsi_value_get_bytes(raw, &len), len > 0 else { return Data() }
      return Data(bytes: ptr, count: len)
    case BAKE_JSI_ARRAY:
      let n = bake_jsi_value_count(raw)
      var arr: [Any] = []
      arr.reserveCapacity(n)
      for i in 0..<n {
        arr.append(toSwift(bake_jsi_value_item(raw, i)) ?? NSNull())
      }
      return arr
    case BAKE_JSI_OBJECT:
      let n = bake_jsi_value_count(raw)
      var dict: [String: Any] = Dictionary(minimumCapacity: n)
      for i in 0..<n {
        var klen: Int = 0
        let kptr = bake_jsi_value_key(raw, i, &klen)
        let key: String
        if let kptr, klen > 0 {
          key = String(decoding: UnsafeRawBufferPointer(start: kptr, count: klen), as: UTF8.self)
        } else {
          key = ""
        }
        dict[key] = toSwift(bake_jsi_value_item(raw, i)) ?? NSNull()
      }
      return dict
    default:
      return nil
    }
  }

  /// What JavaScript sees of an app's constants, as they are now. Later reads of the copy run no code of the app.
  static func copy(_ constants: [String: Any]) -> [String: Any] {
    let raw = toRaw(constants)
    defer { bake_jsi_value_free(raw) }
    return toSwift(raw) as? [String: Any] ?? [:]
  }

  static func toRaw(_ value: Any?) -> OpaquePointer? {
    guard let value else { return bake_jsi_value_new_null() }
    if value is NSNull { return bake_jsi_value_new_null() }
    if let num = value as? NSNumber {
      if CFGetTypeID(num) == CFBooleanGetTypeID() {
        return bake_jsi_value_new_bool(num.boolValue ? 1 : 0)
      }
      return bake_jsi_value_new_number(num.doubleValue)
    }
    if let s = value as? String {
      return newRawString(s)
    }
    if let data = value as? Data {
      return data.withUnsafeBytes { raw in
        bake_jsi_value_new_bytes(raw.bindMemory(to: UInt8.self).baseAddress, raw.count)
      }
    }
    if let arr = value as? [Any] {
      let out = bake_jsi_value_new_array(arr.count)
      for item in arr {
        bake_jsi_value_array_push(out, toRaw(item))
      }
      return out
    }
    if let dict = value as? [String: Any] {
      let out = bake_jsi_value_new_object(dict.count)
      for (k, v) in dict {
        let child = toRaw(v)
        let bytes = Array(k.utf8)
        if bytes.isEmpty {
          bake_jsi_value_object_set(out, "", 0, child)
        } else {
          bytes.withUnsafeBufferPointer { buf in
            if let base = buf.baseAddress {
              base.withMemoryRebound(to: CChar.self, capacity: buf.count) { cptr in
                bake_jsi_value_object_set(out, cptr, buf.count, child)
              }
            } else {
              bake_jsi_value_object_set(out, "", 0, child)
            }
          }
        }
      }
      return out
    }
    return newRawString(String(describing: value))
  }

  private static func newRawString(_ s: String) -> OpaquePointer? {
    let bytes = Array(s.utf8)
    if bytes.isEmpty {
      return bake_jsi_value_new_string("", 0)
    }
    return bytes.withUnsafeBufferPointer { buf in
      guard let base = buf.baseAddress else { return bake_jsi_value_new_string("", 0) }
      return base.withMemoryRebound(to: CChar.self, capacity: buf.count) { cptr in
        bake_jsi_value_new_string(cptr, buf.count)
      }
    }
  }
}
#endif
