// Pinned official Chromium DevTools frontend build metadata.
// Zero runtime npm dependencies: assets are staged into dist/front_end/ at build time
// (or hydrated on demand into ~/.bake/debugger-frontend/ in a fresh git checkout) and
// verified with SHA-512 integrity before extraction.

export const UPSTREAM_SOURCE = Object.freeze({
  name: 'Chromium DevTools Frontend',
  version: '0.89.0',
  license: 'BSD-3-Clause',
  url: 'https://registry.npmjs.org/@react-native/debugger-frontend/-/debugger-frontend-0.89.0.tgz',
  integrity: 'sha512-aLhQYmcrM61n6bHsk6toMYFmJpDAeYs9WuJzTN10ulOE0nBCCmFVjkjv04wW8p7Ed8iRI2rJGoRLjbWS1UeGNQ==',
  stripPrefix: 'package/dist/third-party/front_end/',
  excludedPrefixes: Object.freeze([
    'rn_fusebox.html',
    'Images/react_native/',
    'models/react_native/',
    'entrypoints/rn_fusebox/',
  ]),
  defaultEntrypoint: 'inspector.html',
  entrypoints: Object.freeze(['inspector.html', 'js_app.html', 'devtools_app.html', 'node_app.html']),
});

export const CACHE_MARKER = '.bake-debugger-frontend.json';
