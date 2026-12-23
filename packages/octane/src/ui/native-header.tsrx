// The platform navigation bar behind @bake-native/octane/ui's Header on iOS and Android
// (ui/header.tsrx; internal, not exported from the package). A module of its own, marked free of
// side effects at build (build-plugins.ts pureModules): web, macOS and Windows bundles drop it.

export function NativeHeader(props) @{
  <bake-header
    title={props.title}
    subtitle={props.subtitle}
    largeTitle={props.largeTitle ?? false}
    transparent={props.transparent ?? false}
    blurEffect={props.blurEffect}
    backgroundColor={props.backgroundColor}
    tintColor={props.tintColor}
    titleColor={props.titleColor}
    shadowVisible={props.shadowVisible ?? true}
    backTitle={props.backTitle}
    hidden={props.hidden ?? false}
    leftItems={props.leftItems ?? []}
    rightItems={props.rightItems ?? []}
    onItemPress={(e) => props.onItemPress?.(e.id)}
  ></bake-header>
}
