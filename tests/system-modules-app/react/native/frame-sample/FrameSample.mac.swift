// bake:desktop-surface-v1
import Foundation

public final class FrameSampleModule: FrameSampleSpec {
  public init() {}
  public var viewName: String { "SampleSwatch" }
}

@_cdecl("bake_surface_FrameSample_v1_name")
public func frameSampleName() -> UnsafePointer<CChar> {
  let name: StaticString = "SampleSwatch"
  return UnsafeRawPointer(name.utf8Start).assumingMemoryBound(to: CChar.self)
}

@_cdecl("bake_surface_FrameSample_v1_open")
public func frameSampleOpen(_ bytes: UnsafePointer<UInt8>, _ count: Int) -> UnsafeMutableRawPointer {
  let props = String(decoding: UnsafeBufferPointer(start: bytes, count: count), as: UTF8.self)
  let remaining = UnsafeMutablePointer<UInt8>.allocate(capacity: 1)
  remaining.initialize(to: props.contains(#""advance""#) ? 12 : 0)
  return UnsafeMutableRawPointer(remaining)
}

public typealias FrameSampleEmit = @convention(c) (
  UnsafeMutableRawPointer?, UInt64, UInt32, UInt32, UnsafePointer<UInt8>, Int
) -> Void

@_cdecl("bake_surface_FrameSample_v1_read")
public func frameSampleRead(_ handle: UnsafeMutableRawPointer, _ last: UInt64,
                            _ context: UnsafeMutableRawPointer?, _ emit: FrameSampleEmit) -> UInt32 {
  let remaining = handle.assumingMemoryBound(to: UInt8.self)
  let next: UInt64 = remaining.pointee == 1 || last == 2 ? 2 : 1
  if next != last {
    let side: UInt32 = next == 1 ? 1 : 2
    let pixel: [UInt8] = next == 1 ? [51, 85, 238, 255] : [136, 204, 17, 255]
    let bgra = Array(repeating: pixel, count: Int(side * side)).flatMap { $0 }
    bgra.withUnsafeBufferPointer { emit(context, next, side, side, $0.baseAddress!, $0.count) }
  }
  if remaining.pointee > 0 { remaining.pointee -= 1 }
  return remaining.pointee > 0 ? 1 : 0
}

@_cdecl("bake_surface_FrameSample_v1_close")
public func frameSampleClose(_ handle: UnsafeMutableRawPointer) {
  let remaining = handle.assumingMemoryBound(to: UInt8.self)
  remaining.deinitialize(count: 1)
  remaining.deallocate()
}
