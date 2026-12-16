---
'bake-native': patch
---

On iOS:
- A press outside an auto popover closes it, as on the web, and the pressed control still receives the press.
- A checkbox is announced as a checkbox with its checked state.
- A transparent control can still be tapped and reached by accessibility.
- A button inside a heading can be reached by accessibility.
- An invalid field's `aria-errormessage` reaches VoiceOver.
