// By default web and Windows use a CSS track and thumb driven by pointer events
// (slider-css.tsrx), so both draw the same pixels (the platform range control has a different
// size on each). iOS, macOS and Android (no raw pointer input to the core yet): the platform's
// Slider primitive. Web can opt into the browser control with appearance="native".
import { CssSlider } from './slider-css.tsrx';

const WEB = import.meta.env.BAKE_TARGET === 'web';
const cls = (...names) => names.filter(Boolean).join(' ');

function RangeSlider(props) @{
  <bake-slider
    class={cls('bake-ui-range', props.class, props.className)}
    style={props.style}
    aria-label={props.accessibilityLabel}
    min={String(props.min ?? 0)}
    max={String(props.max ?? 1)}
    step={props.step == null ? 'any' : String(props.step)}
    value={String(props.value ?? props.min ?? 0)}
    disabled={props.disabled ?? false}
    data-testid={props.testID}
    onInput={(e) => props.onValueChange?.(Number(e.target.value))}
  />
}

function TrackSlider(props) @{
  @if (WEB && props.appearance === 'native') {
    <input
      type="range"
      class={cls(props.class, props.className) || undefined}
      style={props.style}
      aria-label={props.accessibilityLabel}
      min={props.min ?? 0}
      max={props.max ?? 1}
      step={props.step ?? 'any'}
      value={props.value ?? props.min ?? 0}
      disabled={props.disabled ?? false}
      data-testid={props.testID}
      onInput={(e) => props.onValueChange?.(Number(e.target.value))}
    />
  } @else {
    <CssSlider {...props} />
  }
}

export const Slider = WEB || import.meta.env.BAKE_TARGET === 'windows' ? TrackSlider : RangeSlider;
