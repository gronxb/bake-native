extension SUINode {
  /// Preserve the last open content until the dismissal animation ends.
  func sheetChildren(frozen: [SUINode]) -> [SUINode] {
    if bool("isPresented") == true && !children.isEmpty { return children }
    return frozen.isEmpty ? children : frozen
  }

  func sheetColorScheme(inheriting rootScheme: String?) -> String? {
    if let scheme = string("colorScheme") { return scheme }
    let environment = modifiers.first { $0["$type"]?.string == "environment" && $0["key"]?.string == "colorScheme" }
    return environment?["value"]?.string ?? rootScheme
  }
}
