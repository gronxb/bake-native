import { describe, expect, test } from 'vitest';
import { RUNTIME_PROVIDES, SUPPORT } from '@bake-native/compiler';
import { eventSenders, listedWithoutSender, NATIVE_TARGETS, sentByCore, sentByHost } from './native-event-senders.ts';

type Entry = { event: string; targets?: string[]; elements?: string[]; why?: string; instead?: string };
const listed: Record<string, Entry> = SUPPORT.events.supported;
const senders = eventSenders();
const native = (entry: Entry) => NATIVE_TARGETS.filter((target) => (entry.targets ?? NATIVE_TARGETS).includes(target));

// Entries that are still wrong, or cannot be right on that target, and are no build error. This list
// only gets shorter: a new event needs a sender, or `"targets": ["web"]` with a `why`.
const NO_VIDEO = 'the desktop host has no video player, so <bake-view-video> draws nothing there';
const KNOWN: Record<string, { targets: string[]; reason: string }> = {
  onPointerCancel: {
    targets: ['mac', 'windows'],
    reason: 'the desktop host never cancels a mouse press; shared drag code sets it next to onPointerUp',
  },
  onLoadedMetadata: { targets: ['mac', 'windows'], reason: NO_VIDEO },
  onPlay: { targets: ['mac', 'windows'], reason: NO_VIDEO },
  onPause: { targets: ['mac', 'windows'], reason: NO_VIDEO },
  onEnded: { targets: ['mac', 'windows'], reason: NO_VIDEO },
  onTimeUpdate: { targets: ['mac', 'windows'], reason: NO_VIDEO },
};
const known = Object.entries(KNOWN).flatMap(([handler, { targets }]) => targets.map((t) => `${handler} on ${t}`));

describe('the support list and the events that native code sends', () => {
  test('every event listed for a native target has a sender there', () => {
    expect(listedWithoutSender(listed, senders).sort()).toEqual([...known].sort());
    expect(known.length, 'only ever lower this number').toBe(12);
  });

  test('an event without a sender is found', () => {
    const planted = { ...listed, onPlanted: { event: 'planted', targets: ['android', 'web'] } };
    expect(listedWithoutSender(planted, senders).filter((entry) => !known.includes(entry))).toEqual([
      'onPlanted on android',
    ]);
  });

  test('an event refused on native has no sender on any host, and names one that works', () => {
    const refused = Object.entries(listed).filter(([, entry]) => entry.why);
    expect(refused.map(([handler]) => handler).sort()).toEqual([
      'onAnimationIteration',
      'onAnimationStart',
      'onCancel',
      'onContextMenu',
      'onGotPointerCapture',
      'onLostPointerCapture',
      'onToggle',
      'onTransitionCancel',
      'onTransitionRun',
      'onTransitionStart',
    ]);
    for (const [handler, entry] of refused) {
      expect(entry.targets, handler).toEqual(['web']);
      expect(entry.instead, handler).toBeTruthy();
      const sentOn = NATIVE_TARGETS.filter((target) => senders[target].has(entry.event));
      expect(sentOn, handler).toEqual([]);
    }
  });

  test('no replacement names an event that native code does not send', () => {
    const rows = [
      ...Object.entries(listed),
      ...Object.entries<Entry>(SUPPORT.events.unsupported),
      ...Object.entries<Entry>(SUPPORT.events.unsupportedPrefixes),
    ];
    for (const [handler, { instead }] of rows)
      for (const [name] of (instead ?? '').matchAll(/\bon[A-Z]\w+/g))
        if (listed[name]) expect(native(listed[name]), `${handler}: ${instead}`).not.toEqual([]);
  });

  test('addEventListener and the runtime contract name only events that native code sends', () => {
    const unsent = (events: string[]) => events.filter((e) => !NATIVE_TARGETS.some((t) => senders[t].has(e)));
    expect(unsent(SUPPORT.element.events)).toEqual([]);
    expect(unsent(RUNTIME_PROVIDES.events)).toEqual([]);
  });
});

describe('reading the senders', () => {
  test('desktop key events require both the host phase and the matching JSI dispatch', () => {
    const bridge = 'flags = bridge.dispatchEvent(node, event->down ? "keydown" : "keyup", code, nullptr, event);';
    const press = 'rt.dispatch_key_event(target, KeyEvent { key, down: true, ..Default::default() });';
    const release = press.replace('true', 'false');
    expect([...sentByHost(press, bridge)]).toEqual(['keydown']);
    expect([...sentByHost(release, bridge)]).toEqual(['keyup']);
    expect([...sentByHost(press, bridge.replace('keydown', 'planted'))]).toEqual(['planted']);
    expect([...sentByHost(press, '// ' + bridge)]).toEqual([]);
    expect([...sentByHost('// ' + release, bridge)]).toEqual([]);
  });

  test('a host source: calls, names chosen first, constants, and what is not an event of a node', () => {
    const kotlin = `
      val evType = when (ev.actionMasked) {
          MotionEvent.ACTION_MOVE -> "pointermove"
          else -> return
      }
      // onDispatchEvent(nodePtr, "comment", 0.0, null)
      onDispatchEvent(
          nodePtr,
          "change",
          0.0,
          "a ) in a string",
      )
      if (button.style == "cancel") close()
    `;
    const swift = `
      let eventName = switch phase {
      case .start: "compositionstart"
      case .end: "compositionend"
      }
      self?.onDispatchEvent?(node, "press", 0, nil)
      "pointerover".withCString { t in run(t) }
    `;
    const rust = `
      const TAB_SELECT_EVENT: &str = "tabselect";
      let ev_type = if c.is_animation { "animationend" } else { "transitionend" };
      self.dispatch_action("toggle", None);
      rt.dispatch_host_event("appstate", &payload);
      #[cfg(test)]
      mod tests {
          fn t() { rt.dispatch_event(node, "planted", 0.0, None); }
      }
    `;
    expect([...sentByHost(kotlin)].sort()).toEqual(['change', 'pointermove']);
    expect([...sentByHost(swift)].sort()).toEqual(['compositionend', 'compositionstart', 'pointerover', 'press']);
    expect([...sentByHost(rust)].sort()).toEqual(['animationend', 'tabselect', 'transitionend']);
  });

  test('the core: its own events, and the names it adds to a host event', () => {
    const events = `
      if (type === 'press') matchTypes.push('click');
      if (type === 'dismiss') {
        if (rec.isSheet) {
          matchTypes.push('close');
        }
      }
      if (type === 'toggle') { flush(); }
      send(prev, 'pointerout', next);
    `;
    expect(sentByCore(events, "rec.listeners?.get('layout')")).toEqual({
      own: new Set(['pointerout', 'layout']),
      from: [
        ['press', 'click'],
        ['dismiss', 'close'],
      ],
    });
  });
});
