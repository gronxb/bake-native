// expect: css-font-face-scoped
import { Text } from '@bake-native/octane';
export function App() @{
  <>
    <Text class="brand">Brand text</Text>
    <style>
      @font-face { font-family: Brand; src: url(./brand.ttf); }
      .brand { font-family: Brand, sans-serif; }
    </style>
  </>
}
