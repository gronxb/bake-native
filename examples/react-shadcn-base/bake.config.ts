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
      'text-underline-offset',
      // shadcn's shimmer text and avatar ring.
      '-webkit-text-fill-color',
      'mix-blend-mode',
      'background-blend-mode',
    ],
  },
};
