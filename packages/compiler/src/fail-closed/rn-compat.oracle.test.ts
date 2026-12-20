/*
This oracle owns `packages/compiler/src/fail-closed/rn-compat.ts`. It checks
the decision and remediation returned by `classifyRnImport` and the public
tables that describe the Tier 1 surface and excluded native packages.

```ts
classifyRnImport('react-native', ['View'], { reactNativeCompat: true }) // ??alias to @bake-native/react
classifyRnImport('react-native', ['View', 'toString'], { reactNativeCompat: true }) // ??reject toString
classifyRnImport('react-native', ['*'], { reactNativeCompat: false }) // ??enable compatibility first
classifyRnImport('expo-camera', [], { reactNativeCompat: true }) // ??third-party diagnostic
classifyRnImport('expo', [], { reactNativeCompat: false }) // ??pass
```

A lookup through an ordinary object can admit `toString` both as a Tier 1
name and as a native package. The two mistakes have opposite consequences.
Tier 1 is a positive list for one module. The package exclusions are a
negative list that applies even with compatibility disabled.

The maintainer set the import rules on 2026-12-19 and excluded FlatList
from Tier 1 on 2026-12-20. SectionList remains supported.
For every react-native import, disabled compatibility takes precedence over
namespace or default syntax, which takes precedence over reporting every
non-Tier 1 name, and only the remaining imports alias with their names intact.
For every other specifier, react-native internals and excluded packages
(including the expo- prefix) receive distinct diagnostics with replacement
guidance, and unrelated imports pass.

The model ranks the obstacles to aliasing and uses an independent inventory
of component and platform names. Package histories vary the option and names
even when only the specifier matters. The driver captures both public tables,
the decision and the input after the call. The check compares all decision
fields and the substance of guidance, leaving its exact wording free.

Imports are already parsed, with at most 40 names per call. Package resolution,
rewriting, and the behavior of the named APIs belong to other stages.
*/
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import fc from 'fast-check';
import { classifyRnImport, RN_TIER1_EXPORTS, UNSUPPORTED_RN_PACKAGES } from './rn-compat.ts';

const authority = 'Maintainer decisions on 2026-12-19 and 2026-12-20 (exclude FlatList from Tier 1)';
const campaign = { runs: 100, fixedSeeds: [20261210] };
const tier = [
  'ActivityIndicator',
  'Image',
  'ImageBackground',
  'KeyboardAvoidingView',
  'Modal',
  'Pressable',
  'SafeAreaView',
  'ScrollView',
  'SectionList',
  'StatusBar',
  'Switch',
  'Text',
  'TextInput',
  'TouchableHighlight',
  'TouchableOpacity',
  'View',
  'Alert',
  'Animated',
  'AppState',
  'Appearance',
  'BackHandler',
  'Dimensions',
  'Keyboard',
  'Linking',
  'PixelRatio',
  'Platform',
  'Share',
  'StyleSheet',
  'useColorScheme',
  'useWindowDimensions',
];

// Each pattern describes a usable alternative for that capability, independent of sentence wording.
const replacements = new Map([
  ['react-native-reanimated', /Animated|ViewRef|animation/i],
  ['react-native-gesture-handler', /Pressable|pointer|gesture/i],
  ['react-native-screens', /@bake-native\/(?:react-router|screens)|navigation/i],
  ['react-native-safe-area-context', /SafeAreaView|safe area/i],
  ['react-native-mmkv', /storage|native module/i],
  ['react-native-svg', /svg|vector/i],
  ['react-native-unistyles', /StyleSheet|CSS|Tailwind/],
  ['react-native-keyboard-controller', /KeyboardAvoidingView|KeyboardAwareScrollView|useKeyboard/],
  ['@gorhom/bottom-sheet', /Modal|sheet/i],
  ['@legendapp/list', /SectionList|List/],
  ['expo-*', /native module|registry/i],
]);
const name = fc.oneof(
  fc.constantFrom(...tier),
  fc.constantFrom('*', 'default', 'FlatList', 'toString', '__proto__'),
  fc.string(),
);
const inputs = fc.record({ enabled: fc.boolean(), names: fc.array(name, { maxLength: 40 }) });
type Input = { enabled: boolean; names: string[] };
type Plan = Input & { specifier: string };
type Expected =
  | { action: 'pass' }
  | { action: 'allow-alias'; target: string; symbols: string[] }
  | { action: 'fail-closed'; code: string; rejectedSymbols?: string[]; remedy: RegExp };

