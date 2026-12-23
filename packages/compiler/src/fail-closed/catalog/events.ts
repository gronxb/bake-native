import { type FailClosedRuleSpec, SUPPORT_DOCS } from './spec.ts';
import { SUPPORT } from '../support.ts';

/** Events & Listeners. */
export const EVENT_RULES: readonly FailClosedRuleSpec[] = [
  {
    id: 'document-event',
    category: 'events',
    severity: 'error',
    summary: 'Allow only visibilitychange on document.addEventListener()',
    why: 'The native document shim dispatches only `visibilitychange`.',
    fix: 'Use `onPressOutside` for outside taps and `onRequestClose` for Back or Escape, or listen on a component ref.',
    docs: `${SUPPORT_DOCS}#event-handlers`,
    allowlist: () => SUPPORT.globals?.eventsByApi?.document ?? [],
  },
  {
    id: 'api-event-unsupported',
    category: 'events',
    severity: 'error',
    summary: 'Allow only supported event types on WebSocket, FileReader, Worker, and AbortSignal',
    why: 'Each native Web API implementation only dispatches its documented event types; any other listener never fires.',
    fix: 'Listen for one of the API’s supported event types.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
  {
    id: 'event-signal-handle',
    category: 'events',
    severity: 'error',
    summary: 'Disallow passing a signal handle directly as an event handler',
    why: 'Event handlers must be callable functions, not reactive signal handles.',
    fix: 'Wrap the read in an arrow function: `onClick={(e) => handler$.get()(e)}`.',
    docs: `${SUPPORT_DOCS}#event-handlers`,
  },
];
