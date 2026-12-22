import {
  extraHostAttrs,
  hostAttributes,
  NATIVE_BOX_EXPLICIT_ATTRS,
  NATIVE_IMAGE_EXPLICIT_ATTRS,
  NATIVE_SVG_EXPLICIT_ATTRS,
  NATIVE_TEXT_EXPLICIT_ATTRS,
  textAttributes,
} from './host-attributes.js';
import { ForwardedViewWeb, BakeNativeSafeAreaViewWeb, BakeNativeContainerWeb, BakeNativeImageWeb, BakeNativeTextWeb } from './view-web.tsrx';
import { imageFit, imageSource, safeAreaStyle, viewRefCallback, writtenStyle } from '@bake-native/core/host';
import { hasSignal, isSignal, SIGNALS, mapStyle, mapStyleValues } from './style-binding.js';
import { useDomStyle } from './hooks.tsrx';
import { keepMark, mapRole, octaneStyle, wrapNativeLayoutHandler } from './style.js';

const WEB = import.meta.env.BAKE_TARGET === 'web';

function nativeImageStyle(props) {
  const base = octaneStyle(props.style);
  if (props.resizeMode == null) return base;
  return mapStyle(base, (value) =>
    keepMark({ objectFit: imageFit(props.resizeMode), ...(typeof value === 'object' ? value : {}) }, props.style),
    'fit:' + props.resizeMode,
  );
}

// `ref` gives the View's ViewRef (setTransform, setOpacity: view-ref.js).
// Select the target implementation once at module init so the opposite target's template plan
// is dead-code eliminated and every native View/Text/Image avoids a runtime @if branch scope.
export function NativeBox(p) @{
  const props = p.input;
  const ref = props.ref == null ? undefined : viewRefCallback(props.ref);
  const style = ref === undefined ? p.style : mapStyle(p.style, (value) => keepMark(writtenStyle(value), props.style), 'written');
  const host = p.handlers ?? hostAttributes(props, NATIVE_BOX_EXPLICIT_ATTRS);
  <bake-container
    ref={ref}
    class={props.class ?? props.className}
    style={style}
    id={host.id}
    tabIndex={host.tabIndex}
    role={host.role}
    aria-label={host['aria-label']}
    aria-labelledby={host['aria-labelledby']}
    aria-describedby={host['aria-describedby']}
    aria-description={host['aria-description']}
    aria-hidden={host['aria-hidden']}
    aria-live={host['aria-live']}
    aria-atomic={host['aria-atomic']}
    aria-busy={host['aria-busy']}
    aria-checked={host['aria-checked']}
    aria-disabled={host['aria-disabled']}
    aria-pressed={host['aria-pressed']}
    aria-expanded={host['aria-expanded']}
    aria-selected={host['aria-selected']}
    aria-current={host['aria-current']}
    aria-invalid={host['aria-invalid']}
    aria-required={host['aria-required']}
    aria-readonly={host['aria-readonly']}
    aria-haspopup={host['aria-haspopup']}
    aria-modal={host['aria-modal']}
    aria-level={host['aria-level']}
    aria-valuemin={host['aria-valuemin']}
    aria-valuemax={host['aria-valuemax']}
    aria-valuenow={host['aria-valuenow']}
    aria-valuetext={host['aria-valuetext']}
    aria-controls={host['aria-controls']}
    aria-orientation={host['aria-orientation']}
    aria-activedescendant={host['aria-activedescendant']}
    aria-errormessage={host['aria-errormessage']}
    aria-roledescription={host['aria-roledescription']}
    data-testid={host['data-testid']}
    data-bake-ime={props['data-bake-ime']}
    data-state={host['data-state']}
    data-slot={host['data-slot']}
    data-side={host['data-side']}
    data-orientation={host['data-orientation']}
    data-active={host['data-active']}
    data-align={host['data-align']}
    data-disabled={host['data-disabled']}
    data-variant={host['data-variant']}
    data-size={host['data-size']}
    data-inset={host['data-inset']}
    data-highlighted={host['data-highlighted']}
    data-placeholder={host['data-placeholder']}
    data-selected={host['data-selected']}
    data-checked={host['data-checked']}
    data-expanded={host['data-expanded']}
    data-open={host['data-open']}
    data-closed={host['data-closed']}
    data-focus={host['data-focus']}
    data-visible={host['data-visible']}
    data-type={host['data-type']}
    data-bake-attrs={host['data-bake-attrs']}
    onPointerDown={host.onPointerDown}
    onPointerMove={host.onPointerMove}
    onPointerUp={host.onPointerUp}
    onPointerCancel={host.onPointerCancel}
    onPointerEnter={host.onPointerEnter}
    onPointerLeave={host.onPointerLeave}
    onAnimationStart={host.onAnimationStart}
    onAnimationEnd={host.onAnimationEnd}
    onTransitionEnd={host.onTransitionEnd}
    onScroll={host.onScroll}
    onWheel={import.meta.env.BAKE_TARGET === 'ios' ? void 0 : host.onWheel}
    onKeyDown={host.onKeyDown}
    onKeyUp={host.onKeyUp}
    onFocus={host.onFocus}
    onBlur={host.onBlur}
    onClick={host.onClick}
    onParentLayout={props.onLayout === undefined ? undefined : wrapNativeLayoutHandler(props.onLayout)}
  >{p.children}</bake-container>
}

