/** @jsxImportSource @bake-native/react */
import { BackHandler, Overlay, Pressable, Text, View } from '@bake-native/react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import './styles.css';

// The React version of tests/a11y-overlays (src/App.tsrx): overlay semantics & interaction
// accessibility on one screen, every role, state, focus trap, roving focus and live-region
// contract here reads the same in Chromium's accessibility tree and on each native host.
const WEB = import.meta.env.BAKE_TARGET === 'web';
const SIZES = ['Small', 'Medium', 'Large'];
const PLANS = [
  { id: 'Free', disabled: false },
  { id: 'Pro', disabled: false },
  { id: 'Legacy', disabled: true },
  { id: 'Enterprise', disabled: false },
];
const TABS = [
  { id: 'Overview', panel: 'Overview panel', disabled: false },
  { id: 'Activity', panel: 'Activity panel', disabled: false },
  { id: 'Archived', panel: 'Archived panel', disabled: true },
  { id: 'Settings', panel: 'Settings panel', disabled: false },
];
const MENU_ITEMS = [
  { id: 'Copy', disabled: false },
  { id: 'Paste', disabled: false },
  { id: 'Delete', disabled: true },
];
const FRUITS = ['Apple', 'Pear', 'Plum'];

function nextRovingId(
  items: readonly { id: string; disabled: boolean }[],
  currentId: string,
  key: string,
  horizontal: boolean,
): string | null {
  const enabled = items.filter((item) => !item.disabled).map((item) => item.id);
  if (!enabled.length) return null;
  const idx = enabled.indexOf(currentId);
  const nextKeys = horizontal ? ['ArrowRight', 'ArrowDown'] : ['ArrowDown'];
  const prevKeys = horizontal ? ['ArrowLeft', 'ArrowUp'] : ['ArrowUp'];
  if (key === 'Home') return enabled[0];
  if (key === 'End') return enabled[enabled.length - 1];
  if (nextKeys.includes(key)) return enabled[(idx + 1) % enabled.length];
  if (prevKeys.includes(key)) return enabled[(idx <= 0 ? enabled.length : idx) - 1];
  return null;
}

