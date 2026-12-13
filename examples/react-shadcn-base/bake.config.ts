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
  notices: [
    ...['embla-carousel', 'embla-carousel-react', 'embla-carousel-reactive-utils'].map((name) => ({
      name,
      version: '8.6.0',
      license: 'MIT',
      url: 'https://github.com/davidjerleke/embla-carousel',
      file: 'licenses/embla.txt',
    })),
    {
      name: 'react-remove-scroll-bar',
      version: '2.3.8',
      license: 'MIT',
      url: 'https://github.com/theKashey/react-remove-scroll-bar',
      file: 'licenses/react-remove-scroll-bar.txt',
    },
  ],
};
