export default {
  targets: ['web', 'ios', 'mac', 'android', 'windows'],
  fonts: ['geist'],
  css: {
    // Generated CSS that native targets do not draw yet. Each target leaves out what it rejects.
    webOnly: [
      // Tailwind's preflight: parts of browser controls, Firefox and shadow hosts.
      '::file-selector-button',
      '::-webkit-*',
      ':-moz-*',
      ':host',
      'resize',
      // Native Select text selection color (UIKit has no public selected-text foreground API).
      '::selection',
      // Blending of Avatar's ring (no public iOS CALayer compositingFilter or GPUI GPU blend mode).
      'mix-blend-mode',
      'background-blend-mode',
    ],
  },
  // react-remove-scroll-bar (Radix Dialog's scroll lock) is MIT but ships no license file.
  notices: [
    {
      name: 'react-remove-scroll-bar',
      version: '2.3.8',
      license: 'MIT',
      url: 'https://github.com/theKashey/react-remove-scroll-bar',
      file: 'licenses/react-remove-scroll-bar.txt',
    },
  ],
};