function reject(code: string, remedy: RegExp): Expected {
  return { action: 'fail-closed', code: 'rn-compat-' + code, remedy };
}

// The first applicable restriction wins even if several are present.
function root({ names, enabled }: Input): Expected {
  const unknown = names.filter((symbol) => !tier.includes(symbol));
  const choices: [boolean, Expected][] = [
    [!enabled, reject('disabled', /reactNativeCompat:\s*true.*@bake-native\/react/i)],
    [names.some((symbol) => /^(?:\*|default)$/.test(symbol)), reject('namespace', /named import/i)],
    [
      unknown.length > 0,
      {
        action: 'fail-closed',
        code: 'rn-compat-unsupported-symbol',
        rejectedSymbols: unknown,
        remedy: /Tier 1|@bake-native\/react/i,
      },
    ],
    [true, { action: 'allow-alias', target: '@bake-native/react', symbols: names }],
  ];
  return choices.find(([applies]) => applies)![1];
}

function other({ specifier }: Plan): Expected {
  const remedy = replacements.get(specifier.replace(/^expo-[\s\S]*$/, 'expo-*'));
  if (remedy) return reject('third-party', remedy);
  return /^react-native\//.test(specifier) ? reject('subpath', /named|@bake-native\/react/) : { action: 'pass' };
}

// Preserve the entire returned record. Leaving an extra target on a failure
// can make the next stage redirect a module that should have been rejected.
function drive({ specifier, names, enabled }: Plan, observe: (key: string, value: unknown) => void) {
  const imports = names.slice();
  try {
    observe('decision', classifyRnImport(specifier, imports, { reactNativeCompat: enabled }));
    observe('names', imports);
    observe('tier', [...RN_TIER1_EXPORTS].sort());
    observe('packages', Object.keys(UNSUPPORTED_RN_PACKAGES).sort());
    observe('frozen', [Object.isFrozen(RN_TIER1_EXPORTS), Object.isFrozen(UNSUPPORTED_RN_PACKAGES)]);
    observe(
      'alternatives',
      Object.entries(UNSUPPORTED_RN_PACKAGES).every(([key, text]) => replacements.get(key)?.test(text)),
    );
  } catch (error) {
    observe('error', String(error));
  }
}

function check(law: string, plan: Plan, trace: readonly Observation[], expected: Expected) {
  const at = (key: string) => trace.find((o) => o.checkpoint === key)?.value;
  const actual = at('decision') as ReturnType<typeof classifyRnImport> | undefined;
  const common =
    differs('error', law, at('error'), undefined) ??
    differs('names', law, at('names'), plan.names) ??
    differs('tier', law, at('tier'), [...tier].sort()) ??
    differs('packages', law, at('packages'), [...replacements.keys()].sort()) ??
    differs('frozen', law, at('frozen'), [true, true]) ??
    differs('alternatives', law, at('alternatives'), true);
  if (common) return common;
  if (expected.action !== 'fail-closed' || actual?.action !== 'fail-closed') {
    return differs('decision', law, actual, expected) ?? pass;
  }
  const { remedy, ...owed } = expected;
  const { message, instead, ...result } = actual;
  return (
    differs('decision', law, result, owed) ??
    differs('message', law, typeof message === 'string' && message.includes(plan.specifier), true) ??
    differs(
      'rejected names',
      law,
      (owed.rejectedSymbols ?? []).every((symbol) => message.includes(symbol)),
      true,
    ) ??
    differs('instead', law, typeof instead === 'string' && remedy.test(instead), true) ??
    pass
  );
}

function wrong(law: string, constructed: string, decision: unknown) {
  return {
    name: 'misclassifies ' + constructed,
    law,
    history: { constructed },
    corrupt: (trace: readonly Observation[]) =>
      trace.map((o) => (o.checkpoint === 'decision' ? { ...o, value: decision } : o)),
  };
}

