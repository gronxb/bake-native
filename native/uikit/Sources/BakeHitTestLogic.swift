enum BakeHitTestLogic {
  /// `showsChildren`: whether a clipping container shows them at the point, so not on its border.
  /// Core child links and the overlay stack already mount siblings back to front.
  @inline(__always)
  static func hitTest<View>(
    container: View, inside: Bool, clips: Bool, showsChildren: @autoclosure () -> Bool = true,
    passesPointerThrough: Bool, subviews: @autoclosure () -> [View], hit: (View) -> View?
  ) -> View? {
    if !inside && clips { return nil }
    if !clips || showsChildren() {
      for child in subviews().reversed() {
        if let target = hit(child) { return target }
      }
    }
    return inside && !passesPointerThrough ? container : nil
  }
}
