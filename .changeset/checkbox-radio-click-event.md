---
"@bake-native/core": patch
---

Dispatch `click` (`onClick`) before `input` and `change` when activating `<input type="checkbox">` and `<input type="radio">` across all native hosts (iOS, Android, macOS, Windows), expose the post-toggle `event.target.checked` during `click`, honor `event.preventDefault()` to cancel the toggle and suppress `input`/`change`, and fire `onClick` even when no `onChange` handler is attached.