const rootLaw = 'rn-tier-one';
function witness(label: string, state: string, names: string[], enabled = true) {
  return { name: label, enters: [state], build: () => ({ names, enabled }) };
}
oracleProperty<Input, Expected, Plan>({
  id: rootLaw,
  owns: ['packages/compiler/src/fail-closed/rn-compat.ts'],
  law: {
    statement:
      'For every react-native import, require opt-in, then named syntax, then all Tier 1 symbols. Reject all unknown names together or alias the full list.',
    authority,
    limits: 'Parsed import lists of up to 40 names. No resolution or rewriting.',
  },
  histories: {
    ...campaign,
    arbitrary: inputs,
    states: ['disabled', 'namespace', 'unsupported-symbol', 'allow-alias'],
    constructed: [
      witness('disabled namespace', 'disabled', ['*', 'Alien'], false),
      witness('disabled known', 'disabled', ['View'], false),
      witness('star after unknown', 'namespace', ['Alien', '*']),
      witness('default after known', 'namespace', ['Text', 'default']),
      witness('prototype names', 'unsupported-symbol', ['View', 'toString', 'Text', '__proto__', 'constructor']),
      witness('mixed lists', 'unsupported-symbol', ['SectionList', 'FlatList']),
      witness('unknown last', 'unsupported-symbol', ['Text', 'TurboModuleRegistry']),
      witness('empty', 'allow-alias', []),
      witness('entire Tier 1', 'allow-alias', tier),
      witness('repeated', 'allow-alias', ['View', 'Text', 'View']),
    ],
  },
  resolve: (input) => ({ ...input, specifier: 'react-native' }),
  reached: (_, _trace, result) => [
    result.action === 'fail-closed' ? result.code.slice('rn-compat-'.length) : result.action,
  ],
  model: root,
  driver: drive,
  check: (plan, trace, expected) => check(rootLaw, plan, trace, expected),
  calibrations: [
    wrong(rootLaw, 'disabled namespace', { action: 'fail-closed', code: 'rn-compat-namespace' }),
    wrong(rootLaw, 'default after known', {
      action: 'allow-alias',
      target: '@bake-native/react',
      symbols: ['Text', 'default'],
    }),
    wrong(rootLaw, 'prototype names', {
      action: 'fail-closed',
      code: 'rn-compat-unsupported-symbol',
      rejectedSymbols: ['constructor'],
    }),
    wrong(rootLaw, 'mixed lists', {
      action: 'allow-alias',
      target: '@bake-native/react',
      symbols: ['SectionList', 'FlatList'],
    }),
    wrong(rootLaw, 'entire Tier 1', { action: 'pass' }),
  ],
});

const packageLaw = 'rn-package-boundary';
const neighbors = [
  'expo',
  'react-native-web',
  'react-native-svgx',
  'my-expo-camera',
  'toString',
  '__proto__',
  '@bake-native/react',
];
// A prefix plus an arbitrary suffix covers paths and control characters.
// A short bare word cannot collide with the react-native root.
const requests = fc.record({
  input: inputs,
  prefix: fc.constantFrom('react-native/', 'expo-', 'other/', ''),
  suffix: fc.oneof(
    fc.string({ maxLength: 10 }),
    fc.constantFrom(...neighbors, ...replacements.keys(), 'Libraries/View', 'camera'),
  ),
});
function packageCase(prefix: string, suffix: string, state: string) {
  return {
    name: prefix + suffix,
    enters: [state],
    build: ({ input }: { input: Input }) => ({ input, prefix, suffix }),
  };
}
oracleProperty({
  id: packageLaw,
  owns: ['packages/compiler/src/fail-closed/rn-compat.ts'],
  law: {
    statement:
      'For every other specifier, reject react-native internals and excluded packages including the expo- prefix with distinct diagnostics and remedies, and pass unrelated modules.',
    authority,
    limits: 'Exact third-party package names and explicit prefixes. No filesystem resolution.',
  },
  histories: {
    ...campaign,
    arbitrary: requests,
    states: ['subpath', 'third-party', 'pass'],
    constructed: [
      ...[...replacements.keys()].map((key) => packageCase('', key, 'third-party')),
      ...neighbors.map((key) => packageCase('', key, 'pass')),
      packageCase('expo-', 'camera', 'third-party'),
      packageCase('expo-', '', 'third-party'),
      packageCase('react-native/', '', 'subpath'),
      packageCase('react-native/', 'Libraries/View', 'subpath'),
    ],
  },
  resolve: ({ input, prefix, suffix }): Plan => ({ ...input, specifier: prefix + suffix }),
  reached: (_, _trace, result) => [
    result.action === 'fail-closed' ? result.code.slice('rn-compat-'.length) : result.action,
  ],
  model: other,
  driver: drive,
  check: (plan, trace, expected) => check(packageLaw, plan, trace, expected),
  calibrations: [
    wrong(packageLaw, 'react-native/Libraries/View', { action: 'pass' }),
    wrong(packageLaw, 'expo-camera', { action: 'pass' }),
    wrong(packageLaw, 'react-native-mmkv', { action: 'pass' }),
    wrong(packageLaw, 'toString', { action: 'fail-closed', code: 'rn-compat-third-party' }),
  ],
});
