import { Modal, Pressable, Text, View } from '@bake-native/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LayoutRectangle, LayoutChangeEvent, ViewRef } from '@bake-native/react';
import '../../src/styles.css';
import { place, focusDialog, readOffsets } from '../../src/floating.js';

const DIALOG = { open: 'dialog animate-in fade-in-0 zoom-in-95', closing: 'dialog animate-out fade-out-0 zoom-out-95' };
const OVERLAY = { open: 'overlay animate-in fade-in-0', closing: 'overlay animate-out fade-out-0' };

export default function App() {
  const [dialog, setDialog] = useState<'closed' | 'open' | 'closing'>('closed');
  const [menu, setMenu] = useState<string | null>(null);
  const [showOffset, setShowOffset] = useState(false);
  const [dark, setDark] = useState(false);
  const [themeStatus, setThemeStatus] = useState('theme: light');
  const [log, setLog] = useState('Open the dialog or a popover');
  const [pos, setPos] = useState({ x: 0, y: 0, placement: '', placed: false });
  const probe = useRef<ViewRef>(null);
  const themeProbe = useRef<HTMLElement>(null);
  const [boxes, setBoxes] = useState<Record<string, LayoutRectangle>>({});
  const measure =
    (id: string) =>
    ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
      setBoxes((old) => {
        const last = old[id];
        if (
          last &&
          last.x === layout.x &&
          last.y === layout.y &&
          last.width === layout.width &&
          last.height === layout.height
        )
          return old;
        return { ...old, [id]: layout };
      });
    };
  const toggle = (id: string) => {
    setPos({ x: 0, y: 0, placement: '', placed: false });
    setMenu(menu === id ? null : id);
  };
  useLayoutEffect(() => {
    if (!menu || !boxes[menu] || !boxes.popover || !boxes.app) return;
    let live = true;
    place(boxes[menu], boxes.popover, boxes.app).then(
      (p) => {
        if (!live) return;
        setPos({ x: p.x, y: p.y, placement: p.placement, placed: true });
        setLog(
          menu +
            ': ' +
            p.placement +
            ' at ' +
            Math.round(p.x) +
            ',' +
            Math.round(p.y) +
            ' in ' +
            Math.round(boxes.app.width),
        );
      },
      (err) => {
        if (live) setLog(menu + ' failed: ' + String(err));
      },
    );
    return () => {
      live = false;
    };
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
  useEffect(() => {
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
  const [showHeightDemo, setShowHeightDemo] = useState(false);
  const [heightExpanded, setHeightExpanded] = useState(false);
  const [heightStatus, setHeightStatus] = useState('idle');
  const sawIntermediate = useRef(false);
  const heightProbe = useRef<ViewRef>(null);
  useLayoutEffect(() => {
    if (!showHeightDemo || heightStatus !== 'animating') return;
    // Native motion ticks can paint between layout notifications.
    const sample = () => {
      let height = 0;
      heightProbe.current?.measureInWindow((_x, _y, _width, h) => (height = h));
      if (height > 44 && height < 156) sawIntermediate.current = true;
      else frame = requestAnimationFrame(sample);
    };
    let frame = requestAnimationFrame(sample);
    return () => cancelAnimationFrame(frame);
  }, [showHeightDemo, heightStatus, heightExpanded]);
  const transitionEnded = (property: string) => {
    if (property === 'height') {
      setHeightStatus(
        'ended:height:' +
          (heightExpanded ? 'expanded' : 'collapsed') +
          ':mid=' +
          (sawIntermediate.current ? 'yes' : 'no'),
      );
    }
  };

  // The left and top padding of each box, from where its fill is.
  const gapOf = (box?: LayoutRectangle) => (box ? `${Math.round(box.x)},${Math.round(box.y)}` : '…');

  return (
    <View className={dark ? 'app dark' : 'app'} onLayout={measure('app')}>
      <View className="head">
        <Text accessibilityRole="heading" aria-level={1} className="heading">
          Element APIs
        </Text>
        <Text className="log" testID="log">
          {log}
        </Text>
      </View>
      <Pressable
        className="btn corner tl"
        testID="anchor-tl"
        onLayout={measure('tl')}
        onPress={() => toggle('tl')}
        accessibilityLabel="Top left"
      >
        <Text>Top left</Text>
      </Pressable>
      <Pressable
        className="btn corner tr"
        testID="anchor-tr"
        onLayout={measure('tr')}
        onPress={() => toggle('tr')}
        accessibilityLabel="Top right"
      >
        <Text>Top right</Text>
      </Pressable>
      <Pressable
        className="btn corner bl"
        testID="anchor-bl"
        onLayout={measure('bl')}
        onPress={() => toggle('bl')}
        accessibilityLabel="Bottom left"
      >
        <Text>Bottom left</Text>
      </Pressable>
      <Pressable
        className="btn corner br"
        testID="anchor-br"
        onLayout={measure('br')}
        onPress={() => toggle('br')}
        accessibilityLabel="Bottom right"
      >
        <Text>Bottom right</Text>
      </Pressable>
      <View className="gaps">
        <View className="gap-box" style={{ padding: 'var(--theme-gap)', paddingTop: 4 }}>
          <View className="gap-fill" onLayout={measure('gapFirst')} />
        </View>
        <View className="gap-box" style={{ paddingTop: 4, padding: 'var(--theme-gap)' }}>
          <View className="gap-fill" onLayout={measure('gapLast')} />
        </View>
        <Text className="gap-status" testID="gap-status">
          {'gaps: ' + gapOf(boxes.gapFirst) + ' ' + gapOf(boxes.gapLast)}
        </Text>
      </View>
      <View className="page" aria-hidden={mounted}>
        <View className="row">
          <Pressable
            className="btn primary"
            testID="open-dialog"
            nativeID="open-dialog"
            onFocus={restored}
            onPress={() => setDialog('open')}
            accessibilityLabel="Open dialog"
          >
            <Text>Open dialog</Text>
          </Pressable>
          <Pressable className="btn" onPress={() => setShowHeightDemo(true)} accessibilityLabel="Height transition">
            <Text>Height transition</Text>
          </Pressable>
        </View>
        <View className="offset-controls">
          <View className="row">
            <Pressable
              className="btn"
              testID="measure-offset"
              onPress={() => setShowOffset((v) => !v)}
              accessibilityLabel="Measure offset"
            >
              <Text>Measure offset</Text>
            </Pressable>
            <Pressable
              className="btn"
              testID="toggle-theme"
              onPress={() => setDark((v) => !v)}
              accessibilityLabel="Toggle theme"
            >
              <Text>Toggle theme</Text>
            </Pressable>
          </View>
          <View className="theme-controls">
            <View className="theme-swatch" testID="theme-swatch">
              <bake-container className="bounds" ref={themeProbe} />
            </View>
            <Text className="theme-status" testID="theme-status">
              {themeStatus}
            </Text>
          </View>
          {showOffset && (
            <View className="offset-stage" testID="offset-stage">
              <View className="offset-wrap" onLayout={measure('wrap')}>
                <View className="offset-box" testID="offset-box" onLayout={measure('box')} nativeID="offset-box">
                  <View className="bounds" ref={probe} />
                </View>
              </View>
            </View>
          )}
        </View>
        {showHeightDemo && (
          <View className="height-demo">
            <Pressable
              className="btn"
              onPress={() => {
                setHeightStatus('animating');
                setHeightExpanded((v) => !v);
                sawIntermediate.current = false;
              }}
              accessibilityLabel="Toggle height"
            >
              <Text>Toggle height</Text>
            </Pressable>
            <View
              className={`height-panel${heightExpanded ? ' expanded' : ''}`}
              testID="height-panel"
              onTransitionEnd={(event) => transitionEnded(event.propertyName)}
            >
              <View className="bounds" ref={heightProbe} />
            </View>
            <Text testID="height-sibling" style={{ fontSize: 14 }}>
              {heightStatus}
            </Text>
          </View>
        )}
      </View>
      {showOffset && <View className="offset-fixed" testID="offset-fixed" onLayout={measure('fixed')} />}
      {menu != null && (
        <View
          className={pos.placed ? 'popover placed' : 'popover'}
          testID="popover"
          onLayout={measure('popover')}
          style={{ left: pos.x + 'px', top: pos.y + 'px' }}
        >
          <Text className="title">{'Placement: ' + (pos.placement || '…')}</Text>
          <Pressable className="item" testID="popover-close" onPress={() => setMenu(null)} accessibilityLabel="Close">
            <Text>Close</Text>
          </Pressable>
          <Pressable className="item" accessibilityLabel="Duplicate">
            <Text>Duplicate</Text>
          </Pressable>
          <Pressable className="item" accessibilityLabel="Archive">
            <Text>Archive</Text>
          </Pressable>
        </View>
      )}
      <Modal
        visible={mounted}
        transparent={true}
        onRequestClose={() => setDialog('closing')}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setDialog('closing');
        }}
      >
        <Pressable
          className={dialog === 'closing' ? OVERLAY.closing : OVERLAY.open}
          onPress={() => setDialog('closing')}
          accessibilityLabel="Dismiss dialog"
          tabIndex={-1}
          onAnimationEnd={() => {
            if (dialog === 'closing') setDialog('closed');
          }}
        />
        <View
          className={dialog === 'closing' ? DIALOG.closing : DIALOG.open}
          testID="dialog"
          role="dialog"
          aria-modal="true"
          accessibilityLabel="Edit profile"
        >
          <Text accessibilityRole="heading" aria-level={2} className="dialog-title">
            Edit profile
          </Text>
          <Text>Focus moved here. Tab stays inside; closing returns it to the trigger.</Text>
          <Text className="status" testID="dialog-status">
            {log}
          </Text>
          <View className="row">
            <Pressable
              className="btn"
              testID="dialog-first"
              nativeID="dialog-first"
              onFocus={() => setLog('dialog open, focus: dialog-first')}
              onPress={() => setDialog('closing')}
            >
              <Text>Cancel</Text>
            </Pressable>
            <Pressable className="btn" testID="dialog-middle" accessibilityLabel="Preview">
              <Text>Preview</Text>
            </Pressable>
            <Pressable
              className="btn primary"
              testID="dialog-last"
              nativeID="dialog-last"
              onPress={() => setDialog('closing')}
              accessibilityLabel="Save"
            >
              <Text>Save</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}
