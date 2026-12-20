import { webViewProps, webViewSpec } from '@bake-native/core/host';
import { defineCustomView } from './components.tsrx';
import { octaneStyle } from './style.js';

const NativeWebView = /* @__PURE__ */ defineCustomView(webViewSpec);

export function WebView(props) @{
  const view = webViewProps(props);
  @if (import.meta.env.BAKE_TARGET === 'web') {
    @if (typeof HTMLIFrameElement !== 'undefined') {
      <iframe
        sandbox={view.javaScriptEnabled === false ? '' : 'allow-scripts'}
        src={view.html == null ? view.sourceUrl : undefined}
        srcdoc={view.html}
        title={view.accessibilityLabel}
        style={octaneStyle(view.style)}
        class={view.class ?? view.className}
        id={view.nativeID}
        data-testid={view.testID}
        onLoad={view.onLoadEnd}
        onError={() => view.onLoadError?.({ message: 'Failed to load iframe content' })}
      />
    }
  } @else {
    <NativeWebView {...view} />
  }
}
