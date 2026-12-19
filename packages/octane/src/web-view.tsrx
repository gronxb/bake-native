import { defineCustomView } from './components.tsrx';
import { octaneStyle } from './style.js';

const NativeWebView = defineCustomView({
  name: 'WebView',
  props: ['uri', 'html', 'baseUrl', 'backgroundColor', 'javaScriptEnabled'],
  events: ['load', 'error', 'message'],
});

function WebFrame(props) @{
  <iframe
    sandbox={props.javaScriptEnabled === false ? '' : 'allow-scripts'}
    src={props.html == null ? props.uri : undefined}
    srcdoc={props.html}
    title={props.accessibilityLabel}
    style={octaneStyle(props.style)}
    class={props.class ?? props.className}
    id={props.nativeID}
    data-testid={props.testID}
    onLoad={props.onLoad}
    onError={props.onError}
  />
}

export const BakeWebView = import.meta.env.BAKE_TARGET === 'web' ? WebFrame : NativeWebView;
