import { createElement } from 'react';
import { webViewProps, webViewSpec } from '@bake-native/core/host';
import { defineCustomView } from './components.js';
import { hostStyle, styleKind } from './style.js';

const viewStyle = styleKind('View', undefined);
const Browser = /* @__PURE__ */ defineCustomView({
  ...webViewSpec,
  renderWeb(view) {
    return createElement('iframe', {
      sandbox: view.javaScriptEnabled === false ? '' : 'allow-scripts',
      src: view.html == null ? view.sourceUrl : undefined,
      srcDoc: view.html,
      title: view.accessibilityLabel,
      style: hostStyle(viewStyle, view.style),
      className: view.className ?? view.class,
      id: view.nativeID,
      'data-testid': view.testID,
      onLoad: view.onLoadEnd,
      onError: () => view.onLoadError?.({ message: 'Failed to load iframe content' }),
    });
  },
});

export function WebView(props) {
  return createElement(Browser, webViewProps(props));
}
