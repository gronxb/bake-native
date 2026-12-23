# Language and direction on a phone, with the change (#693)

One small app with three language lists. It shows a title, two boxes (**1** yellow, **2** blue), and after start the values that JavaScript gets.

**This branch has the change.** `started` must show the last column of the table in every case.

## Cases

**Cases 3 and 3b** open in the first language of the list, so they have a baked first screen and two pictures: `first` with JavaScript held, and `started`.

**Cases 1, 2 and 2b** open in another language. There is no baked screen for it, so nothing can be held and JavaScript draws the first frame. They have only `started`. What they prove instead: the baked screen of the first language was never opened, so it cannot be seen. The script checks this and writes it to `baked.txt`; it ends with an error if a line says `WRONG`. Cases 3 and 3b show that the check sees a baked screen when there is one.

| Case | Phone | `locales` | Right (goal of #693) |
| --- | --- | --- | --- |
| 1 | English | `['ko', 'en']` | English, box 1 on the left |
| 2 | Arabic | `['en', 'ar']` | Arabic, box 1 on the right |
| 3 | Arabic | `['en']` | English, box 1 on the left |
| 2b, 3b (iOS only) | Arabic, in a host app translated into Arabic | as 2 and 3 | as 2 and 3 |

**Why 2b and 3b:** iOS takes the direction from the host app. Our Brownfield app has no Arabic texts, so iOS may keep it left to right on an Arabic phone. The launch arguments of 2b and 3b turn the whole app right to left, as in an Arabic host app.

## iOS (Mac mini)

1. Check out this branch, run `pnpm install`, and have the Hermes files in place as for every Brownfield build.
2. Build the app with only these three bundles, from the repository root:

   ```sh
   D=tests/first-screen-locales/language-runs
   export BAKE_EXAMPLES="$(printf '%s\n' "lang-ko-en|$D/ko-en|Language ko en|#693" \
     "lang-en-ar|$D/en-ar|Language en ar|#693" "lang-en|$D/en|Language en|#693")"
   examples/ios-brownfield/build-octane.sh
   ls examples/ios-brownfield/App/OctaneBundle   # lang-ko-en, lang-en-ar, lang-en
   (cd examples/ios-brownfield && xcodegen generate && xcodebuild -quiet -project iOSBrownfield.xcodeproj \
     -scheme iOSBrownfield -configuration Debug -destination "platform=iOS Simulator,id=<UDID>" \
     -derivedDataPath build -jobs 4 build)
   xcrun simctl install <UDID> examples/ios-brownfield/build/Build/Products/Debug-iphonesimulator/iOSBrownfield.app
   ```

3. Run all five cases, about one minute: `sh $D/run-ios.sh <UDID> <output folder>`

## Android (MacBook Air)

Needs an emulator with Android 13 or later (API 33), and any Brownfield app built from today's `main` installed. The app is not built again.

1. Check out this branch and run `pnpm install`.
2. Build the three bundles, from the repository root:

   ```sh
   D=tests/first-screen-locales/language-runs
   for n in ko-en en-ar en; do node packages/cli/dist/bake.js build --target android --root $D/$n; done
   ```

3. Run all three cases, about one minute: `sh $D/run-android.sh <adb serial> <output folder>`

The script sets the language for this app only (`cmd locale set-app-locales`) and takes it back at the end. The app then gets the same configuration as on a phone in that language. The language of the device itself is not changed, and Android 9 is not covered.

## Send back

- Look at each picture and fill in this table. The pictures stay on the Mac.

  | Case | `first`: title, side of box 1 | `started`: title, side of box 1 | The two lines after start |
  | --- | --- | --- | --- |

- The commit of the installed app, and the OS version of the device.
- The text of `baked.txt`.
- **A run does not count** if `first` of case 3 or 3b does not say "not started", if `started` does not say "started", or if the catalog or an error is on the picture. Then send that picture's text, not a result.
