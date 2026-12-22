import { View } from '@bake-native/octane';
import { useRef } from 'octane';
import { cn } from '@octanejs/shadcn/cn';

// @octanejs/shadcn Slider (radix base, horizontal, one thumb) on host elements, driven by pointer
// events with pointer capture (@bake-native/octane/ui's CssSlider does the same). The track's box comes from
// onLayout on native and getBoundingClientRect on the web, at the press. ArrowLeft / ArrowRight
// step it while it has focus. Classes verbatim except: no box-shadow or focus ring on the thumb,
// and the thumb is placed with `left` (a percentage of the track) and a negative margin of half
// its width, instead of Radix's measured offset.
const WEB = import.meta.env.BAKE_TARGET === 'web';
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function Slider(props) @{
  const min = props.min ?? 0;
  const max = props.max ?? 100;
  const step = props.step ?? 1;
  const value = clamp(props.value ?? min, min, max);
  const pct = ((value - min) / (max - min)) * 100;
  const box = useRef({ x: 0, width: 0 });
  // The pointer that pressed the track, until it lifts or is canceled: moves are followed by
  // pointer id, not by `buttons`.
  const drag = useRef(-1);
  const set = (v) => {
    const next = clamp(min + Math.round((v - min) / step) * step, min, max);
    if (next !== value) props.onValueChange?.(next);
  };
  const at = (e) => {
    if (WEB) {
      const r = e.currentTarget.getBoundingClientRect();
      box.current = { x: r.left + window.scrollX, width: r.width };
    }
    const { x, width } = box.current;
    if (width > 0) set(min + ((e.pageX - x) / width) * (max - min));
  };
  <View
    accessibilityRole="slider"
    accessibilityLabel={props['aria-label']}
    aria-valuemin={min}
    aria-valuemax={max}
    aria-valuenow={value}
    aria-valuetext={props.valueText}
    class={cn('relative flex flex-row h-5 w-full items-center select-none', props.class)}
    onLayout={({ nativeEvent: { layout: e } }) => {
      box.current = { x: e.x, width: e.width };
    }}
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
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') set(value + step);
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') set(value - step);
    }}
  >
    <View class="relative h-1.5 w-full grow overflow-hidden rounded-full bg-muted">
      <View class="absolute h-full bg-primary" style={{ width: pct + '%' }} />
    </View>
    <View class="absolute -ml-2 flex flex-row size-4 shrink-0 rounded-full border border-primary bg-white" style={{ left: pct + '%' }} />
  </View>
}
