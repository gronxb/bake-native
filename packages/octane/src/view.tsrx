import { BakeNativeContainerWeb, BakeNativeImageWeb, BakeNativeTextWeb } from './view-web.tsrx';
import { imageFit, imageSource, safeAreaStyle, viewRefCallback, writtenStyle } from '@bake-native/core/host';
import {
  keepMark,
  mapAriaFlag,
  mapAriaHidden,
  mapRole,
  octaneStyle,
  wrapNativeLayoutHandler,
  wrapPressHandler,
} from './style.js';

const WEB = import.meta.env.BAKE_TARGET === 'web';

function nativeImageStyle(props) {
  const base = octaneStyle(props.style);
  return keepMark({ objectFit: imageFit(props.resizeMode), ...(typeof base === 'object' ? base : {}) }, props.style);
}

// `ref` gives the View's ViewRef (setTransform, setOpacity: view-ref.js).
// Select the target implementation once at module init so the opposite target's template plan
// is dead-code eliminated and every native View/Text/Image avoids a runtime @if branch scope.
function BakeNativeContainerNative(props) @{
  const ref = props.ref == null ? undefined : viewRefCallback(props.ref);
  const normalized = octaneStyle(props.style);
  const style = ref === undefined ? normalized : keepMark(writtenStyle(normalized), props.style);
  const cls = props.class ?? props.className;
  const a11y = props.accessibilityState;
  <bake-container
    ref={ref}
    class={cls}
    style={style}
    id={props.nativeID}
    data-testid={props.testID}
    aria-label={props.accessibilityLabel}
    aria-description={props.accessibilityHint}
    role={props.accessibilityRole === undefined ? undefined : mapRole(props.accessibilityRole)}
    aria-hidden={props['aria-hidden'] === undefined ? undefined : mapAriaHidden(props['aria-hidden'])}
    aria-busy={a11y === undefined ? undefined : mapAriaFlag(a11y, 'busy')}
    aria-checked={a11y === undefined ? undefined : mapAriaFlag(a11y, 'checked')}
    aria-disabled={a11y === undefined ? undefined : mapAriaFlag(a11y, 'disabled')}
    aria-expanded={a11y === undefined ? undefined : mapAriaFlag(a11y, 'expanded')}
    aria-selected={a11y === undefined ? undefined : mapAriaFlag(a11y, 'selected')}
    aria-current={props['aria-current']}
    onKeyDown={props.onKeyDown}
    onParentLayout={props.onLayout === undefined ? undefined : wrapNativeLayoutHandler(props.onLayout)}
  >{props.children}</bake-container>
}

const BakeNativeContainer = WEB ? BakeNativeContainerWeb : BakeNativeContainerNative;

function BakeNativeSafeAreaViewImpl(props) @{
  const normalized = octaneStyle(props.style);
  <BakeNativeContainer
    ref={props.ref}
    class={props.class ?? props.className}
    style={safeAreaStyle(normalized, props.edges)}
    nativeID={props.nativeID}
    testID={props.testID}
    accessibilityLabel={props.accessibilityLabel}
    accessibilityHint={props.accessibilityHint}
    accessibilityRole={props.accessibilityRole}
    accessibilityState={props.accessibilityState}
    aria-current={props['aria-current']}
    aria-hidden={props['aria-hidden']}
    onKeyDown={props.onKeyDown}
    onLayout={props.onLayout}
  >{props.children}</BakeNativeContainer>
}

const BakeNativeSafeAreaView = BakeNativeSafeAreaViewImpl;

function BakeNativeTextNative(props) @{
  const cls = props.class ?? props.className;
  const style = octaneStyle(props.style);
  const numberOfLines =
    typeof props.numberOfLines === 'number' && Number.isInteger(props.numberOfLines) && props.numberOfLines >= 0
      ? props.numberOfLines
      : undefined;
  const a11y = props.accessibilityState;
  <bake-text
    class={cls}
    style={style}
    numberOfLines={numberOfLines}
    id={props.nativeID}
    data-testid={props.testID}
    aria-label={props.accessibilityLabel}
    aria-description={props.accessibilityHint}
    role={props.accessibilityRole === undefined ? undefined : mapRole(props.accessibilityRole)}
    aria-busy={a11y === undefined ? undefined : mapAriaFlag(a11y, 'busy')}
    aria-checked={a11y === undefined ? undefined : mapAriaFlag(a11y, 'checked')}
    aria-disabled={a11y === undefined ? undefined : mapAriaFlag(a11y, 'disabled')}
    aria-expanded={a11y === undefined ? undefined : mapAriaFlag(a11y, 'expanded')}
    aria-selected={a11y === undefined ? undefined : mapAriaFlag(a11y, 'selected')}
    onClick={props.onPress === undefined ? undefined : wrapPressHandler(props.onPress, false)}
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
    aria-label={props.accessibilityLabel}
    aria-description={props.accessibilityHint}
    role={mapRole(props.accessibilityRole)}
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
