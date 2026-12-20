import { View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';
import { Overlay } from './anchor.tsrx';

export function Popover(props) @{
  <Overlay open={props.open} onOpenChange={props.onOpenChange} anchor={props.anchor} align={props.align}>
    <View
      accessibilityRole="dialog"
      accessibilityLabel={props['aria-label']}
      class={cn('bake-drop w-72 flex-col gap-2.5 rounded-lg border border-foreground/10 bg-popover p-2.5 text-sm text-popover-foreground', props.class)}
    >
      {props.children}
    </View>
  </Overlay>
}

export function PopoverHeader(props) @{
  <View class="flex flex-col gap-0.5 text-sm">{props.children}</View>
}

export function PopoverTitle(props) @{
  <View class="font-medium">{props.children}</View>
}

export function PopoverDescription(props) @{
  <View class="text-muted-foreground">{props.children}</View>
}
