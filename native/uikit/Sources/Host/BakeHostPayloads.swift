import CBakeNativeRust
import Foundation

/// Convert borrowed Rust slices before returning to Rust. HTTP bodies can contain arbitrary bytes.
enum BakeHostPayloads {
  static func string(_ ptr: UnsafePointer<UInt8>?, _ count: Int) -> String {
    guard let ptr, count > 0 else { return "" }
    return String(decoding: UnsafeBufferPointer(start: ptr, count: count), as: UTF8.self)
  }

  static func data(_ ptr: UnsafePointer<UInt8>?, _ count: Int) -> Data {
    guard let ptr, count > 0 else { return Data() }
    return Data(bytes: ptr, count: count)
  }

  static func accessibility(_ a: BakeResolvedA11y) -> BakeA11yDescriptor {
    BakeA11yDescriptor(input: BakeA11yPropsInput(
      role: a.role, headingLevel: a.heading_level, flags: a.flags,
      label: string(a.label_ptr, a.label_len), value: string(a.value_ptr, a.value_len),
      testId: string(a.test_id_ptr, a.test_id_len)
    ))
  }

  static func image(_ img: BakeResolvedImage) -> bake_image_spec {
    var spec = bake_image_spec()
    spec.object_fit = img.object_fit
    spec.pos_x_pct = img.pos_x_pct
    spec.pos_y_pct = img.pos_y_pct
    spec.pos_x_px = img.pos_x_px
    spec.pos_y_px = img.pos_y_px
    (spec.inset_top, spec.inset_right, spec.inset_bottom, spec.inset_left) = img.insets
    return spec
  }

  static func listOffset(_ offset: Float, horizontal: Bool) -> CGPoint {
    horizontal ? CGPoint(x: CGFloat(offset), y: 0) : CGPoint(x: 0, y: CGFloat(offset))
  }

  static func listEdges(_ config: BakeListConfig) -> BakeListEdges {
    func sides(_ s: (Float, Float, Float, Float)) -> BakeListEdges.Sides {
      BakeListEdges.Sides(top: CGFloat(s.0), right: CGFloat(s.1), bottom: CGFloat(s.2), left: CGFloat(s.3))
    }
    return BakeListEdges(padding: sides(config.padding), border: sides(config.border))
  }
}