export default function App() {
  // Focusable host Views expose refs, tab order and ARIA relationships on both renderers.
  const activateButton = (e: KeyboardEvent<HTMLElement>) => {
    if (!WEB || e.defaultPrevented || (e.key !== 'Enter' && e.key !== ' ')) return;
    const node = e.target as HTMLElement;
    if (
      !node?.matches?.('[role="button"], [role="tab"], [role="radio"]') ||
      node.getAttribute('aria-disabled') === 'true'
    )
      return;
    e.preventDefault();
    node.click();
  };
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState('none');
  const [status, setStatus] = useState('Ready');
  const [size, setSize] = useState('Medium');
  const [plan, setPlan] = useState('Free');
  const [menu, setMenu] = useState(false);
  const [details, setDetails] = useState(false);
  const [notify, setNotify] = useState(false);
  const [compact, setCompact] = useState(false);
  const [tab, setTab] = useState('Overview');
  const [active, setActive] = useState(0);
  const [day, setDay] = useState(0);
  const content = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const menuTrigger = useRef<HTMLElement>(null);
  const menuItemRefs = useRef<Record<string, HTMLElement | null>>({});
  const planRefs = useRef<Record<string, HTMLElement | null>>({});
  const tabRefs = useRef<Record<string, HTMLElement | null>>({});

  // Web-only modal focus scope (native bake-core owns aria-modal auto-focus, Tab trap & restore).
  // Uses useEffect (not useLayoutEffect) so React DOM finishes unmounting the overlay before
  // cleanup restores focus and dispatches React's synthetic onFocus on the trigger.
  useEffect(() => {
    if (!WEB || !open) return undefined;
    const back =
      document.activeElement && document.activeElement !== document.body
        ? (document.activeElement as HTMLElement)
        : trigger.current;
    content.current?.querySelector<HTMLElement>('[role="button"]:not([aria-disabled="true"])')?.focus();
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Tab' || !content.current) return;
      const buttons = [...content.current.querySelectorAll<HTMLElement>('[role="button"]:not([aria-disabled="true"])')];
      if (!buttons.length) return;
      const idx = buttons.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      const next = e.shiftKey ? buttons[(idx <= 0 ? buttons.length : idx) - 1] : buttons[(idx + 1) % buttons.length];
      next?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      back?.focus?.();
    };
  }, [open]);

  // BackHandler for modal dialog (Escape on web/desktop, Back on Android).
  useEffect(() => {
    if (!open) return undefined;
    return BackHandler.addEventListener('hardwareBackPress', () => {
      setOpen(false);
      setStatus('Dialog dismissed');
      return true;
    }).remove;
  }, [open]);

  // Menu focus entry, restoration on close, and BackHandler dismissal.
  useEffect(() => {
    if (!menu) return undefined;
    menuItemRefs.current.Copy?.focus?.();
    return () => {
      menuTrigger.current?.focus?.();
    };
  }, [menu]);

  useEffect(() => {
    if (!menu) return undefined;
    return BackHandler.addEventListener('hardwareBackPress', () => {
      setMenu(false);
      setStatus('Menu dismissed');
      return true;
    }).remove;
  }, [menu]);

  const chooseMenuItem = (id: string) => {
    setMenu(false);
    setStatus('Action: ' + id);
  };

  const toggleDetails = () => {
    const next = !details;
    setDetails(next);
    setStatus(next ? 'Details: expanded' : 'Details: collapsed');
  };

  const toggleNotify = () => {
    const next = !notify;
    setNotify(next);
    setStatus(next ? 'Notifications: on' : 'Notifications: off');
  };

  const toggleCompact = () => {
    const next = !compact;
    setCompact(next);
    setStatus(next ? 'Compact view: on' : 'Compact view: off');
  };

  const selectPlan = (id: string, moveFocus: boolean) => {
    setPlan(id);
    setStatus('Plan: ' + id);
    if (moveFocus) planRefs.current[id]?.focus?.();
  };

  const selectTab = (id: string, moveFocus: boolean) => {
    setTab(id);
    setStatus('Tab: ' + id);
    if (moveFocus) tabRefs.current[id]?.focus?.();
  };

  const onMenuKeyDown = (itemId: string, e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      chooseMenuItem(itemId);
      return;
    }
    const next = nextRovingId(MENU_ITEMS, itemId, e.key, false);
    if (next) {
      e.preventDefault();
      menuItemRefs.current[next]?.focus?.();
    }
  };

  const onPlanKeyDown = (planId: string, e: KeyboardEvent<HTMLElement>) => {
    const next = nextRovingId(PLANS, planId, e.key, true);
    if (next) {
      e.preventDefault();
      selectPlan(next, true);
    }
  };

  const onTabKeyDown = (tabId: string, e: KeyboardEvent<HTMLElement>) => {
    const next = nextRovingId(TABS, tabId, e.key, true);
    if (next) {
      e.preventDefault();
      selectTab(next, true);
    }
  };

  const [stackOpen, setStackOpen] = useState(false);
  const [stage, setStage] = useState(0);
  const [outside, setOutside] = useState(0);
  const [target, setTarget] = useState('Ready to tap');
  const [scrolled, setScrolled] = useState(false);
  const [clipOpen, setClipOpen] = useState(false);
  const [fadeOpen, setFadeOpen] = useState(false);
  const [clipDark, setClipDark] = useState(false);
  const [clipPicked, setClipPicked] = useState('Clip ready');
  const activeTabPanel = TABS.find((t) => t.id === tab)?.panel ?? 'Overview panel';

  return (
    <>
      <bake-container className={clipDark ? 'page page-dark' : 'page'} onKeyDown={activateButton}>
        <pressable testID="stack-open" className="stack-action" onPress={() => setStackOpen(true)}>
          <text style={{ fontSize: 14 }}>Open stack</text>
        </pressable>
        <modal
          visible={stackOpen}
          level={3}
          onRequestClose={() => setStackOpen(false)}
          backdropColor="#164c90"
          onPressOutside={() => setOutside(outside + 1)}
          style={{ alignItems: 'center', justifyContent: 'center' }}
        >
          <view style={{ width: 220, backgroundColor: 'white', padding: 12, gap: 10 }}>
            <text testID="stack-count" style={{ fontSize: 14 }}>
              {'Outside ' + outside}
            </text>
            <pressable testID="stack-next" className="stack-action" onPress={() => setStage(stage + 1)}>
              <text style={{ fontSize: 14 }}>{stage === 0 ? 'Show lower' : 'Tie levels'}</text>
            </pressable>
            <scroll-view testID="stack-scroll" style={{ height: 90, flexGrow: 0 }} onScroll={() => setScrolled(true)}>
              <view style={{ height: 320, flexShrink: 0, backgroundColor: '#164c90' }}>
                <text style={{ color: 'white', fontSize: 14 }}>Inner content</text>
              </view>
            </scroll-view>
            <text style={{ fontSize: 14 }}>{scrolled ? 'Inner scrolled' : 'Inner ready'}</text>
            <view style={{ position: 'relative', width: 192, height: 40 }}>
              <pressable
                testID="hit-right"
                style={{
                  position: 'absolute',
                  left: 96,
                  width: 96,
                  height: 40,
                  zIndex: 1,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: '#dcfce7',
                }}
                onPress={() => setTarget('Right pressed')}
              >
                <text style={{ fontSize: 14 }}>Right</text>
              </pressable>
              <pressable
                testID="hit-left"
                style={{
                  position: 'absolute',
                  left: 0,
                  width: 96,
                  height: 40,
                  zIndex: 2,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: '#dbeafe',
                }}
                onPress={() => setTarget('Left pressed')}
              >
                <text style={{ fontSize: 14 }}>Left</text>
              </pressable>
              <pressable
                style={{ position: 'absolute', left: 0, width: 192, height: 40 }}
                onPress={() => setTarget('Behind pressed')}
              />
            </view>
            <text testID="hit-result" style={{ fontSize: 14 }}>
              {target}
            </text>
            <pressable testID="stack-close" className="stack-action" onPress={() => setStackOpen(false)}>
              <text style={{ fontSize: 14 }}>Close stack</text>
            </pressable>
          </view>
        </modal>
        <modal
          visible={stage > 0}
          onRequestClose={() => setStage(0)}
          level={stage === 1 ? 2 : 3}
          backdropColor="#903016"
          style={{ alignItems: 'center', justifyContent: 'center' }}
        >
          <pressable testID="stack-detach" className="stack-action" style={{ padding: 24 }} onPress={() => setStage(0)}>
            <text style={{ fontSize: 14 }}>Detach layer</text>
          </pressable>
        </modal>
        <Overlay visible={stackOpen} level={4}>
          <View style={{ position: 'absolute', top: 40, left: 12, backgroundColor: 'white' }}>
            <Text style={{ fontSize: 14 }}>Floating layer</Text>
          </View>
        </Overlay>
        <View className="clip-menu-row">
          <View className="clip-menu-host" testID="clip-menu-host">
            <Pressable testID="clip-menu-open" className="b" onPress={() => setClipOpen(true)}>
              <Text style={{ fontSize: 14 }}>Open clipped menu</Text>
            </Pressable>
            <Overlay visible={clipOpen} level={1}>
              <View className="clip-menu-card" testID="clip-menu-card">
                <Text style={{ color: 'white', fontSize: 14 }}>Anchored menu header</Text>
                <Pressable
                  testID="clip-menu-item"
                  className="clip-menu-btn"
                  onPress={() => {
                    setClipPicked('Clipped action picked');
                    setClipOpen(false);
                  }}
                >
                  <Text style={{ fontSize: 14 }}>Clipped menu action</Text>
                </Pressable>
              </View>
            </Overlay>
          </View>
          <Text style={{ fontSize: 14 }} testID="clip-menu-result">
            {clipPicked}
          </Text>
          <Pressable testID="clip-theme-toggle" className="b" onPress={() => setClipDark(!clipDark)}>
            <Text style={{ fontSize: 14 }}>{clipDark ? 'Dark' : 'Light'}</Text>
          </Pressable>
        </View>
        <Overlay visible={clipOpen} level={2} backdropColor="rgba(0, 0, 0, 0.15)">
          <View className="clip-upper-chip" testID="clip-upper-chip">
            <Text style={{ fontSize: 14 }}>Upper backdrop chip</Text>
          </View>
        </Overlay>
        <View className="meta">
          <Text style={{ fontSize: 14 }} testID="focus-line">
            {'focus: ' + focus}
          </Text>
          <bake-container role="status" aria-live="polite" data-testid="live-status">
            {status}
          </bake-container>
        </View>
        <View className="row">
          <bake-container
            className="b"
            ref={trigger}
            aria-haspopup="dialog"
            onFocus={() => setFocus('Open dialog')}
            onClick={() => setOpen(true)}
            role="button"
            tabIndex={0}
          >
            <Text style={{ fontSize: 14 }}>Open dialog</Text>
          </bake-container>
          <bake-container
            className="b"
            ref={menuTrigger}
            aria-haspopup="menu"
            aria-expanded={menu ? 'true' : 'false'}
            aria-controls="actions"
            onFocus={() => setFocus('Actions')}
            onClick={() => setMenu(!menu)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && !menu) {
                e.preventDefault();
                setMenu(true);
              }
            }}
            role="button"
            tabIndex={0}
          >
            <Text style={{ fontSize: 14 }}>Actions</Text>
          </bake-container>
          <bake-container
            className="b"
            aria-expanded={details ? 'true' : 'false'}
            aria-controls="details-panel"
            onFocus={() => setFocus('Details')}
            onClick={toggleDetails}
            role="button"
            tabIndex={0}
          >
            <Text style={{ fontSize: 14 }}>Details</Text>
          </bake-container>
          <View className="fade-host">
            <Pressable testID="fade-open" className="b" onPress={() => setFadeOpen(!fadeOpen)}>
              <Text style={{ fontSize: 14 }}>Fade</Text>
            </Pressable>
            <Overlay visible={fadeOpen}>
              <View className="fade-card" testID="fade-card">
                <Text style={{ fontSize: 14 }}>In a faded parent</Text>
              </View>
            </Overlay>
          </View>
        </View>
        <Overlay visible={fadeOpen}>
          <View className="fade-card fade-same" testID="fade-same">
            <Text style={{ fontSize: 14 }}>In the page</Text>
          </View>
        </Overlay>
        {details && (
          <View className="panel" nativeID="details-panel" role="region" accessibilityLabel="Details">
            Keyboard and overlay details
          </View>
        )}
        {menu && (
          <View className="menu" role="menu" nativeID="actions" accessibilityLabel="Actions">
            {MENU_ITEMS.map((m) => (
              <bake-container
                className={m.disabled ? 'item aria-disabled' : 'item'}
                key={m.id}
                role="menuitem"
                tabIndex={-1}
                aria-disabled={m.disabled ? 'true' : undefined}
                ref={(el) => {
                  menuItemRefs.current[m.id] = el;
                }}
                onFocus={m.disabled ? undefined : () => setFocus(m.id)}
                onClick={m.disabled ? undefined : () => chooseMenuItem(m.id)}
                onKeyDown={m.disabled ? undefined : (e) => onMenuKeyDown(m.id, e)}
              >
                {m.id}
              </bake-container>
            ))}
          </View>
        )}
        <View className="row" role="group" accessibilityLabel="Size">
          {SIZES.map((s) => (
            <Pressable
              className="radio"
              key={s}
              accessibilityLabel={s}
              accessibilityRole="radio"
              accessibilityState={{ checked: size === s }}
              onPress={() => {
                setSize(s);
                setStatus('Size: ' + s);
              }}
            >
              <View className={size === s ? 'radio-dot radio-dot-on' : 'radio-dot'} aria-hidden="true">
                <View className={size === s ? 'radio-core radio-core-on' : 'radio-core'} />
              </View>
              <Text style={{ fontSize: 14 }}>{s}</Text>
            </Pressable>
          ))}
        </View>
        <View className="row" role="radiogroup" accessibilityLabel="Plan">
          {PLANS.map((p) => (
            <bake-container
              className={
                p.disabled ? 'aria-radio aria-disabled' : plan === p.id ? 'aria-radio aria-radio-on' : 'aria-radio'
              }
              key={p.id}
              role="radio"
              tabIndex={!p.disabled && plan === p.id ? 0 : -1}
              aria-checked={plan === p.id ? 'true' : 'false'}
              aria-disabled={p.disabled ? 'true' : undefined}
              ref={(el) => {
                planRefs.current[p.id] = el;
              }}
              onFocus={p.disabled ? undefined : () => setFocus(p.id)}
              onClick={p.disabled ? undefined : () => selectPlan(p.id, false)}
              onKeyDown={p.disabled ? undefined : (e) => onPlanKeyDown(p.id, e)}
            >
              {p.id}
            </bake-container>
          ))}
        </View>
        <View className="row">
          <bake-container
            className={notify ? 'toggle toggle-on' : 'toggle'}
            role="checkbox"
            tabIndex={0}
            aria-checked={notify ? 'true' : 'false'}
            onFocus={() => setFocus('Notifications')}
            onClick={toggleNotify}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                toggleNotify();
              }
            }}
          >
            Notifications
          </bake-container>
          <bake-container
            className={compact ? 'toggle toggle-on' : 'toggle'}
            role="switch"
            tabIndex={0}
            aria-checked={compact ? 'true' : 'false'}
            onFocus={() => setFocus('Compact view')}
            onClick={toggleCompact}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                toggleCompact();
              }
            }}
          >
            Compact view
          </bake-container>
        </View>
        <View className="tabs">
          <View className="row" role="tablist" accessibilityLabel="Sections">
            {TABS.map((t) => (
              <bake-container
                className={t.disabled ? 'tab aria-disabled' : tab === t.id ? 'tab tab-on' : 'tab'}
                key={t.id}
                role="tab"
                tabIndex={!t.disabled && tab === t.id ? 0 : -1}
                aria-selected={tab === t.id ? 'true' : 'false'}
                aria-disabled={t.disabled ? 'true' : undefined}
                ref={(el) => {
                  tabRefs.current[t.id] = el;
                }}
                onFocus={t.disabled ? undefined : () => setFocus(t.id)}
                onClick={t.disabled ? undefined : () => selectTab(t.id, false)}
                onKeyDown={t.disabled ? undefined : (e) => onTabKeyDown(t.id, e)}
              >
                <Text style={{ fontSize: 14 }}>{t.id}</Text>
              </bake-container>
            ))}
          </View>
          <View className="panel" role="tabpanel">
            {activeTabPanel}
          </View>
        </View>
        <bake-container
          role="listbox"
          aria-label="Fruit"
          tabIndex={0}
          aria-activedescendant={'fruit-' + active}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              const next = Math.min(active + 1, 2);
              setActive(next);
              setStatus('Fruit: ' + FRUITS[next]);
            }
            if (e.key === 'ArrowUp') {
              const next = Math.max(active - 1, 0);
              setActive(next);
              setStatus('Fruit: ' + FRUITS[next]);
            }
          }}
        >
          {FRUITS.map((f, i) => (
            <bake-container
              className={i === active ? 'opt opt-on' : 'opt'}
              key={f}
              role="option"
              id={'fruit-' + i}
              aria-selected={i === active ? 'true' : 'false'}
              onClick={() => {
                setActive(i);
                setStatus('Fruit: ' + f);
              }}
            >
              {f}
            </bake-container>
          ))}
        </bake-container>
        <View className="table" role="table" accessibilityLabel="People">
          <View className="tr" role="row">
            <Text className="cell" style={{ fontSize: 14 }} role="columnheader">
              Name
            </Text>
            <Text className="cell" style={{ fontSize: 14 }} role="columnheader">
              Role
            </Text>
          </View>
          <View className="tr" role="row">
            <Text className="cell" style={{ fontSize: 14 }} role="cell">
              Kai
            </Text>
            <Text className="cell" style={{ fontSize: 14 }} role="cell">
              Owner
            </Text>
          </View>
        </View>
        <Text style={{ fontSize: 14 }} testID="picked-line">
          {'picked: ' + (day ? 'November ' + day : 'none')}
        </Text>
        <View className="cal" role="grid" accessibilityLabel="November 2026">
          <View className="tr7" role="row">
            <Text className="cell" style={{ fontSize: 14 }} role="columnheader" accessibilityLabel="Sunday">
              Su
            </Text>
            <Text className="cell" style={{ fontSize: 14 }} role="columnheader" accessibilityLabel="Monday">
              Mo
            </Text>
            <Text className="cell" style={{ fontSize: 14 }} role="columnheader" accessibilityLabel="Tuesday">
              Tu
            </Text>
          </View>
          <View className="tr7" role="row">
            <View className="day" role="gridcell"></View>
            <View className="day" role="gridcell" aria-selected={day === 1 ? 'true' : 'false'}>
              <Pressable
                className="b"
                accessibilityLabel="November 1"
                onPress={() => {
                  setDay(1);
                  setStatus('Picked: November 1');
                }}
              >
                <Text style={{ fontSize: 14 }}>1</Text>
              </Pressable>
            </View>
            <View className="day" role="gridcell" aria-selected={day === 2 ? 'true' : 'false'}>
              <Pressable
                className="b"
                accessibilityLabel="November 2"
                onPress={() => {
                  setDay(2);
                  setStatus('Picked: November 2');
                }}
              >
                <Text style={{ fontSize: 14 }}>2</Text>
              </Pressable>
            </View>
          </View>
        </View>
        <View className="row">
          <Text className="tip" role="tooltip">
            Saves the file
          </Text>
        </View>
      </bake-container>
      {open && (
        <bake-container className="scrim" onKeyDown={activateButton}>
          <bake-container className="dialog" role="dialog" aria-modal="true" aria-label="Invite" ref={content}>
            <Text style={{ fontSize: 14 }}>Invite a teammate</Text>
            <Text style={{ fontSize: 14 }} testID="dialog-focus-line">
              {'dialog focus: ' + focus}
            </Text>
            <bake-container
              className="b"
              onFocus={() => setFocus('Cancel')}
              onClick={() => {
                setOpen(false);
                setStatus('Dialog cancelled');
              }}
              role="button"
              tabIndex={0}
            >
              <Text style={{ fontSize: 14 }}>Cancel</Text>
            </bake-container>
            <bake-container className="b aria-disabled" aria-disabled="true" role="button" tabIndex={-1}>
              <Text style={{ fontSize: 14 }}>Archive</Text>
            </bake-container>
            <bake-container
              className="b"
              onFocus={() => setFocus('Send')}
              onClick={() => {
                setOpen(false);
                setStatus('Invite sent');
              }}
              role="button"
              tabIndex={0}
            >
              <Text style={{ fontSize: 14 }}>Send</Text>
            </bake-container>
          </bake-container>
        </bake-container>
      )}
    </>
  );
}
