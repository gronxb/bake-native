# Real mouse check of #820 on macOS (not for main)

Product code under test: `21d692d0e`. This commit adds only this folder and the small test app.

From the repository root, with the packages built:

    pnpm install
    node tests/e2e/prepare.ts macos --only react/dialog-clicks
    node packages/cli/dist/bake.js build --root examples/click-target-probe --target mac
    HOST="tests/e2e/.out/desktop/mac/BakeNative E2E.app/Contents/MacOS/bakenative-app"
    osascript -l JavaScript probes/820-click-target/macos.js "$PWD/$HOST" "$PWD/examples/click-target-probe/dist/mac"
    osascript -l JavaScript probes/820-click-target/macos.js "$PWD/$HOST" "$PWD/examples/click-target-probe/dist/mac" --open-window

The first `osascript` line opens nothing. If it says `may post events: false`, stop: no permission is asked for or changed.
The second needs 5 minutes without input. It moves the Mac's pointer for about 20 seconds and closes its window.
It stops when the pointer is not where it left it. It does not see a person's keys or a click without a move.

| Step | Expected click |
| --- | --- |
| 0 px (control) | Large onPress |
| 3 px (control) | Large onPress |
| 10 px inside the button | Large onPress |
| 30 px inside the button | Large onPress |
| out of the button and back to the start | Large onPress |
| 4 px, from Left to its neighbour Right | Row click |

Last line expected: `6 of 6 as in the browsers`. If the first control fails, it stops there.
