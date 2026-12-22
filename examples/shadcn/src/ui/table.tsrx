import { View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

export function Table(props) @{
  <View class="relative w-full overflow-x-auto">
    <View accessibilityRole="table" accessibilityLabel={props['aria-label']} class={cn('flex w-full flex-col text-sm', props.class)}>
      {props.children}
    </View>
  </View>
}

export function TableRow(props) @{
  <View
    accessibilityRole="row"
    class={cn('grid items-center border-b transition-colors last:border-b-0 hover:bg-muted/50', props.header ? 'hover:bg-transparent' : '', props.cols)}
  >
    {props.children}
  </View>
}

export function TableHead(props) @{
  <View accessibilityRole="columnheader" class={cn('flex flex-row h-10 items-center px-2 text-left font-medium whitespace-nowrap text-foreground', props.class)}>
    {props.children}
  </View>
}

export function TableCell(props) @{
  <View accessibilityRole="cell" class={cn('flex flex-row min-w-0 items-center p-2 whitespace-nowrap', props.class)}>
    {props.children}
  </View>
}
