import { Image, Pressable, KeyboardStickyView, Text, TextInput, View, Window } from '@bake-native/octane';
import { useState, useEffect } from 'octane';
import './styles.css';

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
  const lines = raw.split('\n');
  for (const line of lines) {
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

function MessageRow(props) @{
  <View class={props.message.role === 'user' ? 'msg-row msg-row-user' : 'msg-row'} accessibilityRole="listitem">
    <Image
      class={props.message.role !== 'user' ? 'avatar' : 'hidden'}
      source={props.message.role !== 'user' ? props.apiBase + '/assets/avatar-assistant.png' : undefined}
      alt="Assistant avatar"
      testID={'avatar-' + props.message.id}
      onLoad={() => props.markImageLoaded('/assets/avatar-assistant.png')}
    />
    <View class={props.message.role === 'user' ? 'bubble bubble-user' : 'bubble'}>
      <Pressable
        class={props.message.thinking ? 'thinking-toggle' : 'hidden'}
        testID={'thinking-toggle-' + props.message.id}
        accessibilityState={{ expanded: props.expandedThinking === props.message.id }}
        onPress={() => props.setExpandedThinking(props.expandedThinking === props.message.id ? '' : props.message.id)}
      >
        <View
          class={props.expandedThinking === props.message.id ? 'chevron chevron-open' : 'chevron'}
          testID={'chevron-' + props.message.id}
        />
        <Text class="thinking-label">Reasoning</Text>
      </Pressable>
      <Text
        class={props.message.thinking && props.expandedThinking === props.message.id ? 'thinking-body' : 'hidden'}
        testID={'thinking-body-' + props.message.id}
      >
        {props.message.thinking as string}
      </Text>
      <Text class={props.message.role === 'user' ? 'bubble-text bubble-text-user' : 'bubble-text'}>
        {props.message.text as string}
      </Text>
      <Image
        class={props.message.attachmentUrl ? 'attachment-card' : 'hidden'}
        source={props.message.attachmentUrl ? props.apiBase + props.message.attachmentUrl : undefined}
        alt={props.message.attachmentAlt as string}
        testID={'attachment-' + props.message.id}
        onLoad={() => props.markImageLoaded(props.message.attachmentUrl)}
      />
    </View>
  </View>
}

export function App() @{
  const [threads, setThreads, getThreads] = useState<ChatThread[]>(INITIAL_THREADS);
  const [activeId, setActiveId, getActiveId] = useState('parity');
  const [draft, setDraft, getDraft] = useState('');
  const [streaming, setStreaming, getStreaming] = useState(false);
  const [status, setStatus] = useState('Ready');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [expandedThinking, setExpandedThinking] = useState('');
  const [loadedUrls, setLoadedUrls, getLoadedUrls] = useState<string[]>([]);
  const [activeStreamId, setActiveStreamId, getActiveStreamId] = useState(0);
  const [abortCtrl, setAbortCtrl, getAbortCtrl] = useState<any>(null);

  const markImageLoaded = (url: string) => {
    if (!url) return;
    const prev = getLoadedUrls();
    if (!prev.includes(url)) setLoadedUrls([...prev, url]);
  };

  const apiBase =
    typeof globalThis !== 'undefined' && (globalThis as any).__BAKE_CHAT_API
      ? String((globalThis as any).__BAKE_CHAT_API)
      : DEFAULT_API;

  const activeThread = threads.find((t) => t.id === activeId) ?? threads[0];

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

  const updateAssistantMessage = (threadId: string, msgId: string, patch: Partial<ChatMessage>) => {
    const next = getThreads().map((t) => {
      if (t.id !== threadId) return t;
      return {
        ...t,
        messages: t.messages.map((m) => (m.id === msgId ? { ...m, ...patch } : m)),
      };
    });
    setThreads(next);
  };

  const applyStreamEvent = (threadId: string, msgId: string, ev: any) => {
    if (!ev || typeof ev !== 'object') return;
    const curThread = getThreads().find((t) => t.id === threadId);
    const curMsg = curThread?.messages.find((m) => m.id === msgId);
    if (!curMsg) return;
    if (ev.type === 'thinking') {
      updateAssistantMessage(threadId, msgId, { thinking: String(ev.text || '') });
    } else if (ev.type === 'delta') {
      updateAssistantMessage(threadId, msgId, { text: curMsg.text + String(ev.text || '') });
    } else if (ev.type === 'attachment') {
      updateAssistantMessage(threadId, msgId, {
        attachmentUrl: String(ev.url || ''),
        attachmentAlt: String(ev.alt || 'Attachment'),
      });
    } else if (ev.type === 'done') {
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
      if (!getStreaming()) return;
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
    const sid = getActiveStreamId();
    const bn = (globalThis as any).__bn;
    if (sid > 0 && bn && typeof bn.invokeModule === 'function') {
      try {
        bn.invokeModule('HttpStream', 'abort', [sid]);
      } catch {}
      setActiveStreamId(0);
    }
    const ctrl = getAbortCtrl();
    if (ctrl && typeof ctrl.abort === 'function') {
      ctrl.abort();
      setAbortCtrl(null);
    }
    setStreaming(false);
    setStatus('Stopped');
  };

  const sendPrompt = async () => {
    const text = getDraft().trim();
    if (!text || getStreaming()) return;

    const threadId = getActiveId();
    const userMsgId = 'u-' + Date.now();
    const aiMsgId = 'a-' + (Date.now() + 1);
    const nextThreads = getThreads().map((t) => {
      if (t.id !== threadId) return t;
      return {
        ...t,
        messages: [
          ...t.messages,
          { id: userMsgId, role: 'user', text, thinking: '', attachmentUrl: '', attachmentAlt: '' },
          { id: aiMsgId, role: 'assistant', text: '', thinking: '', attachmentUrl: '', attachmentAlt: '' },
        ],
      };
    });
    setThreads(nextThreads);
    setDraft('');
    setStreaming(true);
    setStatus('Streaming reply...');

    // Desktop GPUI native chunked SSE stream path (falls through to fetch on mobile/web)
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
          for (const parsed of parseSsePayloads(frame)) {
            applyStreamEvent(threadId, aiMsgId, parsed);
          }
        }
      };
      const onDone = (ev: any) => {
        if (!ev || ev.id !== myStreamId) return;
        if (pendingBuf.trim()) {
          for (const parsed of parseSsePayloads(pendingBuf)) {
            applyStreamEvent(threadId, aiMsgId, parsed);
          }
        }
        cleanup();
        setActiveStreamId(0);
        setStreaming(false);
        setStatus(ev.aborted ? 'Stopped' : 'Response complete');
      };
      const onError = (ev: any) => {
        if (!ev || ev.id !== myStreamId) return;
        cleanup();
        setActiveStreamId(0);
        if (ev.aborted) {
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
          setActiveStreamId(myStreamId);
          return;
        }
      } catch {
        // Host does not implement HttpStream (e.g. mobile); fall back to standard fetch
      }
      cleanup();
    }

    // Web (ReadableStream) & Mobile (fetch fallback) path
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setAbortCtrl(ctrl);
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
            for (const ev of parseSsePayloads(frame)) {
              applyStreamEvent(threadId, aiMsgId, ev);
            }
          }
        }
        if (buf.trim()) {
          for (const ev of parseSsePayloads(buf)) {
            applyStreamEvent(threadId, aiMsgId, ev);
          }
        }
      } else {
        const raw = await res.text();
        for (const ev of parseSsePayloads(raw)) {
          applyStreamEvent(threadId, aiMsgId, ev);
        }
      }
      setStreaming(false);
      setStatus('Response complete');
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        setStreaming(false);
        setStatus('Stopped');
      } else {
        streamOfflineFallback(threadId, aiMsgId, text);
      }
    } finally {
      setAbortCtrl(null);
    }
  };

  <View class="workspace old-font">
    <View accessibilityRole="banner">
      <Window.TitleBar className="topbar" testID="topbar">
        <Window.TitleBar.Leading>
          <Pressable
            class="title-action"
            testID="toggle-sidebar"
            accessibilityLabel="Toggle sidebar"
            accessibilityState={{ expanded: sidebarOpen }}
            onPress={() => setSidebarOpen(!sidebarOpen)}
          >
            Threads
          </Pressable>
        </Window.TitleBar.Leading>
        <Window.TitleBar.Center>
          <Text accessibilityRole="heading" class="topbar-title" testID="thread-title">
            {activeThread.title as string}
          </Text>
        </Window.TitleBar.Center>
        <Window.TitleBar.Trailing>
          <View class="status-pill" accessibilityRole="status" accessibilityLabel={status} aria-live="polite" testID="stream-status">
            <View
              class={streaming ? 'spinner-badge spinner-rotated' : 'spinner-badge'}
              testID="stream-spinner"
            />
            <Text>{status.startsWith('Offline:') ? 'Offline' : streaming ? 'Streaming' : status === 'Response complete' ? 'Complete' : status}</Text>
          </View>
        </Window.TitleBar.Trailing>
      </Window.TitleBar>
    </View>
    <View class="panes">
      <View accessibilityRole="navigation" class={sidebarOpen ? 'sidebar' : 'sidebar-hidden'} accessibilityLabel="Threads">
        <Text class="sidebar-heading">Threads</Text>
        @for (const t of threads; key t.id) {
          <Pressable
            class={t.id === activeThread.id ? 'thread-item thread-item-active' : 'thread-item'}
            testID={'thread-' + t.id}
            accessibilityState={{ selected: t.id === activeThread.id }}
            onPress={() => setActiveId(t.id)}
          >
            <Text class="thread-item-title">{t.title as string}</Text>
            <Text class="thread-item-meta">{t.model as string}</Text>
          </Pressable>
        }
        <Pressable class="btn" testID="sync-threads" onPress={() => loadThreads()}>
          Refresh
        </Pressable>
      </View>

      <View accessibilityRole="main" class="chat-main">
        <View class="messages" accessibilityRole="list" accessibilityLabel="Messages" testID="message-list">
          @for (const m of activeThread.messages; key m.id) {
            <MessageRow
              message={m}
              expandedThinking={expandedThinking}
              apiBase={apiBase}
              markImageLoaded={markImageLoaded}
              setExpandedThinking={setExpandedThinking}
            />
          }
        </View>

        <KeyboardStickyView class="composer-bar" testID="composer-bar">
          <View class="composer-row">
            <TextInput multiline
              class="composer-input"
              testID="composer"
              accessibilityLabel="Message composer"
              placeholder="Ask in Korean or English (Enter to send, Shift+Enter for newline)"
              value={draft}
              onChangeText={setDraft}
              onKeyDown={(e: any) => {
                // The Enter that ends a word in an input method has keyCode 229. Safari sets only that.
                if (e?.key === 'Enter' && !e?.shiftKey && !e?.isComposing && e?.keyCode !== 229) {
                  if (typeof e?.preventDefault === 'function') e.preventDefault();
                  sendPrompt();
                }
              }}
            />
            @if (streaming) {
              <Pressable class="btn btn-stop" testID="stop-btn" onPress={() => stopStream()}>
                Stop
              </Pressable>
            } @else {
              <Pressable
                class={draft.trim() ? 'btn btn-send btn-send-ready' : 'btn btn-send'}
                testID="send-btn"
                accessibilityHint="Send prompt to assistant"
                onPress={() => sendPrompt()}
              >
                Send
              </Pressable>
            }
          </View>
          <View class="composer-meta">
            <Text testID="char-count">{String(draft.length) + ' chars'}</Text>
            <Text testID="loaded-images">{'Images loaded: ' + String(loadedUrls.length)}</Text>
          </View>
        </KeyboardStickyView>
      </View>
    </View>
  </View>
}
