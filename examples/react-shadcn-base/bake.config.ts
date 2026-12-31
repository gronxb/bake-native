export default {
  targets: ['web', 'ios', 'mac', 'android', 'windows'],
  fonts: ['geist'],
  css: {
    webOnly: [
      // Browser control styling and text selection.
      '::placeholder',
      '::selection',
      // Tailwind emits its theme on both :root and the browser shadow host.
      ':host',
      'appearance',
      'outline-style',
      'outline-width',
      'cursor',
      'user-select',
      '-webkit-user-select',
      'resize',
      'list-style-type',
      'font-variant-numeric',
      'text-underline-offset',
      // The drawer dims itself under a nested one. Only the web uses this drawer (kit.native.ts).
      '--tw-brightness',
    ],
  },
};
