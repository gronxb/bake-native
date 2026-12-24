# Probe for #563 on iOS: does a focused field in a plain ScrollView stay visible?

Never merge this commit. Base: `0314dd4fc`, `main` with the Android repair. Nothing here has run yet.

## Build

`node tests/e2e/prepare.ts ios --only tests/keyboard-focus`

## Run

iPhone simulator, software keyboard on, one session, one try. Open the catalog screen `octane/keyboard-focus`.

| Step | Do | Write down | Picture | Expected from reading the code |
|---|---|---|---|---|
| 1 | open the screen | frame of "Low field" | `3c51-702-ios-1-open.png` | the whole field is visible, with its bottom lower than the keyboard's top in step 2 |
| 2 | tap "Low field", wait until the keyboard is still | frame of the field, top edge of the keyboard | `3c51-702-ios-2-keyboard.png` | the field stays where it was, behind the keyboard |
| 3 | type `a` | frame of the field, its value | `3c51-702-ios-3-typed.png` | `a` is in the field, the field does not move |
| 4 | close the keyboard | frame of the field | `3c51-702-ios-4-closed.png` | same place as in step 1 |

## How to read it

- **Setup fault, does not count:** in step 1 the field is not wholly visible, or its bottom is above the keyboard's top
  of step 2. Say so and send the numbers.
- **Field hidden in step 2:** the line about iOS in #702 stays, and the keyboard guide gets a sentence for iOS.
- **Field visible in step 2:** the line in #702 goes, and the guide gets no sentence.
- Either result answers the question. Neither is a red test.

Report the iOS version, the simulator model, the four frames, the keyboard's top edge and the four pictures.
