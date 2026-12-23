// The third-party code inside @bake-native/debugger-frontend: Chromium DevTools as Meta builds it for
// React Native (packages/debugger-frontend/src/manifest.js pins the archive), at UPSTREAM_COMMIT.
// tools/release/devtools-frontend.ts reads it, checks it against the staged files and says what
// that check can see.
//
// Versions: `stated` is a version the shipped code itself names, and is checked. Everything else is
// "not stated": minified code does not say it. `listed` is then what upstream's own files at that
// commit give (README.chromium or package.json). Those are wrong for some (Lit), so they are quoted as that.
//
// `evidence` says what else shows a version: the source maps of the CodeMirror bundle at UPSTREAM_COMMIT hold the
// full sources, which are byte for byte those of the npm release.
//
// Texts: licenses/devtools-frontend/<name>.txt, from the package's own release or repository at the version given.
// Not from DevTools' copy (front_end/third_party/<name>/LICENSE): that can be older than the code. `owners` are the
// copyright lines at the top of the sources that neither the shipped, minified code nor the license text has.
// protobuf-javascript.txt is from its repository, and tslib.txt is the same in every 2.x release checked: which
// revision of those two was used is not stated.

/** The commit of react/react-native-devtools-frontend the archive was built from (its BUILD_INFO). */
export const UPSTREAM_COMMIT = 'a16b8c836ec15bca3a7c36ee2e2e91545a4e9b33';

export interface FrontendComponent {
  name: string;
  /** Files, or folders ending in "/", of front_end that hold it. */
  in: string[];
  license: string;
  url: string;
  /** A version the shipped code names: the text it must contain. */
  stated?: { version: string; text: string };
  /** The version upstream's files give. */
  listed?: string;
  /** What else shows the version, when upstream's files do not give it. */
  evidence?: string;
  /** Copyright lines of the sources that the shipped code and the texts lack. */
  owners?: string[];
  /** Files in licenses/devtools-frontend/ without ".txt", or { canonical } for a text of licenses/. */
  texts: (string | { canonical: string })[];
  /** A text of its code that the files in `in` must contain (all of its places together). */
  sign?: string;
}

const CM = 'third_party/codemirror.next/chunk/';
/**
 * The packages of the CodeMirror 6 bundle, from the source maps at UPSTREAM_COMMIT: [name, chunk, listed, text, the version
 * whose npm release has the same sources, where none is listed].
 */
const CODEMIRROR: [string, string, string | undefined, string, string?][] = [
  ['@codemirror/autocomplete', 'codemirror', '6.18.2', 'codemirror-packages'],
  ['@codemirror/commands', 'codemirror', '6.3.0', 'codemirror-packages'],
  ['@codemirror/lang-angular', 'angular', '0.1.3', 'codemirror-packages'],
  ['@codemirror/lang-cpp', 'cpp', '6.0.2', 'codemirror-2021'],
  ['@codemirror/lang-css', 'codemirror', '6.3.0', 'codemirror-packages'],
  ['@codemirror/lang-html', 'codemirror', '6.4.7', 'codemirror-packages'],
  ['@codemirror/lang-java', 'java', '6.0.1', 'codemirror-2021'],
  ['@codemirror/lang-javascript', 'codemirror', '6.2.1', 'codemirror-packages'],
  ['@codemirror/lang-less', 'less', '6.0.2', 'codemirror-packages'],
  ['@codemirror/lang-markdown', 'markdown', '6.2.2', 'codemirror-packages'],
  ['@codemirror/lang-php', 'php', '6.0.1', 'codemirror-2021'],
  ['@codemirror/lang-python', 'python', '6.1.3', 'codemirror-packages'],
  ['@codemirror/lang-sass', 'sass', '6.0.2', 'codemirror-packages'],
  ['@codemirror/lang-vue', 'vue', '0.1.3', 'codemirror-packages'],
  ['@codemirror/lang-wast', 'wast', '6.0.2', 'codemirror-packages'],
  ['@codemirror/lang-xml', 'xml', '6.0.2', 'codemirror-2021'],
  ['@codemirror/language', 'codemirror', '6.10.2', 'codemirror-packages'],
  ['@codemirror/legacy-modes', 'legacy', '6.3.3', 'codemirror-packages'],
  ['@codemirror/search', 'codemirror', '6.5.4', 'codemirror-packages'],
  ['@codemirror/state', 'codemirror', undefined, 'codemirror-packages', '6.5.2'],
  ['@codemirror/view', 'codemirror', '6.23.0', 'codemirror-packages'],
  ['@lezer/common', 'codemirror', '1.2.3', 'lezer-2018'],
  ['@lezer/cpp', 'cpp', undefined, 'lezer-2020', '1.1.3'],
  ['@lezer/css', 'codemirror', '1.1.10', 'lezer-2018'],
  ['@lezer/highlight', 'codemirror', '1.2.1', 'lezer-2018'],
  ['@lezer/html', 'codemirror', '1.3.10', 'lezer-2018'],
  ['@lezer/java', 'java', undefined, 'lezer-2020', '1.1.3'],
  ['@lezer/javascript', 'codemirror', '1.4.19', 'lezer-2018'],
  ['@lezer/lr', 'codemirror', '1.4.2', 'lezer-2018'],
  ['@lezer/markdown', 'markdown', undefined, 'lezer-2020', '1.4.1 or 1.4.2'],
  ['@lezer/php', 'php', undefined, 'lezer-2018', '1.0.2'],
  ['@lezer/python', 'python', undefined, 'lezer-2020', '1.1.16'],
  ['@lezer/sass', 'sass', undefined, 'lezer-2018', '1.0.7'],
  ['@lezer/xml', 'xml', undefined, 'lezer-2018', '1.0.6'],
  ['@marijn/find-cluster-break', 'codemirror', undefined, 'find-cluster-break', '1.0.0 to 1.0.2'],
  ['@replit/codemirror-indentation-markers', 'codemirror', '6.5.0', 'replit-indentation-markers'],
  ['@replit/codemirror-lang-svelte', 'svelte', '6.0.0', 'replit-svelte'],
  ['style-mod', 'codemirror', '4.1.0', 'style-mod'],
  ['w3c-keyname', 'codemirror', undefined, 'w3c-keyname', '2.2.8'],
];

