import { Pressable, Text, View } from '@bake-native/react';
import { useEffect, useRef, useState } from 'react';
import { Popup } from './anchor';

const WEB = import.meta.env.BAKE_TARGET === 'web';

export function DeployRow(props: any) {
  const d = props.deploy;
  const anchor = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const measure = (e: { currentTarget: Element }) => {
    const rect = e.currentTarget.getBoundingClientRect?.();
    if (rect) anchor.current = rect;
  };
  return (
    <View className="row">
      <View className="avatar">{d.author.slice(0, 1)}</View>
      <View className="row-main">
        <View className="row-title">{d.service}</View>
        <View className="row-sub">{d.author + ' · ' + d.when}</View>
      </View>
      <View className={d.status === 'rolled back' ? 'pill pill-bad' : d.status === 'live' ? 'pill' : 'pill pill-busy'}>
        {d.status}
      </View>
      <Pressable
        className="icon-button"
        onLayout={({ nativeEvent }) => {
          anchor.current = nativeEvent.layout;
        }}
        onPointerDown={measure}
        onFocus={measure}
        onPress={props.onMenu}
        accessibilityRole="button"
        accessibilityLabel={'Actions for ' + d.service + ' deploy'}
        aria-haspopup="menu"
        accessibilityState={{ expanded: props.expanded === 'true' }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.75" />
          <circle cx="12" cy="12" r="1.75" />
          <circle cx="19" cy="12" r="1.75" />
        </svg>
      </Pressable>
      <Popup
        anchor={anchor}
        open={props.open}
        onClose={props.onClose}
        className="menu"
        role="menu"
        aria-label="Deploy actions"
      >
        <Pressable className="menu-item" accessibilityRole="menuitem" onPress={props.onView}>
          View service
        </Pressable>
        <Pressable className="menu-item" accessibilityRole="menuitem" onPress={props.onCopy}>
          Copy deploy id
        </Pressable>
        <View className="menu-sep" accessibilityRole="separator" />
        <Pressable
          className={d.status === 'live' ? 'menu-item menu-item-bad' : 'menu-item menu-item-off'}
          accessibilityRole="menuitem"
          accessibilityState={{ disabled: !(d.status === 'live') }}
          onPress={props.onRollback}
        >
          Roll back…
        </Pressable>
      </Popup>
    </View>
  );
}

// Keep a closing incident mounted while its measured height animates to zero.

export function IncidentItem(props: any) {
  const inc = props.incident;
  const [mounted, setMounted] = useState(inc.open);
  const [mountedOpen, setMountedOpen] = useState(inc.open);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (inc.open) setMounted(true);
    else setMountedOpen(false);
  }, [inc.open]);
  const closing = !inc.open && mounted;
  return (
    <View className="incident">
      <Pressable
        className="row row-button"
        accessibilityRole="button"
        accessibilityState={{ expanded: inc.expanded === 'true' }}
        nativeID={inc.key + '-trigger'}
        onPress={inc.onPress}
      >
        <View className={inc.severity === 'SEV1' ? 'sev sev-1' : inc.severity === 'SEV2' ? 'sev sev-2' : 'sev'}>
          {inc.severity}
        </View>
        <View className="row-main">
          <View className="row-title">{inc.title}</View>
          <View className="row-sub">{inc.service + ' · ' + inc.when}</View>
        </View>
        <svg
          className={inc.open ? 'chev chev-open' : 'chev'}
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </Pressable>
      {inc.open || mounted ? (
        <View
          className={closing ? 'incident-clip closing' : mountedOpen ? 'incident-clip' : 'incident-clip opening'}
          style={{ height: height || undefined }}
          onAnimationEnd={(e) => {
            if (!inc.open && e.animationName === 'incident-close') setMounted(false);
          }}
        >
          <View
            className="incident-body"
            accessibilityRole="region"
            aria-labelledby={inc.key + '-trigger'}
            onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
          >
            <View className="note-body">{inc.summary}</View>
            {inc.steps.map((st) => (
              <View key={st} className="step">
                <View className="step-dot" />
                <Text className="row-sub">{st}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

// The canary share: the `range` primitive's value and ARIA on a pointer-driven track. The track's
// box comes from onLayout on native and getBoundingClientRect on the web; Arrow keys step it.
export function RangeSlider(props: any) {
  const st = (props.instance as any).get();
  const pct = ((st.value - st.min) / (st.max - st.min)) * 100;
  const box = useRef({ x: 0, width: 0 });
  // The pointer that pressed the track, until it lifts or is canceled: moves are followed by
  // pointer id, not by `buttons`.
  const drag = useRef(-1);
  const at = (e) => {
    if (WEB) {
      const r = e.currentTarget.getBoundingClientRect();
      box.current = { x: r.left + window.scrollX, width: r.width };
    }
    const { x, width } = box.current;
    if (width > 0) (props.instance as any).api.set(st.min + ((e.pageX - x) / width) * (st.max - st.min));
  };
  return (
    <View
      className="slider"
      accessibilityRole="slider"
      aria-labelledby={props.labelledby}
      aria-valuemin={Number(props.aria['aria-valuemin'])}
      aria-valuemax={Number(props.aria['aria-valuemax'])}
      aria-valuenow={Number(props.aria['aria-valuenow'])}
      aria-valuetext={props.aria['aria-valuetext']}
      onLayout={
        WEB
          ? undefined
          : ({ nativeEvent: { layout: e } }) => {
              box.current = { x: e.x, width: e.width };
            }
      }
      onPointerDown={(e) => {
        drag.current = e.pointerId;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        at(e);
      }}
      onPointerMove={(e) => {
        if (e.pointerId === drag.current) at(e);
      }}
      onPointerUp={() => {
        drag.current = -1;
      }}
      onPointerCancel={() => {
        drag.current = -1;
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') (props.instance as any).api.set(st.value + st.step);
        if (e.key === 'ArrowLeft') (props.instance as any).api.set(st.value - st.step);
      }}
    >
      <View className="slider-track">
        <View className="slider-fill" style={{ width: `${pct}%` }} />
      </View>
      <View className="slider-thumb" style={{ left: `${pct}%` }} />
    </View>
  );
}

export function KpiCard(props: any) {
  const k = props.kpi;
  return (
    <View className="card kpi">
      <View className="kpi-label">{k.label}</View>
      <View className="kpi-figure">
        <Text className="kpi-value">{k.value}</Text>
        <Text className="kpi-unit">{k.unit}</Text>
      </View>
      <View className="kpi-foot">
        <Text className={k.good ? 'delta' : 'delta delta-bad'}>{k.delta}</Text>
        <View className="spark">
          {k.spark
            .map((v, i) => ({ v, i }))
            .map((b) => (
              <View key={b.i} className="spark-bar" style={{ height: `${b.v}%` }} />
            ))}
        </View>
      </View>
    </View>
  );
}
