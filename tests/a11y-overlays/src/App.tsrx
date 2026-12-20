import {activateButton as activateWebButton, dialogButtons} from './web-focus.js';
import { Modal, Overlay, ScrollView, Pressable, Text, View } from '@bake-native/octane';
import { useEffect, useLayoutEffect, useRef, useState } from 'octane';

// Overlay semantics & interaction accessibility, one screen (tests/e2e/a11y-overlays): every role,
// state, focus trap, roving focus and live-region contract here must read the same in Chromium's
// accessibility tree and on each native host.
// - A modal dialog (role="dialog" + aria-modal="true") with no focus code of its own on native:
//   the core moves focus to its first enabled button when it opens, traps Tab / Shift+Tab inside
//   (skipping disabled buttons) and returns focus to the trigger when it closes (button or
//   CloseWatcher Escape / Android Back). On the web, where the browser does not do that for an
//   ARIA modal, the same moves are made here (web only), as a focus scope would.
// - A menu button (aria-haspopup="menu" + aria-expanded + aria-controls) with roving ArrowDown /
//   ArrowUp / Home / End focus across enabled menuitems, Enter / Space activation, and CloseWatcher
//   dismissal restoring aria-expanded="false" and focus to the trigger.
// - A disclosure button (aria-expanded + aria-controls) toggling a region panel.
// - Size choices, ARIA radiogroup (Plan) with roving arrow keys skipping a disabled item,
//   ARIA checkbox (Notifications) and ARIA switch (Compact view).
// - Tabs (role="tablist" / role="tab" with aria-selected / role="tabpanel") with roving arrow keys
//   skipping a disabled tab.
// - A polite live status region (role="status" aria-live="polite") announcing user interactions.
// - A listbox with aria-activedescendant, a table, a calendar grid (aria-selected gridcells), and
//   a tooltip.
const WEB = import.meta.env.BAKE_TARGET === 'web';
const SIZES = ['Small', 'Medium', 'Large'];
const ENABLED_PLANS = ['Free', 'Pro', 'Enterprise'];
const ENABLED_TABS = ['Overview', 'Activity', 'Settings'];
const ENABLED_MENU_ITEMS = ['Copy', 'Paste'];
const TAB_PANELS = {
  Overview: 'Overview panel',
  Activity: 'Activity panel',
  Settings: 'Settings panel',
};
const FRUITS = ['Apple', 'Pear', 'Plum'];

