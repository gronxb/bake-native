import { Pressable, Text, Window } from '@bake-native/octane';

export function App({ onBack }) @{
  <Window.TitleBar>
    <Window.TitleBar.Leading><Pressable onPress={onBack}><Text>Back</Text></Pressable></Window.TitleBar.Leading>
    <Window.TitleBar.Center><Text>Workspace</Text></Window.TitleBar.Center>
    <Window.TitleBar.Trailing><Text>Panels</Text></Window.TitleBar.Trailing>
  </Window.TitleBar>
}
