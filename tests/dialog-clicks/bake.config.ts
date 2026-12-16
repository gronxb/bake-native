export default {
  targets: ['web', 'ios', 'mac', 'android', 'windows'],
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
