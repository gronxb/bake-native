#!/usr/bin/env node
// No Objective-C in the repository (Apple code is Swift ⇄ C++ interop only):
//   - no Objective-C sources or CocoaPods: `.m`, `.mm`, `Podfile`, `Podfile.lock`, `*.podspec`
//   - in Swift, no `@objc`, `#selector`, `NSClassFromString` / `NSSelectorFromString`, Objective-C
//     runtime calls (`objc_*`, `class_get*`, `method_*`, `import ObjectiveC`) and no class that
//     inherits `NSObject`, except the entries of ALLOWED below, each with the reason the OS leaves
//     no other way.
// Scans every file `git ls-files` lists (comments are ignored):
//   node tools/check-no-objc.ts [file...]   (part of pnpm check, --quick too)
// Exit 1 on any violation, and on an ALLOWED entry nothing matches any more (keep the list exact).
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The exceptions, by file and symbol (`kind` as `findObjC` reports it). Prefer a closure API
 * (`UIAction`, block `NotificationCenter` observers, `Timer(…, block:)`,
 * `UIAccessibilityCustomAction(name:actionHandler:)`); an API that takes only a target and a
 * selector goes through `BakeNativeTargetAction` (native/uikit/Sources/BakeSupport.swift).
 * A `file` that starts with an asterisk and a slash matches that path under any directory: a
 * registry module's file and the copies `bake add` puts in apps (native/<name>/).
 */
export const ALLOWED = [
  // The one trampoline: gesture recognizers, CADisplayLink and UIControl take only a target and
  // a selector on iOS 16+, with no closure form.
  {
    file: 'native/uikit/Sources/BakeSupport.swift',
    kind: 'nsobject',
    symbol: 'BakeNativeTargetAction',
    why: 'a selector target must be an Objective-C object',
  },
  {
    file: 'native/uikit/Sources/BakeSupport.swift',
    kind: '@objc',
    symbol: 'fire',
    why: 'the action the selector names',
  },
  {
    file: 'native/uikit/Sources/BakeSupport.swift',
    kind: '#selector',
    symbol: 'fire',
    why: 'the selector passed with the trampoline',
  },
  // Delegates and data sources whose Apple protocol inherits NSObjectProtocol: the OS requires an
  // NSObject subclass.
  {
    file: 'native/uikit/Sources/BakeScreenTimelineAnimator.swift',
    kind: 'nsobject',
    symbol: 'BakeScreenTimelineAnimator',
    why: 'UIViewControllerAnimatedTransitioning inherits NSObjectProtocol',
  },
  {
    file: '*/share/Share.mac.swift',
    kind: 'nsobject',
    symbol: 'PickerDelegate',
    why: 'NSSharingServicePickerDelegate: the picker reports the chosen service (shared or dismissed) only to its delegate (registry/modules/share and its bake add copies)',
  },
  {
    file: 'benchmarks/video/record-ios-device.swift',
    kind: 'nsobject',
    symbol: 'Frames',
    why: 'AVCaptureVideoDataOutputSampleBufferDelegate inherits NSObjectProtocol',
  },
  {
    file: 'native/uikit/Sources/BakeWebSockets.swift',
    kind: 'nsobject',
    symbol: 'BakeWebSockets',
    why: 'URLSessionWebSocketDelegate inherits NSObjectProtocol and reports the negotiated protocol and close handshake',
  },
  {
    file: 'native/uikit/Sources/BakePrefetchStore.swift',
    kind: 'nsobject',
    symbol: 'BakePrefetchRedirectDelegate',
    why: 'URLSessionTaskDelegate inherits NSObjectProtocol and intercepts HTTP redirects to enforce allowHttp, cross-origin credential stripping, and 301/302/303 POST-to-GET conversion',
  },
  {
    file: 'native/uikit/Sources/BakeStorageAndStreamLogic.swift',
    kind: 'nsobject',
    symbol: 'BakeRedirectStop',
    why: "URLSessionTaskDelegate inherits NSObjectProtocol, and only it can stop a request at a redirect (fetch with redirect: 'error')",
  },
  {
    file: 'native/uikit/Sources/BakeCameraView.swift',
    kind: 'nsobject',
    symbol: 'MetadataDelegate',
    why: 'AVCaptureMetadataOutputObjectsDelegate inherits NSObjectProtocol; separate proxy avoids retain cycles with AVCaptureMetadataOutput',
  },
  {
    file: 'native/uikit/Sources/BakeWebView.swift',
    kind: 'nsobject',
    symbol: 'MessageProxy',
    why: 'WKScriptMessageHandler inherits NSObjectProtocol; weak-capturing proxy avoids the WKUserContentController retain cycle',
  },
  {
    file: 'native/uikit/Sources/BakeWebView.swift',
    kind: 'nsobject',
    symbol: 'NavigationProxy',
    why: 'WKNavigationDelegate inherits NSObjectProtocol for WKWebView load/error callbacks',
  },
  {
    file: 'benchmarks/ios-device/App/App.swift',
    kind: 'nsobject',
    symbol: 'DisplayLinkTarget',
    why: 'CADisplayLink target for physical-device frame timing probe (BakeNativeTargetAction is internal to BakeNativeKit)',
  },
  {
    file: 'benchmarks/ios-device/App/App.swift',
    kind: '@objc',
    symbol: 'tick',
    why: 'CADisplayLink selector entry point for physical-device frame timing probe',
  },
  {
    file: 'benchmarks/ios-device/App/App.swift',
    kind: '#selector',
    symbol: 'DisplayLinkTarget.tick',
    why: 'CADisplayLink selector passed to CADisplayLink(target:selector:) in physical-device frame timing probe',
  },
];

