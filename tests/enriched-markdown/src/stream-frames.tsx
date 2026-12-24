import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { Text, View } from '@bake-native/react';
import { EnrichedMarkdown, parseMarkdown } from '../native/enriched-markdown';
import { MarkdownBlocks } from '../native/enriched-markdown/markdown.portable';

// The time of a frame while an answer streams in, on a phone: the native text view, which builds the
// whole text again for each token, against the portable view, one `Text` for each block.
//
// Each frame adds one token to a message that already has 2,000, 8,000 or 32,000 characters. The end
// of the message is on the screen. Not a screen of the catalog, so no E2E test opens it. To run it, put
// it in the place of the app in a checkout of its own, and build the app in release:
//     cp tests/enriched-markdown/src/stream-frames.tsx tests/enriched-markdown/src/App.tsx
// It starts by itself, takes about a minute and logs one line a row, and then shows them:
//     STREAM  row  median frame ms  p95 frame ms  median update ms  frames over 1.5 of the display's
// `update` is React, the commit and what the host does inside it. Work the host does later, such as
// drawing, is only in the frame. A row counts only if its `height` line shows that the text grew.
// The question is the size at which each view loses frames, not which one has the smaller number.

const SIZES = [2_000, 8_000, 32_000];
const VIEWS = ['native', 'portable'] as const;
const FRAMES = 120;
const ROUNDS = 3;
/** Frames before the first timed one: the message is mounted and measured. */
const SETTLE = 30;
const TOKEN = 'token ';

type ViewName = (typeof VIEWS)[number];
type Row = { view: ViewName; size: number; markdown: string };

function section(i: number): string {
  return [
    `## Section ${i}`,
    `Paragraph ${i} has **bold ${i}**, \`code${i}()\` and a [link ${i}](https://example.com/${i}) in a sentence that wraps over some lines.`,
    `- first item of ${i}\n- second item with *emphasis*\n- [x] a finished task`,
    `\`\`\`ts\nconst value${i} = await load(${i});\n\`\`\``,
    `| Name | Value |\n| --- | --- |\n| row ${i} | ${i * 7} |`,
  ].join('\n\n');
}

function message(size: number): string {
  let text = '';
  for (let i = 0; text.length < size; i++) text += `${section(i)}\n\n`;
  return text;
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;
}

const nextFrame = () => new Promise<number>((done) => requestAnimationFrame(done));

/** The time between two frames with nothing to do. */
async function idleFrame(): Promise<number> {
  const times: number[] = [];
  for (let i = 0; i < 60; i++) times.push(await nextFrame());
  return percentile(
    times.slice(1).map((t, i) => t - times[i]!),
    0.5,
  );
}

export default function App() {
  const [row, setRow] = useState<Row | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [height, setHeight] = useState(0);

  useEffect(() => {
    let stopped = false;
    const samples = new Map<string, { frames: number[]; updates: number[] }>();

    async function measure(view: ViewName, size: number) {
      let markdown = message(size);
      setRow({ view, size, markdown });
      for (let i = 0; i < SETTLE; i++) await nextFrame();
      const key = `${view}-${size}`;
      const sample = samples.get(key) ?? { frames: [], updates: [] };
      samples.set(key, sample);
      let last = await nextFrame();
      for (let i = 0; i < FRAMES && !stopped; i++) {
        markdown += TOKEN;
        const start = performance.now();
        flushSync(() => setRow({ view, size, markdown }));
        sample.updates.push(performance.now() - start);
        const now = await nextFrame();
        sample.frames.push(now - last);
        last = now;
      }
    }

    async function run() {
      const idle = await idleFrame();
      for (let round = 0; round < ROUNDS; round++) {
        for (const size of SIZES) {
          // Alternate which view goes first, so a phone that gets warm slows both.
          for (const view of round % 2 ? [...VIEWS].reverse() : VIEWS) {
            if (stopped) return;
            await measure(view, size);
          }
        }
      }
      const report = [`STREAM\tidle\t${idle.toFixed(2)}`];
      for (const [key, { frames, updates }] of samples) {
        const late = frames.filter((t) => t > idle * 1.5).length;
        const numbers = [percentile(frames, 0.5), percentile(frames, 0.95), percentile(updates, 0.5)];
        report.push(`STREAM\t${key}\t${numbers.map((n) => n.toFixed(2)).join('\t')}\t${late}/${frames.length}`);
      }
      for (const line of report) console.log(line);
      setRow(null);
      setLines(report);
    }

    void run();
    return () => {
      stopped = true;
    };
  }, []);

  useEffect(() => {
    if (row && height > 0) console.log(`STREAM\theight\t${row.view}-${row.size}\t${height}`);
    // Only a new height is news.
  }, [height]);

  return (
    <View style={{ flex: 1, padding: 16, justifyContent: 'flex-end', overflow: 'hidden', backgroundColor: '#191919' }}>
      {row ? (
        <View
          key={`${row.view}-${row.size}`}
          onLayout={(event) => setHeight(Math.round(event.nativeEvent.layout.height))}
          style={{ width: '100%', flexShrink: 0 }}
        >
          {row.view === 'native' ? (
            <EnrichedMarkdown markdown={row.markdown} streaming />
          ) : (
            <MarkdownBlocks blocks={parseMarkdown(row.markdown)} />
          )}
        </View>
      ) : (
        lines.map((line) => (
          <Text key={line} style={{ color: '#F4F4F5', fontSize: 13 }}>
            {line.replaceAll('\t', '  ')}
          </Text>
        ))
      )}
    </View>
  );
}
