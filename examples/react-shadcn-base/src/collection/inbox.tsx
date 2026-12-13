import { Card } from '../components/ui/card';
import { Item, ItemContent, ItemTitle, ItemDescription } from '../components/ui/item';
import { Avatar, AvatarFallback } from '../components/ui/avatar';
import { Tooltip, TooltipTrigger, TooltipContent } from '../components/ui/tooltip';
import { Toggle } from '../components/ui/toggle';
import {
  MessageScrollerProvider,
  MessageScroller,
  MessageScrollerViewport,
  MessageScrollerContent,
  MessageScrollerItem,
} from '../components/ui/message-scroller';
import { Message, MessageContent } from '../components/ui/message';
import { Bubble, BubbleContent } from '../components/ui/bubble';
import {
  Attachment,
  AttachmentMedia,
  AttachmentContent,
  AttachmentTitle,
  AttachmentDescription,
} from '../components/ui/attachment';
import { CodeBlock, CodeBlockContent } from '../components/ui/code-block';
import { InputGroup, InputGroupInput, InputGroupAddon, InputGroupButton } from '../components/ui/input-group';
import { Trace, TraceLine, TraceIcon, TraceTitle } from '../components/ui/trace';
import {
  Questionnaire,
  QuestionnaireItem,
  QuestionnaireTitle,
  QuestionnaireChoices,
  QuestionnaireChoice,
  QuestionnaireActions,
  QuestionnaireSubmit,
} from '../components/ui/questionnaire';
import { useState } from 'react';
import { Check, Paperclip, Send } from 'lucide-react';

export function Inbox() {
  const [sent, setSent] = useState<string[]>([]);
  const [vote, setVote] = useState('');
  return (
    <div className="space-y-4">
      <Card className="p-4">
        <Item className="bg-[#ece5ff]">
          <Avatar>
            <AvatarFallback className="bg-[#6349a3] text-white">MI</AvatarFallback>
          </Avatar>
          <ItemContent>
            <ItemTitle>Mira</ItemTitle>
            <ItemDescription>Brand designer</ItemDescription>
          </ItemContent>
          <Tooltip>
            <TooltipTrigger render={<Toggle aria-label="Mark as read" />}>
              <Check />
            </TooltipTrigger>
            <TooltipContent>Mark as read</TooltipContent>
          </Tooltip>
        </Item>
        <MessageScrollerProvider>
          <MessageScroller className="h-56">
            <MessageScrollerViewport>
              <MessageScrollerContent>
                <MessageScrollerItem>
                  <Message>
                    <MessageContent>
                      <Bubble variant="secondary">
                        <BubbleContent>Can we use the new mint for Bloom?</BubbleContent>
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
                          <BubbleContent>{line}</BubbleContent>
                        </Bubble>
                      </MessageContent>
                    </Message>
                  </MessageScrollerItem>
                ))}
              </MessageScrollerContent>
            </MessageScrollerViewport>
          </MessageScroller>
        </MessageScrollerProvider>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const line = String(new FormData(e.currentTarget).get('reply')).trim();
            if (line) {
              setSent([...sent, line]);
              e.currentTarget.reset();
            }
          }}
        >
          <InputGroup>
            <InputGroupInput aria-label="Reply" placeholder="Reply to Mira" name="reply" required />
            <InputGroupAddon align="inline-end">
              <InputGroupButton aria-label="Send reply" type="submit">
                <Send />
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </form>
        <Trace>
          <TraceLine>
            <TraceIcon>
              <Check />
            </TraceIcon>
            <TraceTitle>{sent.length ? 'Reply sent' : 'Palette uploaded'}</TraceTitle>
          </TraceLine>
        </Trace>
      </Card>
      <Card className="p-5">
        {vote ? (
          <p role="status">You chose {vote}</p>
        ) : (
          <Questionnaire
            onSubmit={(e) => {
              e.preventDefault();
              setVote(String(new FormData(e.currentTarget).get('palette')));
            }}
          >
            <QuestionnaireItem name="palette" required>
              <QuestionnaireTitle>Pick a palette</QuestionnaireTitle>
              <QuestionnaireChoices>
                {['Mint', 'Coral', 'Lilac'].map((color) => (
                  <QuestionnaireChoice key={color} value={color}>
                    {color}
                  </QuestionnaireChoice>
                ))}
              </QuestionnaireChoices>
            </QuestionnaireItem>
            <QuestionnaireActions>
              <QuestionnaireSubmit>Vote</QuestionnaireSubmit>
            </QuestionnaireActions>
          </Questionnaire>
        )}
      </Card>
    </div>
  );
}
