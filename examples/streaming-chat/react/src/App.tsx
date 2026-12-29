import { Image, Pressable, KeyboardStickyView, Text, TextInput, View, Window } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';
import '../../src/styles.css';

interface ChatMessage {
  id: string;
  role: string;
  text: string;
  thinking: string;
  attachmentUrl: string;
  attachmentAlt: string;
}

interface ChatThread {
  id: string;
  title: string;
  model: string;
  messages: ChatMessage[];
}

const DEFAULT_API =
  typeof globalThis !== 'undefined' && (globalThis as any).__BAKE_CHAT_API
    ? String((globalThis as any).__BAKE_CHAT_API)
    : import.meta.env.BAKE_TARGET === 'android'
      ? 'http://10.0.2.2:8791'
      : 'http://127.0.0.1:8791';

const INITIAL_THREADS: ChatThread[] = [
  {
    id: 'parity',
    title: 'Desktop & Mobile Parity',
    model: 'Bake-Code-4',
    messages: [
      {
        id: 'welcome',
        role: 'assistant',
        text: 'Ready for streaming chat across desktop GPUI, web, and mobile.',
        thinking: 'Workspace hydrated with zero layout duplication.',
        attachmentUrl: '',
        attachmentAlt: '',
      },
    ],
  },
];

function parseSsePayloads(raw: string): any[] {
  const events: any[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('data:')) {
      const jsonStr = trimmed.slice(5).trim();
      if (jsonStr) {
        try {
          events.push(JSON.parse(jsonStr));
        } catch {}
      }
    }
  }
  return events;
}