function BakeNativeSafeAreaViewImpl(props) @{
  const normalized = octaneStyle(props.style);
  const style = mapStyleValues(normalized, (value) => safeAreaStyle(value, props.edges), 'edges:' + props.edges);
  <NativeBox input={props} style={style}>{props.children}</NativeBox>
}

function BakeNativeContainerNative(props) @{
  <NativeBox input={props} style={octaneStyle(props.style)}>{props.children}</NativeBox>
}

export const ForwardedView = WEB ? ForwardedViewWeb : NativeBox;
const BakeNativeContainer = WEB ? BakeNativeContainerWeb : BakeNativeContainerNative;
const BakeNativeSafeAreaView = WEB ? BakeNativeSafeAreaViewWeb : BakeNativeSafeAreaViewImpl;

function BakeNativeTextNative(props) @{
  const cls = props.class ?? props.className;
  const ref = props.ref == null ? undefined : viewRefCallback(props.ref);
  const style = octaneStyle(props.style);
  const numberOfLines =
    typeof props.numberOfLines === 'number' && Number.isInteger(props.numberOfLines) && props.numberOfLines >= 0
      ? props.numberOfLines
      : undefined;
  const host = textAttributes(props, NATIVE_TEXT_EXPLICIT_ATTRS);
  <bake-text
    ref={ref}
    class={cls}
    style={style}
    numberOfLines={numberOfLines}
    id={host.id}
    tabIndex={host.tabIndex}
    role={host.role}
    aria-label={host['aria-label']}
    aria-labelledby={host['aria-labelledby']}
    aria-describedby={host['aria-describedby']}
    aria-description={host['aria-description']}
    aria-hidden={host['aria-hidden']}
    aria-live={host['aria-live']}
    aria-atomic={host['aria-atomic']}
    aria-busy={host['aria-busy']}
    aria-checked={host['aria-checked']}
    aria-disabled={host['aria-disabled']}
    aria-pressed={host['aria-pressed']}
    aria-expanded={host['aria-expanded']}
    aria-selected={host['aria-selected']}
    aria-current={host['aria-current']}
    aria-invalid={host['aria-invalid']}
    aria-required={host['aria-required']}
    aria-readonly={host['aria-readonly']}
    aria-haspopup={host['aria-haspopup']}
    aria-modal={host['aria-modal']}
    aria-level={host['aria-level']}
    aria-valuemin={host['aria-valuemin']}
    aria-valuemax={host['aria-valuemax']}
    aria-valuenow={host['aria-valuenow']}
    aria-valuetext={host['aria-valuetext']}
    aria-controls={host['aria-controls']}
    aria-orientation={host['aria-orientation']}
    aria-activedescendant={host['aria-activedescendant']}
    aria-errormessage={host['aria-errormessage']}
    aria-roledescription={host['aria-roledescription']}
    data-testid={host['data-testid']}
    data-state={host['data-state']}
    data-slot={host['data-slot']}
    data-side={host['data-side']}
    data-orientation={host['data-orientation']}
    data-active={host['data-active']}
    data-align={host['data-align']}
    data-disabled={host['data-disabled']}
    data-variant={host['data-variant']}
    data-size={host['data-size']}
    data-inset={host['data-inset']}
    data-highlighted={host['data-highlighted']}
    data-placeholder={host['data-placeholder']}
    data-selected={host['data-selected']}
    data-checked={host['data-checked']}
    data-expanded={host['data-expanded']}
    data-open={host['data-open']}
    data-closed={host['data-closed']}
    data-focus={host['data-focus']}
    data-visible={host['data-visible']}
    data-type={host['data-type']}
    data-bake-attrs={host['data-bake-attrs']}
    onPointerDown={host.onPointerDown}
    onPointerMove={host.onPointerMove}
    onPointerUp={host.onPointerUp}
    onPointerCancel={host.onPointerCancel}
    onPointerEnter={host.onPointerEnter}
    onPointerLeave={host.onPointerLeave}
    onAnimationStart={host.onAnimationStart}
    onAnimationEnd={host.onAnimationEnd}
    onTransitionEnd={host.onTransitionEnd}
    onScroll={host.onScroll}
    onWheel={import.meta.env.BAKE_TARGET === 'ios' ? void 0 : host.onWheel}
    onKeyDown={host.onKeyDown}
    onKeyUp={host.onKeyUp}
    onFocus={host.onFocus}
    onBlur={host.onBlur}
    onClick={host.onClick}
  >{props.children}</bake-text>
}

