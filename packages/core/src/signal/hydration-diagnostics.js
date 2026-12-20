// Pure hydration mismatch diagnostics & tracked adoption session wrapper.
// Detects discrepancies between the first-frame `.baked` snapshot and the initial client render
// (element kind/customType mismatch, text mismatch, missing baked nodes, and unclaimed baked nodes)
// and emits a single actionable, deduplicated warning on finish without crashing the app.

import { createAdoptionSession } from './adoption.js';
import { TAG_ID, TAG_NAMES } from './style-keys.js';

const MAX_SNIPPET_LEN = 80;

export function formatHydrationTag(kind, customType = 0) {
  if (kind === TAG_ID.Custom || customType) return `custom(${customType})`;
  if (typeof kind === 'string') return `<${kind}>`;
  const name = TAG_NAMES[kind];
  return name ? `<${name}>` : `kind(${kind})`;
}

export function formatHydrationText(text) {
  const s = String(text ?? '');
  const clipped = s.length > MAX_SNIPPET_LEN ? `${s.slice(0, MAX_SNIPPET_LEN - 3)}...` : s;
  return JSON.stringify(clipped);
}

export function formatHydrationWarning(mismatches) {
  if (!mismatches || mismatches.length === 0) return null;
  const first = mismatches[0];
  if (mismatches.length === 1) {
    return `[BakeNative] Hydration mismatch: baked first frame differed from initial client render (${first}).`;
  }
  return `[BakeNative] Hydration mismatch: baked first frame differed from initial client render (${mismatches.length} differences; first: ${first}).`;
}

export function createHydrationDiagnostics(options = {}) {
  const mismatches = [];
  const seen = new Set();
  let reported = false;

  const warnFn =
    typeof options.warn === 'function'
      ? options.warn
      : (message) => {
          if (typeof console !== 'undefined' && typeof console.warn === 'function') {
            console.warn(message);
          }
        };

  const reportWarningFn =
    typeof options.reportWarning === 'function'
      ? options.reportWarning
      : (report) => {
          if (typeof globalThis !== 'undefined' && typeof globalThis.__bakeReportWarning === 'function') {
            globalThis.__bakeReportWarning(report);
          }
        };

  function add(description) {
    if (!description || seen.has(description)) return;
    seen.add(description);
    mismatches.push(description);
  }

  function recordKindMismatch(expectedKind, bakedKind, expectedCustomType = 0, bakedCustomType = 0) {
    const expected = formatHydrationTag(expectedKind, expectedCustomType);
    const baked = formatHydrationTag(bakedKind, bakedCustomType);
    add(`expected ${expected}, baked ${baked}`);
  }

  function recordTextMismatch(bakedText, clientText) {
    const baked = String(bakedText ?? '');
    const client = String(clientText ?? '');
    if (baked === client) return;
    add(`text mismatch: baked ${formatHydrationText(baked)} vs client ${formatHydrationText(client)}`);
  }

  function recordMissingBakedNode(expectedKind, expectedCustomType = 0) {
    const expected = formatHydrationTag(expectedKind, expectedCustomType);
    add(`missing baked node for client ${expected}`);
  }

  function recordMissingBakedText(clientText) {
    add(`missing baked node for client text ${formatHydrationText(clientText)}`);
  }

  function recordUnclaimedNodes(count) {
    if (!(count > 0)) return;
    add(`${count} unclaimed baked ${count === 1 ? 'node' : 'nodes'}`);
  }

  function finish() {
    if (reported || mismatches.length === 0) return null;
    reported = true;
    const message = formatHydrationWarning(mismatches);
    warnFn(message);
    reportWarningFn({ kind: 'warning', code: 'hydration-mismatch', message, stack: '' });
    return message;
  }

  return {
    mismatches,
    recordKindMismatch,
    recordTextMismatch,
    recordMissingBakedNode,
    recordMissingBakedText,
    recordUnclaimedNodes,
    finish,
  };
}

/**
 * Wraps the pure cursor-based `createAdoptionSession` with hydration mismatch tracking.
 * Preserves exact sibling ordering and node reuse behavior while reporting text, kind,
 * missing-node, and unclaimed-node mismatches once on `finish()`.
 */
export function createHydrationAdoptionSession(bn, rootHandle, children, options = {}) {
  const base = createAdoptionSession(bn, rootHandle, children);
  const diagnostics = createHydrationDiagnostics(options);
  const cursors = new Map([[rootHandle, { list: children, idx: 0 }]]);
  const adoptedTextEntries = [];
  const clientTextByHandle = new Map();

  function tryClaim(parentHandle, kind, customTypeId = 0, beforeHandle) {
    const cur = cursors.get(parentHandle);
    const candidate = cur?.list[cur.idx];
    const handle = base.tryClaim(parentHandle, kind, customTypeId, beforeHandle);
    if (handle) {
      if (cur && candidate) {
        cur.idx++;
        cursors.set(candidate.h, { list: candidate.children, idx: 0 });
        adoptedTextEntries.push({
          handle: candidate.h,
          bakedText: typeof candidate.text === 'string' ? candidate.text : '',
        });
      }
      return handle;
    }
    if (cur) {
      if (beforeHandle || !candidate) {
        diagnostics.recordMissingBakedNode(kind, customTypeId || 0);
      } else {
        diagnostics.recordKindMismatch(kind, candidate.kind, customTypeId || 0, candidate.customType || 0);
      }
    }
    return handle;
  }

  function recordText(handle, text) {
    if (!handle) return;
    clientTextByHandle.set(handle, String(text ?? ''));
  }

  function finish() {
    let unclaimedCount = 0;
    for (const { list, idx } of cursors.values()) {
      if (list.length > idx) unclaimedCount += list.length - idx;
    }
    const adoptedCount = base.finish();
    for (let i = 0; i < adoptedTextEntries.length; i++) {
      const entry = adoptedTextEntries[i];
      const clientText = clientTextByHandle.get(entry.handle) ?? '';
      if (entry.bakedText !== clientText) {
        diagnostics.recordTextMismatch(entry.bakedText, clientText);
      }
    }
    if (unclaimedCount > 0) {
      diagnostics.recordUnclaimedNodes(unclaimedCount);
    }
    diagnostics.finish();
    return adoptedCount;
  }

  return {
    tryClaim,
    nextUnclaimedHandle: base.nextUnclaimedHandle,
    recordText,
    finish,
  };
}
