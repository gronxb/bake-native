import { Element } from '../../host-views/Element.tsrx';
import { Modal, Pressable, Text, View } from '@bake-native/octane';
import { useEffect, useLayoutEffect, useRef, useState } from 'octane';
import { place, focusDialog, readOffsets } from './floating.js';

const DIALOG = { open: 'dialog animate-in fade-in-0 zoom-in-95', closing: 'dialog animate-out fade-out-0 zoom-out-95' };
const OVERLAY = { open: 'overlay animate-in fade-in-0', closing: 'overlay animate-out fade-out-0' };

export function App() @{
  const [dialog, setDialog] = useState('closed');
  const [menu, setMenu] = useState(null);
  const [showOffset, setShowOffset] = useState(false);
  const [dark, setDark] = useState(false);
  const [themeStatus, setThemeStatus] = useState('theme: light');
  const [log, setLog] = useState('Open the dialog or a popover');
  const [pos, setPos] = useState({ x: 0, y: 0, placement: '', placed: false });
  const probe = useRef(null);
  const themeProbe = useRef(null);
  const [boxes, setBoxes] = useState({});
  const measure = (id) => ({ nativeEvent: { layout } }) => {
    setBoxes((old) => {
      const last = old[id];
      if (last && last.x === layout.x && last.y === layout.y && last.width === layout.width && last.height === layout.height) return old;
      return { ...old, [id]: layout };
    });
  };
  const toggle = (id) => {
    setPos({ x: 0, y: 0, placement: '', placed: false });
    setMenu(menu === id ? null : id);
  };
  useLayoutEffect(() => {
    if (!menu || !boxes[menu] || !boxes.popover || !boxes.app) return;
    let live = true;
    place(boxes[menu], boxes.popover, boxes.app).then((p) => {
      if (!live) return;
      setPos({ x: p.x, y: p.y, placement: p.placement, placed: true });
      setLog(menu + ': ' + p.placement + ' at ' + Math.round(p.x) + ',' + Math.round(p.y) + ' in ' + Math.round(boxes.app.width));
    }, (err) => {
      if (live) setLog(menu + ' failed: ' + String(err));
    });
    return () => { live = false; };
  }, [menu, boxes]);

  useLayoutEffect(() => {
    if (!showOffset) return;
    const message = readOffsets(boxes, probe.current);
    if (message) setLog(message);
  }, [showOffset, boxes.wrap, boxes.box, boxes.fixed]);

  useLayoutEffect(() => {
    if (!themeProbe.current) return;
    const cs = getComputedStyle(themeProbe.current);
    const surface = cs.getPropertyValue('--theme-surface').trim();
    const accent = cs.getPropertyValue('--theme-accent').trim();
    setThemeStatus('theme: ' + (dark ? 'dark' : 'light') + ' ' + surface + ' ' + accent);
  }, [dark]);

  const returning = useRef(false);
  const mounted = dialog !== 'closed';
  useLayoutEffect(() => {
    if (!mounted) return;
    returning.current = true;
    if (import.meta.env.BAKE_TARGET === 'web') {
      const restore = focusDialog();
      setLog('dialog open, focus: ' + document.activeElement?.id);
      return restore;
    }
  }, [mounted]);
  useEffect(() => {
    if (dialog !== 'closing') return;
    // A host may suppress motion. Bound the exit wait in that case.
    const finish = () => setDialog('closed');
    const timer = setTimeout(finish, 350);
    return () => clearTimeout(timer);
  }, [dialog]);
  const restored = () => {
    if (!returning.current) return;
    returning.current = false;
    setLog('dialog unmounted after exit, focus: open-dialog');
  };

  // The left and top padding of each box, from where its fill is.
  const gapOf = (box) => (box ? Math.round(box.x) + ',' + Math.round(box.y) : '…');

  <View class={dark ? 'app dark' : 'app'} onLayout={measure('app')}>
    <View class="head">
      <Text accessibilityRole="heading" class="heading">{'Element APIs'}</Text>
      <Text class="log" testID="log">{log}</Text>
    </View>
    <Pressable class="btn corner tl" testID="anchor-tl" onLayout={measure('tl')} onPress={() => toggle('tl')}><Text>{'Top left'}</Text></Pressable>
    <Pressable class="btn corner tr" testID="anchor-tr" onLayout={measure('tr')} onPress={() => toggle('tr')}><Text>{'Top right'}</Text></Pressable>
    <Pressable class="btn corner bl" testID="anchor-bl" onLayout={measure('bl')} onPress={() => toggle('bl')}><Text>{'Bottom left'}</Text></Pressable>
    <Pressable class="btn corner br" testID="anchor-br" onLayout={measure('br')} onPress={() => toggle('br')}><Text>{'Bottom right'}</Text></Pressable>
    <View class="gaps">
      <View class="gap-box" style={{ padding: 'var(--theme-gap)', paddingTop: 4 }}><View class="gap-fill" onLayout={measure('gapFirst')} /></View>
      <View class="gap-box" style={{ paddingTop: 4, padding: 'var(--theme-gap)' }}><View class="gap-fill" onLayout={measure('gapLast')} /></View>
      <Text class="gap-status" testID="gap-status">{'gaps: ' + gapOf(boxes.gapFirst) + ' ' + gapOf(boxes.gapLast)}</Text>
    </View>
    <View class="page" aria-hidden={mounted}>
      <View class="row">
        <Pressable class="btn primary" testID="open-dialog" nativeID="open-dialog" onFocus={restored} onPress={() => setDialog('open')}><Text>{'Open dialog'}</Text></Pressable>
        <Pressable class="btn" testID="measure-offset" onPress={() => setShowOffset((v) => !v)}><Text>{'Measure offset'}</Text></Pressable>
      </View>
      <View class="offset-controls">
        <View class="theme-controls">
          <Pressable class="btn" testID="toggle-theme" onPress={() => setDark((v) => !v)}><Text>{'Toggle theme'}</Text></Pressable>
          <View class="theme-swatch" testID="theme-swatch"><Element class="bounds" ref={themeProbe} /></View>
          <Text class="theme-status" testID="theme-status">{themeStatus}</Text>
        </View>
      </View>
      @if (showOffset) {
        <View class="offset-stage" testID="offset-stage">
          <View class="offset-wrap" onLayout={measure('wrap')}>
            <View class="offset-box" testID="offset-box" onLayout={measure('box')} nativeID="offset-box">
              <View class="bounds" ref={probe} />
            </View>
          </View>
        </View>
      }
    </View>
    @if (showOffset) {
      <View class="offset-fixed" testID="offset-fixed" onLayout={measure('fixed')}></View>
    }
    @if (menu != null) {
      <View
        class={pos.placed ? 'popover placed' : 'popover'}
        testID="popover"
        onLayout={measure('popover')}
        style={{ left: pos.x + 'px', top: pos.y + 'px' }}
      >
        <Text class="title">{'Placement: ' + (pos.placement || '…')}</Text>
        <Pressable class="item" testID="popover-close" onPress={() => setMenu(null)}><Text>{'Close'}</Text></Pressable>
        <Pressable class="item"><Text>{'Duplicate'}</Text></Pressable>
        <Pressable class="item"><Text>{'Archive'}</Text></Pressable>
      </View>
    }
    <Modal visible={mounted} transparent={true} onRequestClose={() => setDialog('closing')} onKeyDown={(e) => { if (e.key === 'Escape') setDialog('closing'); }}>
      <Pressable class={dialog === 'closing' ? OVERLAY.closing : OVERLAY.open} onPress={() => setDialog('closing')} accessibilityLabel="Dismiss dialog" tabIndex={-1} onAnimationEnd={() => { if (dialog === 'closing') setDialog('closed'); }} />
      <View class={dialog === 'closing' ? DIALOG.closing : DIALOG.open} testID="dialog" accessibilityRole="dialog" accessibilityLabel="Edit profile">
        <Text accessibilityRole="heading" class="dialog-title">{'Edit profile'}</Text>
        <Text>{'Focus moved here. Tab stays inside; closing returns it to the trigger.'}</Text>
        <Text class="status" testID="dialog-status">{log}</Text>
        <View class="row">
          <Pressable class="btn" testID="dialog-first" nativeID="dialog-first" onFocus={() => setLog('dialog open, focus: dialog-first')} onPress={() => setDialog('closing')}><Text>{'Cancel'}</Text></Pressable>
          <Pressable class="btn" testID="dialog-middle"><Text>{'Preview'}</Text></Pressable>
          <Pressable class="btn primary" testID="dialog-last" nativeID="dialog-last" onPress={() => setDialog('closing')}><Text>{'Save'}</Text></Pressable>
        </View>
      </View>
    </Modal>
  </View>
}