const BakeNativeText = WEB ? BakeNativeTextWeb : BakeNativeTextNative;

function BakeNativeImageNative(props) @{
  const cls = props.class ?? props.className;
  <bake-image
    class={cls}
    style={nativeImageStyle(props) /* bake-allow aot-static-style -- checked at the call site */}
    id={props.nativeID}
    data-testid={props.testID}
    aria-label={props['aria-label'] ?? props.accessibilityLabel}
    aria-description={props.accessibilityHint}
    data-bake-attrs={extraHostAttrs(props, NATIVE_IMAGE_EXPLICIT_ATTRS)}
    role={mapRole(props.accessibilityRole ?? props.role)}
    src={imageSource(props.source)}
    alt={props.alt ?? props.accessibilityLabel ?? ''}
    onLoad={props.onLoad}
    onError={props.onError}
  />
}

const BakeNativeImage = WEB ? BakeNativeImageWeb : BakeNativeImageNative;

export {
  BakeNativeContainer as View,
  BakeNativeImage as Image,
  BakeNativeSafeAreaView as SafeAreaView,
  BakeNativeText as Text,
};

export function Svg(props) @{
  // SVG presentation properties stay as they are written, so only a signal needs a binding.
  const style = Array.isArray(props.style) || (WEB && SIGNALS && hasSignal(props.style)) ? octaneStyle(props.style) : props.style;
  const dom = WEB && SIGNALS && isSignal(style) ? useDomStyle(style, props.ref) : null;
  @if (WEB) {
    <svg
      ref={dom === null ? props.ref : dom.ref}
      class={props.class ?? props.className}
      style={dom === null ? style : dom.style}
      {...hostAttributes(props)}
      viewBox={props.viewBox}
      preserveAspectRatio={props.preserveAspectRatio}
      width={props.width}
      height={props.height}
      fill={props.fill}
      color={props.color}
      stroke={props.stroke}
      stroke-width={props['stroke-width'] ?? props.strokeWidth}
      stroke-linecap={props['stroke-linecap'] ?? props.strokeLinecap}
      stroke-linejoin={props['stroke-linejoin'] ?? props.strokeLinejoin}
      opacity={props.opacity}
      transform={props.transform}
    >{props.children}</svg>
  } @else {
    <svg
      ref={props.ref}
      class={props.class ?? props.className}
      style={style}
      id={props.id}
      role={props.role}
      aria-hidden={props['aria-hidden']}
      aria-label={props['aria-label']}
      data-testid={props['data-testid']}
      data-bake-attrs={extraHostAttrs(props, NATIVE_SVG_EXPLICIT_ATTRS)}
      viewBox={props.viewBox}
      preserveAspectRatio={props.preserveAspectRatio}
      width={props.width}
      height={props.height}
      fill={props.fill}
      color={props.color}
      stroke={props.stroke}
      stroke-width={props['stroke-width'] ?? props.strokeWidth}
      stroke-linecap={props['stroke-linecap'] ?? props.strokeLinecap}
      stroke-linejoin={props['stroke-linejoin'] ?? props.strokeLinejoin}
      opacity={props.opacity}
      transform={props.transform}
    >{props.children}</svg>
  }
}
