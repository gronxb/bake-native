import { KeyboardAwareScrollView, Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';
import { Starter } from './Starter.tsrx';
import { Transit } from './Transit.tsrx';
import { Todo } from './Todo.tsrx';
import { Stats } from './Stats.tsrx';
import { Controls } from './Controls.tsrx';

// The demo gallery: one app bar with a switcher, one demo below it.
// The first screen is baked at build time, so the default must stay a constant.
const DEFAULT_DEMO = 'starter';

const DEMOS = [
  { id: 'starter', label: 'Starter' },
  { id: 'transit', label: 'Transit' },
  { id: 'todo', label: 'Todo' },
  { id: 'stats', label: 'Stats' },
  { id: 'controls', label: 'Controls' },
];

export function App() @{
  const [demo, setDemo] = useState(DEFAULT_DEMO);

  <KeyboardAwareScrollView style={{ height: '100dvh' }} contentContainerClass="app" bottomOffset={16}>
    <View accessibilityRole="banner" class="appbar">
      <View class="brand-row">
        <Text accessibilityRole="heading" class="brand">BakeNative</Text>
        <Text class="brand-note">One .tsrx app on web, macOS and iOS</Text>
      </View>
      <View accessibilityRole="navigation" class="segmented seg-5" accessibilityLabel="Demos">
        @for (const d of DEMOS; key d.id) {
          <Pressable
            class={d.id === demo ? 'segment segment-on' : 'segment'}
            aria-pressed={d.id === demo ? 'true' : 'false'}
            onPress={() => setDemo(d.id)}
          >
            {d.label as string}
          </Pressable>
        }
      </View>
    </View>
    @switch (demo) {
      @case 'transit': {
        <Transit />
      }
      @case 'todo': {
        <Todo />
      }
      @case 'stats': {
        <Stats />
      }
      @case 'controls': {
        <Controls />
      }
      @default: {
        <Starter />
      }
    }
  </KeyboardAwareScrollView>
}
