/** Named React Native imports supported by the React renderer and its core re-exports. */
export const RN_TIER1_EXPORTS: ReadonlySet<string> = Object.freeze(
  new Set([
    'View',
    'Text',
    'Image',
    'ScrollView',
    'FlatList',
    'SectionList',
    'TextInput',
    'Pressable',
    'TouchableOpacity',
    'TouchableHighlight',
    'SafeAreaView',
    'Switch',
    'ActivityIndicator',
    'Modal',
    'StatusBar',
    'KeyboardAvoidingView',
    'ImageBackground',
    'StyleSheet',
    'Platform',
    'Dimensions',
    'useWindowDimensions',
    'PixelRatio',
    'Appearance',
    'useColorScheme',
    'Keyboard',
    'Linking',
    'AppState',
    'BackHandler',
    'Alert',
    'Share',
    'Animated',
  ]),
);

export const UNSUPPORTED_RN_PACKAGES: Readonly<Record<string, string>> = Object.freeze({
  'react-native-reanimated': 'Use Animated from @bake-native/react or animate a ViewRef directly.',
  'react-native-gesture-handler': 'Use Pressable from @bake-native/react or handle pointer events on View.',
  'react-native-screens': 'Use @bake-native/react-router for screen navigation.',
  'react-native-safe-area-context': 'Wrap content in SafeAreaView from @bake-native/react.',
  'react-native-mmkv': 'Expose your storage implementation through a BakeNative native module.',
  'react-native-svg': 'Use the BakeNative Svg primitive for vector graphics.',
  'react-native-unistyles': 'Use StyleSheet from @bake-native/react or Tailwind CSS classes.',
  'react-native-keyboard-controller': 'Use KeyboardAvoidingView or KeyboardAwareScrollView from @bake-native/react.',
  '@gorhom/bottom-sheet': 'Build a sheet with Modal and Animated from @bake-native/react.',
  '@legendapp/list': 'Render rows with List or FlatList from @bake-native/react.',
  'expo-*': 'Use a BakeNative registry module or expose the platform API through a native module.',
});

export type RnImportDecision =
  | { action: 'allow-alias'; target: '@bake-native/react'; symbols: string[] }
  | { action: 'pass' }
  | { action: 'fail-closed'; code: string; message: string; instead: string; rejectedSymbols?: string[] };

/** Classify original import names before applying local bindings or module aliases. */
export function classifyRnImport(
  specifier: string,
  importedNames: readonly string[],
  options: { reactNativeCompat: boolean },
): RnImportDecision {
  if (specifier === 'react-native') {
    if (!options.reactNativeCompat) {
      return {
        action: 'fail-closed',
        code: 'rn-compat-disabled',
        message: 'Imports from react-native require compatibility mode.',
        instead: 'Enable reactNativeCompat: true or import directly from @bake-native/react.',
      };
    }
    if (importedNames.includes('*') || importedNames.includes('default')) {
      return {
        action: 'fail-closed',
        code: 'rn-compat-namespace',
        message: 'BakeNative cannot statically check namespace or default imports from react-native.',
        instead: 'Use named imports such as import { View } from "react-native".',
      };
    }
    const rejectedSymbols = importedNames.filter((name) => !RN_TIER1_EXPORTS.has(name));
    if (rejectedSymbols.length) {
      return {
        action: 'fail-closed',
        code: 'rn-compat-unsupported-symbol',
        message: `Unsupported react-native imports: ${rejectedSymbols.join(', ')}`,
        instead: 'Use Tier 1 named imports or implement the feature with @bake-native/react primitives.',
        rejectedSymbols,
      };
    }
    return { action: 'allow-alias', target: '@bake-native/react', symbols: [...importedNames] };
  }

  if (specifier.startsWith('react-native/')) {
    return {
      action: 'fail-closed',
      code: 'rn-compat-subpath',
      message: `BakeNative cannot import the internal react-native path "${specifier}".`,
      instead: 'Use public named imports from @bake-native/react.',
    };
  }

  const key = specifier.startsWith('expo-') ? 'expo-*' : specifier;
  if (Object.hasOwn(UNSUPPORTED_RN_PACKAGES, key)) {
    return {
      action: 'fail-closed',
      code: 'rn-compat-third-party',
      message: `BakeNative does not support the native package "${specifier}".`,
      instead: UNSUPPORTED_RN_PACKAGES[key],
    };
  }
  return { action: 'pass' };
}
