import { Pressable, Text, View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';
import { Overlay } from './anchor.tsrx';

export function DropdownMenu(props) @{
  <Overlay open={props.open} onOpenChange={props.onOpenChange} anchor={props.anchor} align={props.align}>
    <View
      accessibilityRole="menu"
      nativeID={props.id}
      accessibilityLabel={props['aria-label']}
      class={cn('bake-drop min-w-32 flex-col rounded-lg border border-foreground/10 bg-popover p-1 text-popover-foreground', props.class)}
    >
      {props.children}
    </View>
  </Overlay>
}

export function DropdownMenuItem(props) @{
  <Pressable
    accessibilityRole={props.role ?? 'menuitem'}
    accessibilityState={{ checked: props.checked, disabled: props.disabled }}
    class={cn(
      "group/dropdown-menu-item relative flex flex-row cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm select-none hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground data-[variant=destructive]:text-destructive data-[variant=destructive]:hover:bg-destructive/10 data-[variant=destructive]:focus:bg-destructive/10 aria-disabled:opacity-50 [&_[viewBox]]:shrink-0 [&_[viewBox]:not([class*='size-'])]:size-4",
      props.class,
    )}
    onPress={props.disabled ? undefined : props.onSelect}
  >
    {props.children}
  </Pressable>
}

export function DropdownMenuLabel(props) @{
  <View class={cn('px-1.5 py-1 text-xs font-medium text-muted-foreground', props.class)}>
    {props.children}
  </View>
}

export function DropdownMenuSeparator() @{
  <View accessibilityRole="separator" class="-mx-1 my-1 h-px bg-border" />
}

export function DropdownMenuShortcut(props) @{
  <Text class="ml-auto text-xs tracking-widest text-muted-foreground">
    {props.children}
  </Text>
}
