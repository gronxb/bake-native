// Who keeps the screen awake. iOS has one flag for the whole app (`isIdleTimerDisabled`), which
// the host app and several BakeNative roots share. Copied into the app by `bake add screen-utils`
// (registry/modules/screen-utils); the app owns it.

/// Turns the app's flag on for the first owner, and gives it back its earlier value after the last.
struct KeepAwakeOwners {
  private var owners: Set<ObjectIdentifier> = []
  private var before = false

  /// The flag's new value once `owner` keeps the screen awake. `current` is its value now.
  mutating func hold(_ owner: ObjectIdentifier, current: Bool) -> Bool {
    if owners.isEmpty { before = current }
    owners.insert(owner)
    return true
  }

  /// The flag's new value once `owner` no longer does. It stays as it is for an owner that never
  /// held it, while another one still holds it, and when the host app has turned it off since.
  mutating func release(_ owner: ObjectIdentifier, current: Bool) -> Bool {
    guard owners.remove(owner) != nil, owners.isEmpty else { return current }
    return current && before
  }
}