const npm = (name: string) => `https://www.npmjs.com/package/${name}`;

export const FRONTEND_COMPONENTS: FrontendComponent[] = [
  {
    name: 'acorn',
    in: ['third_party/acorn/'],
    license: 'MIT',
    url: 'https://github.com/acornjs/acorn',
    stated: { version: '8.10.0', text: 'version:"8.10.0"' },
    texts: ['acorn'],
    sign: 'Unterminated regular expression',
  },
  {
    name: 'Closure Library (in the Chromium client variations parser)',
    in: ['third_party/chromium/client-variations/'],
    license: 'Apache-2.0',
    url: 'https://github.com/google/closure-library',
    owners: ['Copyright The Closure Library Authors.'],
    texts: [{ canonical: 'Apache-2.0' }],
    sign: 'execScript',
  },
  {
    name: 'Protocol Buffers for JavaScript (in the Chromium client variations parser)',
    in: ['third_party/chromium/client-variations/'],
    license: 'BSD-3-Clause',
    url: 'https://github.com/protocolbuffers/protobuf-javascript',
    owners: ['Copyright 2008 Google Inc.  All rights reserved.'],
    texts: ['protobuf-javascript'],
    sign: 'jspb',
  },
  {
    name: 'CodeMirror 6 bundle',
    in: ['third_party/codemirror.next/'],
    license: 'MIT',
    url: 'https://github.com/codemirror/dev',
    texts: ['codemirror-2021'],
    sign: 'cm-content',
  },
  ...CODEMIRROR.map(([name, chunk, listed, text, mapped]) => ({
    name,
    in: [`${CM}${chunk}.js`],
    license: 'MIT',
    url: npm(name),
    listed,
    ...(mapped
      ? { evidence: `the source map at upstream commit ${UPSTREAM_COMMIT.slice(0, 12)} has the code of ${mapped}` }
      : {}),
    texts: [text],
  })),
  {
    name: 'CodeMirror 5 (modes of the formatter)',
    in: ['entrypoints/formatter_worker/formatter_worker.js'],
    license: 'MIT',
    url: 'https://github.com/codemirror/codemirror5',
    listed: '5.61.0',
    texts: ['codemirror5'],
    sign: 'CodeMirror.defineMIME',
  },
  {
    name: 'CSP Evaluator',
    in: ['third_party/csp_evaluator/'],
    license: 'Apache-2.0',
    url: 'https://github.com/google/csp-evaluator',
    listed: '1.1.1',
    texts: ['csp-evaluator'],
    sign: 'strict-dynamic',
  },
  {
    name: 'Diff Match and Patch',
    in: ['third_party/diff/'],
    license: 'Apache-2.0',
    url: 'https://github.com/google/diff-match-patch',
    listed: '5.60.0',
    owners: ['Copyright 2018 The diff-match-patch Authors.'],
    texts: ['diff-match-patch'],
    sign: 'diff_main',
  },
  {
    name: 'Lighthouse i18n',
    in: ['third_party/i18n/'],
    license: 'Apache-2.0',
    url: 'https://github.com/GoogleChrome/lighthouse',
    listed: 'revision 15dad3944c27',
    owners: ['Copyright 2018 The Lighthouse Authors. All Rights Reserved.'],
    texts: ['lighthouse-i18n'],
  },
  {
    name: 'intl-messageformat',
    in: ['third_party/intl-messageformat/'],
    license: 'BSD-3-Clause',
    url: npm('intl-messageformat'),
    listed: '9.8.0',
    owners: [
      'Copyright (c) 2014, Yahoo! Inc. All rights reserved.',
      'Copyrights licensed under the New BSD License.',
      'See the accompanying LICENSE file for terms.',
    ],
    texts: ['intl-messageformat'],
    sign: 'MISSING_INTL_API',
  },
  {
    name: '@formatjs/icu-messageformat-parser',
    in: ['third_party/intl-messageformat/'],
    license: 'MIT',
    url: npm('@formatjs/icu-messageformat-parser'),
    listed: '2.0.7',
    texts: ['formatjs'],
    sign: 'EXPECT_ARGUMENT',
  },
  {
    name: '@formatjs/icu-skeleton-parser',
    in: ['third_party/intl-messageformat/'],
    license: 'MIT',
    url: npm('@formatjs/icu-skeleton-parser'),
    evidence: '@formatjs/icu-messageformat-parser 2.0.7 requires 1.2.8',
    texts: ['formatjs'],
    sign: 'Malformed concise eng/scientific notation',
  },
  {
    // Its package.json says ISC, its LICENSE.md is the MIT text: both allow this use.
    name: '@formatjs/fast-memoize',
    in: ['third_party/intl-messageformat/'],
    license: 'MIT',
    url: npm('@formatjs/fast-memoize'),
    listed: '1.1.1',
    texts: ['formatjs'],
    sign: 'variadic',
  },
  {
    name: 'tslib',
    in: ['third_party/intl-messageformat/', 'third_party/puppeteer/'],
    license: '0BSD',
    url: 'https://github.com/microsoft/tslib',
    evidence: 'intl-messageformat 9.8.0 requires ^2.1.0',
    texts: ['tslib'],
    sign: 'Copyright (c) Microsoft Corporation.',
  },
  {
    name: 'JSON5',
    in: ['third_party/json5/'],
    license: 'MIT',
    url: 'https://github.com/json5/json5',
    listed: '2.2.3',
    texts: ['json5'],
    sign: 'JSON5',
  },
  {
    name: 'Lighthouse legacy-javascript',
    in: ['third_party/legacy-javascript/'],
    license: 'Apache-2.0',
    url: 'https://github.com/GoogleChrome/lighthouse',
    listed: 'revision 410adb1220ca',
    texts: ['lighthouse-legacy-javascript'],
    sign: 'Copyright 2025 Google LLC',
  },
  {
    name: 'lit-html',
    in: ['third_party/lit/'],
    license: 'BSD-3-Clause',
    url: 'https://github.com/lit/lit',
    stated: { version: '3.2.1', text: 'litHtmlVersions??=[]).push("3.2.1")' },
    texts: ['lit'],
  },
  {
    name: 'lit-element',
    in: ['third_party/lit/'],
    license: 'BSD-3-Clause',
    url: 'https://github.com/lit/lit',
    stated: { version: '4.1.1', text: 'litElementVersions??=[]).push("4.1.1")' },
    texts: ['lit'],
  },
  {
    name: '@lit/reactive-element',
    in: ['third_party/lit/'],
    license: 'BSD-3-Clause',
    url: 'https://github.com/lit/lit',
    stated: { version: '2.0.4', text: 'reactiveElementVersions??=[]).push("2.0.4")' },
    texts: ['lit'],
  },
  {
    name: 'marked (with Markdown)',
    in: ['third_party/marked/'],
    license: 'MIT AND BSD-3-Clause',
    url: 'https://github.com/markedjs/marked',
    listed: '13.0.1',
    owners: ['Copyright (c) 2011-2024, Christopher Jeffrey. (MIT Licensed)'],
    texts: ['marked'],
    sign: 'markedjs/marked',
  },
  {
    name: 'Puppeteer (puppeteer-core)',
    in: ['third_party/puppeteer/'],
    license: 'Apache-2.0',
    url: 'https://github.com/puppeteer/puppeteer',
    listed: '24.4.0',
    texts: ['puppeteer'],
    sign: 'Copyright 2017 Google Inc.',
  },
  {
    name: 'mitt',
    in: ['third_party/puppeteer/'],
    license: 'MIT',
    url: 'https://github.com/developit/mitt',
    listed: '3.0.1',
    texts: ['mitt'],
  },
  {
    name: 'parsel-js',
    in: ['third_party/puppeteer/'],
    license: 'MIT',
    url: 'https://github.com/LeaVerou/parsel',
    listed: '1.2.1',
    texts: ['parsel'],
    sign: 'pseudo-element',
  },
  {
    name: 'RxJS',
    in: ['third_party/puppeteer/'],
    license: 'Apache-2.0',
    url: 'https://github.com/ReactiveX/rxjs',
    listed: '7.8.2',
    texts: ['rxjs'],
    sign: 'UnsubscriptionError',
  },
  {
    name: '@puppeteer/replay',
    in: ['third_party/puppeteer-replay/'],
    license: 'Apache-2.0',
    url: 'https://github.com/puppeteer/replay',
    listed: '3.1.1',
    owners: ['Copyright 2022 Google LLC', 'Copyright 2023 Google LLC'],
    texts: ['puppeteer-replay'],
  },
  {
    name: 'third-party-web',
    in: ['third_party/third-party-web/'],
    license: 'MIT',
    url: 'https://github.com/patrickhulce/third-party-web',
    listed: '0.26.2',
    texts: ['third-party-web'],
    sign: 'Google Tag Manager',
  },
  {
    name: 'wasmparser',
    in: ['third_party/wasmparser/'],
    license: 'Apache-2.0',
    url: 'https://github.com/wasdk/wasmparser',
    listed: '5.4.0',
    owners: ['Copyright 2016 Mozilla Foundation'],
    texts: ['wasmparser'],
    sign: 'Bad magic number',
  },
  {
    name: 'web-vitals',
    in: ['third_party/web-vitals/', 'models/live-metrics/web-vitals-injected/web-vitals-injected.generated.js'],
    license: 'Apache-2.0',
    url: 'https://github.com/GoogleChrome/web-vitals',
    listed: '4.2.4',
    owners: ['Copyright 2020 Google LLC', 'Copyright 2022 Google LLC', 'Copyright 2024 Google LLC'],
    texts: ['web-vitals'],
    sign: 'largest-contentful-paint',
  },
  {
    // Upstream says only that new icons should follow the names of that set (front_end/Images/readme.md),
    // not which of its icons come from it.
    name: 'Material icons (some of the icons in Images/)',
    in: ['Images/'],
    license: 'Apache-2.0',
    url: 'https://github.com/google/material-design-icons',
    texts: [{ canonical: 'Apache-2.0' }],
  },
];

