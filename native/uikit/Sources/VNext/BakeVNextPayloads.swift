import CBakeNativeRust
import Foundation

/// Convert borrowed Rust slices before returning to Rust. HTTP bodies can contain arbitrary bytes.
enum BakeVNextPayloads {
  static func string(_ ptr: UnsafePointer<UInt8>?, _ count: Int) -> String {
    guard let ptr, count > 0 else { return "" }
    return String(decoding: UnsafeBufferPointer(start: ptr, count: count), as: UTF8.self)
  }

  struct HTTP: Sendable {
    let id: UInt64
    let method: String
    let url: String
    let headersJSON: String
    let body: Data
    let timeoutMilliseconds: UInt32
    let allowHTTP: Bool

    init(_ req: BakeHttpReq) {
      id = req.request_id
      method = BakeVNextPayloads.string(req.method_ptr, req.method_len)
      url = BakeVNextPayloads.string(req.url_ptr, req.url_len)
      headersJSON = BakeVNextPayloads.string(req.headers_json_ptr, req.headers_json_len)
      body = req.body_ptr.map { Data(bytes: $0, count: req.body_len) } ?? Data()
      timeoutMilliseconds = req.timeout_ms
      allowHTTP = req.allow_http != 0
    }
  }

  struct Module: Sendable {
    let id: UInt64
    let module: String
    let method: String
    let argumentsJSON: String

    init(_ call: BakeModuleCall) {
      id = call.call_id
      module = BakeVNextPayloads.string(call.module_ptr, call.module_len)
      method = BakeVNextPayloads.string(call.method_ptr, call.method_len)
      argumentsJSON = BakeVNextPayloads.string(call.args_json_ptr, call.args_json_len)
    }
  }

  static func accessibility(_ a: BakeResolvedA11y) -> BakeA11yDescriptor {
    BakeA11yDescriptor(input: BakeA11yPropsInput(
      role: a.role, headingLevel: a.heading_level, flags: a.flags,
      label: string(a.label_ptr, a.label_len), value: string(a.value_ptr, a.value_len),
      testId: string(a.test_id_ptr, a.test_id_len)
    ))
  }

  static func visual(_ v: BakeResolvedVisual) -> bake_applied_visual {
    var result = bake_applied_visual()
    result.bg_argb = v.bg_argb
    (result.radius_tl, result.radius_tr, result.radius_br, result.radius_bl) = v.radius
    result.border_curve = v.border_curve
    result.border_width = v.border_width
    result.border_widths = v.border_widths
    result.border_argb = v.border_argb
    result.border_style = v.border_style
    result.opacity = v.opacity
    result.shadow = v.shadow
    result.gradient = v.gradient
    result.overflow_clip = v.overflow_clip ? 1 : 0
    result.z_index = v.z_index
    result.filter_blur = v.filter_blur
    result.background_clip = v.background_clip
    return result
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
}
