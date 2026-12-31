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
  // Not shipped: each prefix must match a file of the archive, or staging fails (it was moved or renamed).
  excludedPrefixes: Object.freeze([
    // React Native's own entry page and images.
    'rn_fusebox.html',
    'Images/react_native/',
    'models/react_native/',
    'entrypoints/rn_fusebox/',
    // Lighthouse: audits a page load in Chrome, which no BakeNative target has.
    'third_party/lighthouse/',
    'panels/lighthouse/',
    'entrypoints/lighthouse_worker/',
    // React DevTools: only React Native's entry page opens it.
    'third_party/react-devtools/',
    'panels/react_devtools/',
  ]),
  // Code cut out of a shipped file: `code` must occur in it exactly once, or staging fails.
  cuts: Object.freeze([
    Object.freeze({
      file: 'entrypoints/devtools_app/devtools_app.js',
      what: 'the registration of the Lighthouse panel',
      code:
        't.ViewManager.registerViewExtension({location:"panel",id:"lighthouse",title:e.i18n.lockedLazyString("Lighthouse"),' +
        'commandPrompt:We(Oe.showLighthouse),order:90,loadView:async()=>(await async function(){return ' +
        'Ue||(Ue=await import("../../panels/lighthouse/lighthouse.js")),Ue}()).LighthousePanel.LighthousePanel.instance(),' +
        'tags:[e.i18n.lockedLazyString("lighthouse"),e.i18n.lockedLazyString("pwa")]});',
    }),
  ]),
  // Links that lead to no shipped file. Any other one fails staging, and so does an entry here that no file uses.
  unresolvedLinks: Object.freeze([
    // createDebuggerFrontendHandler answers this address itself (handler.js).
    'embedder-static/embedderScript.js',
    // Images of React Native's welcome panel (panels/rn_welcome), which no shipped page opens.
    'Images/react_native/learn-debugging-basics.jpg',
    'Images/react_native/learn-native-debugging.jpg',
    'Images/react_native/learn-react-native-devtools.jpg',
    'Images/react_native/welcomeIcon.png',
  ]),
  defaultEntrypoint: 'inspector.html',
  entrypoints: Object.freeze(['inspector.html', 'js_app.html', 'devtools_app.html', 'node_app.html']),
});

export const CACHE_MARKER = '.bake-debugger-frontend.json';
