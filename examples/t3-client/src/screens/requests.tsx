import { ScrollView } from '@bake-native/react';
import type { Requests as ThreadRequests } from '../connection/requests.ts';
import type { Approval, Question, QuestionSet } from '../state/requests.ts';
import { useStore } from '../state/use-store.ts';
import { Button, Field } from './ui.tsx';

/** What the agent waits for, over the message field. */
export function Requests({ requests }: { requests: ThreadRequests }) {
  const { current, waiting, replying, problem } = useStore(requests.state);
  if (!current) return null;
  return (
    <view className="w-full max-w-3xl shrink self-center px-4 py-3">
      <view
        role="group"
        accessibilityLabel={current.kind === 'approval' ? 'Approval needed' : 'The agent asks'}
        className="max-h-[420px] shrink gap-3 rounded-xl border border-solid border-warn bg-side p-4"
      >
        {current.kind === 'approval' ? (
          <ApprovalCard approval={current} busy={replying} requests={requests} />
        ) : (
          <QuestionCard key={current.id} set={current} busy={replying} requests={requests} />
        )}
        {current.open ? null : (
          <text className="text-sm text-soft">
            The agent no longer waits for this reply. Stop the work or send a message to go on.
          </text>
        )}
        {problem ? (
          <text accessibilityRole="alert" className="text-sm text-bad">
            {problem}
          </text>
        ) : null}
        {waiting > 0 ? <text className="text-xs text-soft">{`${waiting} more after this`}</text> : null}
      </view>
    </view>
  );
}

function ApprovalCard(props: { approval: Approval; busy: boolean; requests: ThreadRequests }) {
  const { approval } = props;
  return (
    <>
      <text accessibilityRole="heading" aria-level={2} className="text-base font-semibold text-ink">
        {approval.title}
      </text>
      {approval.text.length > 0 ? (
        <ScrollView className="max-h-40 shrink rounded-lg bg-raised px-3 py-2">
          <ApprovalText parts={approval.text} />
          {approval.hidden > 0 ? (
            <>
              <text className="py-2 text-xs text-warn">{`${approval.hidden} characters are not shown here. The text ends with:`}</text>
              <ApprovalText parts={approval.end} />
            </>
          ) : null}
        </ScrollView>
      ) : null}
      {approval.scrolls ? (
        <text className="text-xs text-warn">There is more text. Scroll to read all of it.</text>
      ) : null}
      {approval.notes.map((note) => (
        <text key={note} className="text-sm text-warn">
          {note}
        </text>
      ))}
      <view className="flex-row flex-wrap gap-2">
        {approval.choices.map((choice) => (
          <Button
            key={choice.decision}
            label={choice.label}
            quiet={choice.decision !== 'accept'}
            disabled={props.busy || !approval.open}
            onPress={() => void props.requests.decide(approval.id, choice.decision)}
          />
        ))}
      </view>
    </>
  );
}

function ApprovalText({ parts }: { parts: Approval['text'] }) {
  return (
    <text className="font-mono text-sm leading-5 text-ink">
      {parts.map((part, index) =>
        part.named ? (
          <text key={index} className="text-warn">
            {part.text}
          </text>
        ) : (
          part.text
        ),
      )}
    </text>
  );
}

function QuestionCard({ set, busy, requests }: { set: QuestionSet; busy: boolean; requests: ThreadRequests }) {
  const locked = busy || !set.open;
  return (
    <>
      <ScrollView className="shrink">
        <view className="gap-5">
          {set.questions.map((question) => (
            <QuestionFields key={question.id} set={set} question={question} locked={locked} requests={requests} />
          ))}
        </view>
      </ScrollView>
      <view className="flex-row gap-2">
        <Button label="Answer" disabled={locked || !set.complete} onPress={() => void requests.answer(set.id)} />
        {set.dismissible ? (
          <Button quiet label="Skip" disabled={locked} onPress={() => void requests.dismiss(set.id)} />
        ) : null}
      </view>
    </>
  );
}

function QuestionFields(props: { set: QuestionSet; question: Question; locked: boolean; requests: ThreadRequests }) {
  const { set, question, locked, requests } = props;
  return (
    <view className="gap-2">
      {question.header ? <text className="text-xs font-semibold text-soft">{question.header}</text> : null}
      <text className="text-base text-ink">{question.text}</text>
      {question.multiple ? <text className="text-xs text-soft">Choose all that fit</text> : null}
      <view role={question.multiple ? 'group' : 'radiogroup'} accessibilityLabel={question.text} className="gap-1">
        {question.options.map((option) => (
          <pressable
            key={option.value}
            accessibilityRole={question.multiple ? 'checkbox' : 'radio'}
            accessibilityLabel={option.description ? `${option.label}, ${option.description}` : option.label}
            aria-checked={option.selected}
            disabled={locked}
            onPress={() => requests.choose(set.id, question.id, option.value)}
            className={`min-h-11 flex-row items-center gap-3 rounded-lg border border-solid px-3 py-2 active:bg-raised ${option.selected ? 'border-accent bg-raised' : 'border-line bg-page'}`}
          >
            <view className="min-w-0 flex-1">
              <text className="text-base text-ink">{option.label}</text>
              {option.description ? <text className="text-sm text-soft">{option.description}</text> : null}
            </view>
            {option.selected ? <text className="text-base font-semibold text-accent">✓</text> : null}
          </pressable>
        ))}
      </view>
      {question.own === null ? null : (
        <Field
          label={question.options.length > 0 ? 'Or in your own words' : 'Your answer'}
          autoCapitalize="sentences"
          editable={!locked}
          value={question.own}
          onChangeText={(text) => requests.write(set.id, question.id, text)}
        />
      )}
    </view>
  );
}
