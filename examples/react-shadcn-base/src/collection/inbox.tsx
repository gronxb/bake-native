import { Text, View } from '@bake-native/react';
import {
  Avatar,
  AvatarFallback,
  MessageScrollerProvider,
  MessageScroller,
  MessageScrollerViewport,
  MessageScrollerContent,
  MessageScrollerItem,
  CodeBlock,
  CodeBlockContent,
} from './kit';
import { Card } from '../components/ui/card';
import { Item, ItemContent, ItemTitle, ItemDescription } from '../components/ui/item';
import { ReadToggle } from './tooltip';
import { Message, MessageContent } from '../components/ui/message';
import { Bubble, BubbleContent } from '../components/ui/bubble';
import {
  Attachment,
  AttachmentMedia,
  AttachmentContent,
  AttachmentTitle,
  AttachmentDescription,
} from '../components/ui/attachment';
import { InputGroup, InputGroupInput, InputGroupAddon, InputGroupButton } from '../components/ui/input-group';
import { Trace, TraceLine, TraceIcon, TraceTitle } from '../components/ui/trace';
import { Poll } from './palette';
import { useState } from 'react';
import { Check, Paperclip, Send } from 'lucide-react';

export function Inbox() {
  const [sent, setSent] = useState<string[]>([]);
  const [reply, setReply] = useState('');
  function send() {
    if (reply.trim()) {
      setSent((current) => [...current, reply.trim()]);
      setReply('');
    }
  }
  const [vote, setVote] = useState('');
  return (
    <View className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-6">
      <Card className="w-full min-w-0 lg:flex-1 p-4">
        <Item className="bg-[#ece5ff]">
          <Avatar>
            <AvatarFallback className="bg-[#6349a3] text-white">MI</AvatarFallback>
          </Avatar>
          <ItemContent>
            <ItemTitle>Mira</ItemTitle>
            <ItemDescription>Brand designer</ItemDescription>
          </ItemContent>
          <ReadToggle />
        </Item>
        <MessageScrollerProvider>
          <MessageScroller className="h-56">
            <MessageScrollerViewport>
              <MessageScrollerContent>
                <MessageScrollerItem>
                  <Message>
                    <MessageContent>
                      <Bubble variant="secondary">
                        <BubbleContent className="rounded-xl bg-secondary px-3 py-2 text-secondary-foreground">
                          Can we use the new mint for Bloom?
                        </BubbleContent>
                      </Bubble>
                      <Attachment>
                        <AttachmentMedia>
                          <Paperclip />
                        </AttachmentMedia>
                        <AttachmentContent>
                          <AttachmentTitle>palette.svg</AttachmentTitle>
                          <AttachmentDescription>12 KB</AttachmentDescription>
                        </AttachmentContent>
                      </Attachment>
                      <CodeBlock>
                        <CodeBlockContent>--mint: #b3efb5;</CodeBlockContent>
                      </CodeBlock>
                    </MessageContent>
                  </Message>
                </MessageScrollerItem>
                {sent.map((line, i) => (
                  <MessageScrollerItem key={i}>
                    <Message align="end">
                      <MessageContent>
                        <Bubble>
                          <BubbleContent className="self-end rounded-xl bg-primary px-3 py-2 text-primary-foreground">
                            {line}
                          </BubbleContent>
                        </Bubble>
                      </MessageContent>
                    </Message>
                  </MessageScrollerItem>
                ))}
              </MessageScrollerContent>
            </MessageScrollerViewport>
          </MessageScroller>
        </MessageScrollerProvider>
        <InputGroup>
          <InputGroupInput
            aria-label="Reply"
            placeholder="Reply to Mira"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => {
              // The Enter that ends a word in an input method (Korean, Japanese) has keyCode 229.
              if (e.key === 'Enter' && !('keyCode' in e && e.keyCode === 229)) send();
            }}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton aria-label="Send reply" onClick={send} disabled={!reply.trim()}>
              <Send />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>

        <Trace>
          <TraceLine>
            <TraceIcon>
              <Check />
            </TraceIcon>
            <TraceTitle>{sent.length ? 'Reply sent' : 'Palette uploaded'}</TraceTitle>
          </TraceLine>
        </Trace>
      </Card>
      <Card className="w-full min-w-0 lg:flex-1 p-5">
        {vote ? (
          <View role="status">
            <Text>You chose {vote}</Text>
          </View>
        ) : (
          <Poll vote={setVote} />
        )}
      </Card>
    </View>
  );
}