export const HOW_TO_FIX =
  'No Objective-C (Apple code is Swift and C++ only): use a closure API (UIAction / addAction, block NotificationCenter observers, Timer(…, block:), ' +
  'UIAccessibilityCustomAction(name:actionHandler:)); for an API that takes only a target and a selector use BakeNativeTargetAction ' +
  '(native/uikit/Sources/BakeSupport.swift); ' +
  'register code through the generated registration (BakeNativeModuleRegistry(entries: BakeNativeBundleModules.entries)), never by name. If the OS really leaves no other way, add ' +
  'the file and symbol to ALLOWED in tools/check-no-objc.ts with the reason.';

/** An Objective-C source or CocoaPods file, by path. */
export function isForbiddenFile(path) {
  const name = basename(path);
  return /\.(m|mm)$/.test(name) || name === 'Podfile' || name === 'Podfile.lock' || name.endsWith('.podspec');
}

/** `line` with the contents of its string literals blanked (kept: the quotes). */
function blankStrings(line) {
  let out = '';
  let inString = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inString && c === '\\') {
      out += '  ';
      i++;
      continue;
    }
    if (c === '"') {
      inString = !inString;
      out += c;
      continue;
    }
    out += inString ? ' ' : c;
  }
  return out;
}

/** `line` without its `//` comment (outside string literals). */
function stripComment(line) {
  let inString = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && inString) {
      i++;
      continue;
    }
    if (c === '"') inString = !inString;
    else if (!inString && c === '/' && line[i + 1] === '/') return line.slice(0, i);
  }
  return line;
}

