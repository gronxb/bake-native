// What an agent may ask in the test server.
import type { ItemBody } from './timelines.ts';

export type AskKind = 'command' | 'long' | 'options' | 'project' | 'gone' | 'questions' | 'message';
type Ask = {
  readonly capability: 'live' | 'message' | 'not_resumable';
  readonly body: Extract<ItemBody, { type: 'approval_request' | 'user_input_request' }> extends infer Body
    ? Body extends unknown
      ? Omit<Body, 'requestId'>
      : never
    : never;
};

const PLACE = {
  id: 'place',
  header: 'Cache',
  question: 'Where should the product list be kept?',
  options: [
    { label: 'In memory', description: 'Fast, and empty after a restart' },
    { label: 'In Redis', description: 'Shared by all servers', value: 'redis' },
  ],
};

export const ASKS: Record<AskKind, Ask> = {
  command: {
    capability: 'live',
    body: {
      type: 'approval_request',
      requestKind: 'command',
      prompt: 'npm run migrate -- --name add_cache_key',
      reason: 'It writes to the database.',
    },
  },
  long: {
    capability: 'live',
    body: {
      type: 'approval_request',
      requestKind: 'command',
      // U+202E turns the text after it around; the card has to name it.
      prompt: `${Array.from({ length: 60 }, (_, line) => `echo step ${line + 1} >> log.txt`).join('\n')}\nrm -rf build \u202Etxt.exe`,
    },
  },
  options: {
    capability: 'live',
    body: {
      type: 'approval_request',
      requestKind: 'mcp-elicitation',
      appName: 'Calendar',
      prompt: 'Read the events of this week',
      options: [
        { decision: 'accept', label: 'Allow' },
        { decision: 'acceptAlways', label: 'Always allow', warning: 'Always covers every later thread.' },
        { decision: 'decline', label: 'Do not allow' },
      ],
    },
  },
  // The real server offers one "always" at most: for its own tools it is the one for the project.
  project: {
    capability: 'live',
    body: {
      type: 'approval_request',
      requestKind: 'mcp-elicitation',
      prompt: 'Start a preview of the shop',
      options: [
        { decision: 'accept', label: 'Allow' },
        { decision: 'acceptAlways', label: 'Always allow in this project', scope: 'project' },
        { decision: 'decline', label: 'Do not allow' },
      ],
    },
  },
  gone: {
    capability: 'not_resumable',
    body: { type: 'approval_request', requestKind: 'file-change', prompt: 'src/cache.ts' },
  },
  questions: {
    capability: 'live',
    body: {
      type: 'user_input_request',
      questions: [
        PLACE,
        {
          id: 'parts',
          header: 'Parts',
          question: 'Which pages should use it?',
          multiSelect: true,
          required: true,
          options: [
            { label: 'Home', description: 'Home' },
            { label: 'Search', description: 'Search' },
            { label: 'Basket', description: 'Basket' },
          ],
        },
      ],
    },
  },
  message: {
    capability: 'message',
    body: { type: 'user_input_request', responseMode: 'message', questions: [PLACE] },
  },
};
