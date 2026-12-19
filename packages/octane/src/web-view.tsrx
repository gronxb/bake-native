import { octaneStyle } from './style.js';

export function BakeWebView(props) @{
  @if (import.meta.env.BAKE_TARGET === 'web') {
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
  } @else {
    <bake-webview
      uri={props.uri}
      html={props.html}
      baseUrl={props.baseUrl}
      backgroundColor={props.backgroundColor}
      javaScriptEnabled={props.javaScriptEnabled}
      style={octaneStyle(props.style)}
      class={props.class ?? props.className}
      id={props.nativeID}
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      onLoad={props.onLoad}
      onError={props.onError}
      onMessage={props.onMessage}
    />
  }
}
