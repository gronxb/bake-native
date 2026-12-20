// History counts every path in a fix. The PR metric counts production host sources only.
export const hosts = ['uikit', 'android', 'gpui'] as const;
type Host = (typeof hosts)[number];

function area(path: string): Host | 'core' | undefined {
  if (/^native\/(?:uikit|rust\/crates\/bake-abi)\//.test(path)) return 'uikit';
  if (/^native\/(?:android|rust\/crates\/bake-host-android)\//.test(path)) return 'android';
  if (path.startsWith('native/rust/crates/bake-host-gpui/')) return 'gpui';
  if (/^native\/rust\/crates\/bake-(?:core|css|host|services|svg|text[^/]*)\//.test(path)) return 'core';
}

// With git log -z and a leading NUL in the format, two NULs separate commits.
// Git puts a newline before the first path. Keep newlines within filenames intact.
export function summarizeHistory(log: string) {
  let commits = 0,
    merges = 0,
    totalFixes = 0,
    singleHost = 0,
    multiHost = 0,
    coreOnly = 0;
  for (const record of log.slice(1).split('\0\0')) {
    if (!record) continue;
    commits++;
    const [header, ...paths] = record.split('\0');
    const [ids, subject] = header.split(/\r?\n/);
    if (ids.trim().split(' ').length > 2) {
      merges++;
      continue;
    }
    if (!/^fix(\(|:|\s)/i.test(subject)) continue;
    totalFixes++;
    if (paths.length) paths[0] = paths[0].replace(/^\r?\n/, '');
    const touched = new Set(paths.map(area));
    // Core is not a fourth host. A fix touching one host and core touches one host.
    const count = hosts.filter((host) => touched.has(host)).length;
    if (count >= 2) multiHost++;
    else if (count === 1) singleHost++;
    else if (touched.has('core')) coreOnly++;
  }
  const hostFixes = singleHost + multiHost;
  return {
    commits,
    merges,
    totalFixes,
    singleHost,
    multiHost,
    coreOnly,
    multiHostRatio: hostFixes ? multiHost / hostFixes : null,
  };
}

const source = /\.(?:swift|m|mm|kt|java|rs|c|cc|cpp|cxx|h|hh|hpp|hxx)$/i;
const nonProduction =
  /\/(?:tests?|androidTest|testFixtures|__tests__|fixtures|benches|examples|bakenative-demo|build|target)\//i;
const testFile =
  /(?:Tests?\.(?:swift|kt|java)|(?:^|\/|_)tests?(?:_[^/]*)?\.rs|\.(?:test|spec)\.\w+|\/(?:oracles|regressions)\.rs)$/;

// Path hints, in priority order. Prefer explicit semantic names over a generic bridge
// directory, and flag unknown roles for review instead of assuming an OS requirement.
const rules: [RegExp, 'os-binding' | 'semantic', string][] = [
  [/css|stylevalues|typography|styled_text/i, 'semantic', 'CSS or typography'],
  [
    /paint|decorat|effect|backdrop|shadow|gradient|mask|radii|radius|clip|drawing|composite/i,
    'semantic',
    'paint or decoration',
  ],
  [/text_?(layout|measur|extras)|inline_fragments|line_?break/i, 'semantic', 'text layout'],
  [/geometry|layout|measure|hittest|sticky|transform|bounds/i, 'semantic', 'geometry or layout'],
  [/a11y|accessibility|voiceover|uiautomation/i, 'os-binding', 'accessibility bridge'],
  [
    /keyboard|text_?input|inputview|textarea|(?:^|[/_]|root|and)ime\b|ime(?:logic|handler)|caret|focus/i,
    'os-binding',
    'input or IME',
  ],
  [/scroll|recycler|collectionview|list|prefetch/i, 'os-binding', 'native scroll or list'],
  [/window|rootview|lifecycle|systembars|dialog|sheet|tabbar|chrome/i, 'os-binding', 'window or lifecycle'],
  [/widget|control|picker|button|slider|switch|select|menu/i, 'os-binding', 'platform widget'],
  [/media|image|video|audio|font|glyph/i, 'os-binding', 'media or font binding'],
  [/event|pointer|gesture|callback|dispatch|timer|network/i, 'os-binding', 'platform event or service'],
  [/jni|ffi|bridge|binding|batch|native_host|bake-abi\/|bake-host-android\//i, 'os-binding', 'host ABI or transport'],
];

export function classifyHostFile(path: string) {
  const host = area(path);
  if (!host || host === 'core' || !source.test(path) || nonProduction.test(path) || testFile.test(path)) return;
  const rule = rules.find(([pattern]) => pattern.test(path));
  const classification = rule?.[1] ?? 'semantic';
  const reason = rule?.[2] ?? 'no clear OS binding, review';
  return { host, path, classification, reason };
}

export function summarizeChanges(paths: string[]) {
  const files = paths.map(classifyHostFile).filter((file) => file !== undefined);
  const byHost = { uikit: 0, android: 0, gpui: 0 };
  let semantic = 0;
  for (const file of files) {
    byHost[file.host]++;
    if (file.classification === 'semantic') semantic++;
  }
  return { total: files.length, byHost, semantic, osBinding: files.length - semantic, target: 0, files };
}
