import { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, type ViewProps } from '@bake-native/react';
import type { WebViewProps as WebViewBaseProps } from './types';

export type WebViewProps = ViewProps & WebViewBaseProps;

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

/**
 * Allow only safe navigation targets for `<iframe src>`: `http:`, `https:`, `about:blank`,
 * or same-origin relative paths starting with a single `/`.
 * Rejects `javascript:`, `vbscript:`, `data:`, `blob:`, `file:`, protocol-relative `//`, and control chars.
 */
export function isAllowedWebViewUri(uri: string): boolean {
  const trimmed = uri.trim();
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  if (lower === 'about:blank') return true;
  if (lower.startsWith('https://') || lower.startsWith('http://')) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  return false;
}

export function resolveWebViewUri(uri: string | undefined): {
  uri: string | undefined;
  blockedReason: string | null;
} {
  if (uri === undefined) return { uri: undefined, blockedReason: null };
  const trimmed = uri.trim();
  if (!trimmed) return { uri: undefined, blockedReason: null };
  if (isAllowedWebViewUri(trimmed)) return { uri: trimmed, blockedReason: null };
  return { uri: undefined, blockedReason: 'Blocked disallowed WebView URI scheme' };
}

export function injectIntoHtml(html: string, beforeLoad?: string, javaScriptEnabled = true): string {
  if (!javaScriptEnabled) return html;
  const bridge =
    'window.ReactNativeWebView=window.ReactNativeWebView||{postMessage:function(d){window.parent.postMessage(String(d),"*");}};';
  const snippet = `<script>${bridge}${beforeLoad ? `\n${beforeLoad}` : ''}</script>`;
  const match = /<head\b[^>]*>/i.exec(html);
  if (match) {
    const insertAt = match.index + match[0].length;
    return html.slice(0, insertAt) + snippet + html.slice(insertAt);
  }
  return snippet + html;
}

/**
 * Web implementation of `WebView` using a sandboxed `<iframe>` and `window.message` listener.
 */
export function WebView({
  backgroundColor = '#191919',
  evalId,
  evalJs,
  html,
  injectedJavaScript,
  injectedJavaScriptBeforeContentLoaded,
  javaScriptEnabled = true,
  onError,
  onLoad,
  onMessage,
  style,
  testID,
  title = 'WebView',
  uri,
}: WebViewProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const onMessageRef = useRef(onMessage);
  const onErrorRef = useRef(onError);
  const lastEvalIdRef = useRef<number | undefined>(undefined);
  onMessageRef.current = onMessage;
  onErrorRef.current = onError;

  const resolvedUri = useMemo(
    () => (html !== undefined ? { uri: undefined, blockedReason: null } : resolveWebViewUri(uri)),
    [html, uri],
  );

  useEffect(() => {
    if (resolvedUri.blockedReason) {
      onErrorRef.current?.({ message: resolvedUri.blockedReason });
    }
  }, [resolvedUri.blockedReason, uri]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handler = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = typeof event.data === 'string' ? event.data : JSON.stringify(event.data);
      onMessageRef.current?.(data);
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  useEffect(() => {
    if (!javaScriptEnabled || !evalJs || evalId === undefined || evalId === lastEvalIdRef.current) return;
    lastEvalIdRef.current = evalId;
    try {
      const win = iframeRef.current?.contentWindow as (Window & { eval?: (s: string) => unknown }) | null | undefined;
      win?.eval?.(evalJs);
    } catch {
      // Cross-origin iframes reject direct eval.
    }
  }, [evalId, evalJs, javaScriptEnabled]);

  const preparedHtml = useMemo(
    () => (html ? injectIntoHtml(html, injectedJavaScriptBeforeContentLoaded, javaScriptEnabled) : undefined),
    [html, injectedJavaScriptBeforeContentLoaded, javaScriptEnabled],
  );

  const flat = StyleSheet.flatten(style) as Record<string, unknown> | undefined;
  const hasFlex = typeof flat?.flex === 'number' && flat.flex > 0;
  return (
    <iframe
      data-testid={testID}
      onLoad={() => {
        if (javaScriptEnabled && injectedJavaScript) {
          try {
            const win = iframeRef.current?.contentWindow as
              | (Window & { eval?: (s: string) => unknown })
              | null
              | undefined;
            win?.eval?.(injectedJavaScript);
          } catch {}
        }
        onLoad?.();
      }}
      ref={iframeRef}
      sandbox={javaScriptEnabled ? 'allow-scripts allow-same-origin' : 'allow-same-origin'}
      src={preparedHtml ? undefined : resolvedUri.uri}
      srcDoc={preparedHtml}
      style={{
        backgroundColor,
        border: 'none',
        display: 'block',
        flex: hasFlex ? (flat?.flex as number) : undefined,
        height: typeof flat?.height === 'number' ? flat.height : hasFlex ? '100%' : 240,
        width: '100%',
        borderRadius: typeof flat?.borderRadius === 'number' ? flat.borderRadius : 0,
      }}
      title={title}
    />
  );
}