const RULES = [
  // `@objc func name`, `@objc(Name)`, `@objc var name`, `@objcMembers class Name`
  {
    kind: '@objc',
    re: /@objc(?:Members)?\b(?:\(([A-Za-z_][\w:]*)\))?(?:\s+(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|private|fileprivate|internal|open|final|static|class|override|dynamic|nonisolated|optional|required|convenience)\s+)*(?:func|var|let|init|class|enum|protocol)\s+([A-Za-z_]\w*))?/g,
    symbol: (m) => m[1] ?? m[2] ?? '?',
  },
  // `#selector(name(_:))`, `#selector(Type.name)`, `#selector(getter: x)`
  { kind: '#selector', re: /#selector\(\s*(?:(?:getter|setter):\s*)?([A-Za-z_][\w.]*)/g, symbol: (m) => m[1] },
  // These read the string argument (the class or selector name): matched with strings kept.
  { kind: 'lookup', strings: true, re: /\bNSClassFromString\s*\(\s*"([^"]*)"/g, symbol: (m) => m[1] },
  { kind: 'lookup', re: /\bNSClassFromString\b(?!\s*\(\s*")/g, symbol: () => 'NSClassFromString' },
  {
    kind: 'runtime',
    re: /\b(NSSelectorFromString|NSProtocolFromString|objc_\w+|class_get\w+|class_add\w+|class_replace\w+|method_\w+Implementation\w*|method_exchangeImplementations)\b/g,
    symbol: (m) => m[1],
  },
  { kind: 'runtime', re: /^\s*(?:@_?\w+\s+)*import\s+(?:class\s+|func\s+)?(ObjectiveC)\b/g, symbol: (m) => m[1] },
  // `class Name: NSObject`, `class Name: NSObject, Proto`
  { kind: 'nsobject', re: /\bclass\s+([A-Za-z_]\w*)(?:<[^>]*>)?\s*:\s*NSObject\b(?!Protocol)/g, symbol: (m) => m[1] },
];

/** Every Objective-C use in Swift `text`: [{ line, kind, symbol, text }] (1-based lines). */
export function findObjC(text) {
  const out = [];
  const lines = text.split('\n');
  let inBlock = false;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    // Block comments (`/* … */`, not nested): drop what they cover.
    let code = '';
    while (line.length) {
      if (inBlock) {
        const end = line.indexOf('*/');
        if (end < 0) {
          line = '';
          break;
        }
        line = line.slice(end + 2);
        inBlock = false;
      } else {
        const start = stripComment(line).indexOf('/*');
        if (start < 0) {
          code += line;
          break;
        }
        code += line.slice(0, start);
        line = line.slice(start + 2);
        inBlock = true;
      }
    }
    code = stripComment(code);
    const blank = blankStrings(code);
    for (const rule of RULES) {
      for (const m of (rule.strings ? code : blank).matchAll(rule.re))
        out.push({ line: i + 1, kind: rule.kind, symbol: rule.symbol(m), text: lines[i].trim() });
    }
  }
  return out;
}

/** The repository's tracked files (paths relative to `root`, forward slashes). */
export function trackedFiles(root = repo) {
  return execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 << 20,
  })
    .split('\0')
    .filter(Boolean);
}

const key = (file, kind, symbol) => `${file}\0${kind}\0${symbol}`;

/**
 * Violations in `files` (relative to `root`): { files: [path], uses: [{ file, line, kind, symbol, text }],
 * stale: [ALLOWED entry nothing matched] }. `stale` is only reported when `files` is the whole repository.
 */
export function checkFiles(files, root = repo, allowed = ALLOWED, { whole = true } = {}) {
  const allow = new Map(allowed.map((a) => [key(a.file, a.kind, a.symbol), a]));
  // An asterisk and a slash, then <path>: the entry for any file whose path ends with /<path>.
  const anywhere = allowed.filter((a) => a.file.startsWith('*/'));
  const entryOf = (file, kind, symbol) => {
    if (allow.has(key(file, kind, symbol))) return key(file, kind, symbol);
    const a = anywhere.find((e) => e.kind === kind && e.symbol === symbol && ('/' + file).endsWith(e.file.slice(1)));
    return a ? key(a.file, a.kind, a.symbol) : null;
  };
  const used = new Set();
  const out = { files: [], uses: [], stale: [] };
  for (const file of files) {
    const path = resolve(root, file);
    try {
      // Only regular files (a submodule, such as vendor/*, is not scanned).
      if (!lstatSync(path).isFile()) continue;
    } catch {
      continue; // deleted in the working tree
    }
    if (isForbiddenFile(file)) {
      out.files.push(file);
      continue;
    }
    if (!file.endsWith('.swift')) continue;
    for (const u of findObjC(readFileSync(path, 'utf8'))) {
      const k = entryOf(file, u.kind, u.symbol);
      if (k) used.add(k);
      else out.uses.push({ file, ...u });
    }
  }
  if (whole) out.stale = allowed.filter((a) => !used.has(key(a.file, a.kind, a.symbol)));
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const r = checkFiles(args.length ? args : trackedFiles(), repo, ALLOWED, { whole: !args.length });
  for (const f of r.files) console.error(`${f}: Objective-C source or CocoaPods file (SwiftPM and Swift only)`);
  for (const u of r.uses) console.error(`${u.file}:${u.line}: ${u.kind} ${u.symbol}: ${u.text}`);
  for (const a of r.stale)
    console.error(
      `tools/check-no-objc.ts: ALLOWED entry no longer matches anything: ${a.file} ${a.kind} ${a.symbol} (remove it)`,
    );
  if (r.files.length || r.uses.length || r.stale.length) {
    if (r.files.length || r.uses.length) console.error(`\n${HOW_TO_FIX}`);
    process.exit(1);
  }
  console.log('no Objective-C outside the allow list');
}