export function App() {
  const [threads, setThreads] = useState<ChatThread[]>(INITIAL_THREADS);
  const [activeId, setActiveId] = useState('parity');
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [status, setStatus] = useState('Ready');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [expandedThinking, setExpandedThinking] = useState('');
  const [loadedUrls, setLoadedUrls] = useState<string[]>([]);

  const streamingRef = useRef(false);
  const activeStreamIdRef = useRef(0);
  const abortCtrlRef = useRef<any>(null);

  const apiBase =
    typeof globalThis !== 'undefined' && (globalThis as any).__BAKE_CHAT_API
      ? String((globalThis as any).__BAKE_CHAT_API)
      : DEFAULT_API;

  const activeThread = threads.find((t) => t.id === activeId) ?? threads[0];

  const markImageLoaded = (url: string) => {
    if (!url) return;
    setLoadedUrls((prev) => (prev.includes(url) ? prev : [...prev, url]));
  };

  const loadThreads = async () => {
    setStatus('Syncing');
    try {
      const res = await fetch(apiBase + '/api/threads', { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (Array.isArray(data?.threads) && data.threads.length > 0) {
        setThreads(data.threads);
        setActiveId(data.threads[0].id);
      }
      setStatus('Synced');
    } catch (e: any) {
      setStatus('Offline: ' + (e?.message || String(e)));
    }
  };

  useEffect(() => {
    loadThreads();
  }, []);

  const applyStreamEvent = (threadId: string, msgId: string, ev: any) => {
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'thinking') {
      setThreads((prev) =>
        prev.map((t) =>
          t.id !== threadId
            ? t
            : {
                ...t,
                messages: t.messages.map((m) => (m.id === msgId ? { ...m, thinking: String(ev.text || '') } : m)),
              },
        ),
      );
    } else if (ev.type === 'delta') {
      const delta = String(ev.text || '');
      setThreads((prev) =>
        prev.map((t) =>
          t.id !== threadId
            ? t
            : {
                ...t,
                messages: t.messages.map((m) => (m.id === msgId ? { ...m, text: m.text + delta } : m)),
              },
        ),
      );
    } else if (ev.type === 'attachment') {
      setThreads((prev) =>
        prev.map((t) =>
          t.id !== threadId
            ? t
            : {
                ...t,
                messages: t.messages.map((m) =>
                  m.id === msgId
                    ? { ...m, attachmentUrl: String(ev.url || ''), attachmentAlt: String(ev.alt || 'Attachment') }
                    : m,
                ),
              },
        ),
      );
    } else if (ev.type === 'done') {
      streamingRef.current = false;
      setStreaming(false);
      setStatus('Response complete');
    }
  };

  const streamOfflineFallback = (threadId: string, msgId: string, prompt: string) => {
    setStatus('Streaming (offline demo)...');
    const tokens = [
      { type: 'thinking', text: 'Local server offline — running on-device simulated token stream.' },
      { type: 'delta', text: 'Local stream reply for: ' },
      { type: 'delta', text: prompt },
      { type: 'delta', text: ' (start examples/streaming-chat/server.ts for live HTTP SSE).' },
      { type: 'done' },
    ];
    let idx = 0;
    const step = () => {
      if (!streamingRef.current) return;
      const ev = tokens[idx++];
      if (!ev) return;
      applyStreamEvent(threadId, msgId, ev);
      if (idx < tokens.length && ev.type !== 'done') {
        setTimeout(step, 35);
      }
    };
    setTimeout(step, 20);
  };

  const stopStream = () => {
    const sid = activeStreamIdRef.current;
    const bn = (globalThis as any).__bn;
    if (sid > 0 && bn && typeof bn.invokeModule === 'function') {
      try {
        bn.invokeModule('HttpStream', 'abort', [sid]);
      } catch {}
      activeStreamIdRef.current = 0;
    }
    if (abortCtrlRef.current && typeof abortCtrlRef.current.abort === 'function') {
      abortCtrlRef.current.abort();
      abortCtrlRef.current = null;
    }
    streamingRef.current = false;
    setStreaming(false);
    setStatus('Stopped');
  };

  const sendPrompt = async () => {
    const text = draft.trim();
    if (!text || streamingRef.current) return;

    const threadId = activeThread.id;
    const userMsgId = 'u-' + Date.now();
    const aiMsgId = 'a-' + (Date.now() + 1);
    setThreads((prev) =>
      prev.map((t) =>
        t.id !== threadId
          ? t
          : {
              ...t,
              messages: [
                ...t.messages,
                { id: userMsgId, role: 'user', text, thinking: '', attachmentUrl: '', attachmentAlt: '' },
                { id: aiMsgId, role: 'assistant', text: '', thinking: '', attachmentUrl: '', attachmentAlt: '' },
              ],
            },
      ),
    );
    setDraft('');
    streamingRef.current = true;
    setStreaming(true);
    setStatus('Streaming reply...');

    const bn = (globalThis as any).__bn;
    const listeners = (globalThis as any).__bnHostListeners;
    if (bn && typeof bn.invokeModule === 'function' && listeners && typeof listeners === 'object') {
      let pendingBuf = '';
      let myStreamId = 0;
      const cleanup = () => {
        if (Array.isArray(listeners['HttpStream.chunk'])) {
          listeners['HttpStream.chunk'] = listeners['HttpStream.chunk'].filter((f: any) => f !== onChunk);
        }
        if (Array.isArray(listeners['HttpStream.done'])) {
          listeners['HttpStream.done'] = listeners['HttpStream.done'].filter((f: any) => f !== onDone);
        }
        if (Array.isArray(listeners['HttpStream.error'])) {
          listeners['HttpStream.error'] = listeners['HttpStream.error'].filter((f: any) => f !== onError);
        }
      };
      const onChunk = (ev: any) => {
        if (!ev || ev.id !== myStreamId) return;
        pendingBuf += String(ev.chunk || '');
        const parts = pendingBuf.split('\n\n');
        pendingBuf = parts.pop() || '';
        for (const frame of parts) {
          for (const parsed of parseSsePayloads(frame)) applyStreamEvent(threadId, aiMsgId, parsed);
        }
      };
      const onDone = (ev: any) => {
        if (!ev || ev.id !== myStreamId) return;
        if (pendingBuf.trim()) {
          for (const parsed of parseSsePayloads(pendingBuf)) applyStreamEvent(threadId, aiMsgId, parsed);
        }
        cleanup();
        activeStreamIdRef.current = 0;
        streamingRef.current = false;
        setStreaming(false);
        setStatus(ev.aborted ? 'Stopped' : 'Response complete');
      };
      const onError = (ev: any) => {
        if (!ev || ev.id !== myStreamId) return;
        cleanup();
        activeStreamIdRef.current = 0;
        if (ev.aborted) {
          streamingRef.current = false;
          setStreaming(false);
          setStatus('Stopped');
        } else {
          streamOfflineFallback(threadId, aiMsgId, text);
        }
      };
      listeners['HttpStream.chunk'] = [...(listeners['HttpStream.chunk'] || []), onChunk];
      listeners['HttpStream.done'] = [...(listeners['HttpStream.done'] || []), onDone];
      listeners['HttpStream.error'] = [...(listeners['HttpStream.error'] || []), onError];
      try {
        const resId = bn.invokeModule('HttpStream', 'open', [
          apiBase + '/api/chat/stream',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
            body: JSON.stringify({ prompt: text, delayMs: 15 }),
          },
        ]);
        myStreamId = Number(resId) || 0;
        if (myStreamId > 0) {
          activeStreamIdRef.current = myStreamId;
          return;
        }
      } catch {}
      cleanup();
    }

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortCtrlRef.current = ctrl;
    try {
      const res = await fetch(apiBase + '/api/chat/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify({ prompt: text, delayMs: 15 }),
        signal: ctrl?.signal,
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const frames = buf.split('\n\n');
          buf = frames.pop() || '';
          for (const frame of frames) {
            for (const ev of parseSsePayloads(frame)) applyStreamEvent(threadId, aiMsgId, ev);
          }
        }
        if (buf.trim()) {
          for (const ev of parseSsePayloads(buf)) applyStreamEvent(threadId, aiMsgId, ev);
        }
      } else {
        const raw = await res.text();
        for (const ev of parseSsePayloads(raw)) applyStreamEvent(threadId, aiMsgId, ev);
      }
      streamingRef.current = false;
      setStreaming(false);
      setStatus('Response complete');
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        streamingRef.current = false;
        setStreaming(false);
        setStatus('Stopped');
      } else {
        streamOfflineFallback(threadId, aiMsgId, text);
      }
    } finally {
      abortCtrlRef.current = null;
    }
  };

  return (
    <View className="workspace">
      <View accessibilityRole="banner">
        <Window.TitleBar className="topbar" testID="topbar">
          <Window.TitleBar.Leading>
            <Pressable
              className="title-action"
              testID="toggle-sidebar"
              accessibilityLabel="Toggle sidebar"
              accessibilityState={{ expanded: sidebarOpen }}
              onPress={() => setSidebarOpen((v) => !v)}
            >
              Threads
            </Pressable>
          </Window.TitleBar.Leading>
          <Window.TitleBar.Center>
            <Text accessibilityRole="heading" className="topbar-title" testID="thread-title">
              {activeThread.title}
            </Text>
          </Window.TitleBar.Center>
          <Window.TitleBar.Trailing>
            <View className="status-pill" accessibilityRole="status" accessibilityLabel={status} testID="stream-status">
              <View className={streaming ? 'spinner-badge spinner-rotated' : 'spinner-badge'} testID="stream-spinner" />
              <Text style={{ fontSize: 14 }}>
                {status.startsWith('Offline:')
                  ? 'Offline'
                  : streaming
                    ? 'Streaming'
                    : status === 'Response complete'
                      ? 'Complete'
                      : status}
              </Text>
            </View>
          </Window.TitleBar.Trailing>
        </Window.TitleBar>
      </View>
      <View className="panes">
        <View
          accessibilityRole="navigation"
          className={sidebarOpen ? 'sidebar' : 'sidebar-hidden'}
          accessibilityLabel="Threads"
        >
          <Text className="sidebar-heading">Threads</Text>
          {threads.map((t) => (
            <Pressable
              key={t.id}
              className={t.id === activeThread.id ? 'thread-item thread-item-active' : 'thread-item'}
              testID={'thread-' + t.id}
              accessibilityState={{ selected: t.id === activeThread.id }}
              onPress={() => setActiveId(t.id)}
            >
              <Text className="thread-item-title">{t.title}</Text>
              <Text className="thread-item-meta">{t.model}</Text>
            </Pressable>
          ))}
          <Pressable className="btn old-font" testID="sync-threads" onPress={() => loadThreads()}>
            Refresh
          </Pressable>
        </View>

        <View accessibilityRole="main" className="chat-main">
          <View className="messages" accessibilityRole="list" accessibilityLabel="Messages" testID="message-list">
            {activeThread.messages.map((m) => (
              <View
                key={m.id}
                className={m.role === 'user' ? 'msg-row msg-row-user' : 'msg-row'}
                accessibilityRole="listitem"
              >
                <Image
                  className={m.role !== 'user' ? 'avatar' : 'hidden'}
                  source={m.role !== 'user' ? apiBase + '/assets/avatar-assistant.png' : undefined}
                  alt="Assistant avatar"
                  testID={'avatar-' + m.id}
                  onLoad={() => markImageLoaded('/assets/avatar-assistant.png')}
                />
                <View className={m.role === 'user' ? 'bubble bubble-user' : 'bubble'}>
                  <Pressable
                    className={m.thinking ? 'thinking-toggle' : 'hidden'}
                    testID={'thinking-toggle-' + m.id}
                    accessibilityState={{ expanded: expandedThinking === m.id }}
                    onPress={() => setExpandedThinking((cur) => (cur === m.id ? '' : m.id))}
                  >
                    <View
                      className={expandedThinking === m.id ? 'chevron chevron-open' : 'chevron'}
                      testID={'chevron-' + m.id}
                    />
                    <Text className="thinking-label">Reasoning</Text>
                  </Pressable>
                  <Text
                    className={m.thinking && expandedThinking === m.id ? 'thinking-body' : 'hidden'}
                    testID={'thinking-body-' + m.id}
                  >
                    {m.thinking}
                  </Text>
                  <Text className={m.role === 'user' ? 'bubble-text bubble-text-user' : 'bubble-text'}>{m.text}</Text>
                  <Image
                    className={m.attachmentUrl ? 'attachment-card' : 'hidden'}
                    source={m.attachmentUrl ? apiBase + m.attachmentUrl : undefined}
                    alt={m.attachmentAlt}
                    testID={'attachment-' + m.id}
                    onLoad={() => markImageLoaded(m.attachmentUrl)}
                  />
                </View>
              </View>
            ))}
          </View>

          <KeyboardStickyView className="composer-bar" testID="composer-bar">
            <View className="composer-row">
              <TextInput
                multiline
                className="composer-input"
                testID="composer"
                accessibilityLabel="Message composer"
                placeholder="Ask in Korean or English (Enter to send, Shift+Enter for newline)"
                value={draft}
                onChangeText={setDraft}
                onKeyDown={(e: any) => {
                  // The Enter that ends a word in an input method has keyCode 229. React's event has no isComposing.
                  if (e?.key === 'Enter' && !e?.shiftKey && !e?.isComposing && e?.keyCode !== 229) {
                    if (typeof e?.preventDefault === 'function') e.preventDefault();
                    sendPrompt();
                  }
                }}
              />
              {streaming ? (
                <Pressable className="btn btn-stop old-font" testID="stop-btn" onPress={() => stopStream()}>
                  Stop
                </Pressable>
              ) : (
                <Pressable
                  className={draft.trim() ? 'btn btn-send btn-send-ready old-font' : 'btn btn-send old-font'}
                  testID="send-btn"
                  accessibilityHint="Send prompt to assistant"
                  onPress={() => sendPrompt()}
                >
                  Send
                </Pressable>
              )}
            </View>
            <View className="composer-meta">
              <Text testID="char-count" style={{ fontSize: 14 }}>
                {String(draft.length) + ' chars'}
              </Text>
              <Text testID="loaded-images" style={{ fontSize: 14 }}>
                {'Images loaded: ' + String(loadedUrls.length)}
              </Text>
            </View>
          </KeyboardStickyView>
        </View>
      </View>
    </View>
  );
}
