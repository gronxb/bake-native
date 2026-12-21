import { useState } from 'octane';
import { Badge } from './components/ui/badge.tsrx';
import { Button } from './components/ui/button.tsrx';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from './components/ui/card.tsrx';

const APP = '__TITLE__';

export function App() @{
  const [count, setCount] = useState(0);
  const [dark, setDark] = useState(false);

  <view class={dark ? 'dark min-h-screen bg-background text-foreground' : 'min-h-screen bg-background text-foreground'}>
    <view accessibilityRole="main" class="mx-auto flex w-full max-w-lg flex-col gap-5 px-6 py-12">
      <view class="flex flex-row items-center justify-between gap-3">
        <view class="flex flex-row items-center gap-2.5">
          <text accessibilityRole="heading" aria-level={1} class="text-2xl font-semibold tracking-tight">{APP}</text>
          <Badge variant="secondary">shadcn/ui</Badge>
        </view>
        <Button variant="outline" size="sm" onClick={() => setDark(!dark)}>
          {dark ? 'Light' : 'Dark'}
        </Button>
      </view>

      <Card>
        <CardHeader>
          <CardTitle>Tailwind v4 + shadcn/ui</CardTitle>
          <CardDescription>
            Edit src/App.tsrx and src/styles.css to customize your app across every target.
          </CardDescription>
        </CardHeader>
        <CardContent class="flex flex-row items-center justify-between gap-4">
          <view class="flex flex-col gap-0.5">
            <text class="text-sm font-medium">Counter</text>
            <text class="text-xs text-muted-foreground">Shared UI across every target</text>
          </view>
          <text class="text-3xl font-semibold tracking-tight">{count}</text>
        </CardContent>
        <CardFooter class="justify-end">
          <Button variant="outline" onClick={() => setCount(0)}>
            Reset
          </Button>
          <Button onClick={() => setCount(count + 1)}>Increment</Button>
        </CardFooter>
      </Card>
    </view>
  </view>
}