function nextRovingId(enabled, currentId, key, horizontal) {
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

export function App() @{
  // Focusable host Views expose refs, tab order and ARIA relationships on both renderers.
  const activateButton = WEB ? activateWebButton : undefined;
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

  const content = useRef(null);
  const trigger = useRef(null);
  const menuTrigger = useRef(null);
  const menuCopy = useRef(null);
  const menuPaste = useRef(null);
  const planFree = useRef(null);
  const planPro = useRef(null);
  const planEnterprise = useRef(null);
  const tabOverview = useRef(null);
  const tabActivity = useRef(null);
  const tabSettings = useRef(null);

  const menuItemRefs = { Copy: menuCopy, Paste: menuPaste };
  const planRefs = { Free: planFree, Pro: planPro, Enterprise: planEnterprise };
  const tabRefs = { Overview: tabOverview, Activity: tabActivity, Settings: tabSettings };

  // Web-only modal focus scope (native bake-core owns aria-modal auto-focus, Tab trap & restore).
  useLayoutEffect(() => {
    if (!WEB || !open) return undefined;
    const back =
      document.activeElement && document.activeElement !== document.body ? document.activeElement : trigger.current;
    dialogButtons(content.current)[0]?.focus();
    const onKeyDown = (e) => {
      if (e.key !== 'Tab' || !content.current) return;
      const buttons = dialogButtons(content.current);
      if (!buttons.length) return;
      const idx = buttons.indexOf(document.activeElement);
      e.preventDefault();
      const next = e.shiftKey
        ? buttons[(idx <= 0 ? buttons.length : idx) - 1]
        : buttons[(idx + 1) % buttons.length];
      next?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      back?.focus?.();
    };
  }, [open]);

  // CloseWatcher for modal dialog (Escape on web/desktop, Back on Android).
  useEffect(() => {
    if (!open || typeof CloseWatcher !== 'function') return undefined;
    const watcher = new CloseWatcher();
    watcher.onclose = () => {
      setOpen(false);
      setStatus('Dialog dismissed');
    };
    return () => watcher.destroy();
  }, [open]);

  // Menu focus entry, restoration on close, and CloseWatcher dismissal.
  useLayoutEffect(() => {
    if (!menu) return undefined;
    menuCopy.current?.focus?.();
    return () => {
      menuTrigger.current?.focus?.();
    };
  }, [menu]);

  useEffect(() => {
    if (!menu || typeof CloseWatcher !== 'function') return undefined;
    const watcher = new CloseWatcher();
    watcher.onclose = () => {
      setMenu(false);
      setStatus('Menu dismissed');
    };
    return () => watcher.destroy();
  }, [menu]);

  const chooseMenuItem = (id) => {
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

  const selectPlan = (id, moveFocus) => {
    setPlan(id);
    setStatus('Plan: ' + id);
    if (moveFocus) planRefs[id]?.current?.focus?.();
  };

  const selectTab = (id, moveFocus) => {
    setTab(id);
    setStatus('Tab: ' + id);
    if (moveFocus) tabRefs[id]?.current?.focus?.();
  };

  const onMenuKeyDown = (itemId, e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      chooseMenuItem(itemId);
      return;
    }
    const next = nextRovingId(ENABLED_MENU_ITEMS, itemId, e.key, false);
    if (next) {
      e.preventDefault();
      menuItemRefs[next]?.current?.focus?.();
    }
  };

  const onPlanKeyDown = (planId, e) => {
    const next = nextRovingId(ENABLED_PLANS, planId, e.key, true);
    if (next) {
      e.preventDefault();
      selectPlan(next, true);
    }
  };

  const onTabKeyDown = (tabId, e) => {
    const next = nextRovingId(ENABLED_TABS, tabId, e.key, true);
    if (next) {
      e.preventDefault();
      selectTab(next, true);
    }
  };

  const [stackOpen, setStackOpen] = useState(false);
  const [stage, setStage] = useState(0);
  const [outside, setOutside] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const activeTabPanel = TAB_PANELS[tab] ?? 'Overview panel';

  <>
    <bake-container class="page" onKeyDown={activateButton}>
      <Pressable testID="stack-open" className="stack-action" onPress={() => setStackOpen(true)}><Text>Open stack</Text></Pressable>
      <Modal visible={stackOpen} level={3} backdropColor="#164c90" onPressOutside={() => setOutside(outside + 1)} style={{alignItems:'center', justifyContent:'center'}}>
        <View style={{width:220, backgroundColor:'white',padding:12,gap:10}}>
          <Text testID="stack-count">{'Outside ' + outside}</Text>
          <Pressable testID="stack-next" className="stack-action" onPress={() => setStage(stage + 1)}><Text>{stage === 0 ? 'Show lower' : 'Tie levels'}</Text></Pressable>
          <ScrollView testID="stack-scroll" style={{height:90,flexGrow:0}} onScroll={() => setScrolled(true)}>
            <View style={{height:320,flexShrink:0,backgroundColor:'#164c90'}}><Text style={{color:'white'}}>Inner content</Text></View>
          </ScrollView>
          <Text>{scrolled ? 'Inner scrolled' : 'Inner ready'}</Text>
          <Pressable testID="stack-close" className="stack-action" onPress={() => setStackOpen(false)}><Text>Close stack</Text></Pressable>
        </View>
      </Modal>
      <Modal visible={stage > 0} level={stage === 1 ? 2 : 3} backdropColor="#903016" style={{alignItems:'center',justifyContent:'center'}}>
        <Pressable testID="stack-detach" className="stack-action" style={{padding:24}} onPress={() => setStage(0)}><Text>Detach layer</Text></Pressable>
      </Modal>
      <Overlay visible={stackOpen} level={4}>
        <View style={{position:'absolute',top:40,left:12,backgroundColor:'white'}}><Text>Floating layer</Text></View>
      </Overlay>
      <View class="meta">
        <Text testID="focus-line">{'focus: ' + focus}</Text>
        <bake-container role="status" aria-live="polite" data-testid="live-status">{status}</bake-container>
      </View>
      <View class="row">
        <bake-container class="b" ref={trigger} aria-haspopup="dialog" onFocus={() => setFocus('Open dialog')} onClick={() => setOpen(true)} role="button" tabindex="0"><Text>Open dialog</Text></bake-container>
        <bake-container
          class="b"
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
         role="button" tabindex="0"><Text>Actions</Text></bake-container>
        <bake-container
          class="b"
          aria-expanded={details ? 'true' : 'false'}
          aria-controls="details-panel"
          onFocus={() => setFocus('Details')}
          onClick={toggleDetails}
         role="button" tabindex="0"><Text>Details</Text></bake-container>
      </View>
      @if (details) {
        <View class="panel" nativeID="details-panel" accessibilityRole="region" accessibilityLabel="Details">Keyboard and overlay details</View>
      }
      @if (menu) {
        <View class="menu" accessibilityRole="menu" nativeID="actions" accessibilityLabel="Actions">
          <bake-container class="item" role="menuitem" tabindex="-1" ref={menuCopy} onFocus={() => setFocus('Copy')} onClick={() => chooseMenuItem('Copy')} onKeyDown={(e) => onMenuKeyDown('Copy', e)}>Copy</bake-container>
          <bake-container class="item" role="menuitem" tabindex="-1" ref={menuPaste} onFocus={() => setFocus('Paste')} onClick={() => chooseMenuItem('Paste')} onKeyDown={(e) => onMenuKeyDown('Paste', e)}>Paste</bake-container>
          <bake-container class="item aria-disabled" role="menuitem" tabindex="-1" aria-disabled="true">Delete</bake-container>
        </View>
      }
      <View class="row" accessibilityRole="group" accessibilityLabel="Size">
        @for (const s of SIZES; key s) {
          <Pressable class={size === s ? 'radio aria-radio-on' : 'radio'} accessibilityLabel={s} accessibilityRole="radio" accessibilityState={{ checked: size === s }} onPress={() => { setSize(s); setStatus('Size: ' + s); }}><Text>{s}</Text></Pressable>
        }
      </View>
      <View class="row" accessibilityRole="radiogroup" accessibilityLabel="Plan">
        <bake-container class={plan === 'Free' ? 'aria-radio aria-radio-on' : 'aria-radio'} role="radio" tabindex={plan === 'Free' ? '0' : '-1'} aria-checked={plan === 'Free' ? 'true' : 'false'} ref={planFree} onFocus={() => setFocus('Free')} onClick={() => selectPlan('Free', false)} onKeyDown={(e) => onPlanKeyDown('Free', e)}>Free</bake-container>
        <bake-container class={plan === 'Pro' ? 'aria-radio aria-radio-on' : 'aria-radio'} role="radio" tabindex={plan === 'Pro' ? '0' : '-1'} aria-checked={plan === 'Pro' ? 'true' : 'false'} ref={planPro} onFocus={() => setFocus('Pro')} onClick={() => selectPlan('Pro', false)} onKeyDown={(e) => onPlanKeyDown('Pro', e)}>Pro</bake-container>
        <bake-container class="aria-radio aria-disabled" role="radio" tabindex="-1" aria-checked="false" aria-disabled="true">Legacy</bake-container>
        <bake-container class={plan === 'Enterprise' ? 'aria-radio aria-radio-on' : 'aria-radio'} role="radio" tabindex={plan === 'Enterprise' ? '0' : '-1'} aria-checked={plan === 'Enterprise' ? 'true' : 'false'} ref={planEnterprise} onFocus={() => setFocus('Enterprise')} onClick={() => selectPlan('Enterprise', false)} onKeyDown={(e) => onPlanKeyDown('Enterprise', e)}>Enterprise</bake-container>
      </View>
      <View class="row">
        <bake-container
          class={notify ? 'toggle toggle-on' : 'toggle'}
          role="checkbox"
          tabindex="0"
          aria-checked={notify ? 'true' : 'false'}
          onFocus={() => setFocus('Notifications')}
          onClick={toggleNotify}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') {
              e.preventDefault();
              toggleNotify();
            }
          }}
        >Notifications</bake-container>
        <bake-container
          class={compact ? 'toggle toggle-on' : 'toggle'}
          role="switch"
          tabindex="0"
          aria-checked={compact ? 'true' : 'false'}
          onFocus={() => setFocus('Compact view')}
          onClick={toggleCompact}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') {
              e.preventDefault();
              toggleCompact();
            }
          }}
        >Compact view</bake-container>
      </View>
      <View class="tabs">
        <View class="row" accessibilityRole="tablist" accessibilityLabel="Sections">
          <bake-container class={tab === 'Overview' ? 'tab tab-on' : 'tab'} role="tab" tabindex={tab === 'Overview' ? '0' : '-1'} aria-selected={tab === 'Overview' ? 'true' : 'false'} ref={tabOverview} onFocus={() => setFocus('Overview')} onClick={() => selectTab('Overview', false)} onKeyDown={(e) => onTabKeyDown('Overview', e)}><Text>Overview</Text></bake-container>
          <bake-container class={tab === 'Activity' ? 'tab tab-on' : 'tab'} role="tab" tabindex={tab === 'Activity' ? '0' : '-1'} aria-selected={tab === 'Activity' ? 'true' : 'false'} ref={tabActivity} onFocus={() => setFocus('Activity')} onClick={() => selectTab('Activity', false)} onKeyDown={(e) => onTabKeyDown('Activity', e)}><Text>Activity</Text></bake-container>
          <bake-container class="tab aria-disabled" role="tab" tabindex="-1" aria-selected="false" aria-disabled="true"><Text>Archived</Text></bake-container>
          <bake-container class={tab === 'Settings' ? 'tab tab-on' : 'tab'} role="tab" tabindex={tab === 'Settings' ? '0' : '-1'} aria-selected={tab === 'Settings' ? 'true' : 'false'} ref={tabSettings} onFocus={() => setFocus('Settings')} onClick={() => selectTab('Settings', false)} onKeyDown={(e) => onTabKeyDown('Settings', e)}><Text>Settings</Text></bake-container>
        </View>
        <View class="panel" accessibilityRole="tabpanel">{activeTabPanel}</View>
      </View>
      <bake-container
        role="listbox"
        aria-label="Fruit"
        tabindex="0"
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
        @for (const [i, f] of FRUITS.entries(); key f) {
          <bake-container class={i === active ? 'opt opt-on' : 'opt'} role="option" id={'fruit-' + i} aria-selected={i === active ? 'true' : 'false'} onClick={() => { setActive(i); setStatus('Fruit: ' + f); }}>{f}</bake-container>
        }
      </bake-container>
      <View class="table" accessibilityRole="table" accessibilityLabel="People">
        <View class="tr" accessibilityRole="row"><Text class="cell" accessibilityRole="columnheader">Name</Text><Text class="cell" accessibilityRole="columnheader">Role</Text></View>
        <View class="tr" accessibilityRole="row"><Text class="cell" accessibilityRole="cell">Kai</Text><Text class="cell" accessibilityRole="cell">Owner</Text></View>
      </View>
      <Text testID="picked-line">{'picked: ' + (day ? 'November ' + day : 'none')}</Text>
      <View class="cal" accessibilityRole="grid" accessibilityLabel="November 2026">
        <View class="tr7" accessibilityRole="row">
          <Text class="cell" accessibilityRole="columnheader" accessibilityLabel="Sunday">Su</Text>
          <Text class="cell" accessibilityRole="columnheader" accessibilityLabel="Monday">Mo</Text>
          <Text class="cell" accessibilityRole="columnheader" accessibilityLabel="Tuesday">Tu</Text>
        </View>
        <View class="tr7" accessibilityRole="row">
          <View class="day" accessibilityRole="gridcell"></View>
          <View class="day" accessibilityRole="gridcell" accessibilityState={{ selected: day === 1 }}><Pressable class="b" accessibilityLabel="November 1" onPress={() => { setDay(1); setStatus('Picked: November 1'); }}><Text>1</Text></Pressable></View>
          <View class="day" accessibilityRole="gridcell" accessibilityState={{ selected: day === 2 }}><Pressable class="b" accessibilityLabel="November 2" onPress={() => { setDay(2); setStatus('Picked: November 2'); }}><Text>2</Text></Pressable></View>
        </View>
      </View>
      <View class="row">
        <Text class="tip" accessibilityRole="tooltip">Saves the file</Text>
      </View>
    </bake-container>
    @if (open) {
      <bake-container class="scrim" onKeyDown={activateButton}>
        <bake-container class="dialog" role="dialog" aria-modal="true" aria-label="Invite" ref={content}>
          <Text>Invite a teammate</Text>
          <Text testID="dialog-focus-line">{'dialog focus: ' + focus}</Text>
          <bake-container class="b" onFocus={() => setFocus('Cancel')} onClick={() => { setOpen(false); setStatus('Dialog cancelled'); }} role="button" tabindex="0"><Text>Cancel</Text></bake-container>
          <bake-container class="b aria-disabled" aria-disabled="true" role="button" tabindex="-1"><Text>Archive</Text></bake-container>
          <bake-container class="b" onFocus={() => setFocus('Send')} onClick={() => { setOpen(false); setStatus('Invite sent'); }} role="button" tabindex="0"><Text>Send</Text></bake-container>
        </bake-container>
      </bake-container>
    }
  </>
}
