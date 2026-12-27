import { createElement as h } from 'react';
import { imageLoadCases, type ImagePageProps } from '../../core/test/image-load-cases.ts';
import { Image } from './index.js';
import { reactRenderer } from './native-reconciler.js';

// The page of `image-load-cases.ts` in core.
const App = ({ report }: ImagePageProps) =>
  h(Image, { accessibilityLabel: 'image', source: 'https://a.test/a.png', onLoad: report, onError: report });

imageLoadCases(reactRenderer, App);
