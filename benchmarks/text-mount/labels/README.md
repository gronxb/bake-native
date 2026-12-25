# Label page: how does a text of one line look

Not for time. It shows a text of one line on Android before and after the change that draws it from the line that was
measured, on a canvas made 64 times smaller. The font is Geist from a file; the emoji comes from the system.

- **Old side:** `790dfa83f9928504ae734460206c104be28b0053`. **New side:** `60eac76eeb3008e3da2fe55fd8d2c8e72dfc311c`.
- **Page:** put `App.tsrx` and `rows.ts` over `examples/bench-scroll/src`, and `bake.config.ts` into
  `examples/bench-scroll`. Take them out again afterwards. The page is the same on both sides.
- **Devices:** emulators with API 28 and API 34, one picture of the app's screen each (`adb exec-out screencap -p`). The
  picture has to come from the screen: the JVM tests draw with another canvas.
- **Read a picture:** `PW=<path of playwright> node picture.mjs read <scale> <picture.png>`. The scale is the density
  of the device, 2.625 for 420 dpi. It stops when the bar above the rows is missing or has another width.
- **Chromium:** `PW=... node picture.mjs chromium <scale> <NotoColorEmoji.ttf> <picture.png to write>`, with the emoji
  font of the same device: `adb pull /system/fonts/NotoColorEmoji.ttf`. It prints the system, the build and the two
  font files. The reader is the same.

Each line of the output is one label: the first and last column of ink of each word, and the first and last row of ink,
in device px.

**What passes on the new side**, for every label:

1. No word is more than 1 device px from Chromium's, unless the old side is as far away in the same direction. Name
   those: they are faults of the old side too.
2. Rows of ink: at most 1 device px from Chromium's.
3. The picture, looked at by eye: the emoji is whole, has its colour and is as sharp as on the old side. No letter is
   cut, blurred or thicker.

`plain-*` is the control: without an emoji and without spacing. `*-end-*` stands at the right edge, so a wrong width
shows in its place.
