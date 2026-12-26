// What a command from the thread list changes in the thread, as the list shows it.
import type { OrchestrationV2Command } from '@t3tools/contracts/orchestrationV2';
import * as DateTime from 'effect/DateTime';
import type { ThreadFields } from './conversations.ts';

/** The changed fields, or null for a command that is not one of the thread list. */
export function threadChange(command: OrchestrationV2Command, now: DateTime.Utc): ThreadFields | null {
  switch (command.type) {
    case 'thread.pin':
      return { pinnedAt: now, ...(command.orderKey ? { pinOrderKey: command.orderKey } : {}) };
    case 'thread.unpin':
      return { pinnedAt: null, pinOrderKey: null };
    case 'thread.settle':
      return { settledOverride: 'settled', settledAt: command.settledAt ?? now, pinnedAt: null, pinOrderKey: null };
    case 'thread.unsettle':
      return { settledOverride: 'active', settledAt: null, unsettledAt: now };
    case 'thread.snooze':
      return { snoozedUntil: DateTime.makeUnsafe(command.snoozedUntil), snoozedAt: now };
    case 'thread.unsnooze':
      return { snoozedUntil: null, snoozedAt: null };
    case 'thread.visit':
      return { lastVisitedAt: DateTime.makeUnsafe(command.visitedAt) };
    case 'thread.mark-unread':
      return { lastVisitedAt: null };
    case 'thread.metadata.update':
      return command.title ? { title: command.title } : null;
    default:
      return null;
  }
}
