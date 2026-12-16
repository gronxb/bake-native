---
'bake-native': patch
---

Android behaves more like the web and iOS:
- Keyboard events fire on API 30–34. The app window draws under the system bars, and the root view reads the keyboard height from the window's insets.
- Light dismiss closes a popover only if it was open when the press started, so a popover the press itself opened stays open.
- A finger held still sends no `pointermove`, so long presses are not cancelled.
- A focusable button responds to the first tap instead of spending it on taking focus.
- A transparent select stays in accessibility.
- Scroll containers can be scrolled through accessibility.
- A page opened after key input no longer focuses its first text field.
- A heading that holds a button no longer takes the button's name.
- Plain views with no text, role, name, test id, focus or handlers stay out of the accessibility tree, as in Chromium, even for tools that ask for every view. Reading the tree of a screen of 2,400 animated tiles takes under half a second instead of 20–30 seconds.
- A drag on a modal's backdrop no longer closes it; only a tap does.
- A bottom sheet's background reaches the bottom edge of the screen.
- While the keyboard covers a scroll-locked page, a vertical drag moves the page above the keyboard.
