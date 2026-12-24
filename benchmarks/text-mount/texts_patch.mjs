// texts_patch.mjs <checkout> ios|android : makes the host count the text views it creates, the same lines on every side.
// Android adds " gateTexts=<n>" to the root view's name in a window dump, iOS adds " texts=<n>" to the GATE_SCROLL line of scroll_patch.py.
// A List keeps its slots, so the number is the texts it holds, or more if a text was made again.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const KOTLIN = 'native/android/bakenative/src/main/kotlin/com/bakenative/';
const SWIFT = 'native/uikit/Sources/';
/** { file: [[line that is there once, what goes in its place]] } */
export const CHANGES = {
  android: {
    [`${KOTLIN}BakeViewHost.kt`]: [
      [
        '    @Volatile\n    var viewsCreated: Int = 0\n',
        '    var gateTexts = 0\n\n    @Volatile\n    var viewsCreated: Int = 0\n',
      ],
    ],
    [`${KOTLIN}BakeViewHostViews.kt`]: [
      ['.also { it.measuredLines = measurer.lines }\n', '.also { it.measuredLines = measurer.lines; gateTexts++ }\n'],
    ],
    [`${KOTLIN}BakeNativeRootView.kt`]: [
      [
        '    val mountedViewCount: Int get() = host.viewsCreated\n',
        '    val mountedViewCount: Int get() = host.viewsCreated\n    override fun toString() = "${super.toString()} gateTexts=${host.gateTexts}"\n',
      ],
    ],
  },
  ios: {
    [`${SWIFT}BakeUIKitHost.swift`]: [
      ['  var viewsCreated: Int = 0\n', '  var gateTexts = 0\n  var viewsCreated: Int = 0\n'],
    ],
    [`${SWIFT}BakeUIKitHostViewsAndHierarchy.swift`]: [
      [
        '    case BAKE_VIEW_KIND_TEXT: return BakeText()\n',
        '    case BAKE_VIEW_KIND_TEXT:\n      gateTexts += 1\n      return BakeText()\n',
      ],
    ],
    [`${SWIFT}BakeNativeRootView.swift`]: [
      ['  public var gateCommits = 0\n', '  public var gateCommits = 0\n  public var gateTexts = 0\n'],
    ],
    [`${SWIFT}BakeRootEngineSetup.swift`]: [
      [
        '      self.metrics.gateCommits += 1\n',
        '      self.metrics.gateCommits += 1\n      self.metrics.gateTexts = self.host.gateTexts\n',
      ],
    ],
    'benchmarks/ios-device/App/App.swift': [
      [
        '              "hostCalls=\\(gateAfter.gateHostCalls - gateBefore.gateHostCalls)")\n',
        '              "hostCalls=\\(gateAfter.gateHostCalls - gateBefore.gateHostCalls) texts=\\(gateAfter.gateTexts)")\n',
      ],
    ],
  },
};

/** `text` with every change, or an error that names the line. */
export function changed(file, text, changes) {
  for (const [line, instead] of changes) {
    const count = text.split(line).length - 1;
    if (count !== 1) throw new Error(`${file}: expected this line once, found ${count}: ${line}`);
    text = text.replace(line, () => instead);
  }
  return text;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [checkout, target] = process.argv.slice(2);
  if (!CHANGES[target]) throw new Error('texts_patch.mjs <checkout> ios|android');
  // Written only when every line was found.
  const files = Object.entries(CHANGES[target]).map(([file, changes]) => [
    `${checkout}/${file}`,
    changed(file, readFileSync(`${checkout}/${file}`, 'utf8'), changes),
  ]);
  for (const [path, text] of files) writeFileSync(path, text);
}
