import { Pressable, Text, View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

export function Collapsible(props) @{
  <View class={cn('flex flex-col', props.class)}>
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: props.open }}
      class="flex flex-row items-center justify-between gap-4 rounded-md py-1 text-sm font-medium"
      onPress={props.onToggle}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') props.onToggle(); }}
    >
      <Text>{props.title}</Text>
      <svg class={cn('size-4 text-muted-foreground transition-transform', props.open ? 'rotate-180' : '')} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="m6 9 6 6 6-6" />
      </svg>
    </Pressable>
    @if (props.open) {
      <View class="bake-drop flex flex-col gap-3 pt-2">
        {props.children}
      </View>
    }
  </View>
}
