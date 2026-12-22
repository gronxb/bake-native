import { ScrollView, Text, type ScrollViewHandle } from '@bake-native/react';
import { useState } from 'react';
import { Button } from '../components/ui/button';
import {
  CodeBlock,
  CodeBlockContent,
  MessageScrollerProvider,
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerViewport,
  MessageScrollerItem,
} from '../collection/kit';
import {
  Attachment,
  AttachmentContent,
  AttachmentTitle,
  AttachmentDescription,
  AttachmentMedia,
} from '../components/ui/attachment';
import { Message, MessageContent } from '../components/ui/message';
import { Bubble, BubbleContent } from '../components/ui/bubble';
import { Marker, MarkerContent } from '../components/ui/marker';
import { Trace, TraceLine, TraceTitle, TraceIcon } from '../components/ui/trace';
import { Check, Paperclip } from 'lucide-react';
import { Poll } from '../collection/palette';
function Vote() {
  const [choice, set] = useState('');
  return choice ? (
    <>
      <Text className="text-base">You chose {choice}</Text>
      <Button onClick={() => set('')}>Vote again</Button>
    </>
  ) : (
    <Poll vote={set} />
  );
}
function Thread() {
  const [count, set] = useState(1);
  return (
    <>
      <MessageScrollerProvider>
        <MessageScroller className="h-48">
          <MessageScrollerViewport>
            <MessageScrollerContent>
              {Array.from({ length: count }, (_, i) => (
                <MessageScrollerItem key={i}>
                  <Text className="rounded-lg bg-secondary p-3 text-base">Reply {i + 1}</Text>
                </MessageScrollerItem>
              ))}
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
      <Button onClick={() => set(count + 1)}>Add reply</Button>
    </>
  );
}
export const messages = {
  questionnaire: <Vote />,
  attachment: (
    <Attachment>
      <AttachmentMedia>
        <Paperclip />
      </AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle>studio.svg</AttachmentTitle>
        <AttachmentDescription>24 KB</AttachmentDescription>
      </AttachmentContent>
    </Attachment>
  ),
  bubble: (
    <Bubble variant="secondary">
      <BubbleContent className="rounded-xl bg-secondary px-3 py-2">Mint works for Bloom</BubbleContent>
    </Bubble>
  ),
  'code-block': (
    <CodeBlock>
      <CodeBlockContent>const accent = '#b3efb5';</CodeBlockContent>
    </CodeBlock>
  ),
  marker: (
    <Marker variant="border">
      <MarkerContent>New since yesterday</MarkerContent>
    </Marker>
  ),
  message: (
    <Message align="end">
      <MessageContent>Ready for handoff</MessageContent>
    </Message>
  ),
  'message-scroller': <Thread />,
  trace: (
    <Trace>
      {['Palette uploaded', 'Review complete'].map((v) => (
        <TraceLine key={v}>
          <TraceIcon>
            <Check />
          </TraceIcon>
          <TraceTitle>{v}</TraceTitle>
        </TraceLine>
      ))}
    </Trace>
  ),
};
