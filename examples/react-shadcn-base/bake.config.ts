export default {
  targets: ['web', 'ios', 'mac', 'android', 'windows'],
  fonts: ['geist'],
  css: {
    webOnly: [
      // Browser controls, text selection and Tailwind preflight.
      '::file-selector-button',
      '::placeholder',
      '::-webkit-*',
      ':-moz-*',
      ':host',
      'resize',
      '::selection',
      'list-style-type',
      'font-variant-numeric',
      'scrollbar-width',
      '-ms-overflow-style',
      'scroll-snap-type',
      'scroll-snap-align',
      'overscroll-behavior-x',
      'text-underline-offset',
      // shadcn's shimmer utility.
      '-webkit-text-fill-color',
    ],
  },
};
