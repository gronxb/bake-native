import { Text, View } from '@bake-native/octane';
import { useState } from 'octane';
import { Badge } from './components/ui/badge.tsrx';
import { Button } from './components/ui/button.tsrx';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from './components/ui/card.tsrx';

const APP = '__TITLE__';

export function App() @{
  const [count, setCount] = useState(0);
  const [dark, setDark] = useState(false);

  <View class={dark ? 'dark min-h-screen bg-background text-foreground' : 'min-h-screen bg-background text-foreground'}>
    <View accessibilityRole="main" class="mx-auto flex w-full max-w-lg flex-col gap-5 px-6 py-12">
      <View class="flex flex-row items-center justify-between gap-3">
        <View class="flex flex-row items-center gap-2.5">
          <Text accessibilityRole="heading" aria-level={1} class="text-2xl font-semibold tracking-tight">{APP}</Text>
          <Badge variant="secondary">shadcn/ui</Badge>
        </View>
        <Button variant="outline" size="sm" onClick={() => setDark(!dark)}>
          {dark ? 'Light' : 'Dark'}
        </Button>
      </View>

      <Card>
        <CardHeader>
          <CardTitle>Tailwind v4 + shadcn/ui</CardTitle>
          <CardDescription>
            Edit src/App.tsrx and src/styles.css to customize your app across every target.
          </CardDescription>
        </CardHeader>
        <CardContent class="flex flex-row items-center justify-between gap-4">
          <View class="flex flex-col gap-0.5">
            <Text class="text-sm font-medium">Counter</Text>
            <Text class="text-xs text-muted-foreground">Shared UI across every target</Text>
          </View>
          <Text class="text-3xl font-semibold tracking-tight">{count}</Text>
        </CardContent>
        <CardFooter class="justify-end">
          <Button variant="outline" onClick={() => setCount(0)}>
            Reset
          </Button>
          <Button onClick={() => setCount(count + 1)}>Increment</Button>
        </CardFooter>
      </Card>
    </View>
  </View>
}
