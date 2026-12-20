import { View } from '@bake-native/octane';
import { cn } from '@octanejs/shadcn/cn';

export function Label(props) @{
  <View
    class={cn(
      'flex flex-row items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
      props.class,
    )}
  >
    {props.children}
  </View>
}
