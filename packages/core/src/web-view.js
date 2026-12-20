// The core view uses sourceUrl / onLoadEnd. The registered mobile custom view
// consumes a JSON payload and emits load, error and message events.
export function webViewProps({ uri, onLoad, onError, ...props }) {
  return { ...props, sourceUrl: uri, onLoadEnd: onLoad, onLoadError: onError };
}

export const webViewSpec = {
  name: 'WebView',
  serializePayload({ sourceUrl, html, baseUrl, javaScriptEnabled, backgroundColor }) {
    return { uri: sourceUrl, html, baseUrl, javaScriptEnabled, backgroundColor };
  },
  onEvent({ type, detail }, props) {
    if (type === 'load') props.onLoadEnd?.();
    if (type === 'error') props.onLoadError?.(detail);
    if (type === 'message') props.onMessage?.(detail.data);
  },
};
