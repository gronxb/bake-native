import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StyleProp, ViewStyle } from "@bake-native/react";
import { Text, View } from "@bake-native/react";
import { WebView } from "../../../../native/web-view";

export interface BridgeWebViewProps {
  html: string;
  backgroundColor?: string;
  injectedJavaScriptBeforeContentLoaded?: string;
  onLoadStart?: () => void;
  onLoadEnd?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  // Accepted RN WebView compat props ignored cleanly
  allowFileAccess?: boolean;
  allowUniversalAccessFromFileURLs?: boolean;
  domStorageEnabled?: boolean;
  javaScriptEnabled?: boolean;
  nestedScrollEnabled?: boolean;
  originWhitelist?: readonly string[];
  scrollEnabled?: boolean;
  source?: { html?: string; uri?: string };
}

type BridgeMethodFn = (...args: unknown[]) => unknown | Promise<unknown>;

interface BridgeChannel {
  readonly methodNames: string[];
  readonly methods: Record<string, BridgeMethodFn>;
  getState(): Record<string, unknown>;
  setState(next: Record<string, unknown>): void;
  subscribeEval(listener: (js: string) => void): () => void;
  broadcastEvent(eventName: string, payload: unknown): void;
}

export function createBakeWebViewBridge<T extends Record<string, unknown>>(
  factory: () => T,
) {
  const raw = factory();
  const methodNames: string[] = [];
  const methods: Record<string, BridgeMethodFn> = {};
  let state: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "function") {
      methodNames.push(key);
      methods[key] = value as BridgeMethodFn;
    } else {
      state[key] = value;
    }
  }

  const evalListeners = new Set<(js: string) => void>();

  const emitEval = (js: string) => {
    for (const listener of evalListeners) {
      listener(js);
    }
  };

  const channel: BridgeChannel = {
    methodNames,
    methods,
    getState: () => state,
    setState: (next) => {
      state = { ...state, ...next };
    },
    subscribeEval(listener) {
      evalListeners.add(listener);
      return () => {
        evalListeners.delete(listener);
      };
    },
    broadcastEvent(eventName, payload) {
      const eventKey = JSON.stringify(`postMessage/${eventName}`);
      const payloadJson = JSON.stringify(payload);
      emitEval(
        `(function(){var m=window.nativeEmitterMap||{};for(var k in m){try{m[k].emit(${eventKey},${payloadJson});}catch(e){}}})();true;`,
      );
    },
  };

  function BridgeWebView(props: BridgeWebViewProps) {
    const [evalCmd, setEvalCmd] = useState<{ id: number; js: string }>({ id: 0, js: "" });
    const evalSeqRef = useRef(0);
    const queueRef = useRef<string[]>([]);
    const loadedRef = useRef(false);

    const runEval = useCallback((js: string) => {
      evalSeqRef.current += 1;
      setEvalCmd({ id: evalSeqRef.current, js });
    }, []);

    useEffect(() => {
      return channel.subscribeEval((js) => {
        if (!loadedRef.current) {
          queueRef.current.push(js);
          return;
        }
        runEval(js);
      });
    }, [runEval]);

    const beforeLoadScript = useMemo(() => {
      const bootstrap = `window.__bridgeMethods__=${JSON.stringify(channel.methodNames)};window.__bridgeInitialState__=${JSON.stringify(channel.getState())};`;
      return props.injectedJavaScriptBeforeContentLoaded
        ? `${bootstrap}\n${props.injectedJavaScriptBeforeContentLoaded}`
        : bootstrap;
    }, [props.injectedJavaScriptBeforeContentLoaded]);

    const handleMessage = useCallback(
      (rawData: string) => {
        let msg: {
          type?: string;
          bridgeId?: string;
          body?: { method?: string; eventId?: string; args?: unknown[] };
        };
        try {
          msg = JSON.parse(rawData);
        } catch {
          return;
        }
        if (msg.type === "getBridgeState") {
          const bridgeId = msg.bridgeId;
          const stateJson = JSON.stringify(channel.getState());
          const target = bridgeId
            ? `window.nativeEmitterMap&&window.nativeEmitterMap[${JSON.stringify(bridgeId)}]`
            : `window.nativeEmitter`;
          runEval(`(function(){var e=${target};if(e)e.emit("bridgeStateChange",${stateJson});})();true;`);
          return;
        }
        if (msg.type === "bridge" && msg.body?.method) {
          const { method, eventId, args = [] } = msg.body;
          const bridgeId = msg.bridgeId;
          const fn = channel.methods[method];
          const eventKey = JSON.stringify(`${method}-${eventId ?? ""}`);
          const target = bridgeId
            ? `window.nativeEmitterMap&&window.nativeEmitterMap[${JSON.stringify(bridgeId)}]`
            : `window.nativeEmitter`;
          if (!fn) {
            runEval(
              `(function(){var e=${target};if(e)e.emit(${eventKey},undefined,${JSON.stringify({ message: `Unknown method ${method}`, name: "Error" })});})();true;`,
            );
            return;
          }
          Promise.resolve()
            .then(() => fn(...args))
            .then(
              (result) => {
                const resJson = result === undefined ? "undefined" : JSON.stringify(result);
                runEval(`(function(){var e=${target};if(e)e.emit(${eventKey},${resJson});})();true;`);
              },
              (err: unknown) => {
                const serialized = {
                  message: err instanceof Error ? err.message : String(err),
                  name: err instanceof Error ? err.name : "Error",
                };
                runEval(
                  `(function(){var e=${target};if(e)e.emit(${eventKey},undefined,${JSON.stringify(serialized)});})();true;`,
                );
              },
            );
        }
      },
      [runEval],
    );

    const handleLoad = useCallback(() => {
      loadedRef.current = true;
      if (queueRef.current.length > 0) {
        const batch = queueRef.current.join("\n");
        queueRef.current = [];
        runEval(batch);
      }
      props.onLoadEnd?.();
    }, [props, runEval]);

    const html = props.source?.html ?? props.html;
    // The desktop hosts have no WebView.
    if (import.meta.env.BAKE_TARGET === "mac" || import.meta.env.BAKE_TARGET === "windows") {
      return (
        <View style={props.style} testID={props.testID}>
          <Text style={{ color: "#8b949e" }}>This view is not available on desktop.</Text>
        </View>
      );
    }
    return (
      <WebView
        backgroundColor={props.backgroundColor ?? "#1f1f1f"}
        evalId={evalCmd.id || undefined}
        evalJs={evalCmd.js || undefined}
        html={html}
        injectedJavaScriptBeforeContentLoaded={beforeLoadScript}
        javaScriptEnabled={props.javaScriptEnabled ?? true}
        onLoad={handleLoad}
        onMessage={handleMessage}
        style={props.style}
        testID={props.testID}
      />
    );
  }

  return {
    bridge: {
      getState: () => channel.getState() as T,
      setState: (next: Partial<T>) => channel.setState(next as Record<string, unknown>),
    },
    postMessage(eventName: string, payload: unknown, _opts?: { broadcast?: boolean }) {
      channel.broadcastEvent(eventName, payload);
    },
    WebView: BridgeWebView,
  };
}
