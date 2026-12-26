---
"@bake-native/react": minor
---

**Breaking change.** A build now checks both sides of a choice that is spread as props, so it can refuse code that built before. `<View {...(on ? { style: { touchAction: 'pan-y' } } : {})} />` ignored the style in the app and passed the build. It now gets the same error as `style={{ touchAction: 'pan-y' }}`. Correct the prop or the style that the error names.

SwiftUI components accept more: a choice of written out props, `<VStack {...(compact ? { spacing: 4 } : {})}>`, a list spread into `modifiers`, `[font({ size: 20 }), ...(color ? [foregroundStyle(color)] : [])]`, and the props of `ArrangementView`. A name the build does not know is still refused in each of them.
