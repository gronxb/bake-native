import './index.css';
import { useCallback, useState } from 'react';
import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from '@bake-native/react';
import { EnrichedMarkdown, type ContentSizeEvent, type MarkdownStyle } from '../native/enriched-markdown';

const GFM_SAMPLE = [
  '# EnrichedMarkdown E2E',
  '',
  '내 응답이 실시간으로 나타나는 **스트리밍 기술 스택**과 *기울임*, ~~취소선~~, `inlineCode()` 그리고 [BakeNative Docs](https://bake-native.com/docs) 링크가 한 문단에서 자연스럽게 이어집니다.',
  '',
  '## Checklist & Lists',
  '- [x] Native `NSAttributedString` / `SpannableStringBuilder` rendering',
  '- [ ] Zero mid-sentence breaks on Korean **bold** spans',
  '  - Nested item with ***bold italic*** text',
  '',
  '1. First ordered step',
  '2. Second ordered step with [Streaming Spec](https://bake-native.com/streaming)',
  '',
  '> Quoted block with **emphasis** and `code`.',
  '',
  '| Platform | Engine | Auto-Height |',
  '| --- | --- | --- |',
  '| iOS | UITextView | Yes |',
  '| Android | TextView | Yes |',
  '| Web | Semantic HTML | Yes |',
  '',
  '---',
  '',
  '```ts',
  'export const ok = true;',
  '```',
].join('\n');

const STREAM_CHUNKS = [
  '단일 줄 스트리밍 시작',
  '내 응답이 실시간으로 나타나는 **스트리밍 기술 스택**은 여러 계층이 함께 동작하며 줄바꿈이 자연스럽게 이어져야 해.',
  [
    '내 응답이 실시간으로 나타나는 **스트리밍 기술 스택**은 여러 계층이 함께 동작하며 줄바꿈이 자연스럽게 이어져야 해.',
    '',
    '일반적으로는 이런 구조야:',
    '- **모델 서버**: 답변을 작은 텍스트 조각으로 생성',
    '- **전송 계층**: SSE나 HTTP 스트리밍으로 조각을 클라이언트에 전달',
    '- **화면**: 받은 조각을 이어 붙이면서 실시간으로 표시',
  ].join('\n'),
  [
    '내 응답이 실시간으로 나타나는 **스트리밍 기술 스택**은 여러 계층이 함께 동작하며 줄바꿈이 자연스럽게 이어져야 해.',
    '',
    '일반적으로는 이런 구조야:',
    '- **모델 서버**: 답변을 작은 텍스트 조각으로 생성',
    '- **전송 계층**: SSE나 HTTP 스트리밍으로 조각을 클라이언트에 전달',
    '- **화면**: 받은 조각을 이어 붙이면서 실시간으로 표시',
    '',
    '```ts',
    'const stream = await fetch("/v1/runs/stream");',
    '```',
    '',
    '자세한 내용은 [BakeNative Streaming](https://bake-native.com/streaming) 참고.',
  ].join('\n'),
];

const DARK_STYLE: MarkdownStyle = {
  paragraph: { color: '#F4F4F5', fontSize: 15, lineHeight: 22, marginBottom: 8 },
  h1: { color: '#FFFFFF', fontSize: 22, lineHeight: 28, fontWeight: '700', marginBottom: 6 },
  h2: { color: '#FAFAFA', fontSize: 18, lineHeight: 24, fontWeight: '700', marginBottom: 6 },
  strong: { color: '#FFFFFF' },
  code: { color: '#E4E4E7', backgroundColor: 'rgba(255, 255, 255, 0.12)', fontSize: 13 },
  link: { color: '#60A5FA', underline: true },
  list: { color: '#F4F4F5', bulletColor: '#A1A1AA', fontSize: 15, lineHeight: 22 },
  blockquote: { color: '#A1A1AA', borderColor: 'rgba(255, 255, 255, 0.3)' },
  table: {
    color: '#F4F4F5',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    headerBackgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
};

export default function App() {
  const [lastLinkUrl, setLastLinkUrl] = useState('none');
  const [selectable, setSelectable] = useState(true);
  const [streamStep, setStreamStep] = useState(0);
  const [streamSize, setStreamSize] = useState<ContentSizeEvent>({ width: 0, height: 0 });

  const handleLinkPress = useCallback(({ url }: { url: string }) => {
    setLastLinkUrl(url);
  }, []);

  const handleStreamSize = useCallback((size: ContentSizeEvent) => {
    setStreamSize(size);
  }, []);

  return (
    <SafeAreaView
      className="em-screen"
      edges={['top', 'left', 'right', 'bottom']}
      style={styles.screen}
      testID="enriched-markdown-screen"
    >
      <ScrollView contentContainerStyle={styles.content} style={styles.scroll}>
        <View style={styles.statusBar}>
          <Text style={styles.statusLabel} testID="last-link-url">
            Link: {lastLinkUrl}
          </Text>
          <Text style={styles.statusLabel} testID="selectable-state">
            Selectable: {selectable ? 'on' : 'off'}
          </Text>
          <Text style={styles.statusLabel} testID="stream-height">
            StreamH: {Math.round(streamSize.height)}
          </Text>
        </View>

        <View style={styles.controls}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setSelectable((v) => !v)}
            style={styles.btn}
            testID="toggle-selectable-btn"
          >
            <Text style={styles.btnText}>Toggle Selectable</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setStreamStep((s) => Math.min(STREAM_CHUNKS.length - 1, s + 1))}
            style={styles.btn}
            testID="stream-step-btn"
          >
            <Text style={styles.btnText}>
              Stream Next ({streamStep}/{STREAM_CHUNKS.length - 1})
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setStreamStep(0)}
            style={styles.btn}
            testID="stream-reset-btn"
          >
            <Text style={styles.btnText}>Reset Stream</Text>
          </Pressable>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Live Streaming Auto-Height</Text>
          <EnrichedMarkdown
            markdown={STREAM_CHUNKS[streamStep]!}
            markdownStyle={DARK_STYLE}
            onContentSizeChange={handleStreamSize}
            onLinkPress={handleLinkPress}
            selectable={selectable}
            streaming={streamStep < STREAM_CHUNKS.length - 1}
            style={styles.mdBox}
            testID="md-streaming"
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Full GFM Showcase</Text>
          <EnrichedMarkdown
            markdown={GFM_SAMPLE}
            markdownStyle={DARK_STYLE}
            onLinkPress={handleLinkPress}
            selectable={selectable}
            style={styles.mdBox}
            testID="md-gfm"
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    backgroundColor: '#191919',
  },
  scroll: {
    flex: 1,
  },
  content: {
    gap: 14,
    padding: 16,
  },
  statusBar: {
    backgroundColor: '#242424',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: 'solid',
    gap: 4,
    padding: 10,
  },
  statusLabel: {
    fontFamily: 'system-ui',
    color: '#D4D4D8',
    fontSize: 12,
    lineHeight: 16,
  },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  btn: {
    backgroundColor: '#2A2A2A',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  btnText: {
    fontFamily: 'system-ui',
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  card: {
    backgroundColor: '#202222',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'solid',
    gap: 10,
    padding: 14,
  },
  cardTitle: {
    fontFamily: 'system-ui',
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  mdBox: {
    width: '100%',
  },
});