/**
 * Packages that are often bundled, each with a text of its code. Where one is in a shipped file, a component
 * with that name must cover the file. Lighthouse, axe-core and React are here because they were left out.
 */
export const KNOWN_CODE: { name: RegExp; code: RegExp }[] = [
  { name: /^acorn$/, code: /Unterminated regular expression/ },
  { name: /^CodeMirror 5/, code: /\bCodeMirror\.define(Mode|MIME)\b/ },
  { name: /^CodeMirror 6/, code: /cm-lineWrapping/ },
  { name: /^lit-html$/, code: /litHtmlVersions/ },
  { name: /^marked/, code: /markedjs\/marked/ },
  { name: /^RxJS$/, code: /UnsubscriptionError/ },
  { name: /^JSON5$/, code: /JSON5: / },
  { name: /^Diff Match/, code: /diff_main/ },
  { name: /^wasmparser$/, code: /Bad magic number/ },
  { name: /^@formatjs\/icu-messageformat-parser$/, code: /EXPECT_ARGUMENT/ },
  { name: /^Protocol Buffers/, code: /\bjspb\b/ },
  { name: /^tslib$/, code: /Class extends value .{0,60} is not a constructor or null/ },
  { name: /^Lighthouse$/, code: /The Lighthouse Authors|lighthouse-dt-bundle|LighthouseRunWarnings/ },
  { name: /^axe-core$/, code: /dequeuniversity|Deque Systems|axe-core/ },
  { name: /^React$/, code: /react\.(transitional\.)?element|__SECRET_INTERNALS|react-dom|__CLIENT_INTERNALS/ },
  { name: /^scheduler$/, code: /unstable_scheduleCallback/ },
  { name: /^core-js$/, code: /core-js_shared|zloirock/ },
  { name: /^regenerator-runtime$/, code: /regeneratorRuntime\s*=/ },
  { name: /^lodash$/, code: /__lodash|lodash\.com/ },
  { name: /^jQuery$/, code: /jquery\.org|jQuery JavaScript Library/ },
  { name: /^D3$/, code: /d3js\.org/ },
  { name: /^Moment\.js$/, code: /momentjs\.com/ },
  { name: /^JSZip$/, code: /stuk\/jszip|JSZip/ },
  { name: /^pako$/, code: /incorrect header check/ },
  { name: /^highlight\.js$/, code: /highlightjs\.org|hljs-/ },
  { name: /^Preact$/, code: /preactjs|__preactattr/ },
  { name: /^Vue$/, code: /__VUE__|vuejs\.org/ },
  { name: /^source-map$/, code: /mozilla\/source-map/ },
];
