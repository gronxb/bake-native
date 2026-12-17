import type { NativeView } from '@bake-native/core';

export interface WebViewMessageEvent {
  data: string;
}

export interface WebViewErrorEvent {
  message: string;
}

/**
 * Embedded native WebView: WKWebView on iOS, android.webkit.WebView on Android, sandboxed iframe on web.
 * @role region
 * @size css
 * @interactive
 */
export interface WebView extends NativeView {
  /** Inline HTML document string to render. */
  html?: string;
  /** Remote URL to load. */
  uri?: string;
  /** Base URL used to resolve relative URLs inside inline HTML. */
  baseUrl?: string;
  /** CSS hex background color for the WebView surface. */
  backgroundColor?: string;
  /**
   * Enable JavaScript execution.
   * @default true
   */
  javaScriptEnabled?: boolean;
  /** JavaScript snippet evaluated when the page loads. */
  injectedJavaScript?: string;
  /** JavaScript snippet evaluated before document scripts run. */
  injectedJavaScriptBeforeContentLoaded?: string;
  /** Imperative JavaScript snippet evaluated when `evalId` changes. */
  evalJs?: string;
  /** Monotonic sequence id paired with `evalJs`. */
  evalId?: number;
  /** Emitted when the document finishes loading. */
  onLoad(): void;
  /** Emitted when page JavaScript calls `window.ReactNativeWebView.postMessage(data)`. */
  onMessage(event: WebViewMessageEvent): void;
  /** Emitted when navigation or document loading fails. */
  onError(event: WebViewErrorEvent): void;
}
