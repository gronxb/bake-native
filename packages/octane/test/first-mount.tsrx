import { Text, View } from '@bake-native/octane';

// The pages of `first-mount-cases.ts` in core.
export function First({ who = 'app' }) @{
  <View><Text>{'First ' + who}</Text></View>
}

export function Second({ who = 'app' }) @{
  <View><Text>{'Second ' + who}</Text></View>
}
